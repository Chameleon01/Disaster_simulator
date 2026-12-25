"""Pack the inner and outer mega-tsunami SWE grids into replay assets.

Raw depth fields are mapped from disk and visited one frame at a time so the
large two-domain run does not need to fit in RAM.
"""
from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import math
from pathlib import Path
from typing import Any, Iterable

import numpy as np

from pack import DRY, MIN_DEPTH, SEA_SENTINEL, _clean_metadata, _gzip_bytes, _json

INNER_BOUNDS = [115.72, -9.095, 116.82, -8.14]
OUTER_BOUNDS = [112.0, -13.5, 120.0, -6.5]
WIDTH, HEIGHT, FRAMES, STEP = 1200, 1040, 361, 20
OUTER_WIDTH, OUTER_HEIGHT = 960, 840


def _stream_gzip(path: Path, chunks: Iterable[bytes]) -> dict[str, Any]:
    """Write deterministic gzip data incrementally and hash compressed bytes."""
    path.parent.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256()
    with path.open("wb") as raw:
        class HashWriter:
            def write(self, data: bytes) -> int:
                digest.update(data)
                return raw.write(data)

            def flush(self) -> None:
                raw.flush()

        with gzip.GzipFile(filename="", mode="wb", fileobj=HashWriter(), mtime=0, compresslevel=6) as gz:
            for chunk in chunks:
                gz.write(chunk)
    return {"file": path.name, "sha256": digest.hexdigest()}


def _array(path: Path, dtype: str, shape: tuple[int, ...]) -> np.memmap:
    expected = np.dtype(dtype).itemsize * math.prod(shape)
    if not path.is_file() or path.stat().st_size != expected:
        raise ValueError(f"Unexpected size or missing file: {path.name} (expected {expected} bytes)")
    return np.memmap(path, dtype=dtype, mode="r", shape=shape)


