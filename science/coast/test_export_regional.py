from __future__ import annotations

import gzip
import json
from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np

SCIENCE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCIENCE))
sys.path.insert(0, str(SCIENCE / "coast"))

from export_regional import export_regional
from h77_model import CACHE, read_relief


class RegionalExportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.work = CACHE / "h77"
        if not (cls.work / "fort.b0100").exists():
            raise unittest.SkipTest("Optional comparison requires the original 101 GeoClaw H77 frames")
        cls.relief = read_relief(CACHE / "etopo60.nc")

    def test_cached_h77_export_matches_replay_geometry_and_probe_series(self):
        with tempfile.TemporaryDirectory(prefix="c-test-export-", dir=SCIENCE.parent / ".cache") as temp:
            output = Path(temp)
            source = {"scenarioId": "test", "title": "test source", "epicenter": [118.378, -11.164]}
            manifest = export_regional(self.work, output, "/sim/test-run", source, self.relief)
            self.assertEqual(manifest["grid"]["width"], 420)
            self.assertEqual(manifest["grid"]["height"], 360)
            self.assertTrue(all(v.startswith("/sim/test-run/") for v in (
                manifest["eta"]["url"], manifest["topography"]["url"], manifest["probes"]["url"])))
            eta = np.frombuffer(gzip.decompress((output / "eta.i16.gz").read_bytes()), dtype="<i2")
            self.assertEqual(eta.size, 101 * 360 * 420)
            self.assertIn(-32768, eta)
            public = SCIENCE.parent / "public" / "sim"
            original_eta = np.frombuffer(gzip.decompress((public / "h77-eta.i16.gz").read_bytes()), dtype="<i2")
            original_bed = np.frombuffer(gzip.decompress((public / "h77-elevation.i16.gz").read_bytes()), dtype="<i2")
            actual_bed = np.frombuffer(gzip.decompress((output / "elevation.i16.gz").read_bytes()), dtype="<i2")
            np.testing.assert_array_equal(eta, original_eta)
            np.testing.assert_array_equal(actual_bed, original_bed)
            probes = json.loads((output / "probes.json").read_text())
            self.assertEqual(probes["timesS"][0], 0)
            self.assertEqual(probes["timesS"][-1], 4500)
            self.assertEqual([p["id"] for p in probes["stations"]], ["kuta", "seger", "awang"])
            original = json.loads((public / "h77-probes.json").read_text())
            for station, ref in zip(probes["stations"], original["stations"], strict=True):
                self.assertEqual(station["etaM"], ref["etaM"])
                self.assertEqual(station["arrivalS"], ref["arrivalS"])
                np.testing.assert_allclose(np.array(station["hM"]) - station["etaM"],
                                           station["depthM"], rtol=0, atol=0.0001)
                self.assertEqual(station["uMps"][0], 0)
                self.assertEqual(station["vMps"][0], 0)
                self.assertGreater(max(map(abs, station["vMps"])), 0)
                self.assertEqual(station["replayRow"], int(( -7 - station["latitude"]) / (1 / 60)))
                self.assertEqual(station["replayColumn"], int((station["longitude"] - 114) / (1 / 60)))
                for key in ("etaM", "uMps", "vMps", "hM"):
                    self.assertEqual(len(station[key]), 901)
                self.assertTrue(np.isfinite(station["hM"]).all())
                self.assertGreater(station["hM"][-1], 0)
                self.assertTrue(np.isfinite(station["etaM"]).all())
            self.assertLessEqual(manifest["validation"]["replayMaxQuantizationErrorM"], 0.0025001)


if __name__ == "__main__":
    unittest.main()
