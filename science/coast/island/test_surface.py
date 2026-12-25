"""Regression checks for the public SWE elevations and first wave fronts.

The checkpoints were sampled independently in the original float32 solves.
These tests deliberately require only the published files, not those solves.
"""
import gzip
import hashlib
import json
import unittest
from pathlib import Path

import numpy as np


ROOT = Path(__file__).resolve().parents[3] / "public/coast"
NEVER = 65535
DRY = -32768
WIDTH, HEIGHT = 1200, 1040


class SurfaceTest(unittest.TestCase):
    def check_field(self, scenario):
        folder = ROOT / scenario
        manifest = json.loads((folder / "manifest.json").read_text())
        self.assertEqual(manifest["bounds"], [115.72, -9.095, 116.82, -8.14])
        self.assertEqual((manifest["width"], manifest["height"]), (WIDTH, HEIGHT))
        frames, step = manifest["frames"], manifest["stepS"]
        self.assertEqual(step, 20)
        info = manifest["surfaceGrid"]
        self.assertEqual((info["landThresholdM"], info["marineEtaThresholdM"]), (.05, .6))
        self.assertEqual(info["arrivalStepS"], step)

        def read(key, dtype):
            ref = manifest["files"][key]
            packed = (folder / ref["file"]).read_bytes()
            self.assertEqual(hashlib.sha256(packed).hexdigest(), ref["sha256"], key)
            return np.frombuffer(gzip.decompress(packed), dtype)

        mask = read("mask", "u1")
        z = read("elevation", "<f2")
        arrival = read("arrival", "<u2")
        self.assertEqual(mask.size, WIDTH * HEIGHT)
        self.assertEqual(z.size, mask.size)
        self.assertEqual(arrival.size, mask.size)
        self.assertTrue(np.isfinite(z).all())
        np.testing.assert_array_equal(z < 0, mask == 0)
        self.assertTrue((arrival[mask == 2] == NEVER).all())
        self.assertTrue((arrival[arrival != NEVER] <= (frames - 1) * step * 8).all())
        # Cross-check first land wetting without trying to recover the raw
        # sub-threshold depths, which are intentionally absent in the replay.
        ids = read("indices", "<u4")
        depth = read("depth", "<u2").reshape(frames, len(ids))
        np.testing.assert_array_equal(np.flatnonzero((mask == 1) & (arrival != NEVER)), ids)
        first = (depth >= 5).argmax(axis=0)
        self.assertTrue((first > 0).all())
        stamp = arrival[ids].astype(float) / 8
        self.assertTrue(((first - 1) * step <= stamp).all())
        self.assertTrue((stamp <= first * step).all())

        # Native coastal samples are signed eta in cm. A dry sentinel cannot
        # participate in a positive front. Allow the 0.5 cm rounding ambiguity
        # at a threshold that may fall between the 20 s snapshots.
        fine = read("fineIds", "<u4")
        self.assertEqual(info["fineCount"], fine.size)
        self.assertGreater(fine.size, 0)
        self.assertTrue((fine[1:] > fine[:-1]).all())
        self.assertTrue((mask[fine] == 0).all())
        if scenario == "mega":
            beach = read("beachIds", "<u4")
            self.assertEqual(np.intersect1d(fine, beach).size, 0)
        eta = read("fineEta", "<i2").reshape(frames, len(fine))
        self.assertTrue(((eta != DRY) & (eta < 0)).any())
        definite = (eta > 60).any(axis=0)
        upper = (eta > 60).argmax(axis=0) * step
        lower = ((eta >= 60).argmax(axis=0) - 1) * step
        stamp = arrival[fine].astype(float) / 8
        self.assertTrue((stamp[definite] <= upper[definite]).all())
        self.assertTrue((stamp[definite] >= lower[definite]).all())
        self.assertTrue((arrival[fine[(eta < 60).all(axis=0)]] == NEVER).all())

        # Row zero is north. These are points on the west and east edges,
        # off Kuta and in the adjacent land strip.
        for x, y, bed in [(0, 0, -1330.419), (1199, 1039, -507.528),
                          (670, 852, -28.2334), (662, 836, 2.1366)]:
            self.assertAlmostEqual(float(z[y * WIDTH + x]), bed, delta=abs(bed) * .0005)
        cell = 852 * WIDTH + 670
        k = np.searchsorted(fine, cell)
        self.assertEqual(fine[k], cell)
        return arrival.reshape(HEIGHT, WIDTH), eta[:, k]

    def test_mega(self):
        arrival, eta = self.check_field("mega")
        # Include the 4.783 cm predecessor at (662, 834). Interpolating from
        # the displayed zero instead would shift this crossing by over 1 s.
        for x, y, t in [(0, 1039, 192.288), (1199, 1039, 134.392),
                        (670, 852, 472.345), (662, 844, 596.874),
                        (662, 836, 681.224), (662, 834, 720.058),
                        (386, 469, 1715.425)]:
            self.assertAlmostEqual(float(arrival[y, x]) / 8, t, delta=.064, msg=(x, y))
        self.assertEqual(arrival[0, 1199], NEVER)
        np.testing.assert_array_equal(eta[[0, 30, 40, 60]], [-488, 879, 1562, 339])

    def test_four_boundaries(self):
        arrival, eta = self.check_field("island")
        for x, y, t in [(0, 0, 275.021), (1199, 0, 239.174),
                        (670, 852, 642.256), (662, 844, 686.011),
                        (662, 836, 740.171), (386, 469, 1008.056)]:
            self.assertAlmostEqual(float(arrival[y, x]) / 8, t, delta=.064, msg=(x, y))
        np.testing.assert_array_equal(eta[[0, 30, 40, 60]], [0, -279, 2204, -1766])


if __name__ == "__main__":
    unittest.main()
