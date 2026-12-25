"""Confronta il fronte costiero di Strata su più griglie e passi temporali."""

import argparse
import gzip
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile

import numpy as np


ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "street/bore.cpp"
PUBLIC = ROOT / "public/street"
SCRATCH = ROOT / ".cache/b-resolution"
FINE_DX = 0.5
COARSE_DX = 1.0
X_MIN, X_MAX = -128, 128
Z_MIN, Z_MAX = -108, 120
FRAME_INTERVAL = 0.25
FRAME_COUNT = 241
THRESHOLDS_MM = (20, 50, 100)
COMPILER = ("c++", "-std=c++17", "-O3", "-ffp-contract=off")
REFINEMENT_RUNS = (
    ("mezzoMetroDt001", 0.5),
    ("mezzoMetroDt0005", 0.5),
    ("quartoMetroDt0005", 0.25),
)


def coarse_variant(source):
    # Le sostituzioni sono intenzionalmente vincolate al sorgente pubblicato.
    replacements = (
        ("W=513,H=457", "W=257,H=229"),
        ("dx=.5,dt=.01", "dx=1.,dt=.01"),
        ("x=.5*(i%W)-128,z=.5*(i/W)-land", "x=dx*(i%W)-128,z=dx*(i/W)-land"),
        ("int p=0;", "static int16_t flow_data[2*257*129];\n   int p=0;"),
        ("row=2*(land-8);row<H;row+=2", "row=land-8;row<H;row++"),
        ("col=0;col<W;col+=2", "col=0;col<W;col++"),
        ("data[p++]=round(speed);", "flow_data[p++]=round(speed);"),
        ("fwrite(data,sizeof(int16_t),p,velocity);", "fwrite(flow_data,sizeof(int16_t),p,velocity);"),
        ("q[(z+land)*2*W+256].h", "q[(z+land)*W+128].h"),
        ("double x=.5*i-128,t=step*dt", "double x=dx*i-128,t=step*dt"),
    )
    return apply_replacements(source, replacements)


def apply_replacements(source, replacements):
    for original, replacement in replacements:
        if source.count(original) != 1:
            raise ValueError(f"Sostituzione non univoca nel sorgente: {original}")
        source = source.replace(original, replacement)
    return source


def refined_variant(source, dx):
    stride = round(1 / dx)
    width = (X_MAX - X_MIN) * stride + 1
    height = (Z_MAX - Z_MIN) * stride + 1
    center = -X_MIN * stride
    replacements = (
        ("W=513,H=457", f"W={width},H={height}"),
        ("dx=.5,dt=.01", f"dx={dx:g},dt=.005"),
        ("x=.5*(i%W)-128,z=.5*(i/W)-land", "x=dx*(i%W)-128,z=dx*(i/W)-land"),
        ("step<=6000", "step<=12000"),
        ("step==6000", "step==12000"),
        ("step%25", "step%50"),
        ("step%200", "step%400"),
        ("step/100", "step/200"),
        ("row=2*(land-8);row<H;row+=2", f"row={stride}*(land-8);row<H;row+={stride}"),
        ("col=0;col<W;col+=2", f"col=0;col<W;col+={stride}"),
        ("q[(z+land)*2*W+256].h", f"q[(z+land)*{stride}*W+{center}].h"),
        ("double x=.5*i-128,t=step*dt", "double x=dx*i-128,t=step*dt"),
    )
    return apply_replacements(source, replacements)


def run_solver(workdir, source):
    output = workdir / ".cache"
    output.mkdir(parents=True)
    subprocess.run([*COMPILER, str(source), "-o", "bore"], cwd=workdir, check=True)
    with (workdir / "solver.log").open("w") as log:
        subprocess.run(["./bore"], cwd=workdir, stdout=log, check=True)
    return output


def read_case():
    manifest = json.loads((PUBLIC / "manifest.json").read_text())
    grid = manifest["simulazione"]["griglia"]
    time = manifest["simulazione"]["tempo"]
    domain = manifest["coordinateLocali"]["dominioIdraulico"]
    if (
        grid != {"celleX": 513, "celleZ": 457, "passoMetri": FINE_DX}
        or time != {"durataSecondi": 60, "passoCalcoloSecondi": 0.01,
                    "intervalloFotogrammiSecondi": FRAME_INTERVAL, "fotogrammi": FRAME_COUNT}
        or domain != {"x": [X_MIN, X_MAX], "z": [Z_MIN, Z_MAX]}
        or manifest["simulazione"]["ampiezzaImpulsoPrincipaleMetri"] != 2.4
    ):
        raise ValueError("Il manifesto non corrisponde al caso di riferimento da 2,4 m")
    return next(case for case in manifest["confrontoDiScala"]["prove"] if case["impulsoMetri"] == 2.4)


