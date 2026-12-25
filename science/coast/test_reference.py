"""Optional audit of the original one-hour 30″ run and its four near-dry cells."""
import json
import unittest

import numpy as np

from experiment import OUT, WORK, model, relief
from h77_export import geo_frame, law_file, parse_meta, read_series


def negative_initial_depths(folder):
    # geo_frame rightly rejects this legacy file. Read interiors here solely
    # to diagnose why, without ever exporting negative depths or ghost values.
    meta = parse_meta(folder / "fort.t0000")
    if float(meta[0]) != 0 or int(meta[1]) != 4 or meta[6] != "binary32":
        raise ValueError("Unexpected initial data")
    ghost = int(meta[5])
    patches = np.asarray(parse_meta(folder / "fort.q0000"), dtype=float).reshape(int(meta[2]), 8)
    negatives = []
    with (folder / "fort.b0000").open("rb") as file:
        for _, level, mx, my, *_ in patches:
            if level != 1:
                raise ValueError("Expected single-level output")
            nx, ny = int(mx) + 2 * ghost, int(my) + 2 * ghost
            data = np.fromfile(file, dtype=np.float32, count=nx * ny * 4).reshape(ny, nx, 4)
            h = data[ghost:ghost + int(my), ghost:ghost + int(mx), 0]
            negatives.extend(h[h < 0].tolist())
        if file.read(1):
            raise ValueError("Unexpected data after patches")
    return negatives


class LegacyChecks(unittest.TestCase):
    @unittest.skipUnless((model.CACHE / "h77-refined/fort.b0000").exists(), "Missing old 30″ case")
    def test_old_refinement(self):
        folder = model.CACHE / "h77-refined"
        negative = negative_initial_depths(folder)
        self.assertEqual(len(negative), 4)
        self.assertAlmostEqual(min(negative), -0.001478564, places=8)
        data = json.loads((OUT / "series.json").read_text())
        common = np.asarray(data["timesS"][:720])
        self.assertEqual(common[-1], 3595)
        for number, identifier in ((1, "kuta"), (2, "seger")):
            old = read_series(law_file(folder, number), common)
            series = next(s for s in data["stations"] if s["id"] == identifier)
            np.testing.assert_allclose(old, series["fine"][:720], rtol=0, atol=0.000001)

    @unittest.skipUnless((WORK / "fine/fort.b0000").exists(), "Missing new 30″ case")
    def test_awang_has_dry_support(self):
        grid = relief(30)
        _, values = geo_frame(WORK / "fine", 0, grid)
        _, _, _, lon, lat = model.PROBES[2]
        support = values[np.ix_(abs(grid.latitude - lat) < 0.51 * grid.spacing,
                                abs(grid.longitude - lon) < 0.51 * grid.spacing)]
        bed = support[:, :, 3] - support[:, :, 0]
        self.assertEqual(bed.shape, (2, 2))
        self.assertEqual(int(np.sum(bed >= 0)), 1)
        self.assertAlmostEqual(float(bed.max()), 3.60164, places=4)


if __name__ == "__main__":
    unittest.main()
