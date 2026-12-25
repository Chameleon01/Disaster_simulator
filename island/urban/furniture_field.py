"""Derive compact WGS84 furniture histories from the existing local replays.

Nearest-cell reduction to about 40 m preserves the source's 4 s clock,
0.1 m depth encoding and 0.15 m/s velocity encoding. Offshore columns restore
still-water depth from the local bed and retain only the exported positive
surface anomaly. These histories drive illustrative transport.
"""

import argparse
import gzip
import hashlib
import json
from pathlib import Path
import struct

import numpy as np


ROOT = Path(__file__).resolve().parents[2]
SITES = ('ampenan', 'kuta', 'labuhan', 'lembar', 'tanjung')
STRIDE = 4
HEADER = struct.Struct('<4s4H4d')


def grid_bounds(grid):
    west, south, east, north = grid['bounds']
    if grid['crs'] == 'lonlat':
        return west, south, east, north
    if grid['id'] == 'kuta' and grid['crs'] == 'bay':
        # Match the browser's Bay metre frame in district/source.ts.
        return (116.28 + west / 109995, -8.899 + south / 110605,
                116.28 + east / 109995, -8.899 + north / 110605)
    raise ValueError(f"Unexpected replay coordinates: {grid['crs']}")


def centers(size):
    reduced = (size + STRIDE - 1) // STRIDE
    return np.floor((np.arange(reduced) + 0.5) * size / reduced).astype(np.intp)


def reduced_frames(replay, manifest, iy, ix):
    grid = manifest['grid']
    nx, ny = grid['nx'], grid['ny']
    field = np.empty((grid['frames'], iy.size, ix.size, 3), dtype=np.uint8)
    n = 0
    for packet in manifest['packets']:
        data = gzip.decompress((replay / packet['file']).read_bytes())
        if hashlib.sha256(data).hexdigest() != packet['sha256'] or packet['start'] != n:
            raise ValueError(f"Bad replay packet: {packet['file']}")
        shape = (packet['count'], ny, nx, 4)
        frame = np.frombuffer(data, dtype=np.uint8).reshape(shape)[:, iy[:, None], ix, :3]
        if packet['encoding'] == 'xor':
            frame = np.bitwise_xor.accumulate(frame, axis=0)
        elif packet['encoding'] != 'rgba':
            raise ValueError(f"Unknown encoding: {packet['encoding']}")
        field[n:n + packet['count']] = frame
        n += packet['count']
    if n != grid['frames']:
        raise ValueError('Incomplete replay clock')
    return field


def build(site, replay_root, cache, output):
    replay = replay_root / site
    manifest = json.loads((replay / 'manifest.json').read_text())
    grid = manifest['grid']
    nx, ny = grid['nx'], grid['ny']
    iy, ix = centers(ny), centers(nx)
    field = reduced_frames(replay, manifest, iy, ix)
    bed = np.fromfile(cache / site / 'bed.f32', '<f4').reshape(ny, nx)[iy[:, None], ix]
    if not np.isfinite(bed).all():
        raise ValueError(f'{site}: invalid bed elevations')
    # Centimetres for the bed, with sign separate at nearly zero depth.
    elevations = np.rint(bed * 100).clip(-32768, 32767).astype('<i2')
    marine = (bed < 0).astype(np.uint8)
    wet = (field[..., 0] > 0) | (elevations < -5)
    first = np.where(wet.any(axis=0), wet.argmax(axis=0), 255).astype(np.uint8)
    if field.shape[0] >= 255 or int(grid['dt']) != grid['dt']:
        raise ValueError(f'{site}: unsupported replay clock')
    header = HEADER.pack(b'FWH1', ix.size, iy.size, field.shape[0], int(grid['dt']), *grid_bounds(grid))
    raw = b''.join((header, elevations.tobytes(), marine.tobytes(), first.tobytes(), field.tobytes()))
    compressed = gzip.compress(raw, compresslevel=6, mtime=0)
    if len(compressed) > 5_000_000:
        raise ValueError(f'{site}: archive exceeds download budget')
    output.mkdir(parents=True, exist_ok=True)
    target = output / f'{site}.bin.gz'
    target.write_bytes(compressed)
    print(f'{site}: {ix.size} × {iy.size}, {len(compressed) / 1_000_000:.2f} MB', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--site', action='append', choices=SITES)
    parser.add_argument('--replays', type=Path, default=ROOT / 'public/island/urban')
    parser.add_argument('--cache', type=Path, default=ROOT / '.cache/d-urban')
    parser.add_argument('--output', type=Path, default=ROOT / 'public/island/furniture')
    args = parser.parse_args()
    for name in args.site or SITES:
        build(name, args.replays, args.cache, args.output)
