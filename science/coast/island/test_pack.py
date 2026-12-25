from __future__ import annotations

import gzip
import hashlib
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pack import SEA_SENTINEL, _gzip_bytes, pack_arrays


class IslandPackTests(unittest.TestCase):
    def setUp(self):
        # 8x8 fixture exercises the 4x4 sea aggregation and flat id ordering.
        self.bed = np.full((8, 8), -10, dtype="<f4")
        self.mask = np.zeros((8, 8), dtype="u1")
        self.mask[2:6, 1:5] = 1
        self.mask[2:6, 5:7] = 2
        self.h = np.zeros((3, 8, 8), dtype="<f4")
        self.h[0, 0:2, 0:4] = 0.2
        self.h[0, 2, 1] = 0.05
        self.h[1, 3, 2] = 1.234
        self.h[2, 5, 4] = 0.049
        self.load = np.full((8, 8), 65535, dtype="<u2")
        self.load[self.mask == 1] = 100

    def test_sea_mean_wet_eta_sentinel_and_land_selection(self):
        packed, stats = pack_arrays(self.bed, self.mask, self.h, self.load, 10, 20)
        # Top-left block has 16 wet marine cells, each eta=-9.8 m.
        self.assertEqual(int(packed["sea"][0, 0, 0]), -980)
        self.assertEqual(int(packed["sea"][1, 0, 1]), SEA_SENTINEL)
        expected_ids = np.array([2 * 8 + 1, 3 * 8 + 2], dtype="<u4")
        np.testing.assert_array_equal(packed["indices"], expected_ids)
        np.testing.assert_array_equal(packed["depth"][:, 1], [0, 123, 0])
        self.assertEqual(int(packed["load"][2, 4]), 100)
        self.assertEqual(int(packed["load"][2, 5]), 65535)
        self.assertAlmostEqual(stats[1]["wetAreaKm2"], 0.0002)
        self.assertAlmostEqual(stats[1]["maxDepthM"], 1.234, places=3)

    def test_gzip_is_deterministic_and_digest_is_compressed_bytes(self):
        with tempfile.TemporaryDirectory() as temp:
            a, b = Path(temp) / "a.gz", Path(temp) / "b.gz"
            data = b"regional fields" * 100
            info_a, info_b = _gzip_bytes(a, data), _gzip_bytes(b, data)
            self.assertEqual(a.read_bytes(), b.read_bytes())
            self.assertEqual(info_a["sha256"], hashlib.sha256(a.read_bytes()).hexdigest())
            self.assertEqual(gzip.decompress(a.read_bytes()), data)
            self.assertEqual(info_a["sha256"], info_b["sha256"])

    def test_rejects_bad_mask_and_nonfinite_inputs(self):
        bad_mask = self.mask.copy()
        bad_mask[0, 0] = 3
        with self.assertRaisesRegex(ValueError, "mask.u8"):
            pack_arrays(self.bed, bad_mask, self.h, self.load, 10, 20)
        bad_h = self.h.copy()
        bad_h[0, 0, 0] = np.nan
        with self.assertRaisesRegex(ValueError, "NaN or infinity"):
            pack_arrays(self.bed, self.mask, bad_h, self.load, 10, 20)


if __name__ == "__main__":
    unittest.main()
