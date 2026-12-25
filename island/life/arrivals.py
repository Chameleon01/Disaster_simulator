"""Extract first inundation times from the packaged urban replay frames."""

import gzip
import hashlib
import json
import math
import re
from pathlib import Path

import numpy as np


ROOT = Path(__file__).resolve().parents[2] / 'public' / 'island'
SITES = ('kuta', 'ampenan', 'lembar', 'tanjung', 'labuhan')
PACKET_FRAMES = 6
NEVER_WET = 65535


def geographic_bounds(grid):
    west, south, east, north = grid['bounds']
    if grid['id'] == 'kuta' and grid['crs'] == 'bay':
        west, east = (116.28 + x / 109995 for x in (west, east))
        south, north = (-8.899 + y / 110605 for y in (south, north))
    elif grid['crs'] != 'lonlat':
        raise ValueError(f"{grid['id']}: unsupported coordinate system")
    if not (-180 <= west < east <= 180 and -90 <= south < north <= 90):
        raise ValueError(f"{grid['id']}: invalid geographic bounds")
    return [west, south, east, north]


def decode_packet(folder, packet, nx, ny, start, count):
    name = packet['file']
    encoding = packet['encoding']
    if (packet['start'] != start or packet['count'] != count
            or encoding not in ('xor', 'rgba')
            or not re.fullmatch(rf'frames-{start:03d}-[a-f0-9]{{16}}\.rgba\.gz', name)):
        raise ValueError(f'{folder.name}: invalid reference to packet {start}')
    size = count * nx * ny * 4
    with gzip.open(folder / name, 'rb') as stream:
        raw = stream.read(size + 1)
    if len(raw) != size or hashlib.sha256(raw).hexdigest() != packet['sha256']:
        raise ValueError(f'{folder.name}: size or checksum mismatch in {name}')
    frames = np.frombuffer(raw, dtype=np.uint8).reshape(count, ny, nx, 4)
    return np.bitwise_xor.accumulate(frames, axis=0) if encoding == 'xor' else frames


def arrivals(site):
    folder = ROOT / 'urban' / site
    manifest = json.loads((folder / 'manifest.json').read_bytes())
    grid = manifest['grid']
    nx, ny = grid['nx'], grid['ny']
    dt, frame_count = grid['dt'], grid['frames']
    if (manifest['version'] != 1 or grid['id'] != site
            or any(type(n) is not int or n < 1 for n in (nx, ny, frame_count))
            or nx * ny > 1_000_000 or type(dt) not in (int, float)
            or not math.isfinite(dt) or dt <= 0 or int(dt) != dt
            or (frame_count - 1) * dt >= NEVER_WET):
        raise ValueError(f'{site}: incompatible replay grid or frame times')
    bounds = geographic_bounds(grid)
    packets = manifest['packets']
    starts = range(0, frame_count, PACKET_FRAMES)
    if len(packets) != len(starts):
        raise ValueError(f'{site}: incomplete packet list')

    first = np.full((ny, nx), NEVER_WET, dtype='<u2')
    # Urban packets are already south first. Red stores depth in decimetres on
    # land (A=255) and positive surface anomaly at sea (A=0).
    for packet, start in zip(packets, starts):
        count = min(PACKET_FRAMES, frame_count - start)
        for offset, frame in enumerate(decode_packet(folder, packet, nx, ny, start, count)):
            reached = (frame[..., 3] == 255) & (frame[..., 0] >= 1)
            first[reached & (first == NEVER_WET)] = (start + offset) * int(dt)

    raw = first.tobytes()
    metadata = dict(id=site, nx=nx, ny=ny, dt=dt, bounds=bounds, sha256=hashlib.sha256(raw).hexdigest())
    wet = first[first != NEVER_WET]
    summary = f'{site}: {wet.size:,} / {first.size:,} cells'
    if wet.size:
        summary += f', first arrivals {int(wet.min())}–{int(wet.max())} s'
    return metadata, gzip.compress(raw, mtime=0), summary


def main():
    outputs = [arrivals(site) for site in SITES]
    destination = ROOT / 'life'
    destination.mkdir(parents=True, exist_ok=True)
    for metadata, compressed, summary in outputs:
        site = metadata['id']
        (destination / f'{site}.arrival.gz').write_bytes(compressed)
        (destination / f'{site}.json').write_text(json.dumps(metadata, separators=(',', ':')) + '\n')
        print(summary)


if __name__ == '__main__':
    main()
