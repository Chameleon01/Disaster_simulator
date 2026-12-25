"""Build pinned, compact local display tiles. Run extract.py first."""
from collections import Counter
import gzip
import hashlib
import json
import math

import numpy as np
from PIL import Image, ImageDraw
from shapely.geometry import LineString, box
import rasterio

from extract import CACHE, OUT, ROOT, SITES, SOURCE, STEP, bounds, compact, digest
from ground import render_ground

TILE_PX = 448
PIXELS = TILE_PX / STEP
PX_PER_M = PIXELS / .1107


def cover_at(s, dataset):
    w, b, e, t = bounds(s)
    window = dataset.window(w, b, e, t)
    return dataset.read(1, window=window, out_shape=(s['rows']*TILE_PX, s['cols']*TILE_PX))


def land_at(s, coast):
    """Avoid scattering decorative objects over the regional sea mask."""
    info = json.loads((ROOT / 'public/terrain/lombok/metadata.json').read_text())
    left, bottom, right, top = info['bounds']
    w, b, e, t = bounds(s)
    dx = coast.width / (right-left)
    dy = coast.height / (top-bottom)
    return np.asarray(coast.resize((s['cols']*TILE_PX, s['rows']*TILE_PX),
                                  Image.Resampling.BILINEAR,
                                  box=((w-left)*dx, (top-t)*dy, (e-left)*dx, (top-b)*dy)))


def details(cover, land, roads, houses, seed):
    # Decorative instances, never observations of trees or street furniture.
    # Exclude mapped buildings and roadbeds even inside WorldCover vegetation.
    rows, cols = cover.shape
    blocked = Image.new('L', (cols, rows))
    draw = ImageDraw.Draw(blocked)
    for _, pts in houses:
        draw.polygon(pts, fill=255, outline=255)
    for width, pts in roads:
        draw.line(pts, fill=255, width=round(width)+2)
    rng = np.random.default_rng(seed)
    result = []
    shadows = []

    def place(x, y, kind, size):
        if not (1 < x < cols-2 and 1 < y < rows-2):
            return
        x, y = int(x), int(y)
        if land[y, x] < 205 or cover[y, x] in (0, 80) or blocked.getpixel((x, y)):
            return
        draw.ellipse((x-3, y-3, x+3, y+3), fill=255)
        if kind < 2:
            shadows.append((size*.028*PX_PER_M, x, y))
        result.append([round((x+.5)/PIXELS), round((rows-y-.5)/PIXELS), kind, size])

    # One sidewalk at intervals along larger mapped roads.
    for width, pts in roads:
        if width < 4*PX_PER_M:
            continue
        start = 14
        for (x, y), (u, v) in zip(pts, pts[1:]):
            dx, dy = u-x, v-y
            length = math.hypot(dx, dy)
            while start < length:
                side = width/2+2
                place(x+(dx*start+dy*side)/length, y+(dy*start-dx*side)/length, 2, 100)
                start += 32
            start -= length

    densities = {10: .84, 20: .32, 30: .08, 40: .07, 50: .27, 90: .2, 95: .85}
    for y in range(5, rows-5, 9):
        for x in range(5, cols-5, 9):
            i, j = x + int(rng.integers(-4, 5)), y + int(rng.integers(-4, 5))
            if rng.random() < densities.get(cover[j, i], 0):
                place(i, j, int(rng.random() > .32), int(rng.integers(82, 138)))
    return result, shadows


