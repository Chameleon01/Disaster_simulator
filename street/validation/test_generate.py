"""Lightweight validation tests for the street replay generator."""

import gzip
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "street" / "validation" / "generate.py"
PUBLIC = ROOT / "public" / "street" / "coupled"

spec = importlib.util.spec_from_file_location("street_validation_generate", SCRIPT)
if spec is None or spec.loader is None:
    raise RuntimeError(f"Cannot load generator module at {SCRIPT}")
generate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(generate)


class ParameterParsingTests(unittest.TestCase):
    def parse(self, payload):
        return generate.parse_parameters(io.StringIO(payload))

    def test_defaults_and_explicit_values(self):
        self.assertEqual(
            self.parse("{}"),
            {"amplitude": 2.4, "duration": 5.3, "drawdown": 1.0, "direction": 0.0, "resistance": 1.0},
        )
        self.assertEqual(
            self.parse('{"amplitude": 3, "duration": 6.25, "drawdown": 0.5, "direction": -12}'),
            {"amplitude": 3.0, "duration": 6.25, "drawdown": 0.5, "direction": -12.0, "resistance": 1.0},
        )

    def test_inclusive_parameter_bounds(self):
        for values in (
            {"amplitude": 0.5, "duration": 3, "drawdown": 0, "direction": -25, "resistance": .75},
            {"amplitude": 7, "duration": 8, "drawdown": 2, "direction": 25, "resistance": 1.25},
        ):
            with self.subTest(values=values):
                self.assertEqual(self.parse(json.dumps(values)), {k: float(v) for k, v in values.items()})

    def test_rejects_out_of_range_values(self):
        invalid = (
            {"amplitude": 0.499}, {"amplitude": 7.001},
            {"duration": 2.999}, {"duration": 8.001},
            {"drawdown": -0.001}, {"drawdown": 2.001},
            {"direction": -25.001}, {"direction": 25.001},
            {"resistance": .749}, {"resistance": 1.01}, {"resistance": 1.251},
        )
        for values in invalid:
            with self.subTest(values=values), self.assertRaises(ValueError):
                self.parse(json.dumps(values))

    def test_rejects_non_numeric_non_finite_unknown_and_malformed_input(self):
        invalid = (
            '{"amplitude": true}', '{"amplitude": false}', '{"amplitude": "2.4"}',
            '{"amplitude": null}', '{"amplitude": NaN}', '{"duration": Infinity}',
            '{"surge": 2.4}', '{"amplitude": 2.4, "amplitude": 3.0}',
            '[2.4]', 'not json',
        )
        for payload in invalid:
            with self.subTest(payload=payload), self.assertRaises(ValueError):
                self.parse(payload)


class SolverChecks(unittest.TestCase):
    def test_openings_follow_the_structural_event_at_the_next_sample(self):
        with tempfile.TemporaryDirectory() as folder:
            raw = Path(folder)
            def events(pair):
                (raw / "events.csv").write_text(
                    "0," + pair + "\n" + "".join(f"{i},-1,0\n" for i in range(1, 25)))
            for pair in ("26.2916666667,106", "26.5,106"):
                events(pair)
                coupling = generate.read_coupling(raw, {"resistance": .75})
                self.assertEqual(coupling["openings"], [26.5] + [None] * 24)
                self.assertEqual(coupling["resistance"], .75)
            for pair in ("26.2916666667,105", "26.5,107", "26.5,0", "-1,1", "nan,106", "61,244"):
                events(pair)
                with self.subTest(pair=pair), self.assertRaises(ValueError):
                    generate.read_coupling(raw, {})

    def test_retries_only_the_cfl_guard_on_a_finer_time_grid(self):
        run = subprocess.CompletedProcess
        result = "max_cfl_2d=0.54\nmax_initial_boundary_deviation=0.17\n"
        attempts = [
            run([], 0), run([], generate.CFL_RETRY_STATUS),
            run([], 0), run([], 0, stdout=result),
        ]
        with tempfile.TemporaryDirectory() as directory, patch.object(generate.subprocess, "run", side_effect=attempts):
            folder = Path(directory)
            params = generate.parse_parameters(io.StringIO("{}"))
            raw, step, cfl, deviation = generate.simulate(folder, generate.SOURCE.read_text(), params)
            self.assertEqual((raw, step, cfl, deviation), (folder / ".cache", .005, .54, .17))
            code = (folder / "bore.cpp").read_text()
            self.assertIn("step<=12000", code)
            self.assertIn("step%50==0", code)

    def test_refuses_to_overwrite_any_existing_dataset(self):
        with tempfile.TemporaryDirectory() as folder:
            archive = Path(folder) / "bore.i16.gz"
            archive.write_bytes(b"existing")
            with self.assertRaisesRegex(ValueError, "assente o vuota"):
                generate.generate(Path(folder), {})
            self.assertEqual(archive.read_bytes(), b"existing")


@unittest.skipUnless(
    os.environ.get("RUN_STREET_GENERATOR_INTEGRATION") == "1",
    "set RUN_STREET_GENERATOR_INTEGRATION=1 to run the full solver",
)
class GeneratorIntegrationTests(unittest.TestCase):
    def test_default_replay_matches_checked_in_fields(self):
        with tempfile.TemporaryDirectory(prefix="street-generator-") as temporary:
            output = Path(temporary) / "generated"
            result = subprocess.run(
                [sys.executable, str(SCRIPT), str(output)],
                input="{}\n",
                text=True,
                capture_output=True,
                cwd=ROOT,
                check=False,
            )
            self.assertEqual(result.returncode, 0, result.stderr or result.stdout)
            self.assertEqual(
                {path.name for path in output.iterdir()},
                {"bore.i16.gz", "flow.i16.gz", "summary.json"},
            )
            report = json.loads((output / "summary.json").read_text())
            self.assertEqual(report, json.loads(result.stdout))
            reference_report = json.loads((PUBLIC / "summary.json").read_text())
            self.assertEqual(report["coupling"], reference_report["coupling"])
            self.assertEqual(report["metrics"], reference_report["metrics"])
            self.assertEqual(report["metrics"]["roadPeakDepthMeters"], 2.641)
            self.assertEqual(report["metrics"]["maximumInlandReachMeters"], 125.5)
            self.assertFalse(report["metrics"]["landBoundaryReached"])
            self.assertLessEqual(report["maximumCfl2D"], report["cflLimit"])
            self.assertAlmostEqual(report["initialBoundaryDeviationMeters"], .22477, places=5)
            for field in ("bore", "flow"):
                with self.subTest(field=field):
                    with gzip.open(output / f"{field}.i16.gz", "rb") as generated:
                        generated_hash = hashlib.file_digest(generated, "sha256").digest()
                    with gzip.open(PUBLIC / f"{field}.i16.gz", "rb") as reference:
                        reference_hash = hashlib.file_digest(reference, "sha256").digest()
                    self.assertEqual(generated_hash, reference_hash)


if __name__ == "__main__":
    unittest.main()
