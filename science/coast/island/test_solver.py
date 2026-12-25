"""Small independent checks for the regional shallow-water solver.

Run with ``python3 science/coast/island/test_solver.py``. Each case uses a
fresh temporary directory, so no project data or cache is changed.
"""

from __future__ import annotations

import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

import numpy as np


ROOT = Path(__file__).resolve().parents[3]
SOURCE = ROOT / "science/coast/island/solver.cpp"
G = 9.81
DRY_TOL = 1.0e-5


class SolverTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        compiler = shutil.which("g++-14") or shutil.which("g++")
        if not compiler or not SOURCE.is_file():
            raise unittest.SkipTest("solver.cpp or a C++ compiler is not available yet")
        cls.build_dir = tempfile.TemporaryDirectory(prefix="c-swe-test-build-")
        cls.binary = str(Path(cls.build_dir.name) / "solver")
        result = subprocess.run(
            [compiler, "-O3", "-fopenmp", "-std=c++17", str(SOURCE), "-o", cls.binary],
            capture_output=True,
            text=True,
            timeout=180,
        )
        if result.returncode:
            raise RuntimeError(f"solver compilation failed:\n{result.stderr}")

    @classmethod
    def tearDownClass(cls):
        if hasattr(cls, "build_dir"):
            cls.build_dir.cleanup()

    def run_case(
        self, bed, *, dx, dy=None, duration=8, step=1, amplitude=0.0, init=None, threads=1
    ):
        if duration != int(duration) or step != int(step):
            raise ValueError(
                "solver CLI currently accepts integer seconds for duration and frame step"
            )
        bed = np.asarray(bed, dtype="<f4", order="C")
        ny, nx = bed.shape
        dy = dx if dy is None else dy
        with tempfile.TemporaryDirectory(prefix="c-swe-test-") as td:
            work = Path(td)
            bed.tofile(work / "bed.f32")
            # The input contract calls for 0=water and 1=land.
            (bed >= 0).astype(np.uint8).tofile(work / "mask.u8")
            if init is not None:
                np.asarray(init, dtype="<f4", order="C").tofile(work / "init.f32")
            cmd = [
                self.binary,
                str(nx),
                str(ny),
                str(dx),
                str(dy),
                str(duration),
                str(step),
                str(amplitude),
                str(threads),
            ]
            run = subprocess.run(cmd, cwd=work, capture_output=True, text=True, timeout=90)
            self.assertEqual(run.returncode, 0, f"solver failed: {run.stderr}\n{run.stdout}")
            frame_path = work / "frame.f32"
            load_path = work / "load-threshold.u16"
            meta_path = work / "solver.json"
            self.assertTrue(frame_path.is_file(), "missing frame.f32")
            self.assertTrue(load_path.is_file(), "missing load-threshold.u16")
            self.assertTrue(meta_path.is_file(), "missing solver.json")
            raw = np.fromfile(frame_path, dtype="<f4")
            self.assertEqual(raw.size % (nx * ny), 0, "frame file is not whole grids")
            frames = raw.reshape(-1, ny, nx).copy()
            load = np.fromfile(load_path, dtype="<u2").reshape(ny, nx).copy()
            meta = json.loads(meta_path.read_text())
            self.assertEqual(
                frames.shape[0],
                int(round(duration / step)) + 1,
                "expected t0 and one frame per output interval",
            )
            return frames, load, meta

    def test_lake_at_rest_is_well_balanced(self):
        ny, nx = 32, 100
        bed = np.full((ny, nx), 2.0, dtype=np.float32)
        bed[8:24, 8:92] = -np.random.default_rng(1).uniform(0.1, 50.0, (16, 84))
        frames, load, meta = self.run_case(bed, dx=20, duration=6, step=1)
        expected = np.maximum(0, -bed)
        self.assertLess(
            float(np.max(np.abs(frames - expected))), 2e-4, "still lake changed appreciably"
        )
        self.assertTrue(
            np.all(load[bed >= 0] == 65535), "quiet land should never cross load threshold"
        )
        self.assertLessEqual(float(meta["maxCfl"]), 1.0 + 1e-6)
        self.assertLessEqual(abs(float(meta["relativeVolumeResidual"])), 1e-5)

    def test_impulse_remains_symmetric_in_closed_basin(self):
        ny, nx, dx = 40, 80, 20.0
        bed = np.full((ny, nx), 1.0, dtype=np.float32)
        bed[2:-2, 2:-2] = -12.0
        yy, xx = np.mgrid[:ny, :nx]
        cx, cy = (nx - 1) / 2, (ny - 1) / 2
        bump = np.exp(-((xx - cx) ** 2 + (yy - cy) ** 2) / (2 * 2.5**2)).astype(np.float32)
        bump[bed >= 0] = 0
        frames, _, meta = self.run_case(bed, dx=dx, duration=5, step=1, init=bump)
        final = frames[-1]
        wet = bed < 0
        self.assertLess(
            float(np.max(np.abs((final - final[:, ::-1])[wet]))),
            0.035,
            "east-west symmetry error too large",
        )
        self.assertLess(
            float(np.max(np.abs((final - final[::-1, :])[wet]))),
            0.035,
            "north-south symmetry error too large",
        )
        self.assertLessEqual(float(meta["maxRelativeVolumeResidual"]), 1.1e-7)

    def test_wave_speed_matches_linear_shallow_water_scale(self):
        # Long channel, reflective banks, a 10 cm Gaussian splits symmetrically.
        # Compare the two peak positions against the linear 1D solution.
        ny, nx, dx, depth, duration = 16, 701, 10.0, 25.0, 80
        bed = np.full((ny, nx), -depth, dtype=np.float32)
        bed[[0, -1], :] = 3.0
        x = (np.arange(nx) - nx // 2) * dx
        init = np.tile(0.1 * np.exp(-0.5 * (x / 150.0) ** 2), (ny, 1))
        fields, _, meta = self.run_case(
            bed, dx=dx, duration=duration, step=10, init=init, threads=3
        )
        expected = np.sqrt(G * depth) * duration
        for side in (-1, 1):
            wave = np.where(side * x > 0, fields[-1, ny // 2] - depth, 0)
            self.assertLess(abs(x[wave.argmax()] - side * expected), 0.02 * expected)
            self.assertGreater(wave.max(), 0.035)
        self.assertLess(meta["maxCfl"], 1)

    def test_open_boundary_preserves_rest_with_irregular_bed(self):
        yy, xx = np.mgrid[:50, :100]
        bed = (15 * np.cos(0.14 * xx) * np.sin(0.125 * yy) - 8).astype(np.float32)
        fields, load, meta = self.run_case(bed, dx=20, duration=100, step=10, threads=3)
        self.assertLess(float(np.max(np.abs(fields - fields[0]))), 1.0e-6)
        self.assertTrue(np.all(load == 65535))
        self.assertLess(abs(meta["maxRelativeVolumeResidual"]), 1.0e-10)

    def test_parallel_drag_threshold_is_reproducible(self):
        bed = np.full((24, 100), -12.0, dtype=np.float32)
        bed[:, 60:] = 0.4
        init = np.where(bed < 0, 9.0, 0.0)
        args = dict(dx=10, duration=30, step=1, init=init)
        fields, load, _ = self.run_case(bed, **args, threads=1)
        parallel, times, _ = self.run_case(bed, **args, threads=3)
        np.testing.assert_array_equal(parallel, fields)
        np.testing.assert_array_equal(times, load)
        self.assertTrue((load[bed < 0] == 65535).all())
        self.assertTrue((load[bed > 0] <= 30).any())

    def test_wetting_runs_up_a_positive_slope(self):
        ny, nx, dx = 24, 120, 10.0
        bed = np.full((ny, nx), 1.0, dtype=np.float32)
        # Deep reservoir to the left; a continuous planar beach rises to the right.
        bed[:, :24] = -8.0
        slope = np.linspace(-8.0, 0.5, nx - 24, dtype=np.float32)
        bed[:, 24:] = slope[None, :]
        # Raise the whole initially wet basin, so there is sustained volume to
        # drive a visible inundation front rather than a barely resolved pulse.
        init = np.full((ny, nx), 2.0, dtype=np.float32)
        init[bed >= 0] = 0
        frames, _, meta = self.run_case(bed, dx=dx, duration=60, step=1, init=init)
        # Ensure at least one formerly dry slope cell is wet above 5 cm.
        land_slope = bed > 0
        max_depth = np.max(frames[:, land_slope], axis=0)
        self.assertGreater(
            int(np.count_nonzero(max_depth > 0.05)), 0, "front did not wet any uphill land cell"
        )
        self.assertTrue(np.all(frames >= -DRY_TOL), "negative water depth in output")
        self.assertLessEqual(float(meta["maxCfl"]), 1.0 + 1e-6)


if __name__ == "__main__":
    unittest.main(verbosity=2)
