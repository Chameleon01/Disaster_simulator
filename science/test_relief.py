"""Offline fault and bathymetry tests for the H77 scenario."""
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory
import unittest

import numpy as np
from scipy.io import netcdf_file

from h77_model import CACHE, SOUTHEAST, make_fault, read_relief
from prepare import unpack_relief


class TestH77Inputs(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        CACHE.mkdir(exist_ok=True)
        unpack_relief()

    def test_file_geometry_depth_and_datum(self):
        relief = read_relief(CACHE / "etopo60.nc")
        self.assertEqual(relief.z.shape, (660, 840))
        self.assertTrue(np.allclose(relief.bounds, (111, -16, 125, -5), rtol=0, atol=1e-10))
        self.assertEqual(relief.z.min(), -7156.6875)

    def test_rejects_corrupted_elevation(self):
        with TemporaryDirectory() as temporary:
            corrupted = Path(temporary) / "bad.nc"
            copyfile(CACHE / "etopo60.nc", corrupted)
            with netcdf_file(corrupted, "a") as file:
                file.variables["z"][10, 12] = -99999
            with self.assertRaisesRegex(ValueError, "Relief contains no data"):
                read_relief(corrupted)

    def test_fault_geometry_moment_and_sign(self):
        fault = make_fault()
        np.testing.assert_allclose(fault.corners[3], (*SOUTHEAST, 1000), atol=1e-8, rtol=0)
        self.assertGreater(fault.corners[2][1], SOUTHEAST[1])
        self.assertAlmostEqual(fault.Mo() / 1e21, 2.688)
        self.assertEqual(fault.rake, -70)
        dz = fault.okada(np.array([118.77]), np.array([-11.65, -10.95]), set_dtopo=False).dZ
        self.assertGreater(dz[0, 0, 0], 0)
        self.assertLess(dz[0, 1, 0], 0)


if __name__ == "__main__":
    unittest.main()
