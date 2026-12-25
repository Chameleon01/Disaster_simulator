"""Lossless regional solver inputs. Run this file after preparing all three beds."""
from __future__ import annotations

import gzip
import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
GRIDS = HERE / "grids"
CASES = {
    "c-swe": ("nominal", 1200, 1040, 1000),
    "c-swe-low": ("coarse", 600, 520, 1000),
    "c-swe-bathy": ("bathy", 1200, 1040, 2000),
}
SIZES = {"mask.u8": 1, "bed.f32": 4}


def restore_grid(work: Path) -> dict:
    """Only copy the three named inputs. The solver owns all time-dependent files."""
    name, w, h, ramp = CASES[work.name]
    source = GRIDS / name
    metadata = (source / "bed.json").read_bytes()
    meta = json.loads(metadata)
    if (meta["width"], meta["height"], meta["diagnostics"]["ramp_m"]) != (w, h, ramp):
        raise ValueError(f"Unexpected grid description for {name}")
    digest = json.loads((source / "sha256.json").read_bytes())
    arrays = {}
    for path, size in SIZES.items():
        raw = gzip.decompress((source / (path + ".gz")).read_bytes())
        if len(raw) != w * h * size or hashlib.sha256(raw).hexdigest() != digest[path]:
            raise ValueError(f"Incorrect dimensions or hash for {name}/{path}")
        arrays[path] = raw
    work.mkdir(parents=True, exist_ok=True)
    for path, raw in arrays.items():
        (work / path).write_bytes(raw)
    (work / "bed.json").write_bytes(metadata)
    return meta


def archive_grids():
    for folder, (name, w, h, _) in CASES.items():
        work = HERE.parents[2] / ".cache" / folder
        out = GRIDS / name
        out.mkdir(parents=True, exist_ok=True)
        digest = {}
        for path, size in SIZES.items():
            raw = (work / path).read_bytes()
            if len(raw) != w * h * size:
                raise ValueError(f"Unexpected size for {work / path}")
            digest[path] = hashlib.sha256(raw).hexdigest()
            (out / (path + ".gz")).write_bytes(gzip.compress(raw, compresslevel=6, mtime=0))
        (out / "bed.json").write_bytes((work / "bed.json").read_bytes())
        (out / "sha256.json").write_text(json.dumps(digest, indent=2) + "\n")


if __name__ == "__main__":
    archive_grids()
