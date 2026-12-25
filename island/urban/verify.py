"""Compare each distributed urban animation to its original solver frames."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path

from simulate import ROOT, CACHE, EDGES


def verify(directory, baseline):
    meta = json.loads((directory/'manifest.json').read_text())
    size = 4 * meta['grid']['nx'] * meta['grid']['ny']
    current = 0
    with (baseline/'frames.rgba').open('rb') as stream:
        for packet in meta['packets']:
            assert packet['start'] == current
            path = directory / packet['file']
            data = gzip.decompress(path.read_bytes())
            assert len(data) == packet['count'] * size, path
            assert hashlib.sha256(data).hexdigest() == packet['sha256'], path
            previous = 0
            for offset in range(0, len(data), size):
                frame = data[offset:offset+size]
                if packet['encoding'] == 'xor':
                    previous ^= int.from_bytes(frame, 'little')
                    frame = previous.to_bytes(size, 'little')
                assert frame == stream.read(size), (path, current)
                current += 1
        assert current == meta['grid']['frames'] and not stream.read(1)
    assert meta['metrics'] == json.loads((baseline/'metrics.json').read_text())
    assert dict(total=meta['total'], events=meta['events']) == json.loads((baseline/'events.json').read_text())
    print(f'{directory.name} · {current} frames verified')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--assets', type=Path, default=ROOT/'public')
    parser.add_argument('--baseline', type=Path, default=CACHE)
    args = parser.parse_args()
    for site in EDGES:
        verify(args.assets/'island/urban'/site, args.baseline/site)
