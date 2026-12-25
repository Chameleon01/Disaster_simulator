#!/usr/bin/env python3
"""Find clear eye-level views along mapped roads in the five urban replays.

Times estimate threshold crossings in the local published cell, linearly
interpolated between four-second samples of decimetre-quantized depth.
"""

import argparse
from dataclasses import dataclass
import gzip
import json
from math import floor, hypot
from pathlib import Path

import numpy as np
from pyproj import Geod, Transformer
from scipy.ndimage import distance_transform_edt
from shapely import STRtree, make_valid, union_all
from shapely.geometry import LineString, Point, Polygon


ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / 'public'
SITES = ('kuta', 'ampenan', 'labuhan', 'lembar', 'tanjung')
EYE_M = 1.7
CLEARANCE_M = 2
MIN_SEPARATION_M = 110
GEOD = Geod(ellps='WGS84')
KUTA_WIDTHS = {'trunk': 11, 'trunk_link': 6, 'primary': 11, 'primary_link': 5.7,
               'secondary': 9, 'tertiary': 8, 'residential': 5.7, 'unclassified': 5.6,
               'service': 3.8, 'living_street': 4.2, 'track': 3.5}
# Preferred camera placement on the road segment with detailed shopfront models.
KUTA_SHOPFRONT = (-285.162, 664.169, 161.51)


def read_json(path):
    return json.loads(path.read_text())


def geometry(site, grid):
    if site == 'kuta':
        data = read_json(PUBLIC / 'bay/features.json')
        roads = [(KUTA_WIDTHS[road['type']], LineString(road['line'])) for road in data['roads']
                 if road['type'] in KUTA_WIDTHS and len(road['line']) >= 2]
        buildings = []
        for house in data['buildings']:
            parts = [Polygon(outer, holes) for outer, *holes in house['polygons']]
            parts = [part if part.is_valid else make_valid(part) for part in parts]
            buildings.append(parts[0] if len(parts) == 1 else union_all(parts))
        return roads, buildings

    west, south, east, north = grid['bounds']
    scale_x = grid['nx'] * grid['dx'] / ((east - west) * 1e6)
    scale_y = grid['ny'] * grid['dy'] / ((north - south) * 1e6)

    def points(xy):
        return [(x * scale_x, y * scale_y) for x, y in zip(xy[::2], xy[1::2])]

    roads, buildings = [], []
    for path in sorted((PUBLIC / 'island' / site).glob('*.json.gz')):
        with gzip.open(path, 'rt') as stream:
            tile = json.load(stream)
        roads.extend((width, LineString(points(xy))) for width, *xy in tile['roads'] if width >= 3)
        for _, _, _, _, *xy in tile['houses']:
            polygon = Polygon(points(xy))
            buildings.append(polygon if polygon.is_valid else make_valid(polygon))
    return roads, buildings


def read_frames(folder, data):
    grid = data['grid']
    result = np.empty((grid['frames'], grid['ny'], grid['nx'], 4), dtype=np.uint8)
    for packet in data['packets']:
        raw = np.frombuffer(gzip.decompress((folder / packet['file']).read_bytes()), dtype=np.uint8)
        start, count = packet['start'], packet['count']
        block = raw.reshape(count, grid['ny'], grid['nx'], 4)
        if packet['encoding'] == 'xor':
            np.bitwise_xor.accumulate(block, axis=0, out=result[start:start + count])
        else:
            result[start:start + count] = block
    return result


def converter(site, grid):
    if site == 'kuta':
        meta = read_json(PUBLIC / 'bay/manifest.json')
        ox, oy = meta['originUtm']
        transformer = Transformer.from_crs(meta['boundsCrs'], 'EPSG:4326', always_xy=True)
        return lambda x, y: transformer.transform(ox + x, oy + y)
    west, south, east, north = grid['bounds']
    width, height = grid['nx'] * grid['dx'], grid['ny'] * grid['dy']
    return lambda x, y: (west + (east - west) * x / width, south + (north - south) * y / height)


