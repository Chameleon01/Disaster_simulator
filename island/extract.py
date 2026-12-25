"""Extract the six site windows directly from the existing Geofabrik file."""
import gzip
import hashlib
import json
import math
from pathlib import Path

import osmium as osm
from shapely.geometry import LineString, Polygon, box

ROOT = Path(__file__).resolve().parents[1]
HERE = ROOT / 'island'
OUT = ROOT / 'public/island'
CACHE = ROOT / '.cache/d-work'
SITES = json.loads((ROOT / 'src/island/sites.json').read_text())
SOURCE = json.loads((ROOT / 'public/bay/manifest.json').read_text())['sources']
STEP = 6000  # millionths of a degree
ROAD_WIDTH = {
    'trunk': 10, 'primary': 8, 'secondary': 7, 'tertiary': 6, 'residential': 4,
    'unclassified': 4, 'service': 3, 'living_street': 3, 'track': 2, 'pedestrian': 2,
}


def digest(path):
    with path.open('rb') as source:
        return hashlib.file_digest(source, 'sha256').hexdigest()


def compact(obj):
    return json.dumps(obj, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode()


def bounds(site):
    return (site['west'], site['south'],
            round(site['west'] + site['cols']*STEP/1e6, 6),
            round(site['south'] + site['rows']*STEP/1e6, 6))


def tagged(w, key, hi):
    try:
        v = float(w.tags[key].rstrip(' m'))
        if 1 <= v <= hi:
            return v
    except (KeyError, ValueError):
        pass


def extract():
    path = ROOT / 'bay/osm.pbf'
    if digest(path) != SOURCE[0]['sha256']:
        raise ValueError('OSM extract differs from public/bay/manifest.json')
    # One traversal, even for overlapping longitude or latitude ranges. Bounds
    # include a small guard for ways crossing the edge of a window.
    windows = {}
    for s in SITES:
        west, south, east, north = bounds(s)
        for i in range(math.floor(west*20)-1, math.floor(east*20)+2):
            for j in range(math.floor(south*20)-1, math.floor(north*20)+2):
                windows.setdefault((i, j), []).append(s)
    records = {s['id']: dict(buildings=[], roads=[], rejected=0) for s in SITES}
    ways = (osm.FileProcessor(path).with_locations('flex_mem')
            .with_filter(osm.filter.EntityFilter(osm.osm.WAY))
            .with_filter(osm.filter.KeyFilter('building', 'highway')))
    for w in ways:
        if len(w.nodes) < 2 or not w.nodes[0].location.valid():
            continue
        start = w.nodes[0].location
        candidates = windows.get((math.floor(start.lon * 20), math.floor(start.lat * 20)))
        if not candidates:
            continue
        building = w.tags.get('building') not in (None, 'no', 'construction', 'ruins')
        width = ROAD_WIDTH.get(w.tags.get('highway', '').removesuffix('_link'))
        if not (building or width) or w.tags.get('tunnel') == 'yes' or w.tags.get('location') == 'underground':
            continue
        nodes = [(p.lon, p.lat) for p in w.nodes if p.location.valid()]
        if len(nodes) != len(w.nodes):
            continue
        for s in candidates:
            west, south, east, north = bounds(s)
            if not any(west-.002 <= x <= east+.002 and south-.002 <= y <= north+.002 for x, y in nodes):
                continue
            window = records[s['id']]
            xy = [(round((x-west)*1e6), round((y-south)*1e6)) for x, y in nodes]
            xmax, ymax = s['cols']*STEP, s['rows']*STEP
            if building:
                if len(xy) < 4 or xy[0] != xy[-1]:
                    window['rejected'] += 1
                    continue
                poly = Polygon(xy)
                area = poly.area * .0122  # approximate m², for display heuristics only
                if not poly.is_valid or area < 4 or len(xy) > 1024:
                    window['rejected'] += 1
                    continue
                center = poly.centroid
                if not (0 <= center.x < xmax and 0 <= center.y < ymax):
                    continue
                poly = poly.simplify(1.5, preserve_topology=True)
                height, floors = tagged(w, 'height', 160), tagged(w, 'building:levels', 45)
                # Never treat estimated dimensions as measurements.
                estimate = (2.6 if area < 18 else 6.4 if area > 650 else
                            4.7 if area > 220 else 3.5) + (w.id * 37 % 13)*.1
                dm = round(10*(height or (3.15*floors if floors else estimate)))
                source = 2 if height else 1 if floors else 0
                roof = int(w.tags.get('roof:shape') != 'flat' and len(poly.exterior.coords) == 5
                           and poly.equals(poly.convex_hull) and 18 < area < 900 and w.id % 7 != 0)
                ring = [round(p) for point in poly.exterior.coords[:-1] for p in point]
                window['buildings'].append([w.id, dm, source, roof, *ring])
            elif width:
                clipped = LineString(xy).intersection(box(0, 0, xmax, ymax))
                for line in getattr(clipped, 'geoms', [clipped]):
                    if line.geom_type == 'LineString' and line.length > 12:
                        points = [round(p) for point in line.simplify(1.5).coords for p in point]
                        window['roads'].append([width, *points])
    CACHE.mkdir(parents=True, exist_ok=True)
    for name, record in records.items():
        print(name, len(record['buildings']), 'buildings,', len(record['roads']), 'road fragments', flush=True)
        (CACHE / (name+'.json.gz')).write_bytes(gzip.compress(compact(record), compresslevel=3, mtime=0))


if __name__ == '__main__':
    extract()
