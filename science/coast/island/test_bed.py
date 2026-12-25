"""Contract checks for generated regional bed assets (run with unittest)."""
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from reference_grid import restore_grid

ROOT = Path(__file__).resolve().parents[3]


class BedAssetTest(unittest.TestCase):
    def check_asset(self, name, width, height):
        with tempfile.TemporaryDirectory() as tmp:
            archived = Path(tmp) / name
            restore_grid(archived)
            self.check_arrays(archived, width, height)
        # Validate regenerated inputs too, whenever a local run has produced them.
        local = ROOT / ".cache" / name
        if (local / "bed.json").exists():
            self.check_arrays(local, width, height)

    def check_arrays(self, folder, width, height):
        meta = json.loads((folder / "bed.json").read_text())
        bed = np.fromfile(folder / "bed.f32", dtype="<f4").reshape(height, width)
        mask = np.fromfile(folder / "mask.u8", dtype=np.uint8).reshape(height, width)
        self.assertEqual((meta["width"], meta["height"]), (width, height))
        self.assertTrue(np.isfinite(bed).all())
        self.assertTrue(np.isin(mask, [0, 1, 2]).all())
        self.assertTrue(np.all(bed[mask == 0] < 0))
        self.assertTrue(np.all(bed[mask != 0] >= 0))
        self.assertGreater(np.count_nonzero(mask == 1), 1000)
        self.assertGreater(np.count_nonzero(mask == 0), 1000)

    def test_main_grid(self):
        self.check_asset("c-swe", 1200, 1040)

    def test_alternate_bathy(self):
        self.check_asset("c-swe-bathy", 1200, 1040)

    def test_low_grid(self):
        self.check_asset("c-swe-low", 600, 520)


if __name__ == "__main__":
    unittest.main()
