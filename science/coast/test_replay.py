"""Focused offline tests for the published H77 replay reader."""
from __future__ import annotations

import gzip
import hashlib
import json
from pathlib import Path
import tempfile
import unittest

import numpy as np

from replay import load_replay


SIM = Path(__file__).resolve().parents[2] / "public" / "sim"


def _write_asset(folder: Path, filename: str, raw: bytes) -> dict:
    packed = gzip.compress(raw, mtime=0)
    (folder / filename).write_bytes(packed)
    return {"url": "/sim/" + filename, "sha256": hashlib.sha256(packed).hexdigest(),
            "compressedBytes": len(packed)}


def _tiny_fixture(folder: Path) -> None:
    eta_raw = np.array([[[10, -32768], [-20, 30]], [[-5, -32768], [0, 15]]], dtype="<i2").tobytes()
    bed_raw = np.array([[-100, -6], [12, 90]], dtype="<i2").tobytes()
    eta = _write_asset(folder, "eta.gz", eta_raw)
    eta.update(dtype="int16-le", scaleM=0.01, dryValue=-32768, layout="time-major,row-major",
               timesS=[0, 45], units="m", positive="up", uncompressedBytes=len(eta_raw))
    bed = _write_asset(folder, "bed.gz", bed_raw)
    bed.update(scaleM=1, units="m", positive="up")
    (folder / "h77.json").write_text(json.dumps({
        "grid": {"west": 10, "east": 14, "south": -4, "north": 0,
                 "width": 2, "height": 2, "rowOrder": "north-to-south", "cellRegistration": "pixel"},
        "eta": eta, "topography": bed,
    }), encoding="utf-8")


class ReplayTests(unittest.TestCase):
    def test_original_asset_shape_axes_mask_and_sign(self):
        replay = load_replay(SIM)
        self.assertEqual(replay.eta_m.shape, (101, 360, 420))
        self.assertEqual(replay.bed_m.shape, (360, 420))
        self.assertEqual((replay.times_s[0], replay.times_s[-1]), (0, 4500))
        self.assertEqual((replay.lons[0], replay.lons[-1]), (114 + 7 / 840, 121 - 7 / 840))
        self.assertEqual((replay.lats[0], replay.lats[-1]), (-7 - 1 / 120, -13 + 1 / 120))
        self.assertTrue(np.isnan(replay.eta_m).any())
        self.assertTrue(np.isfinite(replay.eta_m).any())
        self.assertLess(float(np.nanmin(replay.eta_m)), 0)
        self.assertGreater(float(np.nanmax(replay.eta_m)), 0)
        self.assertLess(float(replay.bed_m.min()), 0)
        self.assertGreater(float(replay.bed_m.max()), 0)

    def test_small_fixture_decodes_pixel_centres_and_values(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            _tiny_fixture(folder)
            replay = load_replay(folder)
        np.testing.assert_allclose(replay.lons, [11, 13])
        np.testing.assert_allclose(replay.lats, [-1, -3])
        np.testing.assert_allclose(replay.eta_m[0, 0, 0], 0.1)
        self.assertTrue(np.isnan(replay.eta_m[0, 0, 1]))
        np.testing.assert_allclose(replay.bed_m, [[-100, -6], [12, 90]])

    def test_corrupted_compressed_payload_is_rejected_by_hash(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            _tiny_fixture(folder)
            with (folder / "eta.gz").open("ab") as stream:
                stream.write(b"x")
            with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                load_replay(folder)

    def test_manifest_order_mismatch_is_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            _tiny_fixture(folder)
            path = folder / "h77.json"
            manifest = json.loads(path.read_text())
            manifest["grid"]["rowOrder"] = "south-to-north"
            path.write_text(json.dumps(manifest))
            with self.assertRaisesRegex(ValueError, "grid order"):
                load_replay(folder)


if __name__ == "__main__":
    unittest.main()
