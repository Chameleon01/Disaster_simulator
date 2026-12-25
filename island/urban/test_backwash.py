import gzip
import json
from pathlib import Path
import struct
from tempfile import TemporaryDirectory
import unittest

import numpy as np

from island.urban.backwash import Flow, LAND, NEVER, SAMPLE, SEA, STRANDED, Seeds, pack_chunk, seed, simulate


class BackwashTest(unittest.TestCase):
    def setUp(self):
        workspace = TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.folder = Path(workspace.name)
        meta = dict(width=12, height=8, dxM=100, dyM=100, stepS=20, durationS=120)
        (self.folder / 'solver.json').write_text(json.dumps(meta))
        (self.folder / 'bed.json').write_text(json.dumps(dict(width=12, height=8, bounds=[0, 0, 12, 8])))
        bed = np.ones((8, 12), dtype='<f4')
        bed[:, 6:] = -10
        bed.tofile(self.folder / 'bed.f32')
        (bed > 0).astype('u1').tofile(self.folder / 'mask.u8')
        water = np.ones((7, 8, 12), dtype='<f4')
        water[:, :, 6:] = 9.6
        water[2:5, :3, :6] = 0
        water.tofile(self.folder / 'frame.f32')
        velocities = np.zeros((7, 8, 12, 2), dtype='<i2')
        velocities[..., 0] = 4000
        velocities[..., 1] = 400
        velocities[:, :, 0, 0] = -4000
        velocities.tofile(self.folder / 'uv.i16')
        self.flow = Flow(self.folder)

    def test_advection_dry_support_refloating_and_exit(self):
        seeds = Seeds(np.array([3.5, 2.5, .25]), np.array([4.5, 1.5, 5.5]), np.array([4, 7, 4]),
                      np.full(3, .08), np.full(3, 1.5), np.zeros(3), 3)
        frames, stats, returned, exited = simulate(self.flow, seeds)
        np.testing.assert_array_equal(frames[0]['state'], 0)
        self.assertEqual(frames[1, 0]['state'], LAND)
        self.assertGreater(frames[1, 0]['y'], frames[0, 0]['y'])
        self.assertEqual(frames[-1, 0]['state'], SEA)
        self.assertAlmostEqual(int(frames[-1, 0]['z']), -40, delta=1)
        self.assertLess(returned[0], NEVER)
        self.assertEqual(stats[-1]['returned'], 1)
        self.assertEqual(frames[2, 1]['state'], STRANDED)
        self.assertEqual(frames[3, 1]['x'], frames[4, 1]['x'])
        self.assertGreater(frames[6, 1]['x'], frames[4, 1]['x'])
        self.assertEqual(frames[5, 1]['state'], LAND)
        self.assertEqual(frames[-1, 2]['state'], 0)
        self.assertLess(exited[2], NEVER)
        self.assertEqual(stats[-1]['exited'], 1)

    def test_centroid_source_and_chunk_clock(self):
        centroids = self.folder / 'centres.i32.gz'
        points = [[3_500_000, 3_500_000], [3_500_000, 6_500_000], [6_500_000, 3_500_000], [-1, 1]]
        centroids.write_bytes(gzip.compress(np.array(points, dtype='<i4').tobytes()))
        threshold = self.folder / 'load-threshold.u16'
        times = np.full((8, 12), NEVER, dtype='<u2')
        times[4, 3], times[1, 3], times[4, 6] = 4, 7, 4
        times.tofile(threshold)
        seeds = seed(self.flow, centroids, threshold, 8)
        other = seed(self.flow, centroids, threshold, 8)
        self.assertEqual(seeds.candidates, 2)
        self.assertEqual(len(seeds.x), 8)
        np.testing.assert_array_equal(seeds.x, other.x)
        np.testing.assert_array_equal(seeds.y, other.y)
        frames, _, _, _ = simulate(self.flow, seeds)
        packet, count, tiles = pack_chunk(frames, seeds.release, 0, 120, 20)
        self.assertEqual(count, 8)
        self.assertEqual(struct.unpack_from('<4sHHI', packet), (b'BWS1', 7, 8, 0))
        dtype = np.dtype([('id', '<u2'), ('release', '<u2'), ('samples', SAMPLE, (7,))])
        records = np.frombuffer(packet, dtype=dtype, offset=12)
        for record in records:
            self.assertEqual(record['release'], seeds.release[record['id']])
            np.testing.assert_array_equal(record['samples'], frames[:, record['id']])
        self.assertEqual(sum(tile['count'] for tile in tiles), 8)


if __name__ == '__main__':
    unittest.main()
