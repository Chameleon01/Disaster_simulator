#!/usr/bin/env python3
"""Pack compact per-tile histories from the five existing urban replays.

Each tile stores frame-major RGB bytes (h, vx, vz) for 121 frames. R is the
existing decimetre depth channel; G and B are the existing signed velocity
channels offset by 128. Alpha is discarded. Pixel rows follow the city grid's
south-to-north orientation. The browser loader can therefore fetch only tiles
intersecting its 300 m origin window and sample any saved/interpolated time.
"""

from __future__ import annotations

import gzip
import hashlib
import json
from pathlib import Path

import numpy as np


ROOT = Path(__file__).resolve().parents[2]
URBAN_ROOT = ROOT / "public" / "island" / "urban"
OUTPUT_ROOT = ROOT / "public" / "island" / "life" / "town"
SITES = ("kuta", "ampenan", "labuhan", "lembar", "tanjung")
TILE = 64


def unpack_packet(path: Path, expected_sha: str, encoding: str, count: int,
                  nx: int, ny: int) -> np.ndarray:
    with gzip.open(path, "rb") as stream:
        payload = stream.read()
    if hashlib.sha256(payload).hexdigest() != expected_sha:
        raise ValueError(f"Integrity check failed: {path}")
    expected = count * nx * ny * 4
    if len(payload) != expected:
        raise ValueError(f"Unexpected packet size: {path}")
    words = np.frombuffer(payload, dtype="<u4").copy()
    if encoding == "xor":
        words = words.reshape(count, -1)
        np.bitwise_xor.accumulate(words, axis=0, out=words)
    elif encoding != "rgba":
        raise ValueError(f"Unsupported packet encoding: {encoding}")
    return words.view(np.uint8).reshape(count, ny, nx, 4)


def write_tile(path: Path, tile: np.ndarray) -> int:
    raw = tile.tobytes(order="C")
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("wb") as compressed:
        with gzip.GzipFile(filename="", mode="wb", fileobj=compressed,
                           compresslevel=6, mtime=0) as stream:
            stream.write(raw)
    return path.stat().st_size


def build(site: str) -> tuple[int, int, int]:
    source = URBAN_ROOT / site
    manifest = json.loads((source / "manifest.json").read_text())
    grid = manifest["grid"]
    nx, ny, frames = int(grid["nx"]), int(grid["ny"]), int(grid["frames"])
    if grid["id"] != site or grid["dt"] != 4 or frames != 121:
        raise ValueError(f"Unexpected replay grid/timing for {site}")

    # RGB only, frame-major. Keep one city's compact history in memory while
    # decoding six-frame packets sequentially; no multi-city 500 MiB buffer.
    history = np.zeros((frames, ny, nx, 3), dtype=np.uint8)
    for packet in manifest["packets"]:
        decoded = unpack_packet(source / packet["file"], packet["sha256"],
                                packet["encoding"], int(packet["count"]), nx, ny)
        start, count = int(packet["start"]), int(packet["count"])
        history[start:start + count] = decoded[..., :3]

    out = OUTPUT_ROOT / site
    compressed_bytes = 0
    tile_count = 0
    for ty, y0 in enumerate(range(0, ny, TILE)):
        for tx, x0 in enumerate(range(0, nx, TILE)):
            tile = np.zeros((frames, TILE, TILE, 3), dtype=np.uint8)
            h, w = min(TILE, ny - y0), min(TILE, nx - x0)
            tile[:, :h, :w] = history[:, y0:y0 + h, x0:x0 + w]
            # Temporal XOR deltas preserve the exact samples and compress the
            # mostly unchanged RGB values between adjacent saved frames.
            tile[1:] ^= tile[:-1]
            compressed_bytes += write_tile(out / f"tile-{tx:03d}-{ty:03d}.rgb.gz", tile)
            tile_count += 1
    return tile_count, compressed_bytes, int(history.nbytes)


def main() -> None:
    for site in SITES:
        tiles, packed, raw = build(site)
        print(f"{site}: {tiles} tiles, {packed / 1_000_000:.2f} MB gzip, "
              f"{raw / 1_048_576:.1f} MiB decoded RGB")


if __name__ == "__main__":
    main()
