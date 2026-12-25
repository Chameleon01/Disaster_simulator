"""Pack completed island SWE arrays into deterministic, compact replay assets."""
from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import math
from pathlib import Path
from typing import Any

import numpy as np

BOUNDS = [115.72, -9.095, 116.82, -8.14]
EXPECTED_WIDTH, EXPECTED_HEIGHT, EXPECTED_FRAMES, EXPECTED_STEP = 1200, 1040, 121, 20
DRY = np.float32(0.001)
MIN_DEPTH = np.float32(0.05)
SEA_SENTINEL = -32768


def _json(path: Path) -> dict[str, Any]:
    try:
        obj = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError(f"Cannot read metadata {path.name}: {exc}") from exc
    if not isinstance(obj, dict):
        raise ValueError(f"{path.name} must contain a JSON object")
    return obj


def _clean_metadata(value: Any) -> Any:
    """Keep useful provenance while dropping host-specific path fields."""
    if isinstance(value, dict):
        return {
            str(k): _clean_metadata(v)
            for k, v in value.items()
            if "path" not in str(k).lower() and "directory" not in str(k).lower()
        }
    if isinstance(value, list):
        return [_clean_metadata(v) for v in value]
    if isinstance(value, str) and (value.startswith("/") or "\\" in value):
        return Path(value).name
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError("Metadata contains a non-finite number")
    return value


