#!/usr/bin/env python3
"""Replay passive fragments using the completed MEGA inner-grid flow.

Building centroids trigger illustrative fragments at the load threshold. The
tracks represent sampled tracers; their counts do not estimate real objects.
"""

import argparse
from dataclasses import dataclass
import gzip
import hashlib
import json
import math
import os
from pathlib import Path
import struct
import tempfile

import numpy as np
from scipy.ndimage import distance_transform_edt


ROOT = Path(__file__).resolve().parents[2]
DEFAULT_INPUT = ROOT / '.cache/c-mega/inner'
DEFAULT_CENTRES = ROOT / 'public/island/blocks/centres.i32.gz'
DEFAULT_OUTPUT = ROOT / 'public/island/backwash'
DEFAULT_TRACKS = 12_000
CHUNK_SECONDS = 120
NEVER = 65535
SAMPLE = np.dtype([('x', '<u2'), ('y', '<u2'), ('z', '<i2'), ('yaw', 'u1'), ('state', 'u1')])
LAND, SEA, STRANDED = 1, 2, 3


def read(path):
    return gzip.decompress(path.read_bytes()) if path.suffix == '.gz' else path.read_bytes()


class Flow:
    def __init__(self, folder):
        meta = json.loads((folder / 'solver.json').read_text())
        bed = json.loads((folder / 'bed.json').read_text())
        self.width, self.height = int(meta['width']), int(meta['height'])
        self.dx, self.dy = float(meta['dxM']), float(meta['dyM'])
        self.step, self.duration = int(meta['stepS']), int(meta['durationS'])
        self.bounds = tuple(bed['bounds'])
        west, south, east, north = self.bounds
        if (min(self.width, self.height, self.dx, self.dy, self.step, self.duration) <= 0 or
                not all(math.isfinite(v) for v in (self.dx, self.dy, *self.bounds)) or
                self.duration >= NEVER or self.duration % self.step or CHUNK_SECONDS % self.step or
                not west < east or not south < north or (self.width, self.height) != (bed['width'], bed['height'])):
            raise ValueError('Invalid MEGA solver clock, bounds or grid')
        self.frames = self.duration // self.step + 1
        size = self.width * self.height
        self.bed = np.fromfile(folder / 'bed.f32', dtype='<f4')
        self.mask = np.fromfile(folder / 'mask.u8', dtype='u1')
        if self.bed.size != size or self.mask.size != size or not np.isfinite(self.bed).all():
            raise ValueError('Invalid MEGA bed or land mask size')
        if (self.mask > 2).any() or not np.array_equal(self.mask == 0, self.bed < 0):
            raise ValueError('Inconsistent MEGA bed and land mask')
        self.h = self.raster(folder / 'frame.f32', '<f4', (self.frames, size))
        self.uv = self.raster(folder / 'uv.i16', '<i2', (self.frames, size, 2))

    @staticmethod
    def raster(path, dtype, shape):
        if path.stat().st_size != math.prod(shape) * np.dtype(dtype).itemsize:
            raise ValueError(f'{path} does not match the completed solver dimensions')
        return np.memmap(path, dtype=dtype, mode='r', shape=shape)

    def cell(self, x, y):
        col = x.astype(np.intp).clip(0, self.width - 1)
        row = y.astype(np.intp).clip(0, self.height - 1)
        return row * self.width + col

    def pair(self, time):
        tick = time / self.step
        low = min(int(tick), self.frames - 2)
        return low, tick - low

    def depth(self, cell, pair):
        f, w = pair
        return self.h[f, cell] * (1. - w) + self.h[f + 1, cell] * w

    def corners(self, x, y):
        xx = (x - .5).clip(0., self.width - 1)
        yy = (y - .5).clip(0., self.height - 1)
        col, row = xx.astype(np.intp), yy.astype(np.intp)
        dx, dy = xx - col, yy - row
        east, south = np.minimum(col + 1, self.width - 1), np.minimum(row + 1, self.height - 1)
        cells = np.column_stack((row * self.width + col, row * self.width + east,
                                 south * self.width + col, south * self.width + east))
        weights = np.column_stack(((1 - dx) * (1 - dy), dx * (1 - dy), (1 - dx) * dy, dx * dy))
        return cells, weights

    def velocity(self, x, y, pair, draft):
        cells, weights = self.corners(x, y)
        f, w = pair
        lo, hi = self.h[f, cells], self.h[f + 1, cells]
        # A sample from a dry endpoint never contributes momentum. Avoid
        # smoothing across empty land on a wet/dry shoreline.
        weights_lo = weights * (1. - w) * (lo >= draft[:, None])
        weights_hi = weights * w * (hi >= draft[:, None])
        support = (weights_lo + weights_hi).sum(axis=1)
        velocities = (self.uv[f, cells] * weights_lo[..., None] + self.uv[f + 1, cells] * weights_hi[..., None]).sum(axis=1)
        return velocities * (.001 / np.maximum(support, 1e-9))[:, None]

    def surface(self, x, y, pair, nearest_sea):
        cells, weights = self.corners(x, y)
        depth = self.depth(cells, pair)
        same = (self.mask[cells] == 0) == nearest_sea[:, None]
        weights *= same & (depth > 0.)
        surface = depth + np.where(nearest_sea[:, None], self.bed[cells], 0.)
        return (surface * weights).sum(axis=1) / np.maximum(weights.sum(axis=1), 1e-9)


