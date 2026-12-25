from __future__ import annotations

import gzip
import hashlib
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pack_mega import _marine_velocity, _beach_ids, _coarse_eta, _stream_gzip
from pack import SEA_SENTINEL


class MegaPackTests(unittest.TestCase):
    def test_marine_currents_use_wet_cells_and_keep_south_positive(self):
        h = np.zeros((4, 8))
        h[0, :3] = 1
        mask = np.zeros(h.shape, dtype='u1')
        mask[0, 2] = 1
        uv = np.full(h.shape + (2,), 1000, dtype='<i2')
        uv[0, :2] = [[-125, 250], [-375, 750]]
        np.testing.assert_array_equal(_marine_velocity(h, mask, uv), [[[-2, 4], [0, 0]]])

    def test_coarse_eta_wet_only_mean_and_sentinel(self):
        bed = np.full((6, 6), -10, dtype="<f4")
        mask = np.zeros((6, 6), dtype="u1")
        h = np.zeros((6, 6), dtype="<f4")
        h[0, 0] = 0.5
        h[0, 1] = 1.5
        mask[4:, 4:] = 1
        h[4:, 4:] = 99
        out = _coarse_eta(h, bed, mask, 3)
        self.assertEqual(out.shape, (2, 2))
        self.assertEqual(int(out[0, 0]), -900)  # mean of -9.5 and -8.5 m
        self.assertEqual(int(out[0, 1]), SEA_SENTINEL)
        self.assertEqual(int(out[1, 1]), SEA_SENTINEL)  # land cells excluded

    def test_beach_ids_are_all_shallow_ocean_sorted_north_first(self):
        bed = np.array([[-20, -20.01, 0], [-3, -100, -1]], dtype="<f4")
        mask = np.array([[0, 0, 1], [0, 0, 2]], dtype="u1")
        ids = _beach_ids(bed, mask)
        np.testing.assert_array_equal(ids, np.array([0, 3], dtype="<u4"))

    def test_streaming_gzip_records_hash_of_compressed_data(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "stream.gz"
            info = _stream_gzip(path, [b"first", b"second", bytes(range(64))])
            self.assertEqual(info["sha256"], hashlib.sha256(path.read_bytes()).hexdigest())
            self.assertEqual(gzip.decompress(path.read_bytes()), b"firstsecond" + bytes(range(64)))


if __name__ == "__main__":
    unittest.main()
