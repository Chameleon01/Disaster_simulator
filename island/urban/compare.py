"""Compare urban drag and feedback for the saved Kuta and Ampenan mode 1 runs.

Run from the project root with `bay/.venv/bin/python island/urban/compare.py`.
Use `--reuse-variants` to analyze existing mode 0 and 2 outputs. The official
mode 1 outputs must already exist in .cache/d-urban. Variants are written
only to .cache/d-proof-comparison.
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import json
from pathlib import Path
from shutil import copy2

import numpy as np

from simulate import CACHE, ROOT, compile_solver, simulate


SITES = ("kuta", "ampenan")
WORK = ROOT / ".cache/d-proof-comparison"
OUTPUT = Path(__file__).with_name("comparison.json")
FRAME_SECONDS = 4
INPUTS = ("grid.json", "houses.json", "bed.f32", "cover.f32")


def read_json(path):
    return json.loads(path.read_text())


def read_field(folder, name, shape):
    return np.fromfile(folder / f"{name}.f32", dtype="<f4").reshape(shape)


def variant(mode, site):
    return WORK / f"mode-{mode}" / site


def run_variants():
    solver = CACHE / "swe"
    if not solver.is_file():
        solver = WORK / "swe"
        compile_solver(solver)
    with ThreadPoolExecutor(max_workers=2) as pool:
        jobs = []
        for mode in (0, 2):
            for site in SITES:
                official = CACHE / site
                folder = variant(mode, site)
                folder.mkdir(parents=True, exist_ok=True)
                for name in INPUTS:
                    copy2(official / name, folder / name)
                settings = read_json(official / "metrics.json")
                jobs.append(pool.submit(simulate, folder, solver, mode,
                                        settings["amplitude"], settings["duration"]))
        for job in jobs:
            job.result()


@dataclass(frozen=True)
class Replay:
    metrics: dict
    onset: np.ndarray
    peak: np.ndarray
    frames: np.ndarray

    @classmethod
    def load(cls, folder, grid):
        metrics = read_json(folder / "metrics.json")
        shape = (grid["ny"], grid["nx"])
        onset = read_field(folder, "onset", shape)
        peak = read_field(folder, "peak", shape)
        frame_shape = (metrics["seconds"] // FRAME_SECONDS + 1, *shape, 4)
        frame_path = folder / "frames.rgba"
        if frame_path.stat().st_size != np.prod(frame_shape):
            raise ValueError(f"Unexpected size for {frame_path}")
        frames = np.memmap(frame_path, dtype=np.uint8, mode="r", shape=frame_shape)
        return cls(metrics, onset, peak, frames)


def lee_cells(houses, cover, land, edge):
    """Find uncovered land 1–6 cells downstream of an occupied centroid."""
    ny, nx = land.shape
    centroid = np.zeros_like(land)
    for _, x, y, _, _ in houses:
        col = min(nx - 1, max(0, round(x)))
        row = min(ny - 1, max(0, round(y)))
        centroid[row, col] = True
    aligned = centroid & land & (cover > 0)
    if edge in "WE":
        aligned = aligned.T
    if edge in "NE":
        aligned = aligned[::-1]
    behind = np.zeros_like(aligned)
    for cells in range(1, 7):
        behind[cells:] |= aligned[:-cells]
    if edge in "NE":
        behind = behind[::-1]
    if edge in "WE":
        behind = behind.T
    return behind & land & (cover == 0)


def rounded(value):
    return round(float(value), 3)


def first_crossing(onset, region):
    found = onset[region & (onset >= 0)]
    return float(found.min()) if found.size else None


def run_summary(replay, land, covered):
    summary = {key: replay.metrics[key] for key in (
        "peakDepth", "maxWetSpeed", "wetAreaM2", "maxFrameAreaM2", "truncatedAtS",
        "boundaryM3", "residualM3", "roundoffRepairM3", "maxCfl", "clampedPixels",
        "buildings", "exceedances", "firstEvent",
    )}
    m = replay.metrics
    summary["residualPpm"] = m["residualM3"] * 1e6 / (m["initialM3"] + abs(m["boundaryM3"]))
    summary["firstCellCrossingS"] = first_crossing(replay.onset, land)
    summary["firstCoveredCrossingS"] = first_crossing(replay.onset, covered)
    return {key: rounded(value) if isinstance(value, float) else value
            for key, value in summary.items()}


def compare(left, right, lee, covered):
    dl = (left.peak >= 0.05) & lee
    dr = (right.peak >= 0.05) & lee
    ever_wet = dl | dr
    peak_delta = left.peak[ever_wet] - right.peak[ever_wet]
    earliest_edge = min((m.metrics["truncatedAtS"] for m in (left, right)
                         if m.metrics["truncatedAtS"] >= 0), default=None)
    result = {
        "firstRgbDifferenceS": None,
        "firstLeeRgbDifferenceS": None,
        "firstLeeDepthDifferenceS": None,
        "latestPreTruncationS": None,
        "leeWetEitherCells": int(ever_wet.sum()),
        "leeWetOnlyLeftCells": int((dl & ~dr).sum()),
        "leeWetOnlyRightCells": int((dr & ~dl).sum()),
        "leePeakDepthDeltaM": {
            "mean": rounded(peak_delta.mean()), "min": rounded(peak_delta.min()),
            "max": rounded(peak_delta.max()), "p95Abs": rounded(np.percentile(abs(peak_delta), 95)),
        },
    }
    max_depth = max_speed = pre_depth = pre_speed = 0
    for index, (a, b) in enumerate(zip(left.frames, right.frames)):
        time = index * FRAME_SECONDS
        if result["firstRgbDifferenceS"] is None and not np.array_equal(a, b):
            result["firstRgbDifferenceS"] = time
        a = a[lee, :3].astype(np.int16)
        b = b[lee, :3].astype(np.int16)
        if result["firstLeeRgbDifferenceS"] is None and not np.array_equal(a, b):
            result["firstLeeRgbDifferenceS"] = time
        depth_a, depth_b = a[:, 0], b[:, 0]
        if result["firstLeeDepthDifferenceS"] is None and np.any(depth_a != depth_b):
            result["firstLeeDepthDifferenceS"] = time
        wet = (depth_a > 0) | (depth_b > 0)
        depth = float(np.abs(depth_a - depth_b).max(initial=0)) * 0.1
        speed_a = np.hypot(a[wet, 1] - 128, a[wet, 2] - 128)
        speed_b = np.hypot(b[wet, 1] - 128, b[wet, 2] - 128)
        speed = float(np.abs(speed_a - speed_b).max(initial=0)) * 0.15
        max_depth, max_speed = max(max_depth, depth), max(max_speed, speed)
        if earliest_edge is None or time < earliest_edge:
            result["latestPreTruncationS"] = time
            pre_depth, pre_speed = max(pre_depth, depth), max(pre_speed, speed)

    result.update(leeMaxFrameDepthDifferenceM=rounded(max_depth),
                  leeMaxFrameSpeedDifferenceMps=rounded(max_speed),
                  leeMaxPreTruncationDepthDifferenceM=rounded(pre_depth),
                  leeMaxPreTruncationSpeedDifferenceMps=rounded(pre_speed))
    if (left.metrics["mode"], right.metrics["mode"]) == (1, 0):
        crossing = first_crossing(left.onset, covered)
        difference = result["firstRgbDifferenceS"]
        if difference is not None and (crossing is None or difference < crossing):
            raise ValueError("Mode 1 and mode 0 diverged before a covered cell crossed resistance")
        result["identicalBeforeCoveredCrossing"] = True
    return result


def compare_site(site):
    official = CACHE / site
    grid = read_json(official / "grid.json")
    shape = (grid["ny"], grid["nx"])
    bed = read_field(official, "bed", shape)
    cover = read_field(official, "cover", shape)
    land = bed >= 0
    covered = land & (cover > 0)
    runs = {mode: Replay.load(official if mode == 1 else variant(mode, site), grid)
            for mode in (0, 1, 2)}
    settings = {key: runs[1].metrics[key] for key in ("edge", "amplitude", "duration", "seconds")}
    for mode, run in runs.items():
        if run.metrics["mode"] != mode or any(run.metrics[k] != v for k, v in settings.items()):
            raise ValueError(f"Conflicting simulation settings for {site} mode {mode}")
    lee = lee_cells(read_json(official / "houses.json"), cover, land, settings["edge"])
    return {
        "spacingM": [rounded(grid["dx"]), rounded(grid["dy"])],
        "forcing": {"edge": settings["edge"], "amplitudeM": settings["amplitude"],
                    "durationS": settings["duration"], "runS": settings["seconds"]},
        "leeCells": int(lee.sum()),
        "modes": {mode: run_summary(run, land, covered) for mode, run in runs.items()},
        "differences": {f"{a}Minus{b}": compare(runs[a], runs[b], lee, covered)
                        for a, b in ((1, 0), (1, 2), (0, 2))},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reuse-variants", action="store_true")
    args = parser.parse_args()
    if not args.reuse_variants:
        run_variants()
    report = {
        "mode": {"0": "Fixed urban drag", "1": "Urban drag decreases after a load crossing",
                 "2": "No urban drag"},
        "methods": {
            "leeCells": "Uncovered land 1–6 cells along the forcing direction from a covered building centroid in the same grid row or column.",
            "depth": "Peak-depth differences use unquantized cell maxima across the 480 s run for cells reaching 0.05 m in either mode. Other comparisons use frames every 4 s, with depth encoded to 0.1 m.",
            "speed": "Difference in velocity magnitude using encoded components at 0.15 m/s resolution, restricted to cells with encoded inundation in either frame.",
            "volume": "Signed final volume residual normalized by initial volume plus absolute net boundary flux for residualPpm.",
            "counts": "Exceedances count inventory centroids crossing the hypothetical 25 kN/m resistance, including in the no-drag control.",
            "limits": "Independent ideal pulses on 10 m grids. The forcing axis defines the lee samples throughout the replay. Metrics after a land boundary first wets can depend on domain truncation. The Kuta encoding clips high values. Exceedances express hypothetical loading against a common threshold.",
        },
        "sites": {site: compare_site(site) for site in SITES},
    }
    OUTPUT.write_text(json.dumps(report, indent=2, ensure_ascii=False, allow_nan=False) + "\n")
    print(OUTPUT)


if __name__ == "__main__":
    main()
