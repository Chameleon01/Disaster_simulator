"""Validate the completed nested Mw 9.3 SWE run and its packed replay assets.

Reads the existing solver outputs only; it never runs or modifies the solver.
Large frame arrays are memory mapped and inspected one frame at a time.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[3]
WORK = ROOT / ".cache/c-mega"
OUT = ROOT / "public/coast/mega"
WET = 0.05
DRY = 0.001
LOAD = 25_000.0
DRAG = 0.5 * 1025.0 * 1.8


def read_json(path: Path):
    return json.loads(path.read_text())


def mapped(path: Path, dtype: str, shape: tuple[int, ...]):
    expected = int(np.dtype(dtype).itemsize * np.prod(shape))
    if not path.is_file() or path.stat().st_size != expected:
        raise ValueError(f"Unexpected size for {path}: expected {expected} bytes")
    return np.memmap(path, mode="r", dtype=dtype, shape=shape)


def check(condition: bool, message: str):
    if not condition:
        raise ValueError(message)


def sector_ids(mask: np.ndarray, bounds: list[float]):
    h, w = mask.shape
    west, south, east, north = bounds
    ids = np.flatnonzero(mask.reshape(-1) == 1)
    y, x = np.divmod(ids, w)
    lon = west + (x + 0.5) * (east - west) / w
    lat = north - (y + 0.5) * (north - south) / h
    # Nearest cardinal direction from 116.30 E, 8.55 S in a tangent plane.
    east_m = (lon - 116.30) * np.cos(np.radians(-8.55))
    north_m = lat + 8.55
    sector = np.where(
        np.abs(east_m) > np.abs(north_m),
        np.where(east_m >= 0, 1, 3),
        np.where(north_m >= 0, 0, 2),
    )
    return ids, sector


def main():
    manifest = read_json(OUT / "manifest.json")
    inner, outer = WORK / "inner", WORK / "outer"
    si, so = read_json(inner / "solver.json"), read_json(outer / "solver.json")
    bi, bo = read_json(inner / "bed.json"), read_json(outer / "bed.json")
    source = read_json(inner / "source.json")
    fault = source["fault"]
    request = source["request"]
    check(source["epicenter"] == [request["longitude"], request["latitude"]], "Source epicenter/request mismatch")
    check(
        fault["mode"] == "magnitude"
        and fault["momentMagnitude"] == request["magnitude"] == 9.3
        and fault["lengthKm"] == request["lengthKm"]
        and fault["widthKm"] == request["widthKm"]
        and fault["strikeDeg"] == request["strikeDeg"]
        and fault["dipDeg"] == request["dipDeg"]
        and fault["rakeDeg"] == request["rakeDeg"]
        and fault["topDepthKm"] == request["topDepthKm"],
        "Okada fault metadata differs from requested source",
    )
    expected_moment = fault["rigidityGPa"] * 1e9 * fault["lengthKm"] * 1000 * fault["widthKm"] * 1000 * fault["slipM"]
    check(abs(expected_moment / fault["momentNm"] - 1.0) < 1e-12, "Okada moment/slip/area mismatch")
    w, h = int(si["width"]), int(si["height"])
    frames_n = 1 + int(si["durationS"]) // int(si["stepS"])
    step = int(si["stepS"])
    check(step == 20 and si["durationS"] == 7200 and frames_n == 361, "Unexpected inner run period")
    check((w, h) == (1200, 1040), "Unexpected inner dimensions")
    check(bi["bounds"] == manifest["bounds"], "Inner grid bounds mismatch")
    check(si["maxCfl"] < 1 and si["maxRelativeVolumeResidual"] < 1e-9, "Inner solver stability/budget")
    check(so["maxCfl"] < 1 and so["maxRelativeVolumeResidual"] < 1e-9, "Outer solver stability/budget")

    shape = (h, w)
    bed = mapped(inner / "bed.f32", "<f4", shape)
    mask = mapped(inner / "mask.u8", "u1", shape)
    init = mapped(inner / "init.f32", "<f4", shape)
    frames = mapped(inner / "frame.f32", "<f4", (frames_n, h, w))
    uv = mapped(inner / "uv.i16", "<i2", (frames_n, h, w, 2))
    peak = mapped(inner / "peak.f32", "<f4", shape)
    force = mapped(inner / "load-max.f32", "<f4", shape)
    when = mapped(inner / "load-threshold.u16", "<u2", shape)
    check(np.isfinite(bed).all() and np.isfinite(init).all(), "Non-finite bed/source")
    check(np.isin(mask, (0, 1, 2)).all() and np.array_equal(mask == 0, bed < 0), "Bed/mask mismatch")
    expected = np.where(bed < 0, np.maximum(0.0, -bed + init), 0).astype("<f4")
    check(np.array_equal(frames[0], expected), "Initial depth is not max(0,-z+dz) over ocean")
    check(not uv[0].any(), "Initial velocities are not zero")
    check(np.isfinite(peak).all() and np.isfinite(force).all(), "Non-finite peak arrays")
    check(np.all(force[when != 65535] >= LOAD) and np.all(force[when == 65535] <= LOAD), "Load threshold array inconsistent")

    # Manifest hashes and exact asset sizes; gzip contents are intentionally not expanded.
    hashes = {}
    for key, item in manifest["files"].items():
        path = OUT / item["file"]
        hashes[key] = hashlib.sha256(path.read_bytes()).hexdigest() == item["sha256"]
        check(hashes[key], f"Packed asset hash mismatch: {key}")

    land = mask == 1
    sea = mask == 0
    land_ids, sectors = sector_ids(mask, manifest["bounds"])
    cell_km2 = float(si["dxM"] * si["dyM"] / 1_000_000.0)
    wet_area = np.zeros(frames_n, dtype=np.float64)
    max_depth = np.zeros(frames_n, dtype=np.float32)
    wet_count = np.zeros(frames_n, dtype=np.int64)
    sector_area = np.zeros((frames_n, 4), dtype=np.float64)
    ever = np.zeros(w * h, dtype=bool)
    for t in range(frames_n):
        frame = frames[t]
        check(np.isfinite(frame).all() and frame.min() >= 0, f"Invalid depth frame {t}")
        land_wet = land & (frame >= WET)
        wet_count[t] = int(land_wet.sum())
        wet_area[t] = wet_count[t] * cell_km2
        max_depth[t] = float(frame[land_wet].max(initial=0.0))
        ever |= land_wet.reshape(-1)
        for q in range(4):
            ids = land_ids[sectors == q]
            sector_area[t, q] = np.count_nonzero(frame.reshape(-1)[ids] >= WET) * cell_km2

    # Check load force from the solver's internal-step peak arrays, and report
    # what is independently reproducible from velocity snapshots every 20 s.
    hit = when != 65535
    load_cells = int(hit.sum())
    load_area = load_cells * cell_km2
    sampled_load = []
    for t in range(0, frames_n, 40):
        depth = frames[t]
        vel = uv[t].astype(np.float64) * 0.001  # signed mm/s -> m/s; axes east,south
        f = DRAG * depth * (vel[..., 0] ** 2 + vel[..., 1] ** 2)
        wet = land & (depth >= WET)
        sampled_load.append({
            "time_s": int(t * step),
            "wet_cells_over_25kNpm": int(np.count_nonzero(wet & (f >= LOAD))),
            "max_sampled_force_kNpm": round(float(f[wet].max(initial=0.0) / 1000.0), 3),
            "wet_cells": int(wet.sum()),
        })

    # Coastal drawdown uses wet ocean cells in the inner shelf (bed >= -20 m).
    coast = sea & (bed >= -20.0)
    coast_wet = np.zeros(frames_n, dtype=np.int64)
    eta_min, eta_max = [], []
    for t in range(frames_n):
        cw = coast & (frames[t] > DRY)
        coast_wet[t] = int(cw.sum())
        eta = (frames[t] + bed)[cw]
        eta_min.append(float(eta.min()) if eta.size else None)
        eta_max.append(float(eta.max()) if eta.size else None)

    sectors_out = {}
    for i, name in enumerate("NESW"):
        sectors_out[name] = {
            "peak_wet_km2": round(float(sector_area[:, i].max()), 4),
            "peak_time_s": int(sector_area[:, i].argmax() * step),
            "final_wet_km2": round(float(sector_area[-1, i]), 4),
            "ever_cells": int(np.count_nonzero(peak.reshape(-1)[land_ids[sectors == i]] >= WET)),
            "max_depth_m": round(float(peak.reshape(-1)[land_ids[sectors == i]].max(initial=0.0)), 4),
        }
    peak_cell = int(np.argmax(np.where(land, peak, -np.inf)))
    wet_eta_min = [x for x in eta_min if x is not None]
    wet_eta_max = [x for x in eta_max if x is not None]
    min_eta_idx = min((i for i, x in enumerate(eta_min) if x is not None), key=lambda i: eta_min[i])
    max_eta_idx = max((i for i, x in enumerate(eta_max) if x is not None), key=lambda i: eta_max[i])

    result = {
        "event": "hypothetical Mw 9.3 Okada source / nested 2-D SWE, 7200 s",
        "source": source["fault"],
        "source_checks": {
            "epicenter_matches_request": True,
            "fault_dimensions_angles_and_magnitude_match_request": True,
            "seismic_moment_matches_mu_area_slip": True,
            "inner_marine_dz_range_m": source["marineDisplacementM"],
        },
        "grid": {
            "inner": [w, h], "spacing_m": [si["dxM"], si["dyM"]],
            "outer": [so["width"], so["height"]], "land_cells": int(land.sum()),
            "resolution_limits": "inner ~101 x 102 m; outer ~913 x 927 m",
        },
        "solver_checks": {
            "inner_CFL": si["maxCfl"], "outer_CFL": so["maxCfl"],
            "inner_mass_residual": si["relativeVolumeResidual"],
            "inner_max_mass_residual": si["maxRelativeVolumeResidual"],
            "outer_mass_residual": so["relativeVolumeResidual"],
            "outer_max_mass_residual": so["maxRelativeVolumeResidual"],
            "initial_h_matches_max_0_minus_z_plus_dz_on_ocean_only": True,
            "initial_uv_zero": True,
            "all_inner_frames_finite_nonnegative": True,
            "max_velocity_component_mps": si["maxVelocityComponentMps"],
            "load_force_threshold_internal": True,
            "packed_hashes_match": hashes,
        },
        "island": {
            "threshold_m": WET,
            "peak_area_km2": round(float(wet_area.max()), 4),
            "peak_area_time_s": int(wet_area.argmax() * step),
            "final_area_km2": round(float(wet_area[-1]), 4),
            # peak.f32 and the threshold timestamps track every internal
            # solver step, so this can include a cell absent from snapshots.
            "ever_wet_cells": int(np.count_nonzero(land & (peak >= WET))),
            "max_peak_depth_m": round(float(peak[land].max()), 4),
            "max_peak_depth_cell_bed_m": round(float(bed.reshape(-1)[peak_cell]), 4),
            "sampled_peak_depth_m": round(float(max_depth.max()), 4),
            "sectors": sectors_out,
        },
        "drawdown_retreat": {
            "initial_eta_ocean_range_m": [float(init[sea].min()), float(init[sea].max())],
            "min_eta_at_wet_coast_m": min(wet_eta_min), "min_eta_time_s": int(min_eta_idx * step),
            "max_eta_at_wet_coast_m": max(wet_eta_max), "max_eta_time_s": int(max_eta_idx * step),
            "coast_cells_bed_ge_minus20": int(coast.sum()),
            "coastal_cells_wet_initial": int(coast_wet[0]),
            "coastal_cells_wet_peak": int(coast_wet.max()),
            "coastal_cells_wet_final": int(coast_wet[-1]),
            "land_wet_area_start_peak_final_km2": [round(float(wet_area[0]), 4), round(float(wet_area.max()), 4), round(float(wet_area[-1]), 4)],
            "land_area_dry_after_peak": bool(wet_area[-1] < wet_area.max()),
        },
        "threshold_snapshot_check": {
            "hit_cells": load_cells, "hit_area_km2": round(float(load_area), 4),
            "first_hit_s": int(when[hit].min()) if hit.any() else None,
            "recorded_peak_force_min_hit_kNpm": round(float(force[hit].min() / 1000.0), 3) if hit.any() else None,
            "recorded_peak_force_max_kNpm": round(float(force.max() / 1000.0), 3),
            "internal_step_threshold_checks_pass": bool(np.all(force[hit] >= LOAD) and np.all(force[~hit] <= LOAD)),
            "sampled_frames": sampled_load,
            "definition": "F=0.5*1025*1.8*h*(u_east^2+v_south^2), evaluated at internal steps when mask=1 and h>=0.05 m; uv.i16 is saved only every 20 s, so sampled frame maxima cannot reproduce the historical load-threshold grid.",
        },
        "limitations": [
            "20 s exported frames; internal-step maxima only available in peak/load arrays, no full internal velocity history.",
            "Sea eta metrics are coarse packed 4x4 wet-cell means; reported inner metrics use fine solver grid.",
            "Bathymetry is ~101 m inner and ~913 m outer; no urban-scale hydraulics or structural fragility.",
        ],
    }
    (OUT / "validation.json").write_text(json.dumps(result, indent=2, allow_nan=False) + "\n")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
