"""Extract arrival times and fine coastal sea elevations from unchanged SWE output."""
import argparse
import json
from pathlib import Path

import numpy as np

from pack import _gzip_bytes, MIN_DEPTH, SEA_SENTINEL


def fringe(mask):
    """Twenty four-connected steps or less from the main island."""
    belt = mask == 1
    for _ in range(20):
        extended = belt.copy()
        extended[:, 1:] |= belt[:, :-1]
        extended[:, :-1] |= belt[:, 1:]
        extended[1:, :] |= belt[:-1, :]
        extended[:-1, :] |= belt[1:, :]
        belt = extended
    return belt & (mask == 0)


def pack_surface(work, out, manifest):
    w, h = manifest['width'], manifest['height']
    n, step = manifest['frames'], manifest['stepS']
    z = np.fromfile(work/'bed.f32', '<f4').reshape(h, w)
    mask = np.fromfile(work/'mask.u8', 'u1').reshape(h, w)
    if (work/'frame.f32').stat().st_size != n*h*w*4 or not np.isfinite(z).all():
        raise ValueError('Incomplete grid or depth history')
    frames = np.memmap(work/'frame.f32', mode='r', dtype='<f4', shape=(n, h, w))
    near = fringe(mask)
    if 'beachDepth' in manifest['files']:
        near &= z < -20  # The existing shallow-water archive already has full depth.
    ids = np.flatnonzero(near).astype('<u4')
    fine = np.empty((n, ids.size), '<i2')
    elevation = z.ravel()[ids]
    # Convert both conditions to a depth crossing. Dry land in the archived
    # replay is quantized to zero, so use the unrounded SWE frames instead.
    trigger = np.where(mask == 0, .6-z, MIN_DEPTH)
    arrival = np.full((h, w), 65535, dtype='<u2')
    previous = frames[0]
    for k, current in enumerate(frames):
        hit = (arrival == 65535) & (mask != 2) & (current >= trigger) & (previous < trigger)
        if hit.any():
            part = (trigger[hit]-previous[hit])/(current[hit]-previous[hit])
            arrival[hit] = np.rint((k-1+part)*step*8).astype('<u2')
        depth = current.ravel()[ids]
        cm = np.rint((depth+elevation)*100.)
        if np.any(np.abs(cm) > 32767):
            raise ValueError('Fine eta does not fit into signed centimetres')
        fine[k] = np.where(depth >= MIN_DEPTH, cm, SEA_SENTINEL)
        previous = current
    files = manifest['files']
    files['elevation'] = _gzip_bytes(out/'elevation.f16.gz', z.astype('<f2').tobytes())
    files['arrival'] = _gzip_bytes(out/'arrival.u16.gz', arrival.tobytes())
    files['fineIds'] = _gzip_bytes(out/'fine.u32.gz', ids.tobytes())
    files['fineEta'] = _gzip_bytes(out/'fine-eta.i16.gz', fine.tobytes())
    manifest['surfaceGrid'] = {
        'fineCount': int(ids.size), 'elevation': 'float16-le bed elevation in m relative to still water',
        'arrival': 'uint16-le, 1/8 s, 65535 never. First upward crossing linearly interpolated between saved depth frames',
        'landThresholdM': .05, 'marineEtaThresholdM': .6, 'arrivalStepS': step,
        'fineIds': 'uint32-le flat cell id, sea within 20 four-connected cells of Lombok, excluding existing beach ids',
        'fineEta': 'int16-le cm of signed surface elevation, frame-major, -32768 when depth < 5 cm',
    }


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('work', type=Path)
    parser.add_argument('out', type=Path)
    args = parser.parse_args()
    path = args.out/'manifest.json'
    manifest = json.loads(path.read_text())
    pack_surface(args.work, args.out, manifest)
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(manifest, indent=2, ensure_ascii=False)+'\n')
    tmp.replace(path)
    print(manifest['surfaceGrid'])