@dataclass
class Seeds:
    x: np.ndarray
    y: np.ndarray
    release: np.ndarray
    draft: np.ndarray
    tau: np.ndarray
    yaw: np.ndarray
    candidates: int


def seed(flow, centroids, threshold, limit):
    coordinates = np.frombuffer(read(centroids), dtype='<i4').reshape(-1, 2) * 1e-6
    thresholds = np.frombuffer(read(threshold), dtype='<u2')
    if thresholds.size != flow.width * flow.height:
        raise ValueError('Threshold raster does not match the MEGA grid')
    west, south, east, north = flow.bounds
    x = (coordinates[:, 0] - west) * flow.width / (east - west)
    y = (north - coordinates[:, 1]) * flow.height / (north - south)
    valid = (x >= 0) & (x < flow.width) & (y >= 0) & (y < flow.height)
    x, y = x[valid], y[valid]
    cells = flow.cell(x, y)
    release = thresholds[cells]
    affected = (release <= flow.duration) & (flow.mask[cells] == 1)
    x, y, cells, release = x[affected], y[affected], cells[affected], release[affected]
    total = len(cells)
    rng = np.random.default_rng(442025)
    if total:
        coast_m = distance_transform_edt(flow.mask.reshape(flow.height, flow.width) != 0, sampling=(flow.dy, flow.dx)).ravel()
        coast_bias = .18 + 1.8 * np.exp(-coast_m[cells] / 450.)
        order = rng.permutation(total)
        unique_cell = order[np.unique(cells[order], return_index=True)[1]]
        if unique_cell.size > limit:
            weights = coast_bias[unique_cell]
            chosen = rng.choice(unique_cell, limit, replace=False, p=weights / weights.sum())
        else:
            # Preserve geographical coverage first, then prefer nearshore
            # sources. Each centroid can supply up to four fragments.
            candidates = np.tile(np.arange(total), 4)
            allowed = np.ones(candidates.size, dtype=bool)
            allowed[unique_cell] = False
            additional = candidates[allowed]
            weights = coast_bias[additional]
            count = min(limit - unique_cell.size, additional.size)
            extra = rng.choice(additional, count, replace=False, p=weights / weights.sum()) if count else np.empty(0, int)
            chosen = np.concatenate((unique_cell, extra))
    else:
        chosen = np.empty(0, int)
    chosen = chosen[np.argsort(release[chosen], kind='stable')]
    x, y = x[chosen], y[chosen]
    count = chosen.size
    # A few metres separate fragments, without moving their origins into a
    # neighbouring wet cell or changing the threshold tied to their centroid.
    x = np.clip(x + rng.uniform(-3.5, 3.5, count) / flow.dx, np.floor(x) + .006, np.floor(x) + .994)
    y = np.clip(y + rng.uniform(-3.5, 3.5, count) / flow.dy, np.floor(y) + .006, np.floor(y) + .994)
    return Seeds(x, y, release[chosen], rng.uniform(.045, .12, count), rng.uniform(.8, 2.2, count),
                 rng.uniform(0., 2. * np.pi, count), total)


def advance(flow, x, y, velocity, elapsed, pair, draft):
    """Move through supported cells, sliding along a dry face if necessary."""
    tx, ty = x + elapsed * velocity[:, 0] / flow.dx, y + elapsed * velocity[:, 1] / flow.dy

    def supported(ax, ay, bx, by, minimum):
        middle = flow.depth(flow.cell((ax + bx) * .5, (ay + by) * .5), pair)
        end = flow.depth(flow.cell(bx, by), pair)
        return (middle >= minimum) & (end >= minimum)

    full = supported(x, y, tx, ty, draft)
    blocked = np.flatnonzero(~full)
    if blocked.size:
        xx, yy, rx, ry = x[blocked], y[blocked], tx[blocked], ty[blocked]
        along_x = supported(xx, yy, rx, yy, draft[blocked])
        along_y = supported(xx, yy, xx, ry, draft[blocked])
        use_x = along_x & (~along_y | (np.abs(velocity[blocked, 0]) >= np.abs(velocity[blocked, 1])))
        use_y = along_y & ~use_x
        tx[blocked] = np.where(use_x, rx, xx)
        ty[blocked] = np.where(use_y, ry, yy)
        velocity[blocked, 0] *= use_x
        velocity[blocked, 1] *= use_y
    return tx, ty


