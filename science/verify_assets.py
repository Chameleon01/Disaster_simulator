"""Verify the published H77 model-to-replay contract offline using the standard library."""
from __future__ import annotations

import argparse
from array import array
from hashlib import file_digest
import gzip
import json
from pathlib import Path
import sys


SCIENCE = Path(__file__).resolve().parent
DEFAULT_OUTPUT = SCIENCE.parent / "public/sim"


def check(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def read_asset(output: Path, asset: dict) -> Path:
    path = output / Path(asset["url"]).name
    with path.open("rb") as source:
        result = file_digest(source, "sha256").hexdigest()
    check(result == asset["sha256"], f"SHA-256 mismatch for {path.name}")
    return path


def signed_little_endian(payload: bytes) -> array:
    values = array("h")
    values.frombytes(payload)
    if sys.byteorder != "little":
        values.byteswap()
    return values


def verify(output: Path) -> dict:
    manifest = json.loads((output / "h77.json").read_text())
    grid, eta = manifest["grid"], manifest["eta"]
    width, height = grid["width"], grid["height"]
    check((width, height) == (420, 360), "Unexpected replay dimensions")
    check(grid["rowOrder"] == "north-to-south", "Unexpected row order")
    check(grid["cellRegistration"] == "pixel", "Unexpected grid registration")
    cell_count = width * height
    elevation_asset = read_asset(output, manifest["topography"])
    with gzip.open(elevation_asset, "rb") as file:
        elevation = signed_little_endian(file.read())
    check(len(elevation) == cell_count, "Unexpected elevation buffer size")
    check(eta["dtype"] == "int16-le" and eta["layout"] == "time-major,row-major",
          "Unexpected signed replay layout")
    check(eta["dryValue"] == -32768, "Unexpected dry code")
    check(eta["timesS"] == list(range(0, 4501, 45)), "Unexpected replay time axis")
    probes = json.loads(read_asset(output, manifest["probes"]).read_text())
    check(probes["timesS"] == list(range(0, 4501, 5)), "Unexpected gauge time axis")
    check([station["id"] for station in probes["stations"]] == ["kuta", "seger", "awang"],
          "Unexpected replay stations")

    max_error = 0.0
    minimum, maximum = 0, 0
    sentinel = eta["dryValue"]
    eta_asset = read_asset(output, eta)
    check(eta_asset.stat().st_size == eta["compressedBytes"], "Compressed eta size mismatch")
    check(len(eta["timesS"]) * cell_count * 2 == eta["uncompressedBytes"], "Uncompressed eta size mismatch")
    with gzip.open(eta_asset, "rb") as file:
        for time in eta["timesS"]:
            values = signed_little_endian(file.read(cell_count * 2))
            check(len(values) == cell_count, f"Truncated frame at {time} s")
            check(sentinel in values, f"No dry or excluded cells in frame {time} s")
            unmasked = [value for value in values if value != sentinel]
            frame_min, frame_max = min(unmasked), max(unmasked)
            minimum, maximum = min(minimum, frame_min), max(maximum, frame_max)
            for station in probes["stations"]:
                row = int((grid["north"] - station["latitude"]) * 60)
                column = int((station["longitude"] - grid["west"]) * 60)
                check((row, column) == (station["replayRow"], station["replayColumn"]), "Gauge cell mismatch")
                index = row * width + column
                check(values[index] != sentinel and elevation[index] < -5, "Gauge in dry grid cell")
                grid_eta = values[index] * eta["scaleM"]
                probe_eta = station["etaM"][time // 5]
                max_error = max(max_error, abs(grid_eta - probe_eta))
        check(not file.read(1), "Unexpected trailing bytes in compressed eta")
    check(minimum < 0 < maximum, "Replay does not contain signed elevation")
    check(max_error <= 0.0026, f"Gauge discrepancy exceeds half a quantization step: {max_error:.6g} m")

    return {
        "frames": len(eta["timesS"]), "shape": [width, height], "stations": len(probes["stations"]),
        "extremaM": [minimum * eta["scaleM"], maximum * eta["scaleM"]],
        "maxGaugeVsReplayErrorM": max_error,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    print(json.dumps(verify(args.output), indent=2))


if __name__ == "__main__":
    main()
