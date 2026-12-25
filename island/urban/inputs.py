"""Prepare the five Strata urban SWE domains from the local inventory.

The grid is cell-centred. Binary arrays are little-endian float32, with
C-contiguous rows increasing south to north and columns west to east.
The nominal grid step sets the numerical resolution. The source spacing
is approximately 30 m on land and 460 m for ETOPO 2022 15″. Copernicus and
ETOPO use EGM2008 heights. Mean water level is set to zero in these inputs.

Use the original, unexaggerated Copernicus DSM, with a limited correction
for positive local bumps where footprint density indicates roofs. Use the
OSM coastline in Kuta (green channel of shore.png, zero on land) and the
regional WorldCover-derived classification elsewhere (red channel, 255 on
land). Only water face-connected to the perimeter is initially marine.

ETOPO elevations sampled at finer wet cells may be positive if a coarse
pixel spans both land and sea. Extend the nearest valid water depth to
those cells and smooth the extension across 40 m. For all wet cells, cap
depth at 45 m and at a 2% depth ramp starting at 0.15 m at the shoreline.
The ramp is a synthetic bound on unresolved nearshore gradients and the
filled values in narrow harbours and lagoons are particularly uncertain.
A minimum elevation of 0.15 m keeps non-marine cells initially dry.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass
import gzip
import json
import math
from pathlib import Path
from tempfile import NamedTemporaryFile

import numpy as np
from PIL import Image
import rasterio
from rasterio.features import rasterize
from rasterio.transform import from_bounds
from rasterio.warp import reproject, Resampling
from scipy import ndimage as ndi
from shapely import make_valid, union_all
from shapely.geometry import Polygon

ROOT = Path(__file__).resolve().parents[2]
SITES = ROOT / 'src/island/sites.json'
BAY = ROOT / 'public/bay'
REGION = ROOT / 'public/terrain/lombok'
DSM = ROOT / 'bay/copernicus-s09e116.tif'
ETOPO = ROOT / 'geo/.cache/etopo.tif'
DEFAULT_OUT = ROOT / '.cache/d-urban'
IDS = ('kuta', 'ampenan', 'labuhan', 'tanjung', 'lembar')
METRES_PER_DEGREE = 6_371_000 * math.pi / 180  # src/island/projection.ts
TILE_DEGREES = .006                          # src/island/terrain.ts
MIN_LAND = .15
MIN_DEPTH = .15
MAX_DEPTH = 45.
SHORE_SLOPE = .02
COVER_FACTOR = 4


def read_json(path):
    return json.loads(path.read_text())


def site_bounds(site):
    west, south = site['west'], site['south']
    return (west, south, round(west + site['cols'] * TILE_DEGREES, 6),
            round(south + site['rows'] * TILE_DEGREES, 6))


@dataclass(frozen=True)
class Grid:
    id: str
    nx: int
    ny: int
    dx: float
    dy: float
    bounds: tuple[float, float, float, float]
    crs: str

    @classmethod
    def build(cls, id, bounds, crs, step):
        if not math.isfinite(step) or step <= 0:
            raise ValueError('step must be a finite, positive distance in metres')
        west, south, east, north = bounds
        width, height = east - west, north - south
        if crs == 'lonlat':
            width *= METRES_PER_DEGREE * math.cos(math.radians((south + north) / 2))
            height *= METRES_PER_DEGREE
        nx, ny = max(1, round(width / step)), max(1, round(height / step))
        return cls(id, nx, ny, width / nx, height / ny, tuple(bounds), crs)

    @property
    def local_bounds(self):
        if self.crs == 'bay':
            return self.bounds
        return (0., 0., self.nx * self.dx, self.ny * self.dy)

    @property
    def shape(self):
        return self.ny, self.nx

    @property
    def spacing(self):
        return self.dy, self.dx

    def index(self, east, north):
        west, south, _, _ = self.local_bounds
        return (east - west) / self.dx - .5, (north - south) / self.dy - .5


def read_raster(path, grid, bay_manifest=None):
    """Bilinearly sample an EGM2008 source onto the target cell centres."""
    west, south, east, north = grid.bounds
    dest_crs = 'EPSG:4326'
    if grid.crs == 'bay':
        origin_x, origin_y = bay_manifest['originUtm']
        west, east = west + origin_x, east + origin_x
        south, north = south + origin_y, north + origin_y
        dest_crs = bay_manifest['boundsCrs']
    dst = np.full(grid.shape, np.nan, dtype=np.float32)
    with rasterio.open(path) as src:
        # Both sources have WGS84 horizontal coordinates and EGM2008 height.
        # Only transform horizontal coordinates. Preserve reference heights.
        transform = from_bounds(west, south, east, north, grid.nx, grid.ny)
        reproject(rasterio.band(src, 1), dst, src_crs='EPSG:4326',
                  src_nodata=src.nodata, dst_crs=dest_crs, dst_nodata=np.nan,
                  dst_transform=transform, resampling=Resampling.bilinear)
    if not np.isfinite(dst).all():
        raise ValueError(f'{path.name} does not cover the {grid.id} grid')
    return dst[::-1].copy()


def read_land(path, channel, source_bounds, grid, land_value):
    """Sample a north-first categorical mask at the grid's SW-first centres."""
    with Image.open(path) as image:
        raw = np.asarray(image.getchannel(channel))
    west, south, east, north = grid.bounds
    left, bottom, right, top = source_bounds
    if west < left or south < bottom or east > right or north > top:
        raise ValueError(f'{path.name} does not cover the {grid.id} grid')
    x = west + (np.arange(grid.nx) + .5) * (east - west) / grid.nx
    y = south + (np.arange(grid.ny) + .5) * (north - south) / grid.ny
    px = np.floor(raw.shape[1] * (x - left) / (right - left)).astype(int)
    py = np.floor(raw.shape[0] * (top - y) / (top - bottom)).astype(int)
    return raw[np.ix_(py, px)] == land_value


