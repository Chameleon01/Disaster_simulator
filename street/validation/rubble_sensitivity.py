"""Confronta due attriti di macerie con il caso accoppiato pubblicato da 2,4 m."""

import gzip
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

import numpy as np

from generate import (
    CFL_LIMIT, FLOW_GRID, FRAME_COUNT, FRAME_INTERVAL, GRID, REACH_THRESHOLD_MM,
    ROOT, SOURCE, measure, read_coupling, solver_source,
)


VALIDATION = Path(__file__).resolve().parent
PUBLIC = ROOT / "public/street/coupled"
SCRATCH = ROOT / ".cache/b-rubble"
RESULT = VALIDATION / "rubble-results.json"
SUBSTEPS = 25
VARIANTS = (.05, .15)
BASE_MANNING = .10
BASE_PARAMETERS = {
    "amplitude": 2.4, "duration": 5.3, "drawdown": 1.0,
    "direction": 0.0, "resistance": 1.0,
}
METRIC_KEYS = (
    "roadPeakDepthMeters", "roadPeakTimeSeconds", "roadArrivalSeconds",
    "medianInlandReachMeters", "maximumInlandReachMeters",
    "landBoundaryTransectCount",
)


def load_public(raw):
    summary = json.loads((PUBLIC / "summary.json").read_text())
    if (
        summary["parameters"] != BASE_PARAMETERS
        or summary["timeStepSeconds"] != FRAME_INTERVAL / SUBSTEPS
        or summary["coupling"]["rubbleManning"] != BASE_MANNING
        or summary["grid"] != GRID
        or summary["flowGrid"] != FLOW_GRID
        or summary["frameCount"] != FRAME_COUNT
        or summary["frameIntervalSeconds"] != FRAME_INTERVAL
    ):
        raise ValueError("Il riferimento pubblico non corrisponde al caso accoppiato nominale")
    raw.mkdir()
    for field in ("bore", "flow"):
        archive = PUBLIC / f"{field}.i16.gz"
        with archive.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        if digest != summary["sha256"][archive.name]:
            raise ValueError(f"Archivio di riferimento diverso dal riepilogo: {archive.name}")
        with gzip.open(archive, "rb") as stream, (raw / f"{field}.bin").open("wb") as dest:
            shutil.copyfileobj(stream, dest)
    if measure(raw) != summary["metrics"]:
        raise ValueError("Le misure ricalcolate non coincidono con il riepilogo pubblico")
    return summary


def run_variant(folder, cpp, manning):
    raw = folder / ".cache"
    raw.mkdir(parents=True)
    (folder / "bore.cpp").write_text(cpp)
    shutil.copyfile(VALIDATION / "response.hpp", folder / "response.hpp")
    openings = (VALIDATION / "openings.hpp").read_text()
    needle = "constexpr double debris_manning = .10;"
    if openings.count(needle) != 1:
        raise ValueError("Non trovo una costante nominale di Manning univoca")
    (folder / "openings.hpp").write_text(
        openings.replace(needle, f"constexpr double debris_manning = {manning:.2f};")
    )
    subprocess.run(
        ["c++", "-std=c++17", "-O3", "-ffp-contract=off", "bore.cpp", "-o", "solver"],
        cwd=folder, check=True,
    )
    run = subprocess.run(["./solver"], cwd=folder, capture_output=True, text=True)
    if run.returncode:
        raise ValueError(f"Solutore interrotto per n={manning:.2f}: {run.stderr.strip()}")
    diagnostics = dict(line.split("=", 1) for line in run.stdout.splitlines()[-2:])
    cfl = float(diagnostics["max_cfl_2d"])
    if not 0 < cfl <= CFL_LIMIT:
        raise ValueError(f"CFL fuori limite per n={manning:.2f}")
    return raw, cfl


def check_initial_frames(raw, reference, first_opening):
    depth_size = 2 * GRID["height"] * GRID["width"]
    flow_size = 4 * FLOW_GRID["height"] * FLOW_GRID["width"]
    frames = round(first_opening / FRAME_INTERVAL) + 1
    for name, size, bed_frames in (("bore", depth_size, 1), ("flow", flow_size, 0)):
        with (reference / f"{name}.bin").open("rb") as base, (raw / f"{name}.bin").open("rb") as variant:
            for frame in range(frames + bed_frames):
                if base.read(size) != variant.read(size):
                    raise ValueError(f"{name} diverge entro la prima apertura, indice {frame}")
    return frames


