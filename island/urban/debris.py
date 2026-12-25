#!/usr/bin/env python3
"""Build visual urban debris tracks from the sampled hydraulic fields.

Tracks are passive and have no feedback on the flow. The coarse velocity field
does not resolve collisions with individual buildings, debris jams or turbulence.
"""

import argparse
import gzip
import hashlib
import json
import math
import os
from pathlib import Path
import struct
import tempfile

import numpy as np


TRACK_STEP_MS = 2000
INTEGRATION_STEP_MS = 500
MAX_PIECES = 6000
NO_EXIT = 0xFFFFFFFF
DRAFT_M = np.array([0.055, 0.09])  # roof sheet, timber
DRAG = np.array([2.1, 1.5])


class Flow:
    def __init__(self, domain):
        grid = read_json(domain / 'grid.json')
        self.nx, self.ny = int(grid['nx']), int(grid['ny'])
        self.dx, self.dy = float(grid['dx']), float(grid['dy'])
        self.count = int(grid.get('frames', 121))
        self.step_ms = round(1000 * float(grid.get('dt', 4)))
        self.duration_ms = (self.count - 1) * self.step_ms
        if min(self.nx, self.ny, self.dx, self.dy, self.step_ms) <= 0 or self.count < 2:
            raise ValueError('Invalid hydraulic grid or clock')
        shape = (self.count, self.ny, self.nx, 4)
        raster = domain / 'frames.rgba'
        if raster.stat().st_size != math.prod(shape):
            raise ValueError(f'{raster} does not match RGBA8 shape {shape}')
        self.frames = np.memmap(raster, dtype='u1', mode='r', shape=shape)
        self.land = self.frames[0, :, :, 3] != 0
        self.bed = np.fromfile(domain / 'bed.f32', dtype='<f4').reshape(self.ny, self.nx)

    def time(self, time_ms):
        tick = np.clip(time_ms / self.step_ms, 0, self.count - 1)
        index = np.minimum(tick.astype(np.intp), self.count - 2)
        return index, tick - index

    def cell(self, x, y, time_ms):
        """Nearest-cell positive elevation and depth, including still water offshore."""
        ix = np.floor(x + .5).astype(np.intp).clip(0, self.nx - 1)
        iy = np.floor(y + .5).astype(np.intp).clip(0, self.ny - 1)
        f, w = self.time(time_ms)
        surface = ((1 - w) * self.frames[f, iy, ix, 0] + w * self.frames[f + 1, iy, ix, 0]) * .1
        land = self.land[iy, ix]
        column = surface + np.where(land, 0., np.maximum(0., -self.bed[iy, ix]))
        return surface, column

    def column(self, x, y, time_ms):
        return self.cell(x, y, time_ms)[1]

    def sample(self, x, y, time_ms, channels):
        """Space and time interpolation at cell centres, constant at outer half cells."""
        x, y = np.clip(x, 0, self.nx - 1), np.clip(y, 0, self.ny - 1)
        ix, iy = x.astype(np.intp), y.astype(np.intp)
        east, north = np.minimum(ix + 1, self.nx - 1), np.minimum(iy + 1, self.ny - 1)
        fx, fy = (x - ix)[:, None], (y - iy)[:, None]
        f, w = self.time(time_ms)

        def frame(i):
            south = (1 - fx) * self.frames[i, iy, ix, channels] + fx * self.frames[i, iy, east, channels]
            north_row = (1 - fx) * self.frames[i, north, ix, channels] + fx * self.frames[i, north, east, channels]
            return (1 - fy) * south + fy * north_row

        return (1 - w) * frame(f) + w * frame(f + 1)


def read_json(path):
    return json.loads(path.read_text())