def connected_sea(land):
    """Select face-connected water reachable from the grid perimeter."""
    water = ~land
    seed = np.zeros_like(water)
    seed[[0, -1], :] = water[[0, -1], :]
    seed[:, [0, -1]] = water[:, [0, -1]]
    return ndi.binary_propagation(seed, mask=water)


def terrain_bed(dsm, etopo, land, cover, spacing):
    """Combine topography, marine connectivity and a bounded coastal ramp."""
    sea = connected_sea(land)
    if not sea.any() or not land.any():
        raise ValueError('urban grid must contain land and edge-connected sea')

    # Bring the adjacent land into the median's support at the shoreline.
    # Using sea DSM values would otherwise lower fringe land as a side effect.
    non_land = ~land
    nearest_land = ndi.distance_transform_edt(non_land, sampling=spacing,
                                               return_distances=False, return_indices=True)
    median_size = tuple(2 * max(1, round(30 / step)) + 1 for step in spacing)
    median = ndi.median_filter(dsm[tuple(nearest_land)], size=median_size, mode='nearest')
    roof_weight = np.clip(ndi.gaussian_filter(cover, tuple(12 / s for s in spacing)) / .3, 0, 1)
    adjustment = np.clip(dsm - median, 0, 3) * roof_weight
    terrain = np.maximum(MIN_LAND, dsm - adjustment)

    observed = sea & (etopo <= -MIN_DEPTH)
    if not observed.any():
        raise ValueError('ETOPO has no negative elevations in connected water')
    near_observed = ndi.distance_transform_edt(~observed, sampling=spacing,
                                               return_distances=False, return_indices=True)
    depth = np.clip(-etopo[tuple(near_observed)], MIN_DEPTH, MAX_DEPTH)
    sigma = tuple(40 / s for s in spacing)
    weights = ndi.gaussian_filter(sea.astype(np.float32), sigma)
    averaged = ndi.gaussian_filter(np.where(sea, depth, 0), sigma)
    unobserved = sea & ~observed
    depth[unobserved] = averaged[unobserved] / weights[unobserved]
    offshore = np.maximum(0, ndi.distance_transform_edt(sea, sampling=spacing) - min(spacing) / 2)
    limit = MIN_DEPTH + SHORE_SLOPE * offshore
    terrain[sea] = -np.minimum(depth, limit)[sea]
    return terrain, sea, {
        'shoreCapCells': int(np.sum(sea & (depth > limit))),
        'extrapolatedCells': int(unobserved.sum()),
        'inlandWaterCells': int(np.sum(~land & ~sea)),
        'adjustedDsmCells': int(np.sum(land & (adjustment > 0.01))),
    }


def stable_seed(id):
    # Match the building renderer's FNV-1a seed for the ASCII inventory IDs.
    seed = 2166136261
    for code in id:
        seed = ((seed ^ ord(code)) * 16777619) & 0xffffffff
    return seed


def bay_records(features):
    for record in features['buildings']:
        id = record['id']
        parts = [Polygon(outer, holes) for outer, *holes in record['polygons']]
        geometry = parts[0] if len(parts) == 1 else union_all(parts)
        footprint_area = Polygon(record['polygons'][0][0]).area
        estimated = 3.05 + (stable_seed(id) % 144) / 100
        if footprint_area < 18:
            estimated = 2.5
        elif footprint_area > 650:
            estimated = 6.3
        height = record.get('h') or (record.get('floors') or 0) * 3.15 or estimated
        yield id, geometry, min(100, max(2.15, height))


def island_records(grid):
    west, south, east, north = grid.bounds
    metres_per_u = grid.nx * grid.dx / ((east - west) * 1e6)
    metres_per_v = grid.ny * grid.dy / ((north - south) * 1e6)
    for tile in sorted((ROOT / 'public/island' / grid.id).glob('*.json.gz')):
        with gzip.open(tile, 'rt') as source:
            tile_data = json.load(source)
        for way, height_dm, _, _, *xy in tile_data['houses']:
            points = [(x * metres_per_u, y * metres_per_v) for x, y in zip(xy[::2], xy[1::2])]
            yield str(way), Polygon(points), height_dm / 10