def simulate(flow, seeds):
    x, y, yaw = seeds.x.copy(), seeds.y.copy(), seeds.yaw.copy()
    count = x.size
    vxvy = np.zeros((count, 2))
    returned = np.full(count, NEVER, dtype=np.uint16)
    exited = returned.copy()
    snapshots = np.zeros((flow.frames, count), dtype=SAMPLE)
    stats = []
    # Max observed component is bounded by the stored int16 velocity. At
    # island resolution a 2 s substep and midpoint check resolve a cell face.
    safe_step = min(2., .85 * min(flow.dx, flow.dy) / (math.sqrt(2.) * 32.767))
    subdivisions = math.ceil(flow.step / safe_step)
    substep = flow.step / subdivisions
    for frame in range(flow.frames):
        start = frame * flow.step
        pair = flow.pair(start)
        active = (seeds.release <= start) & (exited > start)
        cells = flow.cell(x, y)
        sea = flow.mask[cells] == 0
        floating = flow.depth(cells, pair) >= seeds.draft
        state = np.where(active, np.where(floating, np.where(sea, SEA, LAND), STRANDED), 0)
        dz = flow.surface(x, y, pair, sea)
        dz = np.where(active & floating, dz, np.where(active & sea, flow.bed[cells], 0.))
        snapshots[frame]['x'] = np.rint(x * 65535 / flow.width)
        snapshots[frame]['y'] = np.rint(y * 65535 / flow.height)
        snapshots[frame]['z'] = np.clip(np.rint(dz * 100.), -32768, 32767)
        snapshots[frame]['yaw'] = (np.rint(np.remainder(yaw, 2 * np.pi) * 128 / np.pi).astype(np.uint16) & 255)
        snapshots[frame]['state'] = state
        tally = np.bincount(state, minlength=4)
        stats.append(dict(afloatLand=int(tally[LAND]), afloatSea=int(tally[SEA]), stranded=int(tally[STRANDED]),
                          released=int((seeds.release <= start).sum()), returned=int((returned <= start).sum()),
                          exited=int((exited <= start).sum())))
        if frame == flow.frames - 1:
            break

        for interval in range(subdivisions):
            a = start + interval * substep
            b = start + (interval + 1) * substep
            idx = np.flatnonzero((seeds.release < b) & (exited == NEVER))
            if idx.size == 0:
                continue
            pair = flow.pair((a + b) * .5)
            depths = flow.depth(flow.cell(x[idx], y[idx]), pair)
            wet = depths >= seeds.draft[idx]
            vxvy[idx[~wet]] = 0.
            idx = idx[wet]
            if idx.size == 0:
                continue
            xx, yy, draft = x[idx], y[idx], seeds.draft[idx]
            elapsed = b - np.maximum(a, seeds.release[idx])
            flow_v = flow.velocity(xx, yy, pair, draft)
            # Exact exponential response to constant current over a substep.
            # Transport uses the mean particle velocity for the same interval.
            blend = -np.expm1(-elapsed / seeds.tau[idx])
            old = vxvy[idx]
            mean = flow_v + (old - flow_v) * (blend * seeds.tau[idx] / elapsed)[:, None]
            velocity = old + (flow_v - old) * blend[:, None]
            tx, ty = advance(flow, xx, yy, mean, elapsed, pair, draft)
            moved_x, moved_y = tx != xx, ty != yy
            velocity[:, 0] *= moved_x
            velocity[:, 1] *= moved_y
            outside = (tx < 0.) | (tx > flow.width) | (ty < 0.) | (ty > flow.height)
            x[idx] = tx.clip(0., flow.width)
            y[idx] = ty.clip(0., flow.height)
            finish = math.ceil(b - 1e-8)
            entered_sea = (flow.mask[flow.cell(tx, ty)] == 0) & (returned[idx] == NEVER)
            returned[idx[entered_sea]] = finish
            exited[idx[outside]] = finish

            bearing = np.arctan2(velocity[:, 1], velocity[:, 0])
            corner = np.remainder(bearing - yaw[idx] + np.pi / 2, np.pi) - np.pi / 2
            speed = np.hypot(velocity[:, 0], velocity[:, 1])
            yaw[idx] += -np.expm1(-elapsed * .5) * np.minimum(1., speed) * corner
            vxvy[idx] = velocity
    return snapshots, stats, returned, exited