def terrain_sampler(site, convert):
    if site == 'kuta':
        root = PUBLIC / 'bay'
        data = read_json(root / 'features.json')
        west, south, east, north = data['extent']
        width, height = data['mesh']
        elevation = np.fromfile(root / 'relief.f32', dtype='<f4').reshape(height, width)

        def pixels(x, y):
            return (x - west) / (east - west) * (width - 1), (north - y) / (north - south) * (height - 1)
    else:
        root = PUBLIC / 'terrain/lombok'
        data = read_json(root / 'metadata.json')
        west, south, east, north = data['bounds']
        width, height = (data['elevation'][key] for key in ('width', 'height'))
        elevation = np.memmap(root / data['elevation']['file'], dtype='<i2', mode='r', shape=(height, width))

        def pixels(x, y):
            lon, lat = convert(x, y)
            return (lon - west) / (east - west) * width - .5, (north - lat) / (north - south) * height - .5

    def height_at(x, y):
        u, v = pixels(x, y)
        u, v = max(0, min(width - 1, u)), max(0, min(height - 1, v))
        i, j = min(width - 2, floor(u)), min(height - 2, floor(v))
        a, b = float(elevation[j, i]), float(elevation[j, i + 1])
        c, d = float(elevation[j + 1, i]), float(elevation[j + 1, i + 1])
        u, v = u - i, v - j
        if site == 'kuta':
            return a + u * (b - a) + v * (c - a) if u + v <= 1 else d + (1 - u) * (c - d) + (1 - v) * (b - d)
        return max(0, (1 - v) * (a + u * (b - a)) + v * (c + u * (d - c)))

    return height_at


@dataclass(frozen=True)
class View:
    x: float
    y: float
    target_x: float
    target_y: float
    t: float
    t_dry: float
    score: float
    length: float
    counts: tuple[int, int]
    alignment: float
    shore_m: float
    water_visible: bool


def crossing_time(depth, tick, threshold, step):
    previous, current = float(depth[tick - 1]), float(depth[tick])
    return step * (tick - 1 + (threshold - previous) / (current - previous))


def candidates(site, grid, frames, roads, buildings, height_at):
    index = STRtree(buildings)
    centres = [(shape.centroid.x, shape.centroid.y) if not shape.is_empty else (0, 0) for shape in buildings]
    eyes = frames[..., 0] >= round(10 * EYE_M)
    reaches_eye = eyes.any(axis=0) & (frames[0, ..., 3] > 0)
    first_eye_frame = eyes.argmax(axis=0)
    first_wet_frame = (frames[..., 0] > 0).argmax(axis=0)
    land = frames[0, ..., 3] > 0
    shore = distance_transform_edt(land, sampling=(grid['dy'], grid['dx']))
    west, south = grid['bounds'][:2] if site == 'kuta' else (0, 0)

    def cell(x, y):
        col, row = floor((x - west) / grid['dx']), floor((y - south) / grid['dy'])
        return (row, col) if 0 <= row < grid['ny'] and 0 <= col < grid['nx'] else None

    for width, road in roads:
        if road.length < 32:
            continue
        for at in np.arange(5, road.length - 4, 9):
            point = road.interpolate(at)
            x, y = point.x, point.y
            pos = cell(x, y)
            if pos is None or not reaches_eye[pos] or index.query(point, predicate='dwithin', distance=CLEARANCE_M).size:
                continue
            row, col = pos
            tick = first_eye_frame[pos]
            depth = frames[:, row, col, 0]
            onset = crossing_time(depth, tick, EYE_M * 10, grid['dt'])
            wet_tick = first_wet_frame[pos]
            t_dry = crossing_time(depth, wet_tick, .5, grid['dt'])
            if t_dry < 20:
                continue
            u, v = frames[tick, row, col, 1:3].astype(float) - 128
            speed = hypot(u, v)
            if speed < 3:
                continue
            for direction in (-1, 1):
                for length in (50, 40, 30, 25):
                    ahead = at + direction * length
                    if not 0 <= ahead <= road.length:
                        continue
                    end = road.interpolate(ahead)
                    sx, sy = end.x - x, end.y - y
                    distance = hypot(sx, sy)
                    if distance < length - 2:
                        continue
                    tx, ty = sx / distance, sy / distance
                    alignment = -(tx * u + ty * v) / speed
                    if alignment < .5:
                        continue
                    ray = LineString((point, end))
                    # The whole sight line must remain within the mapped road.
                    if any(road.distance(ray.interpolate(s)) > width * .5 - .25
                           for s in range(4, int(distance), 4)):
                        continue
                    if index.query(ray, predicate='dwithin', distance=CLEARANCE_M).size:
                        continue
                    eye_altitude = height_at(x, y) + EYE_M
                    if any(height_at(x + s * tx, y + s * ty) > eye_altitude - .3
                           for s in (*range(5, int(distance), 5), distance)):
                        continue
                    counts = [0, 0]
                    for i in index.query(ray.buffer(22, cap_style='flat'), predicate='intersects'):
                        bx, by = centres[i][0] - x, centres[i][1] - y
                        along, side = bx * tx + by * ty, tx * by - ty * bx
                        if -5 < along < distance + 4 and abs(side) <= 24:
                            counts[int(side >= 0)] += 1
                    if min(counts) < 1:
                        continue
                    ahead_pos = cell(x + 20 * tx, y + 20 * ty)
                    lead = tick - first_eye_frame[ahead_pos] if ahead_pos and reaches_eye[ahead_pos] else 0
                    distance_to_shore = float(shore[pos])
                    water_visible = False
                    for s in range(25, 291, 9):
                        px, py = x + s * tx, y + s * ty
                        target = cell(px, py)
                        if target is None or height_at(px, py) > eye_altitude:
                            break
                        if not land[target]:
                            water_visible = not index.query(LineString((point, Point(px, py))), predicate='intersects').size
                            break
                    score = (5 * min(min(counts), 7) + min(sum(counts), 18) + .25 * distance
                             + 16 * alignment + min(max(lead, -3), 3) * 2 + min(width, 8)
                             + 18 * water_visible - .03 * distance_to_shore
                             - .65 * max(0, onset - t_dry - 5) - .025 * t_dry - .5 * max(0, t_dry - 300))
                    yield View(x, y, end.x, end.y, onset, t_dry, score, distance, tuple(counts), alignment,
                               distance_to_shore, water_visible)
                    break


