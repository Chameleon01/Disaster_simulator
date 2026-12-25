"""Misura l'effetto delle impronte rigide nel caso sintetico pubblicato."""

import gzip
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

import numpy as np


ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "street/bore.cpp"
PUBLIC = ROOT / "public/street"
SCRATCH = ROOT / ".cache/b-obstacles"
DEPTH_DX, FLOW_DX = 0.5, 1
X_MIN, Z_MIN, FLOW_Z_MIN = -128, -108, -8
WIDTH, HEIGHT = 513, 457
FRAMES, FRAME_INTERVAL = 241, 0.25
THRESHOLD_MM = 50
PROBES = (
    ("centro_strada", 0, 0),
    ("davanti_negozio", 0, -8),
    ("davanti_vicolo", 5, -8),
    ("vicolo", 5, -12),
    ("dietro_negozio", 0, -17),
    ("dietro_vicolo", 5, -17),
    ("piu_interno", 0, -25),
)


def no_obstacles(source):
    replacements = (
        ("bool solid[N];", "bool solid[N];\nuint8_t formerShop[N];"),
        ("solid[i]=shop(x,z);", "formerShop[i]=shop(x,z);\n  solid[i]=false;"),
        (
            "\n fwrite(data,sizeof(data),1,out);",
            """
 fwrite(data,sizeof(data),1,out);
 FILE *mask=fopen(".cache/former-shops.bin","wb");
 if(!mask||fwrite(formerShop,1,N,mask)!=N||fclose(mask)!=0)return 4;""",
        ),
    )
    for original, replacement in replacements:
        if source.count(original) != 1:
            raise ValueError(f"Il sorgente non corrisponde all'esperimento: {original}")
        source = source.replace(original, replacement)
    return source


def run_counterfactual(workdir):
    output = workdir / ".cache"
    output.mkdir()
    source = workdir / "bore-open.cpp"
    source.write_text(no_obstacles(SOURCE.read_text()))
    subprocess.run(
        ["c++", "-std=c++17", "-O3", "-ffp-contract=off", source.name, "-o", "bore"],
        cwd=workdir,
        check=True,
    )
    with (workdir / "solver.log").open("w") as log:
        subprocess.run(["./bore"], cwd=workdir, stdout=log, check=True)
    return output


def load(path, shape, dtype="<i2"):
    if path.stat().st_size != np.dtype(dtype).itemsize * np.prod(shape):
        raise ValueError(f"Dimensione inattesa: {path}")
    return np.memmap(path, dtype=dtype, mode="r", shape=shape)


def read_fields(folder):
    depth = load(folder / "bore.bin", (FRAMES + 1, HEIGHT, WIDTH))
    flow = load(folder / "flow.bin", (FRAMES, 129, 257, 2))
    return depth[0], depth[1:], flow


def decompress_published(workdir):
    output = workdir / "published"
    output.mkdir()
    for name in ("bore", "flow"):
        with gzip.open(PUBLIC / f"{name}.i16.gz", "rb") as source:
            with (output / f"{name}.bin").open("wb") as destination:
                shutil.copyfileobj(source, destination)
    return output


def index(value, start, step):
    return int((value - start) / step)


def first_wet(row):
    wet = np.flatnonzero(row >= THRESHOLD_MM)
    return int(wet[0]) * FRAME_INTERVAL if wet.size else None


def difference(open_value, fixed_value):
    if open_value is None or fixed_value is None:
        return None
    return round(open_value - fixed_value, 3)


def point_metrics(depth, flow, x, z):
    h = depth[:, index(z, Z_MIN, DEPTH_DX), index(x, X_MIN, DEPTH_DX)]
    depth_peak = int(h.argmax())
    result = {
        "arrivo5cmS": first_wet(h),
        "piccoProfonditaM": int(h[depth_peak]) / 1000,
        "tempoPiccoProfonditaS": depth_peak * FRAME_INTERVAL,
    }
    if z >= FLOW_Z_MIN and x % FLOW_DX == 0 and z % FLOW_DX == 0:
        velocity = flow[:, index(z, FLOW_Z_MIN, FLOW_DX), index(x, X_MIN, FLOW_DX)]
        speed = np.hypot(velocity[:, 0].astype(float), velocity[:, 1])
        speed[h < THRESHOLD_MM] = -np.inf
        if np.isfinite(speed).any():
            peak = int(speed.argmax())
            result.update({
                "piccoVelocitaMs": round(float(speed[peak]) / 100, 3),
                "tempoPiccoVelocitaS": peak * FRAME_INTERVAL,
                "velocitaZAlPiccoMs": int(velocity[peak, 1]) / 100,
            })
    return result


def point_comparison(cases, walls):
    results = {}
    for name, x, z in PROBES:
        if walls[index(z, Z_MIN, DEPTH_DX), index(x, X_MIN, DEPTH_DX)]:
            raise ValueError(f"Sonda nella maschera: {name}")
        metrics = {case: point_metrics(depth, flow, x, z) for case, (depth, flow) in cases.items()}
        fixed, opened = metrics["fisso"], metrics["aperto"]
        deltas = {key: difference(opened[key], value) for key, value in fixed.items() if key in opened}
        results[name] = {
            "xzM": [x, z],
            **metrics,
            "apertoMenoFisso": deltas,
        }
    return results


def first_z(mask):
    if not mask.any(axis=0).all():
        raise ValueError("Transetto privo di celle bagnate")
    return Z_MIN + DEPTH_DX * mask.argmax(axis=0)