def cross_sections(raw):
    shape = (FRAME_COUNT + 1, GRID["height"], GRID["width"])
    depths = np.memmap(raw / "bore.bin", dtype="<i2", mode="r", shape=shape)[1:]
    shore = (depths[0] > 0).argmax(axis=0)
    wet = (depths.max(axis=0) >= REACH_THRESHOLD_MM).argmax(axis=0)
    return GRID["spacingMeters"] * np.maximum(0, shore - wet)


def case_metrics(metrics, coupling, manning, cfl):
    onsets = coupling["onsets"]
    return {
        "rubbleManning": manning,
        "maximumCfl2D": cfl,
        "failureCount": sum(onset is not None for onset in onsets),
        "onsetsSeconds": onsets,
        "openingsSeconds": coupling["openings"],
        **{key: metrics[key] for key in METRIC_KEYS},
    }


def compare(case, reference, reach, reference_reach):
    onset_shifts = [
        abs(onset - base)
        for onset, base in zip(case["onsetsSeconds"], reference["onsetsSeconds"])
        if onset is not None and base is not None
    ]
    onset_ids_changed = [
        id_ for id_, (onset, base) in enumerate(zip(case["onsetsSeconds"], reference["onsetsSeconds"]))
        if (onset is None) != (base is None)
    ]
    opening_changes = [
        id_ for id_, (opening, base) in enumerate(zip(case["openingsSeconds"], reference["openingsSeconds"]))
        if opening != base
    ]
    reach_delta = reach - reference_reach
    return {
        **{
            key: round(case[key] - reference[key], 6)
            for key in ("failureCount", *METRIC_KEYS)
            if case[key] is not None and reference[key] is not None
        },
        "changedFailureIds": onset_ids_changed,
        "changedOpeningTimeIds": opening_changes,
        "largestAbsoluteCommonFailureTimeShiftSeconds": round(max(onset_shifts), 6) if onset_shifts else None,
        "reachPerTransect": {
            "minMeters": float(reach_delta.min()),
            "medianMeters": float(np.median(reach_delta)),
            "maxMeters": float(reach_delta.max()),
            "changedCount": int(np.count_nonzero(reach_delta)),
        },
    }


def main():
    if sys.byteorder != "little":
        raise SystemExit("Il solutore nativo richiede una macchina little-endian.")
    SCRATCH.mkdir(parents=True, exist_ok=True)
    cpp = solver_source(SOURCE.read_text(), BASE_PARAMETERS, substeps=SUBSTEPS)
    with TemporaryDirectory(prefix="reference-", dir=SCRATCH) as temp:
        reference_path = Path(temp) / "reference"
        summary = load_public(reference_path)
        reference_reach = cross_sections(reference_path)
        reference = case_metrics(summary["metrics"], summary["coupling"], BASE_MANNING, summary["maximumCfl2D"])
        first_opening = min(t for t in reference["openingsSeconds"] if t is not None)
        variants = []
        for manning in VARIANTS:
            with TemporaryDirectory(prefix=f"n-{manning:.2f}-", dir=SCRATCH) as variant:
                raw, cfl = run_variant(Path(variant), cpp, manning)
                coupling = read_coupling(raw, BASE_PARAMETERS)
                initial_frames = check_initial_frames(raw, reference_path, first_opening)
                case = case_metrics(measure(raw), coupling, manning, cfl)
                case["identicalFramesThroughFirstOpening"] = initial_frames
                case["deltaVsPublished"] = compare(case, reference, cross_sections(raw), reference_reach)
                variants.append(case)
    report = {
        "reference": "public/street/coupled",
        "parameters": BASE_PARAMETERS,
        "archiveSha256": summary["sha256"],
        "timeStepSeconds": FRAME_INTERVAL / SUBSTEPS,
        "frameIntervalSeconds": FRAME_INTERVAL,
        "reachThresholdMeters": REACH_THRESHOLD_MM / 1000,
        "published": reference,
        "variants": variants,
    }
    RESULT.write_text(json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False) + "\n")
    print(RESULT)


if __name__ == "__main__":
    main()
