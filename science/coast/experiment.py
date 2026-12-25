"""Recreate the offshore H77 gauge runs. No changes to the original replay or solver."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import shutil
import sys

import numpy as np

SCIENCE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCIENCE))
import h77_model as model
from prepare import check_digest

ROOT = SCIENCE.parent
WORK = ROOT / ".cache/c-geoclaw"
OUT = ROOT / "public/coast"
SIM = ROOT / "public/sim"
SOURCES = json.loads((SCIENCE / "data/sources.json").read_text())
# (solver spacing, ETOPO spacing), in arcseconds.
CASES = {"fine": (30, 30), "base": (60, 60), "bathy": (60, 30)}
# Columns and rows of the published H77 grid (zero-based, from NW).
# Locations are fixed geographically BEFORE comparing wave amplitudes.
SITES = [
    # id, name, sector, column, row, featured
    ("gili", "Gili", "N", 126, 79, True),
    ("tanjung", "Tanjung", "N", 129, 78, False),
    ("gondang", "Gondang", "N", 134, 75, False),
    ("bayan", "Bayan", "N", 143, 72, True),
    ("sambelia-n", "Nord-est", "N", 155, 74, False),
    ("sugian", "Sugian", "N", 161, 76, False),
    ("sambelia", "Sambelia", "E", 165, 82, True),
    ("labuhan", "Labuhan Lombok", "E", 162, 89, True),
    ("selong", "Selong", "E", 160, 96, False),
    ("tanjung-luar", "Tanjung Luar", "E", 158, 102, True),
    ("ekas-e", "Sud-est", "E", 155, 107, False),
    ("tanjung-ringgit", "Tanjung Ringgit", "E", 156, 112, False),
    ("ekas", "Ekas", "S", 151, 116, True),
    ("awang-s", "Awang sud", "S", 145, 116, False),
    ("seger", "Seger", "S", 139, 116, False),
    ("kuta", "Kuta", "S", 136, 116, False),
    ("selong-belanak", "Selong Belanak", "S", 130, 117, True),
    ("belongas", "Belongas", "S", 125, 115, False),
    ("mekaki", "Mekaki", "S", 117, 114, True),
    ("bangko", "Bangko-Bangko", "W", 107, 106, False),
    ("sekotong", "Sekotong", "W", 117, 100, True),
    ("ampenan", "Ampenan", "W", 122, 94, True),
    ("senggigi", "Senggigi", "W", 121, 88, False),
    ("malimbu", "Malimbu", "W", 121, 82, False),
]


def position(x, y):
    west, _, _, north = model.DISPLAY_BOUNDS
    return round(west + (x + 0.5) / 60, 12), round(north - (y + 0.5) / 60, 12)


def probes(case):
    # At 30″ the same point lies at the junction of four cells. Also record
    # each contributing cell to rule out a dry fallback during interpolation.
    items = []
    for n, (key, name, _, x, y, _) in enumerate(SITES, 1):
        items.append((n, key, name, *position(x, y)))
        if case == "fine":
            for k, (i, j) in enumerate(((-1, -1), (1, -1), (-1, 1), (1, 1))):
                items.append((100 + 4 * n + k, key, name, *position(x + i / 4, y + j / 4)))
    return items


def relief(spacing):
    filename = f"etopo{spacing}.nc"
    path = model.CACHE / filename
    pin = SOURCES["subsets"][filename]
    check_digest(path, pin["sha256"])
    grid = model.read_relief(path)
    if not np.allclose(grid.bounds, pin["bounds"], atol=1e-9, rtol=0) or round(grid.spacing * 3600) != spacing:
        raise ValueError(f"Wrong grid for {filename}")
    return grid


def initialize_surface(work):
    # Native GeoClaw free-surface initialization limits h to max(eta - bed, 0).
    # The reference uses the additive mode, which gives small negative h at
    # four near-dry cells when reapplied to 30″ ETOPO. Do not modify Clawpack.
    path = work / "qinit.data"
    content, count = re.subn(r"(?m)^1(?=\s+=: qinit_type)", "4", path.read_text())
    if count != 1:
        raise ValueError("Unexpected GeoClaw qinit.data")
    path.write_text(content)


def calculate(case, threads):
    dx, topo = CASES[case]
    work = WORK / case
    work.mkdir(parents=True, exist_ok=True)
    if shutil.disk_usage(work).free < 2 * (1 << 30):
        raise OSError("Need at least 2 GiB free for a temporary solver run")
    grid = relief(dx)
    model.prepare(work, grid, model.DURATION, probe_only=dx == 30, probes=probes(case))
    if dx != topo:
        # GeoClaw integrates the finer bathymetry on the unchanged 60″ grid.
        source = relief(topo)
        model.write_topography(work / "etopo.tt3", source, source.z)
    if case != "base":
        initialize_surface(work)
    print(f"Running {case}, {dx}″ grid and {topo}″ ETOPO, {len(probes(case))} gauges", flush=True)
    model.run(work, threads)
    if dx == 60:
        # Schedule the same 45 s solver outputs as the reference. Only the
        # endpoints are needed here. The published H77 already holds the field.
        for step in range(1, model.DURATION // model.FRAME_STEP):
            for kind in "bqt":
                (work / f"fort.{kind}{step:04}").unlink()
    print(f"Finished {case}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--threads", type=int, default=6)
    parser.add_argument("cases", nargs="*", default=list(CASES))
    args = parser.parse_args()
    if args.threads < 1 or not set(args.cases) <= CASES.keys():
        parser.error("Use positive threads and cases from fine, base, bathy")
    for case in args.cases:
        calculate(case, args.threads)