def reach_comparison(cases, walls):
    shared_shore = first_z(cases["fisso"][0][0] > 0)
    distances, extents, areas = {}, {}, {}
    for label, (depth, _) in cases.items():
        wet = (depth.max(axis=0) >= THRESHOLD_MM) & ~walls
        front = first_z(wet)
        distance = np.maximum(0, shared_shore - front)
        distances[label] = distance
        extents[label] = {
            "mediana": float(np.median(distance)),
            "massima": float(distance.max()),
            "transettiAlBordoTerra": int(np.count_nonzero(front == Z_MIN)),
            "primi5cmAlBordoTerraS": first_wet(depth[:, 0, :].max(axis=1)),
        }
        areas[label] = float(np.count_nonzero(wet & (depth[0] == 0)) * DEPTH_DX**2)
    delta = distances["aperto"] - distances["fisso"]
    return {
        "transetti": WIDTH,
        "estensioneM": extents,
        "apertoMenoFissoPerTransettoM": {
            "mediana": float(np.median(delta)),
            "minimo": float(delta.min()),
            "massimo": float(delta.max()),
            "positivi": int(np.count_nonzero(delta > 0)),
            "uguali": int(np.count_nonzero(delta == 0)),
            "negativi": int(np.count_nonzero(delta < 0)),
        },
        "areaInizialmenteAsciuttaRaggiuntaM2": {
            **areas, "apertoMenoFisso": areas["aperto"] - areas["fisso"],
        },
    }


def row_summary(fixed, opened, scale):
    delta = (opened - fixed) / scale
    return {
        "fissoMediana": round(float(np.median(fixed)) / scale, 3),
        "apertoMediana": round(float(np.median(opened)) / scale, 3),
        "fissoMax": round(float(fixed.max()) / scale, 3),
        "apertoMax": round(float(opened.max()) / scale, 3),
        "medianaDelta": round(float(np.median(delta)), 3),
        "minimoDelta": round(float(delta.min()), 3),
        "massimoDelta": round(float(delta.max()), 3),
    }


def row_comparison(cases, walls):
    front_row = index(-8, Z_MIN, DEPTH_DX)
    road_row = index(0, Z_MIN, DEPTH_DX)
    alley_row = index(-12, Z_MIN, DEPTH_DX)
    back_row = index(-17, Z_MIN, DEPTH_DX)
    road = np.arange(WIDTH)[::2]
    facade = road[~walls[front_row, road] & walls[front_row - 1, road]]
    shops = np.flatnonzero(walls[alley_row])
    cols = np.arange(WIDTH)
    between_shops = (cols > shops.min()) & (cols < shops.max())
    alleys = np.flatnonzero(~walls[alley_row] & between_shops)
    rows = (
        ("strada", road_row, road, True),
        ("davanti_negozi", front_row, facade, True),
        ("vicoli", alley_row, alleys, False),
        ("dietro_negozi", back_row, shops, False),
    )
    results = {}
    for label, row, cols, with_flow in rows:
        if walls[row, cols].any():
            raise ValueError(f"Cella solida nel profilo di confronto: {label}")
        peaks = [h[:, row, cols].max(axis=0) for h, _ in cases.values()]
        result = {"celle": int(cols.size), "picchiProfonditaM": row_summary(*peaks, 1000)}
        if with_flow:
            peaks = []
            for depth, flow in cases.values():
                z = Z_MIN + row * DEPTH_DX
                velocity = flow[:, index(z, FLOW_Z_MIN, FLOW_DX), cols // 2, :]
                speed = np.hypot(velocity[..., 0].astype(float), velocity[..., 1])
                speed[depth[:, row, cols] < THRESHOLD_MM] = -np.inf
                maximum = speed.max(axis=0)
                if not np.isfinite(maximum).all():
                    raise ValueError(f"Cella sempre asciutta nel profilo di confronto: {label}")
                peaks.append(maximum)
            result["picchiVelocitaMs"] = row_summary(*peaks, 100)
        results[label] = result
    return results


def compare(published, experiment):
    bed_fixed, fixed, fixed_flow = read_fields(published)
    bed_open, opened, open_flow = read_fields(experiment)
    walls = load(experiment / "former-shops.bin", (HEIGHT, WIDTH), "u1").astype(bool)
    if not np.array_equal(bed_fixed, bed_open) or not np.array_equal(fixed[0], opened[0]):
        raise ValueError("Terreno o stato iniziale diverso dai dati pubblicati")
    if not walls.any() or fixed[:, walls].any() or not (opened[:, walls] >= THRESHOLD_MM).any():
        raise ValueError("Le impronte non corrispondono alla differenza tra gli esperimenti")

    cases = {"fisso": (fixed, fixed_flow), "aperto": (opened, open_flow)}
    points = point_comparison(cases, walls)
    reach = reach_comparison(cases, walls)
    manifest = json.loads((PUBLIC / "manifest.json").read_text())
    reference = next(case for case in manifest["confrontoDiScala"]["prove"] if case["impulsoMetri"] == 2.4)
    fixed_reach = reach["estensioneM"]["fisso"]
    if (
        fixed_reach["mediana"] != reference["estensioneMedianaMetri"]
        or fixed_reach["massima"] != reference["estensioneMassimaMetri"]
        or points["centro_strada"]["fisso"]["piccoProfonditaM"] != reference["profonditàMassimaStradaMetri"]
    ):
        raise ValueError("Le tre metriche di riferimento non coincidono con il manifesto")
    return {
        "celleImpronteOriginarie": int(np.count_nonzero(walls)),
        "estensione5cm": reach,
        "sonde": points,
        "profili": row_comparison(cases, walls),
    }


def main():
    SCRATCH.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="run-", dir=SCRATCH) as name:
        workdir = Path(name)
        experiment = run_counterfactual(workdir)
        published = decompress_published(workdir)
        print(json.dumps(compare(published, experiment), ensure_ascii=False, sort_keys=True, indent=2))


if __name__ == "__main__":
    main()
