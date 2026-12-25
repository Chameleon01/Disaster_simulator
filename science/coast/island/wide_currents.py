"""Archive the standalone solver currents on the land and sea replay grids."""
from __future__ import annotations

import gzip
from pathlib import Path

import numpy as np

# Solver columns and rows point east and south. uv.i16 stores mm/s.
MM_PER_COUNT = 125


def _signed_byte(velocity: np.ndarray) -> tuple[np.ndarray, int]:
    quantized = np.rint(velocity / MM_PER_COUNT)
    clipped = int(np.count_nonzero(np.abs(quantized) > 127))
    return np.clip(quantized, -127, 127).astype("i1"), clipped


def _marine(uv: np.ndarray, wet: np.ndarray) -> tuple[np.ndarray, int]:
    """Average only wet sea cells in each 4x4 block before quantization."""
    h, w = wet.shape
    blocks = (h // 4, 4, w // 4, 4)
    count = wet.reshape(blocks).sum((1, 3), dtype=np.int32)
    total = np.empty((h // 4, w // 4, 2), dtype=np.int32)
    for channel in range(2):
        values = np.where(wet, uv[:, :, channel], 0)
        total[:, :, channel] = values.reshape(blocks).sum((1, 3), dtype=np.int32)
    return _signed_byte(total / np.maximum(count[:, :, None], 1))


def pack_currents(work: Path, out: Path, manifest: dict) -> None:
    """Append flow assets to the in-memory manifest without writing it to disk."""
    from pack import DRY, _gzip_bytes
    from pack_mega import _array

    h, w, frames = manifest["height"], manifest["width"], manifest["frames"]
    if h % 4 or w % 4:
        raise ValueError("Velocity raster dimensions must be divisible by four")
    files = manifest["files"]
    indices = np.frombuffer(gzip.decompress((out / files["indices"]["file"]).read_bytes()), "<u4")
    mask = _array(work / "mask.u8", "u1", (h, w))
    depth = _array(work / "frame.f32", "<f4", (frames, h, w))
    velocity = _array(work / "uv.i16", "<i2", (frames, h, w, 2))
    if (indices.size != manifest["landCount"] or np.any(indices >= h*w)
            or np.any(indices[1:] <= indices[:-1]) or np.any(mask.ravel()[indices] != 1)):
        raise ValueError("Invalid land index for the velocity archive")

    land = np.empty((frames, indices.size, 2), dtype="i1")
    sea = np.empty((frames, h // 4, w // 4, 2), dtype="i1")
    clipped_land = clipped_sea = 0
    ocean = mask == 0
    for t, uv in enumerate(velocity):
        land[t], n_land = _signed_byte(uv.reshape(-1, 2)[indices])
        sea[t], n_sea = _marine(uv, ocean & (depth[t] > DRY))
        clipped_land += n_land
        clipped_sea += n_sea

    files["landFlow"] = _gzip_bytes(out / "currents.i8.gz", land.tobytes())
    files["seaFlow"] = _gzip_bytes(out / "sea-flow.i8.gz", sea.tobytes())
    manifest["velocityGrid"] = {
        "components": ["east", "south"], "dtype": "int8", "scaleMps": MM_PER_COUNT / 1000,
        "land": "frame-major, columns follow indices.u32; use depth to mask dry samples",
        "sea": "frame-major, 4x4 wet marine means, zero in empty blocks",
        "range": [-127, 127], "landClippedComponents": clipped_land,
        "seaClippedComponents": clipped_sea,
    }
