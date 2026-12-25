"""Check the shipped Kuta case, or regenerate all three runs with --regenerate.

Requires Python 3 and NumPy. Regeneration also requires a C++17 compiler (c++).
The report measures both the beach crest and road depth at the centerline x=0.
"""

import argparse
import gzip
import json
from pathlib import Path
import subprocess
import tempfile

import numpy as np


HERE = Path(__file__).resolve().parent
PUBLIC = HERE.parent / "public"
REACH_THRESHOLD_MM = 50
IMPULSE_TERM = "+2.4*exp(-pow((t-16.)/5.3,2.))"


def measure(raw, simulation, coordinates):
    grid = simulation["griglia"]
    frame_count = simulation["tempo"]["fotogrammi"]
    step = grid["passoMetri"]
    x_min = coordinates["dominioIdraulico"]["x"][0]
    z_min = coordinates["dominioIdraulico"]["z"][0]
    expected_shape = (frame_count + 1, grid["celleZ"], grid["celleX"])
    fields = np.frombuffer(raw, dtype="<i2").reshape(expected_shape)
    bed = fields[0]
    peak = fields[1:].max(axis=0)
    initially_wet = fields[1] > 0
    inundated = peak >= REACH_THRESHOLD_MM
    if not (initially_wet.any(axis=0) & inundated.any(axis=0)).all():
        raise ValueError("Every transect must contain initially wet and ≥50 mm cells")
    reach = step * np.maximum(0, initially_wet.argmax(axis=0) - inundated.argmax(axis=0))

    center = round(-x_min / step)
    beach = round((7 - z_min) / step)
    road = round(-z_min / step)
    beach_elevation = (int(bed[beach, center]) + int(peak[beach, center])) / 1000
    return (
        float(np.median(reach)),
        float(reach.max()),
        beach_elevation,
        beach_elevation - simulation["livelloInizialeMareMetri"],
        int(peak[road, center]) / 1000,
    )


def regenerate(amplitude, workdir):
    source = (HERE / "bore.cpp").read_text()
    if source.count(IMPULSE_TERM) != 1:
        raise ValueError("Expected one 2.4 m primary impulse in street/bore.cpp")
    variant = source.replace(IMPULSE_TERM, f"+{amplitude:.1f}*exp(-pow((t-16.)/5.3,2.))")
    (workdir / ".cache").mkdir(parents=True)
    (workdir / "bore.cpp").write_text(variant)
    subprocess.run(
        ["c++", "-std=c++17", "-O3", "-ffp-contract=off", "bore.cpp", "-o", "bore"],
        cwd=workdir,
        check=True,
    )
    with (workdir / "solver.log").open("w") as log:
        subprocess.run(["./bore"], cwd=workdir, stdout=log, check=True)
    return (workdir / ".cache" / "bore.bin").read_bytes()


def check_manifest(metrics, case):
    actual = (metrics[0], metrics[1], metrics[4])
    expected = tuple(case[key] for key in (
        "estensioneMedianaMetri", "estensioneMassimaMetri", "profonditàMassimaStradaMetri",
    ))
    if not np.allclose(actual, expected, rtol=0, atol=1e-6):
        raise ValueError(f"Impulse {case['impulsoMetri']:.1f} m: {actual} does not match manifest {expected}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--regenerate", action="store_true", help="Run all three cases in temporary directories")
    args = parser.parse_args()
    manifest = json.loads((PUBLIC / "street" / "manifest.json").read_text())
    simulation = manifest["simulazione"]
    coordinates = manifest["coordinateLocali"]
    cases = manifest["confrontoDiScala"]["prove"]
    chosen = simulation["ampiezzaImpulsoPrincipaleMetri"]

    rows = []
    if args.regenerate:
        with tempfile.TemporaryDirectory(prefix="kuta-sensitivity-") as directory:
            for case in cases:
                amplitude = case["impulsoMetri"]
                row = measure(regenerate(amplitude, Path(directory) / f"run-{amplitude:.1f}"),
                              simulation, coordinates)
                check_manifest(row, case)
                rows.append((amplitude, *row))
    else:
        case = next(case for case in cases if case["impulsoMetri"] == chosen)
        with gzip.open(PUBLIC / simulation["file"].lstrip("/"), "rb") as stream:
            row = measure(stream.read(), simulation, coordinates)
        check_manifest(row, case)
        rows.append((chosen, *row))

    print(f"Reach from the initial wet cell with at least {REACH_THRESHOLD_MM} mm of inundation")
    print("Impulse | Median reach | Max reach | Crest z=7 (datum) | Crest z=7 (above initial sea) | Road depth z=0")
    for amplitude, median, maximum, local, sea, road in rows:
        print(f"{amplitude:.1f} m | {median:.1f} m | {maximum:.1f} m | {local:.3f} m | {sea:.3f} m | {road:.3f} m")


if __name__ == "__main__":
    main()
