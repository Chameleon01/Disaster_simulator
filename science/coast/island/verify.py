"""Validate the three SWE runs, independent of the browser and replay packing."""
from __future__ import annotations

import gzip
import hashlib
import json
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "public/coast/island"
THRESHOLD = np.float32(0.05)


def check(condition, message):
    if not condition:
        raise ValueError(message)


def load_json(path):
    return json.loads(path.read_text())


def run(folder, replay=None):
    work = ROOT / ".cache" / folder
    bed_meta = load_json(work / "bed.json")
    solver = load_json(work / "solver.json")
    w, h = solver["width"], solver["height"]
    size = w * h
    n = 1 + solver["durationS"] // solver["stepS"]
    check(
        n == 121 and solver["stepS"] == 20 and solver["amplitudeM"] == 8, "wrong forcing or period"
    )
    check(
        solver["maxCfl"] < 1 and solver["maxRelativeVolumeResidual"] < 1e-9,
        "unstable, or mass imbalance",
    )
    check((bed_meta["width"], bed_meta["height"]) == (w, h), "grid mismatch")
    check(bed_meta["diagnostics"]["dsm_missing_main_cells"] == 0, "DSM gap on Lombok")
    west, south, east, north = bed_meta["bounds"]
    check(bed_meta["bounds"] == [115.72, -9.095, 116.82, -8.14], "spatial registration")

    def raw(file, dtype):
        return np.fromfile(work / file, dtype).reshape(size)

    z = raw("bed.f32", "<f4")
    land = raw("mask.u8", "u1")
    main = land == 1
    check(np.isfinite(z).all() and np.array_equal(z < 0, land == 0), "bed sign")
    check(np.isin(land, [0, 1, 2]).all(), "land codes")
    check((work / "frame.f32").stat().st_size == 4 * size * n, "truncated or extra frames")
    fields = np.memmap(work / "frame.f32", mode="r", dtype="<f4", shape=(n, size))
    check(np.array_equal(fields[0], np.maximum(0, -z)), "initial state")
    peak = raw("peak.f32", "<f4")
    force = raw("load-max.f32", "<f4")
    when = raw("load-threshold.u16", "<u2")
    hit = when != 65535
    covered = peak >= THRESHOLD
    check(np.isfinite(peak).all() and np.isfinite(force).all(), "invalid maxima")
    check((~hit | covered).all() and (~covered | main).all(), "load footprint")
    check((when[hit] > 0).all() and (when[hit] <= solver["durationS"]).all(), "load time range")
    # Peak force is float32, the comparison during integration uses doubles.
    check(np.all(force[hit] >= 25000) and np.all(force[~hit] <= 25000), "load threshold")
    y, x = np.divmod(np.flatnonzero(main), w)
    lat = north - (y + 0.5) * (north - south) / h
    lon = west + (x + 0.5) * (east - west) / w
    # Geographic sectors meet on two diagonals through the reference point.
    X = (lon - 116.30) * np.cos(np.radians(-8.55))
    Y = lat + 8.55
    quadrants = np.where(np.abs(X) > np.abs(Y), np.where(X >= 0, 1, 3), np.where(Y >= 0, 0, 2))
    cell = solver["dxM"] * solver["dyM"] / 1e6
    area = np.zeros((n, 4))
    depths = np.zeros(n)
    sampled = np.zeros(size, bool)
    main_ids = np.flatnonzero(main)
    for i, frame in enumerate(fields):
        check(np.isfinite(frame).all() and frame.min() >= 0, f"invalid depth {i}")
        wet = frame[main_ids] >= THRESHOLD
        ids = main_ids[wet]
        sampled[ids] = True
        check(np.all(peak[ids] >= frame[ids]), "under-reported peak")
        area[i] = np.bincount(quadrants[wet], minlength=4) * cell
        depths[i] = float(frame[ids].max(initial=0))
        if replay:
            st = replay["stats"][i]
            check(
                abs(st["wetAreaKm2"] - area[i].sum()) < 1e-6
                and abs(st["maxDepthM"] - depths[i]) < 1e-4,
                f"HUD mismatch {i}",
            )
    if replay:
        check(
            np.array_equal(read_asset(replay, "indices", "<u4"), np.flatnonzero(sampled)),
            "sparse land index",
        )
        check(np.array_equal(read_asset(replay, "load", "<u2"), when), "load asset")
        check(np.array_equal(read_asset(replay, "mask", "u1"), land), "land mask asset")
        packed = read_asset(replay, "depth", "<u2").reshape(n, -1)
        ids = np.flatnonzero(sampled)
        for i, frame in enumerate(fields):
            values = frame[ids]
            check(np.array_equal(packed[i] >= 5, values >= THRESHOLD), "wetting threshold")
            valid = values >= THRESHOLD
            check(
                np.max(np.abs(packed[i, valid] * 0.01 - values[valid]), initial=0) <= 0.0050001,
                "depth quantization",
            )
        sea = read_asset(replay, "sea", "<i2").reshape(n, h // 4, w // 4)
        check(np.isin(sea[0], [-32768, 0]).all(), "initial sea level")
        for i in (24, 43, 80, 120):
            for j, k in [(a, b) for a in range(0, h // 4, 8) for b in range(0, w // 4, 8)]:
                block = 4 * (j * w + k) + np.arange(4)[:, None] * w + np.arange(4)
                wet = (land[block] == 0) & (fields[i, block] > 0.001)
                eta = (fields[i, block] + z[block])[wet]
                if len(eta):
                    check(
                        abs(sea[i, j, k] * 0.01 - eta.mean(dtype=np.float64)) <= 0.0050001,
                        "marine quantization",
                    )
                else:
                    check(sea[i, j, k] == -32768, "no marine support")

    def metrics(active, indices):
        check(
            active[0] == 0 and active.max() > active[-1] and np.any(active > 0),
            "no advance/retreat",
        )
        ids = indices[covered[indices]]
        failures = indices[hit[indices]]
        return {
            "firstWetSampleS": int(np.flatnonzero(active)[0]) * 20,
            "maxSimultaneousSampleKm2": round(float(active.max()), 4),
            "maxAreaSampleS": int(active.argmax()) * 20,
            "finalWetKm2": round(float(active[-1]), 4),
            "everWetKm2": round(float(len(ids) * cell), 4),
            "maxLandDepthM": round(float(peak[ids].max()), 4),
            "maxWettedBedM": round(float(z[ids].max()), 4),
            "loadCells": len(failures),
            "loadAreaKm2": round(float(len(failures) * cell), 4),
            "firstLoadS": int(when[failures].min()) if failures.size else None,
        }

    return {
        "width": w,
        "height": h,
        "dxM": solver["dxM"],
        "dyM": solver["dyM"],
        "rampM": bed_meta["diagnostics"]["ramp_m"],
        "steps": solver["iterations"],
        "maxCfl": solver["maxCfl"],
        "maxRelativeVolumeResidual": solver["maxRelativeVolumeResidual"],
        "landKm2": round(float(main.sum() * cell), 4),
        "sampledWetCells": int(sampled.sum()),
        "everWetCells": int(covered.sum()),
        "peakSampleDepthM": round(float(depths.max()), 4),
        "peakDepthSampleS": int(depths.argmax()) * 20,
        "island": metrics(area.sum(axis=1), main_ids),
        "sectors": {
            name: metrics(area[:, i], main_ids[quadrants == i]) for i, name in enumerate("NESW")
        },
    }


def read_asset(meta, key, dtype):
    ref = meta["files"][key]
    data = (OUT / ref["file"]).read_bytes()
    check(hashlib.sha256(data).hexdigest() == ref["sha256"], f"bad hash {key}")
    return np.frombuffer(gzip.decompress(data), dtype)


def main():
    replay = load_json(OUT / "manifest.json")
    results = {
        "nominal": run("c-swe", replay),
        "coarse": run("c-swe-low"),
        "shelf": run("c-swe-bathy"),
    }
    comparisons = {}
    for case in ("coarse", "shelf"):
        a = results["nominal"]["island"]
        b = results[case]["island"]
        comparisons[case] = {
            k: round(100 * (b[k] / a[k] - 1), 3)
            for k in (
                "maxSimultaneousSampleKm2",
                "everWetKm2",
                "maxLandDepthM",
                "maxWettedBedM",
                "loadAreaKm2",
            )
        }
    document = {
        "schemaVersion": 1,
        "event": "Synthetic four-sided forcing, 8 m reference. Educational sensitivity test.",
        "landWetThresholdM": 0.05,
        "stepS": 20,
        "definitions": [
            "Main island only. Wet area uses full cell area at h >= 0.05 m.",
            "First arrival and simultaneous area are sampled at 20 s intervals. Other maxima, footprint and loads use all internal steps unless labelled sample.",
            "maxWettedBedM is the maximum initially terrestrial DSM elevation wetted, distinct from water depth.",
            "Sectors are nearest cardinal directions from 116.30 E, 8.55 S in the local tangent plane.",
            "Load is an illustrative drag threshold at 25 kN/m. No building fragility calibration.",
            "Differences are 100 times (alternative / nominal minus 1). They are not uncertainty bounds.",
        ],
        "results": results,
        "changesPercent": comparisons,
    }
    (OUT / "validation.json").write_text(json.dumps(document, indent=2, allow_nan=False) + "\n")
    print(json.dumps(results["nominal"], indent=2), comparisons)


if __name__ == "__main__":
    main()