def pack_chunk(samples, release, start, end, step):
    frame = samples[start // step:end // step + 1]
    first = release // step
    active = np.any(frame['state'] != 0, axis=0) | ((first * step >= start) & (release <= end))
    ids = np.flatnonzero(active)
    points = frame[:, ids].T
    # Group by the first visible position in 1/16-domain bins. Extents cover
    # the full interval, including trajectories that cross a bin boundary.
    visible = points['state'] != 0
    references = visible.argmax(axis=1)
    seq = np.arange(ids.size)
    tiles = (points['y'][seq, references] >> 12) * 16 + (points['x'][seq, references] >> 12)
    order = np.argsort(tiles, kind='stable')
    ids, points, tiles = ids[order], points[order], tiles[order]
    records = np.empty(ids.size, dtype=[('id', '<u2'), ('release', '<u2'), ('samples', SAMPLE, (len(frame),))])
    records['id'], records['release'], records['samples'] = ids, release[ids], points
    groups = []
    if ids.size:
        boundaries = np.r_[0, np.flatnonzero(np.diff(tiles)) + 1, len(ids)]
        for a, b in zip(boundaries[:-1], boundaries[1:]):
            patch = points[a:b]
            groups.append(dict(offset=int(a), count=int(b - a), x0=int(patch['x'].min()), y0=int(patch['y'].min()),
                               x1=int(patch['x'].max()), y1=int(patch['y'].max())))
    return struct.pack('<4sHHI', b'BWS1', len(frame), len(ids), 0) + records.tobytes(), len(ids), groups


def atomic(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        scratch = Path(out.name)
        try:
            out.write(data)
            out.flush()
            os.fchmod(out.fileno(), 0o644)
            os.replace(scratch, path)
        finally:
            scratch.unlink(missing_ok=True)


def build(folder, centroids, threshold, output, count):
    flow = Flow(folder)
    seeds = seed(flow, centroids, threshold, count)
    print(f'Integrating {seeds.x.size:,} fragments from {seeds.candidates:,} affected centroids.', flush=True)
    snapshots, stats, returned, exited = simulate(flow, seeds)
    output.mkdir(parents=True, exist_ok=True)
    chunks = []
    total_bytes = 0
    for start in range(0, flow.duration, CHUNK_SECONDS):
        end = min(start + CHUNK_SECONDS, flow.duration)
        data, tracks, tiles = pack_chunk(snapshots, seeds.release, start, end, flow.step)
        file = f't{start:04d}.bin.gz'
        compressed = gzip.compress(data, compresslevel=5, mtime=0)
        atomic(output / file, compressed)
        total_bytes += len(compressed)
        chunks.append(dict(file=file, start=start, frames=(end - start) // flow.step + 1,
                           tracks=tracks, bytes=len(compressed), tiles=tiles))
    manifest = dict(schemaVersion=1, bounds=flow.bounds, width=flow.width, height=flow.height, stepS=flow.step,
                    durationS=flow.duration, tracks=int(seeds.x.size), stats=stats, chunks=chunks,
                    affectedCentroids=seeds.candidates, thresholdSha256=hashlib.sha256(read(threshold)).hexdigest(),
                    limits=['Passive sample, no feedback on the flow or collisions between fragments.',
                            'Building centroids with a coastal sampling bias. Drawdown and refloating use the 20 s fields.',
                            'No wind, breaking waves, fragment jams or local obstacles. Counts are illustrative.'])
    data = json.dumps(manifest, separators=(',', ':'), allow_nan=False).encode() + b'\n'
    atomic(output / 'manifest.json', data)
    print(f'{int((returned != NEVER).sum()):,} reached the ocean; {stats[-1]["stranded"]:,} stranded and '
          f'{int((exited != NEVER).sum()):,} left the domain. {(total_bytes + len(data)) / 2**20:.2f} MiB of published tracks.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', type=Path, default=DEFAULT_INPUT)
    parser.add_argument('--centres', type=Path, default=DEFAULT_CENTRES)
    parser.add_argument('--threshold', type=Path, help='uncompressed or gzip threshold raster')
    parser.add_argument('--out', type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument('--tracks', type=int, default=DEFAULT_TRACKS)
    args = parser.parse_args()
    if not 1 <= args.tracks < NEVER:
        parser.error('--tracks must be between 1 and 65534')
    build(args.input, args.centres, args.threshold or args.input / 'load-threshold.u16', args.out, args.tracks)


if __name__ == '__main__':
    main()
