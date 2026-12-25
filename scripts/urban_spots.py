#!/usr/bin/env python3
"""Generate camera targets from the public urban replays and building footprints."""

import argparse
from collections import defaultdict
from dataclasses import dataclass
import gzip
from itertools import product
import json
from math import floor
from pathlib import Path
from statistics import mean, median_low

from pyproj import Transformer
from shapely import make_valid, union_all
from shapely.geometry import Polygon


ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / 'public'
SITES = ('kuta', 'ampenan', 'labuhan', 'lembar', 'tanjung')
RADIUS_M = 35
HALF_WINDOW_S = 3
SEPARATION_M = 100
STAGE_GAP_S = 12


@dataclass(frozen=True)
class Collapse:
    x: float
    y: float
    t: float


@dataclass(frozen=True)
class Group:
    x: float
    y: float
    t: float
    count: int
    spread: float


def read_json(path):
    return json.loads(path.read_text())


def polygon_parts(shape):
    if shape.geom_type == 'Polygon' and shape.area > 0:
        yield shape
    elif hasattr(shape, 'geoms'):
        for part in shape.geoms:
            yield from polygon_parts(part)


def kuta_footprints(ids):
    for record in read_json(PUBLIC / 'bay/features.json')['buildings']:
        if record['id'] in ids:
            polygons = [Polygon(outer, holes) for outer, *holes in record['polygons']]
            yield record['id'], polygons[0] if len(polygons) == 1 else union_all(polygons)


def island_footprints(site, grid, ids):
    west, south, east, north = grid['bounds']
    scale_x = grid['nx'] * grid['dx'] / ((east - west) * 1e6)
    scale_y = grid['ny'] * grid['dy'] / ((north - south) * 1e6)
    for path in sorted((PUBLIC / 'island' / site).glob('*.json.gz')):
        with gzip.open(path, 'rt') as stream:
            for way, _, _, _, *xy in json.load(stream)['houses']:
                if str(way) in ids:
                    points = [(x * scale_x, y * scale_y) for x, y in zip(xy[::2], xy[1::2])]
                    yield str(way), Polygon(points)


def collapses(site, grid, times):
    footprints = kuta_footprints(times) if site == 'kuta' else island_footprints(site, grid, times)
    result = []
    missing = set(times)
    for id, shape in footprints:
        missing.remove(id)
        parts = list(polygon_parts(shape if shape.is_valid else make_valid(shape)))
        shape = parts[0] if len(parts) == 1 else union_all(parts)
        if shape.is_empty:
            raise ValueError(f'{site}: missing polygon for building {id}')
        centre = shape.centroid
        result.append(Collapse(centre.x, centre.y, times[id]))
    if missing:
        raise ValueError(f'{site}: missing footprints for {len(missing)} collapse events')
    return result


def candidate_groups(events):
    # One seed per real event. The spatial diameter is at most 70 m, and the
    # first and last event times are at most 6 s apart.
    buckets = defaultdict(list)
    offsets = tuple(product((-1, 0, 1), repeat=3))

    def bucket(event):
        return floor(event.x / RADIUS_M), floor(event.y / RADIUS_M), floor(event.t / HALF_WINDOW_S)

    for event in events:
        buckets[bucket(event)].append(event)
    for seed in events:
        x, y, t = bucket(seed)
        neighbours = [event for dx, dy, dt in offsets for event in buckets.get((x + dx, y + dy, t + dt), ())
                      if abs(event.t - seed.t) <= HALF_WINDOW_S
                      and (event.x - seed.x) ** 2 + (event.y - seed.y) ** 2 <= RADIUS_M ** 2]
        if len(neighbours) < 3:
            continue
        cx, cy = mean(event.x for event in neighbours), mean(event.y for event in neighbours)
        spread = mean((event.x - cx) ** 2 + (event.y - cy) ** 2 for event in neighbours)
        yield Group(cx, cy, median_low(event.t for event in neighbours), len(neighbours), spread)


def select_groups(events):
    times = sorted(event.t for event in events)
    edges = (times[0], times[len(times) // 3], times[2 * len(times) // 3], times[-1])
    candidates = list(candidate_groups(events))
    selected = []
    for start, stop in zip(edges, edges[1:]):
        separate = [group for group in candidates if all(
            (group.x - previous.x) ** 2 + (group.y - previous.y) ** 2 >= SEPARATION_M ** 2
            for previous in selected)]
        if not separate:
            raise ValueError('No remaining geographically distinct collapse group')
        spaced = [group for group in separate if all(abs(group.t - previous.t) >= STAGE_GAP_S
                                                     for previous in selected)]
        band = [group for group in spaced if start <= group.t <= stop]
        selected.append(min(band or spaced or separate, key=lambda group: (-group.count, group.spread, group.t)))
    return sorted(selected, key=lambda group: group.t)


def output_points(site, grid, groups):
    west, south, east, north = grid['bounds']
    if site == 'kuta':
        meta = read_json(PUBLIC / 'bay/manifest.json')
        ox, oy = meta['originUtm']
        geographic = Transformer.from_crs(meta['boundsCrs'], 'EPSG:4326', always_xy=True)
        coords = [geographic.transform(ox + group.x, oy + group.y) for group in groups]
    else:
        width, height = grid['nx'] * grid['dx'], grid['ny'] * grid['dy']
        coords = [(west + (east - west) * group.x / width,
                   south + (north - south) * group.y / height) for group in groups]
    return [{'lon': round(lon, 7), 'lat': round(lat, 7), 't': group.t}
            for (lon, lat), group in zip(coords, groups)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=ROOT / '.cache/a-urban/points.json')
    args = parser.parse_args()
    output = {}
    for site in SITES:
        data = read_json(PUBLIC / 'island/urban' / site / 'manifest.json')
        grid = data['grid']
        events = collapses(site, grid, dict(data['events']))
        groups = select_groups(events)
        output[site] = output_points(site, grid, groups)
        print(f'{site}: ' + ', '.join(f'{group.t:g} s ({group.count} edifici)' for group in groups))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(output, indent=2) + '\n')


if __name__ == '__main__':
    main()