def seed_pieces(domain, flow, max_pieces):
    houses = {str(id): (x, y, area, height) for id, x, y, area, height in read_json(domain / 'houses.json')}
    events = sorted((float(t), str(id)) for id, t in read_json(domain / 'events.json')['events'])
    if any(not math.isfinite(t) or t < 0 or 1000 * t > flow.duration_ms for t, _ in events):
        raise ValueError('Collapse events must be within the hydraulic replay clock')
    if len({id for _, id in events}) != len(events):
        raise ValueError('Duplicate building in collapse events')
    rng = np.random.default_rng(int.from_bytes(hashlib.sha256(domain.name.encode()).digest()[:8], 'little'))
    locations = np.array([houses[id] for _, id in events])
    if not events:
        return ()
    if not np.isfinite(locations).all():
        raise ValueError('Non-finite building coordinates or dimensions')

    # Reserve one track per collapsed building when the budget allows it. Use
    # footprint size for the remaining pieces without concentrating the batch.
    first = np.arange(len(events))
    if first.size > max_pieces:
        selected = rng.choice(first, max_pieces, replace=False)
    else:
        desired = np.clip(np.rint(np.sqrt(np.maximum(0., locations[:, 2])) / 2), 3, 18).astype(int)
        extra = np.repeat(first, desired - 1)
        selected = np.concatenate([first, rng.choice(extra, min(max_pieces - first.size, extra.size), replace=False)])
    selected.sort()
    x, y, area, height = locations[selected].T
    radius = np.minimum(2.4, .25 * np.sqrt(np.maximum(0., area)))
    angle = rng.uniform(0, 2 * np.pi, selected.size)
    shift = radius * np.sqrt(rng.random(selected.size))
    x = np.clip(x + shift * np.cos(angle) / flow.dx, -.5, flow.nx - .5)
    y = np.clip(y + shift * np.sin(angle) / flow.dy, -.5, flow.ny - .5)
    release = np.ceil(1000 * np.array([t for t, _ in events])[selected] - 1e-9).astype(int)
    height_dm = np.clip(np.rint(height * 10), 0, 65535).astype(int)
    fall_ms = np.rint(1000 * np.sqrt(2 * .1 * height_dm / 9.81)).astype(int)
    kind = (rng.random(selected.size) > .63).astype(int)
    style = rng.integers(0, 256, selected.size)
    heading = rng.uniform(0, 2 * np.pi, selected.size)
    return x, y, release, height_dm, fall_ms, kind, style, heading


def integrate(flow, pieces):
    x, y, release, _, fall_ms, kind, style, yaw = pieces
    contact = release + fall_ms
    tick_start = np.minimum(contact, flow.duration_ms) // TRACK_STEP_MS
    tick_count = math.ceil(flow.duration_ms / TRACK_STEP_MS) + 1
    keys = np.empty((tick_count, x.size, 4), dtype='<u2')
    vx, vy = np.zeros_like(x), np.zeros_like(y)
    expiry = np.full(x.size, NO_EXIT, dtype=np.int64)
    draft, drag = DRAFT_M[kind], DRAG[kind]

    for tick, from_ms in enumerate(range(0, tick_count * TRACK_STEP_MS, TRACK_STEP_MS)):
        if from_ms < int(tick_start.min()) * TRACK_STEP_MS:
            continue
        nearest_surface, column = flow.cell(x, y, from_ms)
        surface = flow.sample(x, y, from_ms, slice(0, 1))[:, 0]
        depth_dm = np.rint(np.where(nearest_surface > 0, surface, 0.)).astype(np.uint16)
        floats = np.rint(255 * np.clip((column - draft) / .18, 0, 1)).astype(np.uint16)
        keys[tick, :, 0] = np.rint((x + .5) / flow.nx * 65535)
        keys[tick, :, 1] = np.rint((y + .5) / flow.ny * 65535)
        keys[tick, :, 2] = depth_dm | (floats << 8)
        keys[tick, :, 3] = np.rint(np.remainder(yaw, 2 * np.pi) * (65536 / (2 * np.pi))).astype(np.uint32) & 65535

        to_ms = min(from_ms + TRACK_STEP_MS, flow.duration_ms)
        for start_ms in range(from_ms, to_ms, INTEGRATION_STEP_MS):
            end_ms = min(start_ms + INTEGRATION_STEP_MS, to_ms)
            idx = np.flatnonzero((contact < end_ms) & (expiry == NO_EXIT))
            if idx.size == 0:
                continue
            dt = (end_ms - np.maximum(start_ms, contact[idx])) * .001
            xx, yy = x[idx], y[idx]
            immersion = np.clip((flow.column(xx, yy, end_ms) - draft[idx]) / .18, 0., 1.)
            drift = (flow.sample(xx, yy, end_ms, slice(1, 3)) - 128.) * .15
            pull = -np.expm1(-drag[idx] * immersion * dt)
            damp = np.exp(-7. * (1. - immersion) * dt)
            east = (vx[idx] + pull * (drift[:, 0] - vx[idx])) * damp
            north = (vy[idx] + pull * (drift[:, 1] - vy[idx])) * damp
            tx, ty = xx + dt * east / flow.dx, yy + dt * north / flow.dy
            can_drift = (
                (flow.column(.5 * (xx + tx), .5 * (yy + ty), end_ms) > draft[idx])
                & (flow.column(tx, ty, end_ms) > draft[idx])
                & (immersion > 0)
            )
            outside = (tx < -.5) | (tx > flow.nx - .5) | (ty < -.5) | (ty > flow.ny - .5)
            expiry[idx[can_drift & outside]] = end_ms
            x[idx] = np.where(can_drift, np.clip(tx, -.5, flow.nx - .5), xx)
            y[idx] = np.where(can_drift, np.clip(ty, -.5, flow.ny - .5), yy)
            vx[idx], vy[idx] = np.where(can_drift, east, 0.), np.where(can_drift, north, 0.)
            heading = np.arctan2(north, east)
            turn = .58 * np.sin(2 * (heading - yaw[idx]))
            tumble = .22 * np.sin(yaw[idx] + .17 * xx + .37 * yy + .09 * style[idx])
            yaw[idx] += dt * can_drift * immersion * np.minimum(1., np.hypot(east, north)) * (turn + tumble)

    return keys, tick_start, expiry