def _gzip_bytes(path: Path, data: bytes) -> dict[str, Any]:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("wb") as raw:
        with gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0, compresslevel=6) as gz:
            gz.write(data)
    return {"file": path.name, "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}


def _checked_arrays(
    bed: np.ndarray, mask: np.ndarray, frames: np.ndarray, load: np.ndarray
) -> tuple[int, int, int]:
    if bed.ndim != 2:
        raise ValueError("bed.f32 must be a 2D raster")
    height, width = bed.shape
    if height % 4 or width % 4:
        raise ValueError("Raster dimensions must be divisible by the 4x4 sea downsample")
    if mask.shape != bed.shape or load.shape != bed.shape:
        raise ValueError("bed, mask, and load raster dimensions do not match")
    if frames.ndim != 3 or frames.shape[1:] != bed.shape:
        raise ValueError("frame.f32 dimensions must be frames x height x width")
    if not np.isfinite(bed).all():
        raise ValueError("bed contains NaN or infinity")
    if not np.isin(mask, (0, 1, 2)).all():
        raise ValueError("mask.u8 values must be 0, 1, or 2")
    if load.dtype.kind != "u" or load.dtype.itemsize != 2:
        raise ValueError("load-threshold.u16 must be unsigned 16-bit")
    return width, height, frames.shape[0]


def pack_arrays(
    bed: np.ndarray,
    mask: np.ndarray,
    frames: np.ndarray,
    load: np.ndarray,
    dx_m: float,
    dy_m: float,
) -> tuple[dict[str, np.ndarray], list[dict[str, float]]]:
    """Return output arrays and per-frame Lombok inundation statistics.

    Input and output arrays are north-to-south, row-major. ``frames`` contains
    depth h in metres; land output includes only Lombok (mask == 1).
    """
    width, height, count = _checked_arrays(bed, mask, frames, load)
    if not (math.isfinite(dx_m) and math.isfinite(dy_m) and dx_m > 0 and dy_m > 0):
        raise ValueError("dxM and dyM must be finite positive metres")
    sea_mask = mask == 0
    sea = np.full((count, height // 4, width // 4), SEA_SENTINEL, dtype="<i2")
    for t in range(count):
        if not np.isfinite(frames[t]).all():
            raise ValueError("frame contains NaN or infinity")
        if np.any(frames[t] < 0):
            raise ValueError("Water depth cannot be negative")
        eta = frames[t] + bed
        wet_sea = sea_mask & (frames[t] > DRY)
        # Each coarse pixel averages eta over its wet sea cells only.
        vals = np.where(wet_sea, eta, 0).reshape(height // 4, 4, width // 4, 4)
        n = wet_sea.reshape(height // 4, 4, width // 4, 4).sum(axis=(1, 3))
        total = vals.sum(axis=(1, 3), dtype=np.float64)
        present = n > 0
        cm = np.rint((total[present] / n[present]) * 100.0)
        if cm.size and (cm.min() <= SEA_SENTINEL or cm.max() > np.iinfo(np.int16).max):
            raise ValueError("Sea surface elevation exceeds int16 centimetre range")
        sea[t, present] = cm.astype("<i2")

    lombok = mask == 1
    ever_wet = np.zeros((height, width), dtype=bool)
    stats: list[dict[str, float]] = []
    for t in range(count):
        wet_lombok = lombok & (frames[t] >= MIN_DEPTH)
        ever_wet |= wet_lombok
        area_km2 = float(wet_lombok.sum()) * dx_m * dy_m / 1_000_000.0
        max_depth = float(frames[t][wet_lombok].max()) if wet_lombok.any() else 0.0
        stats.append({"wetAreaKm2": round(area_km2, 6), "maxDepthM": round(max_depth, 4)})
    indices = np.flatnonzero(lombok & ever_wet).astype("<u4")
    depth = np.zeros((count, indices.size), dtype="<u2")
    if indices.size:
        for t, frame in enumerate(frames):
            values = frame.reshape(-1)[indices]
            raw_cm = np.rint(values.astype(np.float64) * 100.0)
            if raw_cm.max(initial=0) > np.iinfo(np.uint16).max:
                raise ValueError("Land depth exceeds uint16 centimetre range")
            depth[t] = np.where(values >= MIN_DEPTH, raw_cm, 0).astype("<u2")
    packed = {
        "sea": sea,
        "mask": np.asarray(mask, dtype="u1"),
        "indices": indices,
        "depth": depth,
        "load": np.asarray(load, dtype="<u2"),
    }
    return packed, stats


def pack(work: Path, out: Path) -> dict[str, Any]:
    work, out = Path(work), Path(out)
    bed_meta = _json(work / "bed.json")
    solver_meta = _json(work / "solver.json")
    width, height = bed_meta["width"], bed_meta["height"]
    step_s = solver_meta["stepS"]
    frames_n = solver_meta["durationS"] // step_s + 1
    if (
        (width, height, frames_n, step_s)
        != (EXPECTED_WIDTH, EXPECTED_HEIGHT, EXPECTED_FRAMES, EXPECTED_STEP)
        or (solver_meta["width"], solver_meta["height"]) != (width, height)
        or solver_meta["durationS"] != 2400
        or solver_meta["amplitudeM"] != 8
        or solver_meta["loadThresholdNPerM"] != 25000
        or solver_meta["landWetThresholdM"] != 0.05
        or bed_meta["bounds"] != BOUNDS
        or bed_meta["diagnostics"]["ramp_m"] != 1000
    ):
        raise ValueError("Unexpected production grid, timing, forcing or threshold")

    def array(file, dtype, shape):
        path = work / file
        if path.stat().st_size != np.dtype(dtype).itemsize * math.prod(shape):
            raise ValueError(f"Unexpected size for {file}")
        return np.memmap(path, dtype=dtype, mode="r", shape=shape)

    bed = array("bed.f32", "<f4", (height, width))
    mask = array("mask.u8", "u1", (height, width))
    frames = array("frame.f32", "<f4", (frames_n, height, width))
    load = array("load-threshold.u16", "<u2", (height, width))
    if not np.array_equal(mask == 0, bed < 0) or not np.array_equal(frames[0], np.maximum(0, -bed)):
        raise ValueError("Inconsistent land mask, bathymetry or initial state")
    if np.any((load != 65535) & ((mask != 1) | (load == 0) | (load > 2400))):
        raise ValueError("Invalid load cell or time")
    dx_m, dy_m = float(solver_meta["dxM"]), float(solver_meta["dyM"])
    packed, stats = pack_arrays(bed, mask, frames, load, dx_m, dy_m)
    indices = packed["indices"]
    names = {
        "sea": "sea.i16.gz",
        "mask": "mask.u8.gz",
        "indices": "indices.u32.gz",
        "depth": "depth.u16.gz",
        "load": "load-threshold.u16.gz",
    }
    files = {key: _gzip_bytes(out / name, packed[key].tobytes()) for key, name in names.items()}
    manifest = {
        "schemaVersion": 1,
        "width": width,
        "height": height,
        "bounds": BOUNDS,
        "stepS": step_s,
        "frames": frames_n,
        "landCount": int(indices.size),
        "stats": stats,
        "files": files,
        "scenario": {
            "name": "Lombok · four-sided ideal long waves",
            "hypothetical": True,
            "initialLevelM": 0,
            "referenceAmplitudeM": 8,
            "boundaryScaleAndDelayS": {
                "south": [1.0, 0],
                "west": [0.82, 80],
                "east": [0.9, 40],
                "north": [0.75, 140],
            },
            "method": "Nonlinear 2-D shallow water, first-order finite volumes, hydrostatic reconstruction and local Lax-Friedrichs flux.",
            "description": "Independent educational experiment. No earthquake, urban scenario or structural failure calibration.",
        },
        "seaGrid": {
            "width": width // 4,
            "height": height // 4,
            "scaleM": 0.01,
            "sentinel": SEA_SENTINEL,
            "aggregation": "mean eta=h+bed over wet sea cells (h>0.001 m) in each 4x4 block",
        },
        "depthGrid": {
            "thresholdM": 0.05,
            "units": "cm",
            "layout": "frame-major; columns follow indices.u32",
            "dryValue": 0,
        },
        "indicesGrid": {
            "dtype": "uint32-le",
            "layout": "flat row-major pixel ids; Lombok cells (mask=1) ever reaching h>=0.05 m",
        },
        "loadGrid": {
            "dtype": "uint16-le",
            "units": "seconds",
            "neverReached": 65535,
            "appliesTo": "mask=1 cells independent of depth indices",
            "rule": "ceil of first internal step with h >= 0.05 m and 0.5 * 1025 * 1.8 * h * (u^2+v^2) >= 25000 N/m",
        },
        "grid": {
            "crs": "EPSG:4326",
            "rowOrder": "north-to-south",
            "cellRegistration": "pixel",
            "dxM": dx_m,
            "dyM": dy_m,
            "bedSource": _clean_metadata(bed_meta),
            "solver": _clean_metadata(solver_meta),
        },
        "limits": [
            "Sea elevation is averaged only over wet sea cells in each 4x4 block; sentinel means no wet cells.",
            "Land depth and load thresholds are provided only for Lombok mask=1.",
            "The load-threshold raster is an illustrative first-threshold proxy, not a structural damage prediction.",
        ],
    }
    out.mkdir(parents=True, exist_ok=True)
    from surface import pack_surface
    pack_surface(work, out, manifest)
    from wide_currents import pack_currents
    pack_currents(work, out, manifest)
    (out / "manifest.json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work", type=Path, default=Path(".cache/c-swe"))
    parser.add_argument("--out", type=Path, default=Path("public/coast/island"))
    args = parser.parse_args()
    manifest = pack(args.work, args.out)
    print(
        json.dumps(
            {"out": str(args.out), "landCount": manifest["landCount"], "frames": manifest["frames"]}
        )
    )


if __name__ == "__main__":
    main()
