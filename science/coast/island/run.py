"""Build the offline solver and run the two grid sizes separately, starting from rest."""
from __future__ import annotations

import argparse
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time

from reference_grid import restore_grid

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    grids = parser.add_mutually_exclusive_group()
    grids.add_argument(
        "--bathy", action="store_true", help="double the nearshore repair length at full resolution"
    )
    grids.add_argument("--low", action="store_true", help="use the half-resolution comparison grid")
    parser.add_argument("--reference", action="store_true", help="use the archived input rasters instead of rebuilding from the source GeoTIFFs")
    parser.add_argument("--threads", type=int, default=6)
    parser.add_argument("--amplitude", type=float, default=8.0)
    args = parser.parse_args()
    if sys.byteorder != "little":
        parser.error("Little-endian machine required")
    w, h = (600, 520) if args.low else (1200, 1040)
    work = ROOT / ".cache" / ("c-swe-low" if args.low else "c-swe-bathy" if args.bathy else "c-swe")
    work.mkdir(parents=True, exist_ok=True)
    if (work / "init.f32").exists():
        parser.error(f"Unexpected initial state in {work}")
    # Each of the 121 frames stores a float32 depth and two int16 velocities.
    if shutil.disk_usage(work).free < (121 * 2 + 10) * w * h * 4:
        parser.error("Insufficient temporary disk space")
    compiler = os.environ.get("CXX") or shutil.which("g++-14") or "g++"
    exe = work / "solver"
    subprocess.run(
        [
            compiler,
            "-O3",
            "-std=c++17",
            "-march=native",
            "-fno-math-errno",
            "-fopenmp",
            HERE / "solver.cpp",
            "-o",
            exe,
        ],
        check=True,
    )
    if args.reference:
        meta = restore_grid(work)
    else:
        from bed import make_bed
        meta = make_bed(w, h, work, 2000.0 if args.bathy else 1000.0)
    print(json.dumps(meta["diagnostics"]), flush=True)
    west, south, east, north = meta["bounds"]
    scale = math.pi * 6371000.0 / 180.0
    dx = (east - west) * scale * math.cos(math.radians((south + north) / 2)) / w
    dy = (north - south) * scale / h
    start = time.perf_counter()
    (work / "solver.json").unlink(missing_ok=True)
    subprocess.run(
        [
            exe,
            str(w),
            str(h),
            str(dx),
            str(dy),
            "2400",
            "20",
            str(args.amplitude),
            str(args.threads),
        ],
        cwd=work,
        check=True,
    )
    print(f"Elapsed {time.perf_counter() - start:.1f} s", flush=True)


if __name__ == "__main__":
    main()