def encode(flow, pieces):
    if not pieces:
        return struct.pack('<4sHHII', b'DBR1', 0, TRACK_STEP_MS, flow.duration_ms, 0)
    _, _, release, height_dm, fall_ms, kind, style, _ = pieces
    keys, starts, expiry = integrate(flow, pieces)
    headers = bytearray()
    samples = bytearray()
    offset = 0
    for i, start in enumerate(starts):
        stop = keys.shape[0] if expiry[i] == NO_EXIT else math.ceil(expiry[i] / TRACK_STEP_MS) + 1
        points = keys[start:stop, i]
        changed = np.flatnonzero(np.any(points[1:] != points[:-1], axis=1))
        count = int(changed[-1]) + 2 if changed.size else 1
        headers.extend(struct.pack('<IIIHHHBB', release[i], expiry[i], offset,
                                   count, fall_ms[i], height_dm[i], kind[i], style[i]))
        samples.extend(points[:count].tobytes())
        offset += count
    return struct.pack('<4sHHII', b'DBR1', release.size, TRACK_STEP_MS, flow.duration_ms, offset) + headers + samples


def build(domain, out, max_pieces):
    flow = Flow(domain)
    pieces = seed_pieces(domain, flow, max_pieces)
    payload = encode(flow, pieces)
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=out, delete=False) as temp:
        temp_path = Path(temp.name)
        try:
            with gzip.GzipFile(filename='', mode='wb', fileobj=temp, mtime=0) as compressed:
                compressed.write(payload)
            temp.flush()
            target = out / 'debris.bin.gz'
            os.replace(temp_path, target)
        finally:
            temp_path.unlink(missing_ok=True)
    print(f'{domain.name}: {len(pieces[0]) if pieces else 0} pieces, {target.stat().st_size:,} gzip bytes')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('domain', type=Path, help='directory with the hydraulic fields, houses and collapse events')
    parser.add_argument('out', type=Path, help='site asset directory')
    parser.add_argument('--max-pieces', type=int, default=MAX_PIECES)
    args = parser.parse_args()
    if not 1 <= args.max_pieces <= 8000:
        parser.error('--max-pieces must be between 1 and 8000')
    build(args.domain, args.out, args.max_pieces)


if __name__ == '__main__':
    main()