def polygon_parts(shape):
    if shape.geom_type == 'Polygon' and shape.area > 0:
        yield shape
    elif hasattr(shape, 'geoms'):
        for part in shape.geoms:
            yield from polygon_parts(part)


def built_inputs(grid, records):
    """Rasterize the footprint union and report in-domain building centroids."""
    west, south, east, north = grid.local_bounds
    footprints, houses = [], []
    seen = set()
    for id, shape, height in records:
        if id in seen:
            raise ValueError(f'Duplicate {grid.id} building ID {id}')
        seen.add(id)
        if not shape.is_valid:
            shape = make_valid(shape)
        parts = list(polygon_parts(shape))
        if not parts:
            raise ValueError(f'Missing polygonal area for {grid.id} building {id}')
        min_x, min_y, max_x, max_y = shape.bounds
        if min_x >= east or max_x <= west or min_y >= north or max_y <= south:
            continue
        footprints.extend(parts)
        shape = parts[0] if len(parts) == 1 else union_all(parts)
        centroid = shape.centroid
        if west <= centroid.x < east and south <= centroid.y < north:
            cx, cy = grid.index(centroid.x, centroid.y)
            houses.append([id, round(cx, 6), round(cy, 6), round(shape.area, 4), round(height, 2)])

    factor = COVER_FACTOR
    subgrid_shape = grid.ny * factor, grid.nx * factor
    transform = from_bounds(west, south, east, north, subgrid_shape[1], subgrid_shape[0])
    subgrid = rasterize(footprints, out_shape=subgrid_shape, transform=transform,
                       default_value=1, dtype='uint8')
    cover = subgrid[::-1].reshape(grid.ny, factor, grid.nx, factor).mean(
        axis=(1, 3), dtype=np.float32)
    return cover, houses


def atomic_write(path, data):
    with NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        tmp = Path(stream.name)
        try:
            stream.write(data)
            stream.close()
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)


def write_domain(path, grid, bed, cover, houses):
    path.mkdir(parents=True, exist_ok=True)
    for name, array in (('bed', bed), ('cover', cover)):
        atomic_write(path / f'{name}.f32', array.astype('<f4').tobytes(order='C'))
    for name, obj in (('houses', houses), ('grid', vars(grid))):
        body = json.dumps(obj, allow_nan=False, separators=(',', ':')) + '\n'
        atomic_write(path / f'{name}.json', body.encode())


def build_domain(id, step, out):
    manifest = None
    if id == 'kuta':
        features = read_json(BAY / 'features.json')
        manifest = read_json(BAY / 'manifest.json')
        if features['extent'] != manifest['boundsLocal']:
            raise ValueError('Kuta feature extent and bay manifest disagree')
        grid = Grid.build(id, features['extent'], 'bay', step)
        land = read_land(BAY / 'shore.png', 'G', grid.bounds, grid, land_value=0)
        records = bay_records(features)
    else:
        site = next(site for site in read_json(SITES) if site['id'] == id)
        grid = Grid.build(id, site_bounds(site), 'lonlat', step)
        region = read_json(REGION / 'metadata.json')
        land = read_land(REGION / 'coast.webp', 'R', region['bounds'], grid, land_value=255)
        records = island_records(grid)

    dsm = read_raster(DSM, grid, manifest)
    etopo = read_raster(ETOPO, grid, manifest)
    cover, houses = built_inputs(grid, records)
    bed, sea, stats = terrain_bed(dsm, etopo, land, cover, grid.spacing)
    if not np.isfinite(bed).all() or not (np.all(bed[sea] < 0) and np.all(bed[~sea] > 0)):
        raise ValueError(f'Invalid signed elevations for {id}')
    write_domain(out / id, grid, bed, cover, houses)

    edges = {}
    for name, edge in (('south', bed[0]), ('west', bed[:, 0]),
                       ('north', bed[-1]), ('east', bed[:, -1])):
        wet = np.flatnonzero(edge < 0)
        runs = np.split(wet, np.flatnonzero(np.diff(wet) != 1) + 1)
        edges[name] = [[int(run[0]), int(run[-1]), round(float(-edge[run].max()), 2),
                        round(float(-edge[run].min()), 2)] for run in runs if run.size]
    print(json.dumps(dict(grid=vars(grid), buildings=len(houses),
                          bedRange=[round(float(bed.min()), 2), round(float(bed.max()), 2)],
                          water=int(sea.sum()), coverArea=round(float(cover.sum()) * grid.dx * grid.dy),
                          wetEdgeRuns=edges, **stats)), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--step', type=float, default=10., help='nominal resolution in metres')
    parser.add_argument('--out', type=Path, default=DEFAULT_OUT, help='output root containing site folders')
    parser.add_argument('--site', choices=IDS, action='append', help='site to build, repeatable')
    args = parser.parse_args()
    if not math.isfinite(args.step) or args.step <= 0:
        parser.error('--step must be a finite positive distance in metres')
    for id in args.site or IDS:
        build_domain(id, args.step, args.out)


if __name__ == '__main__':
    main()
