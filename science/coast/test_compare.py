"""Exercise physical gates and metrics without requiring solver output."""
import json
from pathlib import Path
import unittest

import numpy as np

from compare import TIMES, check_neighbours, metrics, replay_error, summarize
from experiment import SITES, SIM, position, probes
from replay import Replay


class CoastTests(unittest.TestCase):
    def test_centres_and_support(self):
        self.assertEqual(len(SITES), 24)
        self.assertEqual(len({p[0] for p in SITES}), len(SITES))
        self.assertEqual(len({p[3:5] for p in SITES}), len(SITES))
        self.assertEqual({p[2] for p in SITES if p[-1]}, set("NEWS"))
        self.assertEqual(sum(p[-1] for p in SITES), 10)
        self.assertEqual(len({p[0] for p in probes("fine")}), 120)
        ref = json.loads((SIM / "h77-probes.json").read_text())["stations"]
        for old in ref[:2]:
            site = next(p for p in SITES if p[0] == old["id"])
            self.assertEqual(position(*site[3:5]), (old["longitude"], old["latitude"]))
        awang_s = next(p for p in SITES if p[0] == "awang-s")
        self.assertLess(position(*awang_s[3:5])[1], ref[2]["latitude"])

    def test_first_sustained_signed_departure(self):
        eta = np.full(len(TIMES), 0.12)
        eta[1:7] += 0.1  # six samples span only 25 s
        eta[7:14] -= 0.07
        result = summarize(TIMES, eta)
        self.assertEqual(result["arrivalS"], 35)
        self.assertEqual(result["arrivalSign"], "negative")
        self.assertAlmostEqual(result["peakM"], 0.22)
        self.assertAlmostEqual(result["troughM"], 0.05)
        eta[7:14] = 0.12
        self.assertIsNone(summarize(TIMES, eta)["arrivalS"])

    def test_small_waves_are_not_relative_or_zero_arrivals(self):
        small = np.zeros(len(TIMES))
        signal = np.arange(len(TIMES)) / 1000
        pair = metrics((small, summarize(TIMES, small)), (signal, summarize(TIMES, signal)))
        self.assertEqual(pair["crestChangeM"], 0.9)
        self.assertIsNone(pair["crestChangeFraction"])
        self.assertIsNone(pair["arrivalChangeS"])
        self.assertIsNone(pair["sameArrivalSign"])

    def test_dry_neighbour_and_different_time_are_rejected(self):
        g = np.zeros((5, 6))
        g[:, 2] = 10
        cells = [g.copy() for _ in range(4)]
        self.assertEqual(check_neighbours(g, cells), 0)
        for column, value in [(2, 5), (5, 0.01), (1, 2)]:
            changed = g.copy()
            changed[-1, column] = value
            with self.assertRaises(ValueError):
                check_neighbours(g, cells[:3] + [changed])

    def test_signed_replay_and_missing_are_distinct(self):
        lon, lat = position(0, 0)
        frame = Replay(np.array([[[-0.1]], [[0.0]]]), np.array([[-12.]]),
                       np.array([0, 45]), np.array([lon]), np.array([lat]))
        eta = np.zeros(len(TIMES))
        eta[0] = -0.102
        self.assertAlmostEqual(replay_error(frame, 0, 0, eta, 12), 0.002)
        with self.assertRaises(ValueError):
            replay_error(frame, 0, 0, -eta, 12)
        frame.eta_m[-1, 0, 0] = np.nan
        with self.assertRaises(ValueError):
            replay_error(frame, 0, 0, eta, 12)


if __name__ == "__main__":
    unittest.main()
