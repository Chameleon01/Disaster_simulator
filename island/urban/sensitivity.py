"""Run urban SWE spacing and land-elevation checks using a read-only baseline.

Run with bay/.venv/bin/python island/urban/sensitivity.py after the nominal
mode 1 runs. At 20 m the generator resamples the original inputs in the
same geographic box. At 10 m the land elevation shifts by ±1 m, retaining
the 0.15 m land floor and all marine elevations. All runs use the baseline
forcing for their site.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory

import numpy as np

from inputs import MIN_LAND, ROOT, atomic_write, build_domain, read_json
from simulate import CACHE as BASELINE, EDGES, compile_solver, simulate

SITES = ('kuta', 'ampenan')
VARIANTS = {'spacing20m': 0., 'landLower1m': -1., 'landHigher1m': 1.}
FILES = ('grid.json', 'cover.f32', 'houses.json')
FORCING_KEYS = ('edge', 'amplitude', 'duration', 'seconds', 'mode')
MODE = 1
WET_DEPTH = .05
OUT = ROOT / '.cache/d-sensitivity'
REPORT = Path(__file__).with_name('sensitivity.json')


def sha256(path):
    with path.open('rb') as source:
        return hashlib.file_digest(source, 'sha256').hexdigest()


def snapshot(folder):
    grid = read_json(folder / 'grid.json')
    metrics = read_json(folder / 'metrics.json')
    events = read_json(folder / 'events.json')
    count = grid['nx'] * grid['ny']
    peak = np.fromfile(folder / 'peak.f32', dtype='<f4')
    bed = np.fromfile(folder / 'bed.f32', dtype='<f4')
    if (len(peak) != count or len(bed) != count
            or not np.isfinite(peak).all() or not np.isfinite(bed).all()):
        raise ValueError(f'Invalid grid fields in {folder}')
    if np.any(peak < 0) or np.any(peak[bed < 0] != 0):
        raise ValueError(f'Invalid land depth field in {folder}')

    wet_area = np.count_nonzero(peak >= WET_DEPTH) * grid['dx'] * grid['dy']
    if not np.isclose(wet_area, metrics['wetAreaM2'], rtol=1e-6):
        raise ValueError(f'Wet area does not match the recorded peak field in {folder}')
    max_depth = float(peak.max())
    if not np.isclose(max_depth, metrics['peakDepth'], rtol=1e-6):
        raise ValueError(f'Peak depth does not match the peak field in {folder}')

    ids = {str(row[0]) for row in read_json(folder / 'houses.json')}
    event_ids = {key for key, _ in events['events']}
    if (not event_ids <= ids or len(event_ids) != len(events['events'])
            or len(event_ids) != metrics['exceedances'] or len(ids) != events['total']):
        raise ValueError(f'Event counts or IDs do not match the inventory in {folder}')

    return {
        'grid': grid,
        'forcing': {key: metrics[key] for key in FORCING_KEYS},
        'buildingIds': ids,
        'events': event_ids,
        'metrics': {
            'wetAreaM2': round(wet_area, 3),
            'peakDepthM': round(max_depth, 6),
            'maxWetSpeedMps': round(metrics['maxWetSpeed'], 6),
            'exceedances': len(event_ids),
            'firstEventS': metrics['firstEvent'],
            'truncatedAtS': None if metrics['truncatedAtS'] < 0 else metrics['truncatedAtS'],
        },
    }


def shift_land(source, target, dz):
    target.mkdir(parents=True, exist_ok=True)
    for filename in FILES:
        copyfile(source / filename, target / filename)
    bed = np.fromfile(source / 'bed.f32', dtype='<f4')
    land = bed >= 0
    shifted = bed[land] + dz
    bed[land] = np.maximum(MIN_LAND, shifted)
    bed.tofile(target / 'bed.f32')
    return {
        'landCells': int(np.count_nonzero(land)),
        'landCellsClampedAtFloor': int(np.count_nonzero(shifted < MIN_LAND)),
    }


def compare(base, variant):
    if base['buildingIds'] != variant['buildingIds']:
        raise ValueError('Sensitivity run changed the footprint inventory')
    if base['forcing'] != variant['forcing']:
        raise ValueError('Sensitivity run used a different forcing')
    if base['grid']['bounds'] != variant['grid']['bounds'] or base['grid']['crs'] != variant['grid']['crs']:
        raise ValueError('Sensitivity run changed the geographic extent or CRS')
    metrics = variant['metrics']
    deltas = {}
    for key in ('wetAreaM2', 'peakDepthM', 'maxWetSpeedMps', 'exceedances'):
        previous = base['metrics'][key]
        delta = metrics[key] - previous
        deltas[key] = {
            'absolute': round(delta, 6),
            'percent': round(100 * delta / previous, 4) if previous else None,
        }

    return {
        'grid': variant['grid'],
        'metrics': metrics,
        'changeFromBaseline': deltas,
        'exceedanceIds': {
            'shared': len(variant['events'] & base['events']),
            'added': len(variant['events'] - base['events']),
            'removed': len(base['events'] - variant['events']),
        },
    }


def run_case(site, case, base, baseline, work, solver):
    folder = work / case / site
    dz = VARIANTS[case]
    if dz == 0:
        build_domain(site, 20., folder.parent)
        shift = {}
    else:
        shift = shift_land(baseline / site, folder, dz)

    forcing = base['forcing']
    simulate(folder, solver, mode=MODE, amplitude=forcing['amplitude'], duration=forcing['duration'])
    data = compare(base, snapshot(folder))
    (folder / 'frames.rgba').unlink()
    return {'targetLandShiftM': dz, **shift, **data}


def report(baseline, out, target):
    if out.is_relative_to(baseline) or target.is_relative_to(baseline):
        raise ValueError('The sensitivity workspace must be outside the read-only baseline')
    baselines = {site: snapshot(baseline / site) for site in SITES}
    for site, base in baselines.items():
        if (base['forcing']['mode'] != MODE or base['forcing']['edge'] != EDGES[site]
                or any(abs(base['grid'][key] - 10) >= .1 for key in ('dx', 'dy'))):
            raise ValueError(f'Expected the nominal 10 m mode 1 baseline for {site}')

    out.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix='run-', dir=out) as directory:
        work = Path(directory)
        solver = work / 'swe'
        compile_solver(solver)
        solver_source_hash = sha256(Path(__file__).with_name('swe.cpp'))
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = {(site, case): pool.submit(run_case, site, case, base, baseline, work, solver)
                       for site, base in baselines.items() for case in VARIANTS}
            sites = {
                site: {
                    'forcing': base['forcing'],
                    'buildings': len(base['buildingIds']),
                    'baseline': {
                        'grid': base['grid'],
                        'metrics': base['metrics'],
                        'summarySha256': sha256(baseline / site / 'metrics.json'),
                    },
                    'variants': {case: futures[site, case].result() for case in VARIANTS},
                }
                for site, base in baselines.items()
            }

    data = {
        'version': 1,
        'solverSourceSha256': solver_source_hash,
        'wetDepthThresholdM': WET_DEPTH,
        'sites': sites,
        'limits': [
            'Forzante ipotetica applicata al bordo locale. I risultati descrivono questo esperimento.',
            'La griglia da 20 m ricampiona terreno, costa, batimetria e frazione costruita. La prova misura il loro effetto combinato con la diversa discretizzazione del solutore.',
            'Le perturbazioni terrestri uniformi conservano costa e fondali, con una quota minima terrestre di 0,15 m. La variazione in quelle celle può essere minore di 1 m in valore assoluto.',
            'L’area conta le celle terrestri che hanno raggiunto almeno 5 cm in qualunque istante. Il raggiungimento dei bordi terrestri tronca l’estensione calcolabile.',
            'Un evento è il superamento della soglia di carico della cella contenente il centroide dell’impronta. Una cella può contribuire più di un evento. La soglia è illustrativa e la griglia influenza quali impronte condividono la stessa cella.',
        ],
    }
    target.parent.mkdir(parents=True, exist_ok=True)
    atomic_write(target, (json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + '\n').encode())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--baseline', type=Path, default=BASELINE)
    parser.add_argument('--cache', type=Path, default=OUT)
    parser.add_argument('--out', type=Path, default=REPORT)
    args = parser.parse_args()
    report(args.baseline.resolve(), args.cache.resolve(), args.out.resolve())


if __name__ == '__main__':
    main()
