"""Offline reader for the published, quantized H77 GeoClaw replay."""
from __future__ import annotations

from dataclasses import dataclass
import gzip
import hashlib
import json
from pathlib import Path
import zlib

import numpy as np


@dataclass(frozen=True)
class Replay:
    """H77 fields in manifest order; elevations and eta are metres, positive up."""

    eta_m: np.ndarray  # (nt, ny, nx), NaN where excluded by the replay mask
    bed_m: np.ndarray  # (ny, nx), positive up
    times_s: np.ndarray
    lons: np.ndarray  # cell-centre longitudes, west to east
    lats: np.ndarray  # cell-centre latitudes, north to south


def _fail(message: str) -> None:
    raise ValueError(f"Invalid H77 replay: {message}")


def _asset(sim: Path, metadata: dict, label: str) -> bytes:
    try:
        name = Path(metadata["url"]).name
        path = sim / name
        data = path.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        if digest != metadata["sha256"]:
            _fail(f"{label} SHA-256 mismatch")
        if "compressedBytes" in metadata and len(data) != metadata["compressedBytes"]:
            _fail(f"{label} compressed size mismatch")
        return gzip.decompress(data)
    except (KeyError, OSError, EOFError, gzip.BadGzipFile, zlib.error) as exc:
        _fail(f"cannot read {label}: {exc}")


def load_replay(sim: Path) -> Replay:
    """Load and validate ``public/sim`` H77 data without network access.

    Hashes cover the compressed payloads. The int16 little-endian payloads are
    row-major, north-to-south and time-major for eta. The sentinel is converted
    to NaN; all other values are multiplied by their manifest scale in metres.
    """
    sim = Path(sim)
    try:
        manifest = json.loads((sim / "h77.json").read_text(encoding="utf-8"))
        grid, eta_meta, bed_meta = manifest["grid"], manifest["eta"], manifest["topography"]
        nx, ny = int(grid["width"]), int(grid["height"])
        west, south, east, north = (float(grid[k]) for k in ("west", "south", "east", "north"))
        times = np.asarray(eta_meta["timesS"], dtype=np.float64)
    except (OSError, ValueError, TypeError, KeyError) as exc:
        _fail(f"invalid manifest: {exc}")
    if nx < 1 or ny < 1 or not (west < east and south < north):
        _fail("invalid grid bounds or dimensions")
    if grid.get("rowOrder") != "north-to-south" or grid.get("cellRegistration") != "pixel":
        _fail("unsupported grid order or registration")
    if eta_meta.get("dtype") != "int16-le" or eta_meta.get("layout") != "time-major,row-major":
        _fail("unsupported eta encoding")
    if bed_meta.get("dtype", "int16-le") != "int16-le":
        _fail("unsupported bed encoding")
    if eta_meta.get("units") != "m" or eta_meta.get("positive") != "up" or bed_meta.get("units") != "m" or bed_meta.get("positive") != "up":
        _fail("expected metre elevations with positive-up sign")
    if times.ndim != 1 or len(times) == 0 or not np.isfinite(times).all() or np.any(np.diff(times) <= 0):
        _fail("invalid time axis")
    count = nx * ny
    try:
        eta_raw = _asset(sim, eta_meta, "eta")
        bed_raw = _asset(sim, bed_meta, "topography")
        expected = len(times) * count * 2
        if len(eta_raw) != expected or eta_meta.get("uncompressedBytes", expected) != expected:
            _fail("eta uncompressed size mismatch")
        if len(bed_raw) != count * 2:
            _fail("topography uncompressed size mismatch")
        raw_eta = np.frombuffer(eta_raw, dtype="<i2").reshape(len(times), ny, nx)
        raw_bed = np.frombuffer(bed_raw, dtype="<i2").reshape(ny, nx)
        eta_scale, bed_scale = float(eta_meta["scaleM"]), float(bed_meta["scaleM"])
        sentinel = int(eta_meta["dryValue"])
    except (KeyError, TypeError, ValueError, OverflowError) as exc:
        _fail(f"invalid payload metadata: {exc}")
    if not np.isfinite(eta_scale) or eta_scale <= 0 or not np.isfinite(bed_scale) or bed_scale <= 0:
        _fail("invalid elevation scale")
    if np.any(np.all(raw_eta == sentinel, axis=(1, 2))):
        _fail("a frame is entirely masked")
    eta = raw_eta.astype(np.float32) * np.float32(eta_scale)
    eta[raw_eta == sentinel] = np.nan
    bed = raw_bed.astype(np.float32) * np.float32(bed_scale)
    lons = west + (np.arange(nx, dtype=np.float64) + 0.5) * ((east - west) / nx)
    lats = north - (np.arange(ny, dtype=np.float64) + 0.5) * ((north - south) / ny)
    return Replay(eta, bed, times, lons, lats)
