"""Tests for the urban solver input contract.

Run from the project root with:
    bay/.venv/bin/python -m unittest island.urban.test_inputs
"""
import gzip
import json
import math
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from contextlib import redirect_stdout
from io import StringIO

import numpy as np
from PIL import Image
import rasterio
from rasterio.transform import from_bounds
from shapely.geometry import Polygon, box

from island.urban.inputs import (
    BAY, ETOPO, DSM, ROOT, SITES,
    Grid, build_domain, built_inputs, connected_sea, read_land, read_raster,
    site_bounds, terrain_bed,
)


class UrbanInputsTest(unittest.TestCase):
    def test_dimensions_and_fractional_centres(self):
        bay = Grid.build('kuta', (-2950, -2950, 3150, 3000), 'bay', 10)
        self.assertEqual((bay.nx, bay.ny, bay.dx, bay.dy), (610, 595, 10., 10.))
        self.assertEqual(bay.index(-2945, -2945), (0, 0))
        self.assertEqual(bay.index(3145, 2995), (609, 594))
        site = json.loads(SITES.read_text())[0]
        grid = Grid.build(site['id'], site_bounds(site), 'lonlat', 10)
        self.assertEqual(grid.bounds, (116.063, -8.594, 116.117, -8.558))
        self.assertEqual((grid.nx, grid.ny), (594, 400))
        expected_dy = (grid.bounds[3] - grid.bounds[1]) * 6_371_000 * math.pi / (180 * 400)
        self.assertAlmostEqual(grid.dy, expected_dy)
        self.assertEqual(grid.index(grid.dx / 2, grid.dy / 2), (0., 0.))
        with self.assertRaises(ValueError):
            Grid.build('x', (0, 0, 20, 20), 'bay', float('nan'))

    def test_source_raster_and_coast_rows_increase_from_south(self):
        bounds = (116., -9., 116.002, -8.998)
        grid = Grid('test', 2, 2, 100, 100, bounds, 'lonlat')
        source = np.array([[1, 2], [3, 4]], dtype=np.float32)
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'source.tif'
            with rasterio.open(path, 'w', driver='GTiff', width=2, height=2,
                               count=1, dtype='float32', crs='EPSG:4326',
                               transform=from_bounds(*bounds, 2, 2)) as dataset:
                dataset.write(source, 1)
            np.testing.assert_array_equal(read_raster(path, grid), source[::-1])

            mask = Path(directory) / 'source.png'
            pixels = np.zeros((2, 2, 3), dtype=np.uint8)
            pixels[0, 0, 0] = pixels[1, 1, 0] = 255
            Image.fromarray(pixels).save(mask)
            np.testing.assert_array_equal(read_land(mask, 'R', bounds, grid, 255),
                                          [[False, True], [True, False]])

    def test_footprint_union_area_holes_and_orientation(self):
        grid = Grid.build('test', (0, 0, 20, 20), 'bay', 10)
        nw = Polygon(box(0, 10, 10, 20).exterior.coords,
                     [box(2.5, 12.5, 7.5, 17.5).exterior.coords])
        cover, houses = built_inputs(grid, [
            ('southwest', box(0, 0, 10, 5), 5),
            ('overlap', box(0, 0, 5, 5), 2),
            ('northwest', nw, 4),
            ('northeast', box(12.5, 12.5, 17.5, 17.5), 3),
        ])
        np.testing.assert_array_equal(cover, [[.5, 0.], [.75, .25]])
        self.assertEqual(houses[0], ['southwest', 0., -.25, 50., 5.])
        self.assertEqual(houses[2], ['northwest', 0., 1., 75., 4.])
        self.assertEqual(houses[3], ['northeast', 1., 1., 25., 3.])

    def test_connected_sea_and_topographic_limits(self):
        land = np.ones((9, 9), dtype=bool)
        land[:, :4] = False
        land[4, 4] = False  # lateral connection to the sea
        land[5, 5] = False  # diagonally adjacent only
        sea = connected_sea(land)
        self.assertTrue(sea[4, 4])
        self.assertFalse(sea[5, 5])
        etopo = np.full(land.shape, -100, dtype=np.float32)
        etopo[4, 4] = 5
        dsm = np.zeros_like(etopo)
        dsm[4, 6] = 10
        cover = np.ones_like(etopo)
        bed, marine, stats = terrain_bed(dsm, etopo, land, cover, (1000., 1000.))
        np.testing.assert_array_equal(marine, sea)
        self.assertEqual(stats['inlandWaterCells'], 1)
        self.assertEqual(stats['extrapolatedCells'], 1)
        self.assertTrue(np.all(bed[sea] < 0.))
        self.assertTrue(np.all(bed[~sea] > 0.))
        self.assertAlmostEqual(float(bed[5, 5]), .15)
        self.assertAlmostEqual(float(bed[4, 4]), -10.15, places=5)
        self.assertEqual(float(bed.min()), -45.)
        self.assertEqual(float(bed[4, 6]), 7.)

    @unittest.skipUnless(ETOPO.is_file() and DSM.is_file(), 'local geodata are absent')
    def test_sensitivity_outputs_register_inventory_and_signed_bed(self):
        cases = ('kuta', 'ampenan')
        with TemporaryDirectory() as directory:
            output = Path(directory)
            for name in cases:
                with self.subTest(site=name):
                    with redirect_stdout(StringIO()):
                        build_domain(name, 20., output)
                    folder = output / name
                    meta = json.loads((folder / 'grid.json').read_text())
                    nx, ny = meta['nx'], meta['ny']
                    bed = np.fromfile(folder / 'bed.f32', dtype='<f4').reshape(ny, nx)
                    cover = np.fromfile(folder / 'cover.f32', dtype='<f4').reshape(ny, nx)
                    houses = json.loads((folder / 'houses.json').read_text())
                    self.assertEqual(set(meta), {'id', 'nx', 'ny', 'dx', 'dy', 'bounds', 'crs'})
                    self.assertEqual(meta['id'], name)
                    self.assertLess(abs(meta['dx'] - 20.), .1)
                    self.assertLess(abs(meta['dy'] - 20.), .1)
                    self.assertTrue(np.isfinite(bed).all())
                    self.assertTrue(np.all((cover >= 0) & (cover <= 1)))
                    self.assertGreater(np.count_nonzero(cover), 0)
                    self.assertTrue(np.all((bed < 0) | (bed >= .15)))
                    for id, cx, cy, area, height in houses:
                        self.assertGreaterEqual(cx, -.5)
                        self.assertGreaterEqual(cy, -.5)
                        self.assertLess(cx, nx - .5)
                        self.assertLess(cy, ny - .5)
                        self.assertGreater(area, 0)
                        self.assertGreater(height, 0)

                    if name == 'kuta':
                        buildings = json.loads((BAY / 'features.json').read_text())['buildings']
                        expected_ids = {building['id'] for building in buildings}
                        self.assertEqual(meta['bounds'], [-2950, -2950, 3150, 3000])
                        self.assertEqual(meta['crs'], 'bay')
                        self.assertTrue(np.all(bed[0] < 0))
                        self.assertTrue(np.all(bed[-1] > 0))
                    else:
                        expected_ids = set()
                        for tile in (ROOT / 'public/island' / name).glob('*.json.gz'):
                            with gzip.open(tile, 'rt') as source:
                                expected_ids.update(str(record[0]) for record in json.load(source)['houses'])
                        self.assertEqual(meta['crs'], 'lonlat')
                        self.assertTrue(np.all(bed[:, 0] < 0))
                        self.assertTrue(np.all(bed[:, -1] > 0))
                    self.assertEqual({row[0] for row in houses}, expected_ids)
                    self.assertEqual(len(houses), len(expected_ids))


if __name__ == '__main__':
    unittest.main()