def digest(path, opener=open):
    with opener(path, "rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def verify_published(reference):
    digests = {}
    for field in ("bore", "flow"):
        value = digest(reference / f"{field}.bin")
        if value != digest(PUBLIC / f"{field}.i16.gz", gzip.open):
            raise ValueError(f"Replica a 0,5 m diversa dall'archivio pubblicato: {field}")
        digests[field] = value
    return digests


def load_depth(path, dx):
    z_count = round((Z_MAX - Z_MIN) / dx) + 1
    x_count = round((X_MAX - X_MIN) / dx) + 1
    shape = (FRAME_COUNT + 1, z_count, x_count)
    if path.stat().st_size != 2 * np.prod(shape):
        raise ValueError(f"Dimensione inattesa: {path}")
    fields = np.memmap(path, dtype="<i2", mode="r", shape=shape)
    return fields[1:]


def first_z(mask, dx):
    if not mask.any(axis=0).all():
        raise ValueError("Almeno un transetto non contiene celle bagnate alla soglia indicata")
    return Z_MIN + dx * mask.argmax(axis=0)


def reach(shoreline, front):
    distance = np.maximum(0, shoreline - front)
    return {"medianaM": float(np.median(distance)), "massimoM": float(distance.max())}


def compare_positions(reference, variant):
    delta = variant - reference
    return {
        "medianaM": float(np.median(delta)),
        "mediaAssolutaM": round(float(np.mean(abs(delta))), 3),
        "massimoAssolutoM": float(np.max(abs(delta))),
    }


def front_metrics(fine, coarse):
    fine_shore = first_z(fine[0] > 0, FINE_DX)
    coarse_shore = first_z(coarse[0] > 0, COARSE_DX)
    shared_shore = fine_shore[::2]
    fine_peak = fine.max(axis=0)
    coarse_peak = coarse.max(axis=0)
    rows = []
    for threshold in THRESHOLDS_MM:
        fine_front = first_z(fine_peak >= threshold, FINE_DX)
        fine_shared = fine_front[::2]
        fine_sampled = first_z(fine_peak[::2, ::2] >= threshold, COARSE_DX)
        coarse_front = first_z(coarse_peak >= threshold, COARSE_DX)
        rows.append({
            "sogliaMm": threshold,
            "riferimentiPropri": {
                "fine513Transetti": reach(fine_shore, fine_front),
                "grossolana257Transetti": reach(coarse_shore, coarse_front),
            },
            "riferimentoComune257Transetti": {
                "fine": reach(shared_shore, fine_shared),
                "fineCampionataA1m": reach(shared_shore, fine_sampled),
                "grossolana": reach(shared_shore, coarse_front),
            },
            "deltaZFrontiPerTransetto": {
                "grossolanaMenoFine": compare_positions(fine_shared, coarse_front),
                "grossolanaMenoFineCampionataA1m": compare_positions(fine_sampled, coarse_front),
            },
            "transettiAlBordoTerrestre": {
                "fine": int(np.count_nonzero(fine_shared == Z_MIN)),
                "grossolana": int(np.count_nonzero(coarse_front == Z_MIN)),
            },
        })
    return rows, compare_positions(shared_shore, coarse_shore)


def road_metrics(depth, dx):
    road = depth[:, round(-Z_MIN / dx), round(-X_MIN / dx)]
    first = np.flatnonzero(road >= 50)
    return {
        "piccoM": int(road.max()) / 1000,
        "tempoPiccoS": int(road.argmax()) * FRAME_INTERVAL,
        "primi50mmS": int(first[0]) * FRAME_INTERVAL if first.size else None,
    }


def verify_summary(rows, road, case):
    at_50 = next(row for row in rows if row["sogliaMm"] == 50)
    native = at_50["riferimentiPropri"]["fine513Transetti"]
    actual = (native["medianaM"], native["massimoM"], road["piccoM"])
    expected = (case["estensioneMedianaMetri"], case["estensioneMassimaMetri"],
                case["profonditàMassimaStradaMetri"])
    if actual != expected:
        raise ValueError(f"Metriche della replica diverse dal manifesto: {actual} != {expected}")


def standard_comparison(workdir, original, reference, digests, case):
    variant = workdir / "bore-1m.cpp"
    variant.write_text(coarse_variant(original.read_text()))
    experiment = run_solver(workdir / "1m", variant)

    fine = load_depth(reference / "bore.bin", FINE_DX)
    coarse = load_depth(experiment / "bore.bin", COARSE_DX)
    rows, shoreline = front_metrics(fine, coarse)
    fine_road = road_metrics(fine, FINE_DX)
    verify_summary(rows, fine_road, case)
    return {
        "caso": {"impulsoM": 2.4, "passiSpazialiM": [FINE_DX, COARSE_DX],
                 "passoTemporaleS": 0.01, "intervalloCampioniS": FRAME_INTERVAL},
        "impronteSHA256": {
            "sorgentePubblicato": digest(original),
            "sorgenteVariante": digest(variant),
            "replicaFineIdenticaAiPubblicatiDecompressi": digests,
            "profonditaGrossolana": digest(experiment / "bore.bin"),
        },
        "deltaZBattigiaGrossolanaMenoFine257Transetti": shoreline,
        "fronti": rows,
        "carreggiataCentro": {"fine": fine_road, "grossolana": road_metrics(coarse, COARSE_DX)},
    }


def refinement_comparison(workdir, original, reference, digests):
    reference_name, control_name, refined_name = (name for name, _ in REFINEMENT_RUNS)
    paths = {reference_name: reference / "bore.bin"}
    variant_digests = {}
    for name, dx in REFINEMENT_RUNS[1:]:
        variant = workdir / f"bore-{name}.cpp"
        variant.write_text(refined_variant(original.read_text(), dx))
        output = run_solver(workdir / name, variant)
        paths[name] = output / "bore.bin"
        variant_digests[name] = {"sorgente": digest(variant), "profondita": digest(paths[name])}

    depths = {name: load_depth(paths[name], dx) for name, dx in REFINEMENT_RUNS}
    shore = first_z(depths[reference_name][0, :, ::2] > 0, FINE_DX)
    peaks = {name: depths[name].max(axis=0)[:, ::round(1 / dx)] for name, dx in REFINEMENT_RUNS}
    refined_dx = REFINEMENT_RUNS[-1][1]
    rows = []
    for threshold in THRESHOLDS_MM:
        fronts = {name: first_z(peaks[name] >= threshold, dx) for name, dx in REFINEMENT_RUNS}
        sampled = first_z(peaks[refined_name][::round(FINE_DX / refined_dx)] >= threshold, FINE_DX)
        rows.append({
            "sogliaMm": threshold,
            "estensioneRiferimentoComune257Transetti": {
                **{name: reach(shore, front) for name, front in fronts.items()},
                "quartoMetroDt0005CampionatoA0p5m": reach(shore, sampled),
            },
            "deltaZFrontiPerTransetto": {
                "dimezzamentoDtAMezzoMetro": compare_positions(fronts[reference_name], fronts[control_name]),
                "dimezzamentoDxADt0005": compare_positions(fronts[control_name], fronts[refined_name]),
                "dimezzamentoDxADt0005StessiCentri": compare_positions(fronts[control_name], sampled),
            },
            "transettiAlBordoTerrestre": {
                name: int(np.count_nonzero(front == Z_MIN)) for name, front in fronts.items()
            },
        })

    return {
        "caso": {
            "impulsoM": 2.4,
            "intervalloCampioniS": FRAME_INTERVAL,
            "prove": {
                name: {"passoSpazialeM": dx, "passoTemporaleS": 0.01 if name == reference_name else 0.005}
                for name, dx in REFINEMENT_RUNS
            },
        },
        "impronteSHA256": {
            "sorgentePubblicato": digest(original),
            "replicaFineIdenticaAiPubblicatiDecompressi": digests,
            "varianti": variant_digests,
        },
        "fronti": rows,
        "carreggiataCentro": {name: road_metrics(depths[name], dx) for name, dx in REFINEMENT_RUNS},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--refine", action="store_true", help="Esegui il controllo temporale e la griglia a 0,25 m")
    args = parser.parse_args()
    case = read_case()
    SCRATCH.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="confronto-", dir=SCRATCH) as directory:
        workdir = Path(directory)
        original = workdir / "bore-0.5m.cpp"
        original.write_bytes(SOURCE.read_bytes())
        reference = run_solver(workdir / "0.5m", original)
        digests = verify_published(reference)
        if args.refine:
            result = refinement_comparison(workdir, original, reference, digests)
        else:
            result = standard_comparison(workdir, original, reference, digests, case)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
