"""Compact checks of the standalone flow archive and its replay conventions."""
from __future__ import annotations

import gzip
import hashlib
from pathlib import Path
import tempfile
import unittest

import numpy as np

from pack_mega import _marine_velocity
from wide_currents import _marine, _signed_byte, pack_currents


class WideCurrentTests(unittest.TestCase):
    def test_signed_saturation(self):
        result, count = _signed_byte(np.array([-16900, -125, 63, 15875, 16000], "<i2"))
        np.testing.assert_array_equal(result, [-127, -1, 1, 127, 127])
        self.assertEqual(count, 2)

    def test_marine_matches_mega(self):
        rng = np.random.default_rng(7)
        mask = rng.integers(0, 3, size=(12, 8))
        depth = rng.integers(0, 2, size=mask.shape).astype("<f4")
        uv = rng.integers(-12000, 12000, size=mask.shape + (2,), dtype="<i2")
        result, count = _marine(uv, (mask == 0) & (depth > 0.001))
        np.testing.assert_array_equal(result, _marine_velocity(depth, mask, uv))
        self.assertEqual(count, 0)

    def test_frame_order_masks_and_hashes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            indices = np.array([2, 24], "<u4")
            (root / "indices.u32.gz").write_bytes(gzip.compress(indices.tobytes()))
            mask = np.zeros((4, 8), "u1")
            mask.ravel()[indices] = 1
            mask.tofile(root / "mask.u8")
            frame = np.zeros((2, 4, 8), "<f4")
            frame[1].ravel()[[0, 1, 2, 24]] = 2
            frame.tofile(root / "frame.f32")
            uv = np.zeros(frame.shape + (2,), "<i2")
            uv[1].reshape(-1, 2)[[0, 1, 2, 24, 6]] = [
                (250, -750), (500, -250), (0, 125), (-17000, 250), (15000, 5000)
            ]
            uv.tofile(root / "uv.i16")
            files = {"indices": {"file": "indices.u32.gz"}}
            manifest = dict(width=8, height=4, frames=2, landCount=2, files=files)
            pack_currents(root, root, manifest)
            self.assertFalse((root / "manifest.json").exists())
            self.assertEqual(manifest["velocityGrid"]["landClippedComponents"], 1)
            expected = {"landFlow": [0, 1, -127, 2], "seaFlow": [3, -4, 0, 0]}
            for key, values in expected.items():
                data = (root / files[key]["file"]).read_bytes()
                self.assertEqual(hashlib.sha256(data).hexdigest(), files[key]["sha256"])
                arr = np.frombuffer(gzip.decompress(data), "i1")
                np.testing.assert_array_equal(arr, [0, 0, 0, 0] + values)
            (root / "uv.i16").write_bytes(b"")
            with self.assertRaisesRegex(ValueError, "uv.i16"):
                pack_currents(root, root, manifest)


if __name__ == "__main__":
    unittest.main()