def _coarse_eta(frame: np.ndarray, bed: np.ndarray, mask: np.ndarray, factor: int) -> np.ndarray:
    """Wet-only mean sea-surface elevation, centimetres, north-first."""
    height, width = bed.shape
    if frame.shape != bed.shape or mask.shape != bed.shape or height % factor or width % factor:
        raise ValueError("frame, bed, and mask must match and divide cleanly by factor")
    wet = (mask == 0) & (frame > DRY)
    vals = np.where(wet, frame + bed, 0).reshape(height // factor, factor, width // factor, factor)
    n = wet.reshape(height // factor, factor, width // factor, factor).sum(axis=(1, 3))
    total = vals.sum(axis=(1, 3), dtype=np.float64)
    present = n > 0
    coarse = np.full((height // factor, width // factor), SEA_SENTINEL, dtype="<i2")
    cm = np.rint(total[present] / n[present] * 100.0)
    if cm.size and (cm.min() <= SEA_SENTINEL or cm.max() > np.iinfo(np.int16).max):
        raise ValueError("Sea elevation exceeds int16 centimetre range")
    coarse[present] = cm.astype("<i2")
    return coarse


def _beach_ids(bed: np.ndarray, mask: np.ndarray) -> np.ndarray:
    if bed.shape != mask.shape:
        raise ValueError("bed and mask dimensions do not match")
    return np.flatnonzero((mask.reshape(-1) == 0) & (bed.reshape(-1) >= -20.0)).astype("<u4")


def _validate(work: Path) -> tuple[dict[str, Any], dict[str, Any], np.memmap, np.memmap, np.memmap, np.memmap]:
    inner, outer = work / "inner", work / "outer"
    bed_meta, solver_meta = _json(inner / "bed.json"), _json(inner / "solver.json")
    obed_meta, osolver_meta = _json(outer / "bed.json"), _json(outer / "solver.json")
    if (bed_meta.get("width"), bed_meta.get("height"), bed_meta.get("bounds")) != (WIDTH, HEIGHT, INNER_BOUNDS):
        raise ValueError("Unexpected inner grid; expected the production Lombok window")
    if (solver_meta.get("width"), solver_meta.get("height"), solver_meta.get("stepS"), solver_meta.get("durationS")) != (WIDTH, HEIGHT, STEP, 7200):
        raise ValueError("Unexpected inner solver dimensions or duration")
    if (obed_meta.get("width"), obed_meta.get("height"), obed_meta.get("bounds")) != (OUTER_WIDTH, OUTER_HEIGHT, OUTER_BOUNDS):
        raise ValueError("Unexpected outer grid")
    if (osolver_meta.get("width"), osolver_meta.get("height"), osolver_meta.get("stepS"), osolver_meta.get("durationS")) != (OUTER_WIDTH, OUTER_HEIGHT, STEP, 7200):
        raise ValueError("Unexpected outer solver dimensions or duration")
    ibed = _array(inner / "bed.f32", "<f4", (HEIGHT, WIDTH))
    imask = _array(inner / "mask.u8", "u1", (HEIGHT, WIDTH))
    iframe = _array(inner / "frame.f32", "<f4", (FRAMES, HEIGHT, WIDTH))
    load_path = inner / "load-threshold.u16"
    iload = _array(load_path, "<u2", (HEIGHT, WIDTH)) if load_path.exists() else None
    if not np.isfinite(ibed).all() or not np.isin(imask, (0, 1, 2)).all():
        raise ValueError("Invalid inner bathymetry or mask")
    if iload is None:
        raise ValueError("Missing inner load-threshold.u16")
    return bed_meta, solver_meta, ibed, imask, iframe, iload


def _pack_inner(work: Path, out: Path) -> tuple[dict[str, Any], dict[str, Any]]:
    bed_meta, solver_meta, bed, mask, frames, load = _validate(work)
    count, height, width = frames.shape
    dx, dy = float(solver_meta["dxM"]), float(solver_meta["dyM"])
    if not all(math.isfinite(x) and x > 0 for x in (dx, dy)):
        raise ValueError("Inner dxM/dyM must be finite and positive")
    if not np.array_equal(mask == 0, bed < 0):
        raise ValueError("Inner land mask does not match bathymetry")
    if np.any((load != 65535) & ((mask != 1) | (load == 0) | (load > 7200))):
        raise ValueError("Invalid inner load-threshold values")

    sea_path = out / "sea.i16.gz"
    sea_shape = (height // 4, width // 4)
    stats: list[dict[str, float]] = []
    ever_wet = np.zeros((height, width), dtype=bool)
    sea_mask = mask == 0

    def sea_chunks() -> Iterable[bytes]:
        for t in range(count):
            frame = frames[t]
            if not np.isfinite(frame).all() or np.any(frame < 0):
                raise ValueError(f"Invalid depth values in inner frame {t}")
            coarse = _coarse_eta(frame, bed, mask, 4)
            yield coarse.tobytes()
            wet_land = (mask == 1) & (frame >= MIN_DEPTH)
            ever_wet[:] |= wet_land
            stats.append({
                "wetAreaKm2": round(float(wet_land.sum()) * dx * dy / 1_000_000.0, 6),
                "maxDepthM": round(float(frame[wet_land].max()) if wet_land.any() else 0.0, 4),
            })

    sea_file = _stream_gzip(sea_path, sea_chunks())
    indices = np.flatnonzero((mask == 1) & ever_wet).astype("<u4")
    _gzip_bytes(out / "indices.u32.gz", indices.tobytes())

    def depth_chunks() -> Iterable[bytes]:
        for t in range(count):
            frame = frames[t].reshape(-1)[indices]
            cm = np.rint(frame.astype(np.float64) * 100.0)
            if cm.size and cm.max() > np.iinfo(np.uint16).max:
                raise ValueError("Inner land depth exceeds uint16 centimetre range")
            yield np.where(frame >= MIN_DEPTH, cm, 0).astype("<u2").tobytes()

    depth_file = _stream_gzip(out / "depth.u16.gz", depth_chunks())
    mask_file = _gzip_bytes(out / "mask.u8.gz", np.asarray(mask, dtype="u1").tobytes())
    load_file = _gzip_bytes(out / "load-threshold.u16.gz", np.asarray(load, dtype="<u2").tobytes())
    files = {"sea": sea_file, "mask": mask_file, "indices": {"file": "indices.u32.gz", "sha256": hashlib.sha256((out / "indices.u32.gz").read_bytes()).hexdigest()}, "depth": depth_file, "load": load_file}

    # Shore support: all ocean cells whose bed lies in the first 20 m.
    beach_ids = _beach_ids(bed, mask)
    def beach_chunks() -> Iterable[bytes]:
        for t in range(count):
            values = frames[t].reshape(-1)[beach_ids]
            cm = np.rint(values.astype(np.float64) * 100.0)
            if cm.size and cm.max() > np.iinfo(np.uint16).max:
                raise ValueError("Beach depth exceeds uint16 centimetre range")
            yield np.where(values >= MIN_DEPTH, cm, 0).astype("<u2").tobytes()
    beach_ids_file = _gzip_bytes(out / "beach.u32.gz", beach_ids.tobytes())
    beach_depth_file = _stream_gzip(out / "beach-depth.u16.gz", beach_chunks())
    files["beachIds"], files["beachDepth"] = beach_ids_file, beach_depth_file

    inner_source_path = work / "inner" / "source.json"
    source = _json(inner_source_path if inner_source_path.exists() else work / "outer" / "source.json")
    manifest = {
        "schemaVersion": 1, "width": width, "height": height, "bounds": INNER_BOUNDS,
        "stepS": STEP, "frames": count, "landCount": int(indices.size), "stats": stats,
        "files": files, "beachCount": int(beach_ids.size),
        "scenario": {
            "name": "Lombok · Mw 9.3 parametric Okada mega-tsunami",
            "hypothetical": True, "initialLevelM": 0,
            "method": "Nonlinear 2-D shallow-water finite-volume propagation initialized from the Okada vertical displacement field.",
            "source": _clean_metadata(source),
            "description": "Hypothetical educational stress scenario; not a forecast or site-specific hazard estimate.",
        },
        "seaGrid": {"width": width // 4, "height": height // 4, "scaleM": 0.01, "sentinel": SEA_SENTINEL,
                     "aggregation": "mean eta=h+bed over wet sea cells (h>0.001 m) in each 4x4 block"},
        "depthGrid": {"thresholdM": 0.05, "units": "cm", "layout": "frame-major; columns follow indices.u32", "dryValue": 0},
        "indicesGrid": {"dtype": "uint32-le", "layout": "flat row-major pixel ids; Lombok cells (mask=1) ever reaching h>=0.05 m"},
        "loadGrid": {"dtype": "uint16-le", "units": "seconds", "neverReached": 65535, "appliesTo": "mask=1 cells independent of depth indices"},
        "beachGrid": {"idsDtype": "uint32-le", "depthDtype": "uint16-le", "units": "cm", "layout": "beach-depth frame-major; columns follow beach.u32", "cellRule": "all mask=0 cells with bed>=-20 m, ids in flat row-major order", "dryValue": 0},
        "outerGrid": {"width": 320, "height": 280, "bounds": OUTER_BOUNDS, "stepS": STEP, "frames": count, "scaleM": 0.01, "sentinel": SEA_SENTINEL},
        "grid": {"crs": "EPSG:4326", "rowOrder": "north-to-south", "cellRegistration": "pixel", "dxM": dx, "dyM": dy,
                 "bedSource": _clean_metadata(bed_meta), "solver": _clean_metadata(solver_meta)},
        "limits": ["Sea elevation is averaged over wet sea cells; sentinel means no wet sea cell.", "Inner depth and threshold outputs depend on the supplied bathymetry and shallow-water model.", "The threshold field is an illustrative first-threshold proxy, not a structural damage prediction."],
    }
    return manifest, {"beachIds": beach_ids}


def _pack_outer(work: Path, out: Path) -> dict[str, Any]:
    base = work / "outer"
    solver = _json(base / "solver.json")
    source_meta = _json(base / "source.json")
    # The regional bed is generated directly from ETOPO 15 arc-seconds and
    # averaged to the 30-arc-second outer solver grid; no separate bed.json is emitted.
    bed_meta_path = base / "bed.json"
    bed_meta = _json(bed_meta_path) if bed_meta_path.exists() else {
        "crs": "EPSG:4326", "bounds": OUTER_BOUNDS, "width": OUTER_WIDTH, "height": OUTER_HEIGHT,
        "source": _clean_metadata(source_meta),
    }
    bed_meta["resolution"] = "ETOPO 2022 15 arc-seconds averaged to the 30 arc-second solver grid"
    bed = _array(base / "bed.f32", "<f4", (OUTER_HEIGHT, OUTER_WIDTH))
    mask = _array(base / "mask.u8", "u1", (OUTER_HEIGHT, OUTER_WIDTH))
    frames = _array(base / "frame.f32", "<f4", (FRAMES, OUTER_HEIGHT, OUTER_WIDTH))
    if not np.isfinite(bed).all() or not np.isin(mask, (0, 1, 2)).all():
        raise ValueError("Invalid outer bathymetry or mask")
    def chunks() -> Iterable[bytes]:
        for t in range(FRAMES):
            frame = frames[t]
            if not np.isfinite(frame).all() or np.any(frame < 0):
                raise ValueError(f"Invalid outer frame {t}")
            coarse = _coarse_eta(frame, bed, mask, 3)
            yield coarse.tobytes()
    result = _stream_gzip(out / "outer.i16.gz", chunks())
    return {"file": result["file"], "sha256": result["sha256"], "bedSource": _clean_metadata(bed_meta), "solver": _clean_metadata(solver)}


def _marine_velocity(frame: np.ndarray, mask: np.ndarray, uv: np.ndarray) -> np.ndarray:
    """Mean east/south velocity of wet marine cells per displayed 4 x 4 block."""
    rows, cols = frame.shape
    shape = (rows // 4, 4, cols // 4, 4)
    wet = (mask == 0) & (frame > DRY)
    count = np.maximum(1, wet.reshape(shape).sum((1, 3), dtype=np.int32))
    out = np.empty((rows // 4, cols // 4, 2), dtype="i1")
    for k in range(2):
        component = np.where(wet, uv[:, :, k], 0).reshape(shape).sum((1, 3), dtype=np.int32)
        scaled = np.rint(component / (125 * count))
        if np.any(np.abs(scaled) > 127):
            raise ValueError("Mean marine velocity exceeds signed byte range")
        out[:, :, k] = scaled
    return out


def _pack_marine(work: Path, out: Path, manifest: dict[str, Any]) -> None:
    inner = work / "inner"
    mask = _array(inner / "mask.u8", "u1", (HEIGHT, WIDTH))
    bed = _array(inner / "bed.f32", "<f4", (HEIGHT, WIDTH))
    frames = _array(inner / "frame.f32", "<f4", (FRAMES, HEIGHT, WIDTH))
    uv = _array(inner / "uv.i16", "<i2", (FRAMES, HEIGHT, WIDTH, 2))
    ids = _beach_ids(bed, mask)
    shelf = np.rint(-bed.reshape(-1)[ids] * 100.).astype("<u2")
    files = manifest["files"]
    files["beachBed"] = _gzip_bytes(out / "beach-bed.u16.gz", shelf.tobytes())
    files["seaFlow"] = _stream_gzip(out / "sea-flow.i8.gz", (
        _marine_velocity(frames[t], mask, uv[t]).tobytes() for t in range(FRAMES)
    ))
    manifest["beachGrid"]["bed"] = "positive depth below datum, uint16-le cm, static, same ids"
    manifest["seaGrid"]["velocity"] = "wet marine mean, int8 east/south pairs, 0.125 m/s, same frame order, zero for missing cells"


def pack(work: Path = Path(".cache/c-mega"), out: Path = Path("public/coast/mega")) -> dict[str, Any]:
    out = Path(out)
    manifest, _ = _pack_inner(Path(work), out)
    outer = _pack_outer(Path(work), out)
    _pack_marine(Path(work), out, manifest)
    from surface import pack_surface
    pack_surface(Path(work) / "inner", out, manifest)
    manifest["outer"] = {"file": outer["file"], "sha256": outer["sha256"]}
    manifest["files"]["outer"] = {"file": outer["file"], "sha256": outer["sha256"]}
    manifest["grid"]["outerBedSource"] = outer["bedSource"]
    manifest["grid"]["outerSolver"] = outer["solver"]
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work", type=Path, default=Path(".cache/c-mega"))
    parser.add_argument("--out", type=Path, default=Path("public/coast/mega"))
    args = parser.parse_args()
    manifest = pack(args.work, args.out)
    print(json.dumps({"out": str(args.out), "landCount": manifest["landCount"], "beachCount": manifest["beachCount"], "frames": manifest["frames"]}))


if __name__ == "__main__":
    main()