def clip_roads(lines, tiles):
    for width, *xy in lines:
        way = LineString(list(zip(xy[::2], xy[1::2])))
        x0, y0, x1, y1 = way.bounds
        for col in range(int(x0//STEP), int(x1//STEP)+1):
            for row in range(int(y0//STEP), int(y1//STEP)+1):
                if (col, row) not in tiles:
                    continue
                part = way.intersection(box(col*STEP, row*STEP, (col+1)*STEP, (row+1)*STEP))
                for line in getattr(part, 'geoms', [part]):
                    if line.geom_type == 'LineString' and line.length > 2:
                        points = [round(p) for point in line.coords for p in point]
                        tiles[col, row]['roads'].append([width, *points])


def build(site, dataset, coast):
    name = site['id']
    raw = json.loads(gzip.decompress((CACHE / (name+'.json.gz')).read_bytes()))
    folder = OUT / name
    folder.mkdir(exist_ok=True, parents=True)
    cover = cover_at(site, dataset)
    h = cover.shape[0]
    def coords(points):
        return [(x*PIXELS, h-y*PIXELS) for x, y in zip(points[::2], points[1::2])]
    roads = [(row[0]*PX_PER_M, coords(row[1:])) for row in raw['roads']]
    houses = [(row[1]*.1*PX_PER_M, coords(row[4:])) for row in raw['buildings']]
    instances, shadows = details(cover, land_at(site, coast), roads, houses, round(site['west']*1e6))
    tiles = {}
    for row in range(site['rows']):
        for col in range(site['cols']):
            tiles[col, row] = dict(version=1, site=name, col=col, row=row, houses=[], details=[], roads=[])
    clip_roads(raw['roads'], tiles)

    def tile(x, y):
        return tiles[min(site['cols']-1, max(0, int(x//STEP))),
                     min(site['rows']-1, max(0, int(y//STEP)))]
    for record in raw['buildings']:
        x, y = record[4::2], record[5::2]
        tile(sum(x)/len(x), sum(y)/len(y))['houses'].append(record)
    for item in instances:
        tile(*item[:2])['details'].append(item)

    entries = []
    for (col, row), data in tiles.items():
        if not data['houses'] and not data['details'] and not data['roads']:
            (folder / f'{col}-{row}.json.gz').unlink(missing_ok=True)
            continue
        content = compact(data)
        file = folder / f'{col}-{row}.json.gz'
        file.write_bytes(gzip.compress(content, compresslevel=8, mtime=0))
        entries.append(dict(col=col, row=row, buildings=len(data['houses']),
                            details=len(data['details']), roads=len(data['roads']), sha256Decoded=hashlib.sha256(content).hexdigest()))
    atlas = folder / 'ground.webp'
    render_ground(atlas, cover, roads, houses, shadows)
    types = Counter(row[2] for row in raw['buildings'])
    print(name, len(entries), 'tiles,', len(houses), 'buildings,', len(instances), 'details', flush=True)
    return dict(**site, bounds=bounds(site), buildings=len(houses), heightTags=types[2],
                floorTags=types[1], inferred=types[0], roadFragments=len(roads), details=len(instances),
                invalidOrSmallWaysInBuffer=raw['rejected'], groundSha256=digest(atlas), tiles=entries)


if __name__ == '__main__':
    landcover = ROOT / 'bay/landcover.tif'
    if digest(landcover) != SOURCE[3]['sha256']:
        raise ValueError('WorldCover differs from public/bay/manifest.json')
    mask = ROOT / 'public/terrain/lombok/coast.webp'
    coast = Image.open(mask).getchannel('R')
    with rasterio.open(landcover) as dataset:
        sites = [build(s, dataset, coast) for s in SITES]
    meta = dict(version=1, crs='EPSG:4326', axis='longitude, latitude', tileMicrodegrees=STEP,
                coordinates='Integer microdegrees from site west/south. Tile indices increase east and north.',
                ground='public/terrain/lombok/elevation.bin · Copernicus GLO-30 · EGM2008 · m',
                elevationSha256=digest(ROOT / 'public/terrain/lombok/elevation.bin'),
                coastSha256=digest(mask), detailsSha256=digest(OUT / 'details.glb'),
                sources=[dict(SOURCE[0], layer='Impronte e viabilità'), SOURCE[3], SOURCE[2]],
                limits=['Copertura OSM incompleta. Solo edifici descritti da way chiuse e valide.',
                        'Altezze in decimetri. Origine 0 stima visiva, 1 stima dai piani, 2 tag height.',
                        'Suolo, tetti, facciate, alberi e arredi illustrativi. Nessun modello di danno o inondazione urbana.'],
                sites=sites)
    (OUT / 'manifest.json').write_bytes(compact(meta))
