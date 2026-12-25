"""Run independent large-wave stress tests. Requires the local grids from inputs.py."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import subprocess
import time

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / '.cache/d-urban'
EDGES = {'kuta':'S', 'ampenan':'W', 'labuhan':'E', 'tanjung':'N', 'lembar':'W'}
AMPLITUDE = 12
PULSE = 180


def compile_solver(target):
    target.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(['clang++', '-std=c++17', '-O3', str(Path(__file__).with_name('swe.cpp')),
                    '-o', str(target)], check=True)


def simulate(folder, solver, mode=1, amplitude=AMPLITUDE, duration=PULSE):
    grid = json.loads((folder/'grid.json').read_text())
    houses = json.loads((folder/'houses.json').read_text())
    w, h = grid['nx'], grid['ny']
    # Collapse is an illustrative cell-scale proxy. The continuous urban drag
    # field still covers the footprint fringes between building centroids.
    strength = np.full((h,w), 25000, dtype='<f4')
    indices = [(min(w-1,max(0,round(x))),min(h-1,max(0,round(y)))) for _,x,y,_,_ in houses]
    # The same hypothetical resistance for all cells avoids assigning known
    # construction materials or engineering properties to real buildings.
    strength.tofile(folder/'strength.f32')
    start = time.monotonic()
    subprocess.run([str(solver), str(folder), str(w),str(h),str(grid['dx']),str(grid['dy']),
                    EDGES[grid['id']],str(amplitude),str(duration),str(mode)], check=True)
    onset = np.fromfile(folder/'onset.f32', '<f4').reshape(h,w)
    events = sorted([[str(house[0]),round(float(onset[y,x]),3)] for house,(x,y) in zip(houses,indices)
                     if onset[y,x]>=0], key=lambda e:e[1])
    (folder/'events.json').write_text(json.dumps({'total':len(houses),'events':events},separators=(',',':')))
    metrics = json.loads((folder/'metrics.json').read_text())
    metrics.update(buildings=len(houses),exceedances=len(events),firstEvent=events[0][1] if events else None)
    (folder/'metrics.json').write_text(json.dumps(metrics,indent=2)+'\n')
    print(grid['id'], round(time.monotonic()-start,1), 's', metrics, flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--site', action='append', choices=EDGES)
    parser.add_argument('--input', type=Path, default=CACHE)
    parser.add_argument('--jobs', type=int, default=3)
    parser.add_argument('--mode', type=int, default=1, choices=[0,1,2])
    parser.add_argument('--amplitude', type=float, default=AMPLITUDE)
    args = parser.parse_args()
    executable = args.input/'swe'
    compile_solver(executable)
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        runs = [pool.submit(simulate, args.input/name, executable, args.mode, args.amplitude)
                for name in args.site or EDGES]
        for job in runs:
            job.result()
