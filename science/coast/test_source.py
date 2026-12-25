import math
import unittest

import numpy as np

from science.coast.source import MU_PA, make_source


def request(**changes):
    value = {
        "longitude": 116.2, "latitude": -8.9, "magnitude": 7.0,
        "lengthKm": 80.0, "widthKm": 30.0, "topDepthKm": 5.0,
        "strikeDeg": 270.0, "dipDeg": 45.0, "rakeDeg": -90.0,
        "mode": "magnitude",
    }
    value.update(changes)
    return value


class SourceTests(unittest.TestCase):
    def test_magnitude_mode_uses_requested_magnitude_and_derived_slip(self):
        fault, source = make_source(request())
        expected_moment = 10 ** (1.5 * 7 + 9.1)
        self.assertAlmostEqual(fault.Mo(), expected_moment, delta=expected_moment * 1e-12)
        self.assertAlmostEqual(source["fault"]["momentMagnitude"], 7.0, places=12)
        self.assertAlmostEqual(fault.slip, expected_moment / (MU_PA * fault.length * fault.width))
        self.assertEqual(source["epicenter"], [116.2, -8.9])

    def test_slip_mode_uses_requested_slip_and_reports_derived_magnitude(self):
        fault, source = make_source(request(mode="slip", slipM=2.0, magnitude=9.0))
        self.assertEqual(fault.slip, 2.0)
        self.assertAlmostEqual(fault.Mo(), MU_PA * 80_000 * 30_000 * 2)
        self.assertAlmostEqual(source["fault"]["momentMagnitude"],
                               (math.log10(fault.Mo()) - 9.1) / 1.5)

    def test_centroid_and_top_depth_match_real_geoclaw_geometry(self):
        fault, source = make_source(request(dipDeg=90.0, rakeDeg=0.0))
        corners = np.asarray(fault.corners)
        self.assertTrue(np.allclose(corners[:, :2], source["faultPolygon"]))
        self.assertEqual(fault.dip, 89.999)
        self.assertEqual(source["fault"]["requestedDipDeg"], 90.0)
        self.assertAlmostEqual(fault.depth - fault.width / 2 * math.sin(math.radians(fault.dip)), 5_000)
        self.assertAlmostEqual(source["fault"]["topDepthKm"], 5.0)
        self.assertAlmostEqual(source["fault"]["bottomDepthKm"],
                               5.0 + 30.0 * math.sin(math.radians(89.999)), places=5)
        deformation = fault.okada(np.array([116.2, 116.21, 116.2]),
                                  np.array([-8.9, -8.9, -8.89]), set_dtopo=False).dZ
        self.assertTrue(np.all(np.isfinite(deformation)))
        self.assertLess(float(np.max(np.abs(deformation))), 1.0)

    def test_rejects_bad_schema_and_values(self):
        for bad in (
            request(unexpected=1), request(longitude=True), request(latitude=float("nan")),
            request(latitude=float("inf")), request(mode="slip"), request(magnitude=5.9),
            request(slipM=0.0), request(longitude=113.9),
        ):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    make_source(bad)


if __name__ == "__main__":
    unittest.main()