def choose_views(views):
    selected = []
    def priority(entry):
        return (entry.t_dry > 300 or entry.shore_m > 400, -entry.score)

    for view in sorted(views, key=priority):
        if all(hypot(view.x - other.x, view.y - other.y) >= MIN_SEPARATION_M for other in selected):
            selected.append(view)
            if len(selected) == 3:
                break
    return selected


def kuta_shopfront(grid, frames, convert):
    x, north, yaw = KUTA_SHOPFRONT
    west, south = grid['bounds'][:2]
    col, row = floor((x - west) / grid['dx']), floor((north - south) / grid['dy'])
    depth = frames[:, row, col, 0]
    wet_tick, eye_tick = (np.flatnonzero(depth >= threshold)[0] for threshold in (.5, EYE_M * 10))
    lon, lat = convert(x, north)
    return dict(lon=round(lon, 7), lat=round(lat, 7), yaw=yaw,
                t=round(crossing_time(depth, eye_tick, EYE_M * 10, grid['dt']), 2),
                tDry=round(crossing_time(depth, wet_tick, .5, grid['dt']), 2),
                x=x, north=north)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=ROOT / 'src/streetSpots.json')
    args = parser.parse_args()
    result = {}
    for site in SITES:
        folder = PUBLIC / 'island/urban' / site
        data = read_json(folder / 'manifest.json')
        grid = data['grid']
        roads, buildings = geometry(site, grid)
        frames = read_frames(folder, data)
        convert = converter(site, grid)
        views = choose_views(candidates(site, grid, frames, roads, buildings, terrain_sampler(site, convert)))
        if not views:
            raise ValueError(f'{site}: no flooded road with clear sight and buildings on both sides')
        result[site] = []
        if site == 'kuta':
            primary = kuta_shopfront(grid, frames, convert)
            result[site].append(primary)
            views = [views[1], views[0]]
            print(f"kuta: vista sulle botteghe, tDry {primary['tDry']:.2f}s t {primary['t']:.2f}s", flush=True)
        for view in views:
            lon, lat = convert(view.x, view.y)
            yaw, _, _ = GEOD.inv(lon, lat, *convert(view.target_x, view.target_y))
            point = dict(lon=round(lon, 7), lat=round(lat, 7), yaw=round(yaw % 360, 2) % 360,
                         t=round(view.t, 2), tDry=round(view.t_dry, 2))
            if site == 'kuta':
                point.update(x=round(view.x, 3), north=round(view.y, 3))
            result[site].append(point)
            print(f'{site}: {lon:.7f}, {lat:.7f} az {yaw % 360:.1f}° tDry {view.t_dry:.2f}s t {view.t:.2f}s, '
                  f'visuale {view.length:.0f}m, edifici per lato {view.counts}, '
                  f'allineamento {view.alignment:.2f}, costa a {view.shore_m:.0f}m, '
                  f"mare in asse {'sì' if view.water_visible else 'no'}", flush=True)
    args.output.write_text(json.dumps(result, indent=2) + '\n')


if __name__ == '__main__':
    main()
