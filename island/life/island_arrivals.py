#!/usr/bin/env python3
"""Pack first sampled island/mega inundation arrivals from the existing coast replay.

The source depth series is saved every 20 seconds and quantized to centimetres.
Arrival values are the first recorded sample with depth >= 10 cm, in real
sample seconds; this script does not interpolate between saved frames.
Output raster rows run south-to-north, columns west-to-east.
"""

from __future__ import annotations

import gzip
import hashlib
import json
from pathlib import Path

import numpy as np


ROOT = Path(__file__).resolve().parents[2]
SOURCE_ROOT = ROOT / "public" / "coast"
OUTPUT_ROOT = ROOT / "public" / "island" / "life"
SCENARIOS = {"lombok": "island", "mega": "mega"}
THRESHOLD_CM = 10
NEVER = 65535


def read_gzip(path: Path) -> bytes:
    with gzip.open(path, "rb") as stream:
        return stream.read()


def build(identifier: str, source_name: str) -> dict[str, object]:
    source = SOURCE_ROOT / source_name
    manifest = json.loads((source / "manifest.json").read_text())
    nx, ny = int(manifest["width"]), int(manifest["height"])
    dt, frames = int(manifest["stepS"]), int(manifest["frames"])
    land_count = int(manifest["landCount"])
    if dt != 20:
        raise ValueError(f"{source_name}: expected 20-second saved frames, got {dt}")

    indices_bytes = read_gzip(source / "indices.u32.gz")
    depth_bytes = read_gzip(source / "depth.u16.gz")
    indices = np.frombuffer(indices_bytes, dtype="<u4")
    if indices.size != land_count or np.any(indices >= nx * ny):
        raise ValueError(f"{source_name}: invalid land-index raster")
    if indices.size > 1 and np.any(indices[1:] <= indices[:-1]):
        raise ValueError(f"{source_name}: land indices are not strictly row-major")
    if len(depth_bytes) != frames * land_count * 2:
        raise ValueError(f"{source_name}: unexpected depth-series size")
    depth = np.frombuffer(depth_bytes, dtype="<u2").reshape(frames, land_count)

    # Convert north-to-south source pixel ids to south-to-north output rows.
    source_rows, columns = np.divmod(indices.astype(np.int64), nx)
    south_first = (ny - 1 - source_rows) * nx + columns
    arrival = np.full(nx * ny, NEVER, dtype="<u2")
    for frame_number, frame in enumerate(depth):
        hits = (arrival[south_first] == NEVER) & (frame >= THRESHOLD_CM)
        if hits.any():
            arrival[south_first[hits]] = frame_number * dt

    raw = arrival.tobytes()
    OUTPUT_ROOT.mkdir(parents=True, exist_ok=True)
    raster_path = OUTPUT_ROOT / f"{identifier}.arrival.gz"
    with raster_path.open("wb") as compressed:
        with gzip.GzipFile(filename="", mode="wb", fileobj=compressed, mtime=0) as stream:
            stream.write(raw)

    record = {
        "id": identifier,
        "nx": nx,
        "ny": ny,
        "dt": dt,
        "bounds": manifest["bounds"],
        "sha256": hashlib.sha256(raw).hexdigest(),
    }
    (OUTPUT_ROOT / f"{identifier}.json").write_text(
        json.dumps(record, ensure_ascii=False, indent=2) + "\n"
    )
    return record


def main() -> None:
    for identifier, source_name in SCENARIOS.items():
        print(json.dumps(build(identifier, source_name), ensure_ascii=False))


if __name__ == "__main__":
    main()
