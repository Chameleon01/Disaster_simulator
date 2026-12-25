"""Unpack the pinned NOAA snapshots and build the stock GeoClaw executable."""
from __future__ import annotations

import argparse
from hashlib import file_digest
import gzip
import json
from pathlib import Path
from shutil import copyfileobj
import subprocess
import sys
import tarfile


SCIENCE = Path(__file__).resolve().parent
DATA = SCIENCE / "data"
CACHE = SCIENCE / ".cache"
CLAW_ROOT = CACHE / "clawpack-src"
CLAW_ARCHIVE = CACHE / "clawpack.tar.gz"
CLAW_URL = (
    "https://files.pythonhosted.org/packages/6f/58/"
    "69deae7b519e581937d7431af0ae72cc6ab9432caf838601147fdb4cacb0/clawpack-5.14.0.tar.gz"
)
CLAW_SHA = "b9f3208fe9e1d834122ae86e2af536a3010435d0d65e6629f360416ea9cffe89"


def digest(path: Path) -> str:
    with path.open("rb") as file:
        return file_digest(file, "sha256").hexdigest()


def check_digest(path: Path, expected: str) -> None:
    if digest(path) != expected:
        raise ValueError(f"SHA-256 did not match for {path}")


def unpack_relief() -> None:
    source = json.loads((DATA / "sources.json").read_text())
    for name, pin in source["subsets"].items():
        packed = DATA / f"{name}.gz"
        target = CACHE / name
        check_digest(packed, pin["gzipSha256"])
        if target.exists() and digest(target) == pin["sha256"]:
            continue
        pending = target.with_suffix(".partial")
        with gzip.open(packed, "rb") as compressed, pending.open("wb") as file:
            copyfileobj(compressed, file)
        check_digest(pending, pin["sha256"])
        pending.replace(target)


def build_geoclaw() -> None:
    if not CLAW_ARCHIVE.exists():
        pending = CLAW_ARCHIVE.with_suffix(".partial")
        subprocess.run(["curl", "-fsSL", "--max-time", "120", CLAW_URL, "-o", str(pending)], check=True)
        check_digest(pending, CLAW_SHA)
        pending.replace(CLAW_ARCHIVE)
    check_digest(CLAW_ARCHIVE, CLAW_SHA)
    make_root = CLAW_ROOT / "geoclaw/examples/tsunami/chile2010"
    if not (make_root / "Makefile").exists():
        with tarfile.open(CLAW_ARCHIVE, "r:gz") as source:
            for member in source.getmembers():
                split = Path(member.name).parts
                if len(split) > 1:
                    member.name = str(Path(*split[1:]))
                    source.extract(member, CLAW_ROOT, filter="data")
    subprocess.run(
        ["make", "xgeoclaw", f"CLAW={CLAW_ROOT}", f"CLAW_PYTHON={sys.executable}",
         "CLAW_FC=gfortran", "FFLAGS=-O3 -fopenmp -fallow-argument-mismatch"],
        cwd=make_root,
        check=True,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-only", action="store_true", help="verify and unpack the local NOAA snapshots without tools or network")
    args = parser.parse_args()
    CACHE.mkdir(exist_ok=True)
    unpack_relief()
    if not args.data_only:
        build_geoclaw()


if __name__ == "__main__":
    main()
