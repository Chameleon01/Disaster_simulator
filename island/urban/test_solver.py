"""Synthetic checks for the urban shallow-water solver.

Run with `bay/.venv/bin/python island/urban/test_solver.py`. The test suite
builds the solver and writes small synthetic inputs in temporary directories.
"""

from __future__ import annotations

from dataclasses import dataclass
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

import numpy as np


SOURCE = Path(__file__).with_name("swe.cpp").resolve()
FRAME_SECONDS = 4


@dataclass(frozen=True)
class Replay:
    frames: np.ndarray
    onset: np.ndarray
    metrics: dict

    @property
    def depth(self):
        return self.frames[..., 0]

    @property
    def velocity(self):
        return self.frames[..., 1:3].astype(np.int16) - 128


def beach():
    """Return a flat inland plain behind a shallow, uniformly sloping beach."""
    slope = np.clip((np.arange(56) - 19.5) * 0.32, -6.0, 0.4)
    return np.broadcast_to(slope[:, None], (56, 36)).copy()


class SolverTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        compiler = shutil.which("clang++")
        if compiler is None:
            raise RuntimeError("clang++ is required to test the urban SWE solver")
        build = tempfile.TemporaryDirectory(prefix="urban-swe-build-")
        cls.addClassCleanup(build.cleanup)
        cls.binary = Path(build.name) / "swe"
        result = subprocess.run(
            [compiler, "-std=c++17", "-O3", str(SOURCE), "-o", str(cls.binary)],
            capture_output=True, text=True, timeout=120,
        )
        if result.returncode:
            raise RuntimeError(f"solver compilation failed:\n{result.stderr}")

    def run_case(self, bed, *, edge="S", dx=5, dy=5, amplitude=4, duration=32,
                 mode=0, seconds=112, cover=None, strength=None):
        if cover is None:
            cover = np.zeros_like(bed)
        if strength is None:
            strength = np.full_like(bed, 25_000)
        ny, nx = bed.shape
        with tempfile.TemporaryDirectory(prefix="urban-swe-case-") as tmp:
            case = Path(tmp)
            for name, field in (("bed", bed), ("cover", cover), ("strength", strength)):
                self.assertEqual(field.shape, bed.shape)
                np.asarray(field, dtype="<f4").tofile(case / f"{name}.f32")
            arguments = [case, nx, ny, dx, dy, edge, amplitude, duration, mode, seconds]
            run = subprocess.run(
                [str(self.binary), *map(str, arguments)],
                capture_output=True, text=True, timeout=30,
            )
            self.assertEqual(run.returncode, 0, f"{run.stderr}\n{run.stdout}")
            raw = np.fromfile(case / "frames.rgba", dtype=np.uint8)
            expected = (seconds // FRAME_SECONDS + 1, ny, nx, 4)
            self.assertEqual(raw.size, np.prod(expected), "unexpected frame file size")
            frames = raw.reshape(expected)
            onset = np.fromfile(case / "onset.f32", dtype="<f4").reshape(ny, nx)
            metrics = json.loads((case / "metrics.json").read_text())
        land = (bed >= 0).astype(np.uint8) * 255
        np.testing.assert_array_equal(frames[..., 3], np.broadcast_to(land, frames.shape[:3]))
        self.assertTrue(np.isfinite(onset).all(), "non-finite crossing time")
        self.assertTrue(np.all((onset == -1) | ((onset >= 0) & (onset <= seconds))))
        self.assert_finite_metrics(metrics)
        self.assertGreater(metrics["steps"], 0)
        self.assertGreater(metrics["maxCfl"], 0)
        self.assertLessEqual(metrics["maxCfl"], 0.701)
        volume = metrics["initialM3"] + abs(metrics["boundaryM3"])
        self.assertLessEqual(abs(metrics["residualM3"]), 5e-5 * volume)
        return Replay(frames, onset, metrics)

    def assert_finite_metrics(self, value):
        if isinstance(value, dict):
            for field, item in value.items():
                with self.subTest(metric=field):
                    self.assert_finite_metrics(item)
        elif isinstance(value, list):
            for item in value:
                self.assert_finite_metrics(item)
        elif isinstance(value, float):
            self.assertTrue(np.isfinite(value), f"non-finite metric {value}")

    def test_lake_at_rest_over_irregular_bed(self):
        y, x = np.mgrid[:31, :43]
        bed = -3 + 2.6 * np.sin(x * 0.68) * np.cos(y * 0.53)
        bed += 5.8 * np.exp(-((x - 27) ** 2 + (y - 16) ** 2) / 110)
        # Use a sharp wet-dry step as well as the smooth shoal.
        bed[16:19, 3:8] = 5
        cover = np.where(bed > 0, 0.8, 0)
        replay = self.run_case(bed, amplitude=0, cover=cover, mode=1)
        self.assertTrue(np.any(bed > 0) and np.any(bed < 0))
        np.testing.assert_array_equal(replay.depth, 0)
        np.testing.assert_array_equal(replay.velocity, 0)
        np.testing.assert_array_equal(replay.onset, -1)

    def test_quarter_turn_rotates_inundation_and_velocity(self):
        bed = beach()
        bed[11:25, 5:10] += 0.85
        cover = np.zeros_like(bed)
        cover[22:32, 24:29] = 0.72
        south = self.run_case(bed, cover=cover, dx=4, dy=5)
        # Rows start in the south. This maps (east, north) to (north, -east).
        west = self.run_case(
            np.rot90(bed), cover=np.rot90(cover), dx=5, dy=4, edge="W",
        )
        expected_depth = np.rot90(south.depth, axes=(1, 2)).astype(np.int16)
        self.assertGreater(int(south.depth[:, bed > 0].max()), 2)
        self.assertGreater(int(np.abs(south.velocity[..., 0]).max()), 2)
        self.assertGreater(int(np.abs(south.velocity[..., 1]).max()), 2)
        self.assertLessEqual(int(np.abs(west.depth - expected_depth).max()), 1)
        east = np.rot90(south.velocity[..., 1], axes=(1, 2))
        north = -np.rot90(south.velocity[..., 0], axes=(1, 2))
        self.assertLessEqual(int(np.abs(west.velocity[..., 0] - east).max()), 1)
        self.assertLessEqual(int(np.abs(west.velocity[..., 1] - north).max()), 1)

    def test_obstacles_change_flow_and_feedback_starts_after_failure(self):
        bed = beach()
        cover = np.zeros_like(bed)
        cover[20:40, 6:30] = 0.82
        strong = np.full_like(bed, 1e9)
        weak = np.where(cover > 0, 150, strong)
        fixed = self.run_case(bed, cover=cover, strength=weak, mode=0)
        feedback = self.run_case(bed, cover=cover, strength=weak, mode=1)
        no_buildings = self.run_case(bed, cover=cover, strength=weak, mode=2)
        intact = self.run_case(bed, cover=cover, strength=strong, mode=1)
        changed = feedback.onset >= 0
        self.assertTrue(changed.any(), "pulse never crossed the weak resistance")
        self.assertTrue(np.all((cover[changed] > 0) & (bed[changed] > 0)))
        np.testing.assert_array_equal(intact.onset, -1)
        np.testing.assert_array_equal(fixed.frames, intact.frames)
        first = float(feedback.onset[changed].min())
        times = np.arange(len(feedback.frames)) * FRAME_SECONDS
        before = times < first
        self.assertGreater(np.count_nonzero(before), 1)
        np.testing.assert_array_equal(fixed.frames[before], feedback.frames[before])
        self.assertTrue(np.any(fixed.frames[~before, ..., :3] != feedback.frames[~before, ..., :3]),
                        "reducing drag after failure did not change the replay")
        self.assertTrue(np.any(fixed.frames[..., :3] != no_buildings.frames[..., :3]),
                        "building cover did not change the replay")

    def test_high_dry_step_blocks_an_otherwise_wetting_pulse(self):
        bed = beach()
        clear = self.run_case(bed)
        bed[23:26, :] = 18
        blocked = self.run_case(bed)
        self.assertGreater(int(clear.depth[:, 26:, :].max()), 2)
        self.assertGreater(int(blocked.depth[:, 20:23, :].max()), 2)
        np.testing.assert_array_equal(blocked.depth[:, 23:, :], 0)
        np.testing.assert_array_equal(blocked.velocity[:, 23:, :], 0)

    def test_strong_pulse_wets_and_drains_shallow_cells(self):
        bed = beach()
        bed[17:23, 8:28] = -0.15
        bed[24:28, 4:15] += 1.6
        bed[32:39, 6:31] += 2.4
        cover = np.zeros_like(bed)
        cover[bed > 0] = 1.0
        replay = self.run_case(bed, cover=cover, amplitude=8, duration=20, mode=1)
        land_depth = replay.depth[:, bed > 0].astype(np.int16)
        self.assertGreater(int(land_depth.max()), 5)
        self.assertTrue(np.any(land_depth.max(axis=0) > land_depth[-1] + 2),
                        "water never receded in any previously wet cell")


if __name__ == "__main__":
    unittest.main(verbosity=2)
