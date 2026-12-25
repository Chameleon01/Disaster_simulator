"""Solve a small-amplitude plane pulse over uniform depth and check c = sqrt(gH)."""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np

from h77_export import write_json
from h77_model import CACHE, EARTH_RADIUS, GRAVITY, Relief, prepare, run


def verify(work: Path, threads: int) -> dict:
    west, south, east, north = 113, -0.2, 121, 0.2
    spacing = 1 / 60
    longitude = west + spacing * (np.arange(480) + 0.5)
    latitude = south + spacing * (np.arange(24) + 0.5)
    depth = 4000.0
    relief = Relief(
        longitude, latitude, np.full((latitude.size, longitude.size), -depth),
        spacing, (west, south, east, north),
    )
    x0, x1, x2 = 116.0, 117.0, 117.9
    amplitude, sigma = 0.05, 0.055

    def gaussian(x: np.ndarray, _y: np.ndarray) -> np.ndarray:
        return amplitude * np.exp(-0.5 * ((x - x0) / sigma) ** 2)

    probes = ((1, "first", "first", x1, 0), (2, "second", "second", x2, 0))
    prepare(work, relief, 1300, probe_only=True, initial_eta=gaussian, probes=probes)
    run(work, threads)
    peak_times = []
    peak_values = []
    for number, *_ in probes:
        trace = np.loadtxt(work / f"gauge{number:05}.txt")
        times, eta = trace[:, 1], trace[:, -1]
        index = int(np.argmax(eta))
        if not 0 < index < times.size - 1 or not 0.01 < eta[index] < 0.04:
            raise ValueError("The propagating test pulse was not detected")
        # Sub-step estimate of the discrete peak time from three adjacent samples.
        portion = slice(index - 1, index + 2)
        a, b, _ = np.polyfit(times[portion] - times[index], eta[portion], 2)
        peak_times.append(float(times[index] - b / (2 * a)))
        peak_values.append(float(eta[index]))
    analytical = float(np.sqrt(GRAVITY * depth))
    measured = float(EARTH_RADIUS * np.deg2rad(x2 - x1) / (peak_times[1] - peak_times[0]))
    relative_error = abs(measured - analytical) / analytical
    if relative_error > 0.02:
        raise ValueError(f"Unexpected wave speed error of {relative_error:.2%}")
    return {
        "status": "pass", "uniformDepthM": depth, "initialPulseAmplitudeM": amplitude,
        "analyticSpeedMps": analytical, "measuredSpeedMps": measured,
        "peakTimesS": peak_times, "peakValuesM": peak_values, "relativeError": relative_error,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work", type=Path, default=CACHE / "wave-speed")
    parser.add_argument("--threads", type=int, default=2)
    args = parser.parse_args()
    work = args.work.resolve()
    result = verify(work, args.threads)
    write_json(work / "verification.json", result)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
