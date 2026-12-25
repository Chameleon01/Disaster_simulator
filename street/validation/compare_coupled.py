"""Confronta il caso accoppiato da 2,4 m con il caso rigido pubblicato."""

import argparse
import gzip
import json
from pathlib import Path
import shutil
import tempfile

import numpy as np

from compare_partial import (
    X,
    Z,
    extent_summary,
    file_details,
    first_arrival,
    group_summary,
    groups,
    indices,
    shop_mask,
)
from obstacles import (
    DEPTH_DX,
    FLOW_DX,
    FLOW_Z_MIN,
    FRAMES,
    FRAME_INTERVAL,
    HEIGHT,
    PUBLIC,
    ROOT,
    THRESHOLD_MM,
    WIDTH,
    X_MIN,
    Z_MIN,
    load,
)


INPUT = PUBLIC / "coupled"
SCRATCH = ROOT / ".cache/b-coupled"
COUPLED_FLOW_Z_MIN = -18
COUPLED_FLOW_ROWS = 139
SHARED_FLOW_OFFSET = (FLOW_Z_MIN - COUPLED_FLOW_Z_MIN) // FLOW_DX
THROAT_CELLS = 9
TIMES = np.arange(FRAMES) * FRAME_INTERVAL
PARAMETERS = {"amplitude": 2.4, "duration": 5.3, "drawdown": 1, "direction": 0, "resistance": 1}


def read_case(folder, raw, flow_rows):
    raw.mkdir()
    files = {}
    for name in ("bore", "flow"):
        data_path = raw / f"{name}.bin"
        with gzip.open(folder / f"{name}.i16.gz", "rb") as source, data_path.open("wb") as dest:
            shutil.copyfileobj(source, dest)
        files[name] = file_details(data_path)
    depth = load(raw / "bore.bin", (FRAMES + 1, HEIGHT, WIDTH))
    flow = load(raw / "flow.bin", (FRAMES, flow_rows, 257, 2))
    return (depth[0], depth[1:], flow), files


def passages(coupling, walls, ids):
    onsets, openings = coupling["onsets"], coupling["openings"]
    if len(onsets) != 25 or len(openings) != 25:
        raise ValueError("Attesi 25 tempi di cedimento e di apertura")
    activated = np.zeros_like(walls)
    sites = []
    for shop_id, (onset, opening) in enumerate(zip(onsets, openings)):
        if opening is None:
            continue
        if onset is None or not 0 <= onset <= opening <= TIMES[-1]:
            raise ValueError(f"Tempi incoerenti per il negozio {shop_id}")
        sample = int(np.searchsorted(TIMES, onset - 1e-9))
        if not np.isclose(TIMES[sample], opening, atol=1e-9, rtol=0):
            raise ValueError(f"Apertura fuori dal primo fotogramma disponibile: {shop_id}")
        rows, cols = np.nonzero(walls & (ids == shop_id))
        rear, front = int(rows.min()), int(rows.max())
        left, right = int(cols.min()), int(cols.max())
        center_x = (shop_id - 12) * 10.2 + np.sin(shop_id * 4.77) * 0.34
        center = int(np.floor((center_x - X_MIN) / DEPTH_DX + 0.5))
        first, last = center - THROAT_CELLS // 2, center + THROAT_CELLS // 2
        activated[rear + 1:front, left + 1:right] = True
        activated[[rear, front], first:last + 1] = True
        sites.append({
            "id": shop_id,
            "onset_s": onset,
            "apertura_s": opening,
            "door": {"col": [first, last], "row": front},
            "retro_riga": rear,
            "x_asse": int(np.rint(X[center])),
        })
    if not sites or np.any(activated & ~walls):
        raise ValueError("Geometria incompatibile con le impronte rigide")
    return sites, activated


def first_change(fixed, coupled, start):
    for frame in range(start, FRAMES):
        if not np.array_equal(fixed[frame], coupled[frame]):
            return float(TIMES[frame])
    return None


def validate(fixed, coupled, shared_flow, walls, activated, first_opening):
    if not np.array_equal(fixed[0], coupled[0]):
        raise ValueError("La griglia del terreno differisce dal caso rigido")
    final_frame = int(np.searchsorted(TIMES, first_opening, side="right"))
    if not np.array_equal(fixed[1][:final_frame], coupled[1][:final_frame]):
        raise ValueError("Profondità divergenti prima o all'istante di apertura")
    if not np.array_equal(fixed[2][:final_frame], shared_flow[:final_frame]):
        raise ValueError("Velocità divergenti nella fascia comune prima o all'istante di apertura")
    if fixed[1][:, walls].any() or coupled[1][:, walls & ~activated].any():
        raise ValueError("Un campo contiene acqua nelle celle che restano solide")
    return {
        "fotogrammi_identici_fino_prima_apertura": final_frame,
        "ultimo_fotogramma_prima_o_all_apertura_s": float(TIMES[final_frame - 1]),
        "primo_scostamento_profondita_s": first_change(fixed[1], coupled[1], final_frame),
        "primo_scostamento_velocita_fascia_comune_s": first_change(fixed[2], shared_flow, final_frame),
    }


def rename_case(mapping):
    return {
        key.replace("parziale", "accoppiato"): rename_case(value) if isinstance(value, dict) else value
        for key, value in mapping.items()
    }


def first_time(mask):
    found = np.flatnonzero(mask)
    return float(TIMES[found[0]]) if found.size else None


def inside_probe(h, velocity_z, z):
    wet = h >= THRESHOLD_MM
    toward_land = np.where(wet, -velocity_z, -np.inf)
    arrival = first_arrival(h)
    result = {
        "arrivo_5cm_s": float(arrival) if np.isfinite(arrival) else None,
        "picco_h_m": float(h.max()) / 1000,
        "primi_5cm_verso_terra_s": first_time(toward_land > 0),
    }
    if (toward_land > 0).any():
        peak = int(toward_land.argmax())
        specific_discharge = np.where(toward_land > 0, h / 1000 * -velocity_z, 0)
        discharge_peak = int(specific_discharge.argmax())
        result.update({
            "picco_velocita_verso_terra_ms": round(float(toward_land[peak]), 3),
            "picco_velocita_t_s": float(TIMES[peak]),
            "picco_deflusso_specifico_m2s": round(float(specific_discharge[discharge_peak]), 3),
            "picco_deflusso_specifico_t_s": float(TIMES[discharge_peak]),
        })
    return {"z_m": z, **result}


def passage_summary(site, coupled, activated):
    x = site["x_asse"]
    rear = int(np.ceil(Z[site["retro_riga"]]))
    front = int(np.floor(Z[site["door"]["row"]]))
    z = np.arange(rear, front + 1, FLOW_DX)
    rows = indices(z, Z_MIN, DEPTH_DX)
    col = int(indices(x, X_MIN, DEPTH_DX))
    if not activated[rows, col].all():
        raise ValueError(f"Asse interno fuori dal varco del negozio {site['id']}")
    flow_rows = indices(z, COUPLED_FLOW_Z_MIN, FLOW_DX)
    flow_col = int(indices(x, X_MIN, FLOW_DX))
    depth = coupled[1][:, rows, col]
    velocity_z = coupled[2][:, flow_rows, flow_col, 1].astype(float) / 100
    before = TIMES <= site["apertura_s"]
    if depth[before].any() or velocity_z[before].any():
        raise ValueError(f"Acqua già presente prima di aprire il varco {site['id']}")
    core = int(np.argmin(abs(z + 12)))
    return {
        "id": site["id"],
        "onset_s": site["onset_s"],
        "apertura_s": site["apertura_s"],
        "x_m": x,
        "imbocco": inside_probe(depth[:, -1], velocity_z[:, -1], front),
        "interno": inside_probe(depth[:, core], velocity_z[:, core], int(z[core])),
        "retro": inside_probe(depth[:, 0], velocity_z[:, 0], rear),
        "primo_asse_bagnato_e_verso_terra_s": first_time(((depth >= THRESHOLD_MM) & (velocity_z < 0)).all(axis=1)),
    }


def internal_totals(sites):
    rear_wet = [site for site in sites if site["retro"]["arrivo_5cm_s"] is not None]
    rear_current = [site for site in rear_wet if site["retro"]["primi_5cm_verso_terra_s"] is not None]
    lags = [site["retro"]["primi_5cm_verso_terra_s"] - site["apertura_s"] for site in rear_current]
    peak = max(rear_current, key=lambda site: site["retro"]["picco_velocita_verso_terra_ms"], default=None)
    discharge = max(rear_current, key=lambda site: site["retro"]["picco_deflusso_specifico_m2s"], default=None)
    return {
        "passaggi_con_5cm_al_retro": len(rear_wet),
        "passaggi_con_corrente_verso_terra_al_retro": len(rear_current),
        "passaggi_con_asse_bagnato_e_verso_terra": sum(site["primo_asse_bagnato_e_verso_terra_s"] is not None for site in sites),
        "ritardo_dall_apertura_alla_corrente_al_retro_s": [min(lags), max(lags)] if lags else None,
        "picco_velocita_verso_terra_al_retro": peak,
        "picco_deflusso_specifico_al_retro": discharge,
    }


def compare(folder, workdir):
    metadata = json.loads((folder / "summary.json").read_text())
    coupling = metadata["coupling"]
    if (
        metadata["parameters"] != PARAMETERS
        or metadata["frameCount"] != FRAMES
        or metadata["frameIntervalSeconds"] != FRAME_INTERVAL
        or metadata["timeStepSeconds"] != 0.01
        or metadata["flowGrid"]["height"] != COUPLED_FLOW_ROWS
        or metadata["flowGrid"]["minZ"] != COUPLED_FLOW_Z_MIN
        or coupling["openingWidthMeters"] != THROAT_CELLS * DEPTH_DX
        or coupling["rubbleManning"] != 0.10
    ):
        raise ValueError("Il riepilogo non corrisponde al caso nominale con varchi da 4,5 m")
    fixed, fixed_files = read_case(PUBLIC, workdir / "fisso", 129)
    coupled, coupled_files = read_case(folder, workdir / "accoppiato", COUPLED_FLOW_ROWS)
    walls, ids = shop_mask()
    sites, activated = passages(coupling, walls, ids)
    openings = [site["apertura_s"] for site in sites]
    shared_flow = coupled[2][:, SHARED_FLOW_OFFSET:]
    common = (coupled[0], coupled[1], shared_flow)
    checks = validate(fixed, coupled, shared_flow, walls, activated, min(openings))
    external = groups(sites, walls, ids)
    internal = [passage_summary(site, coupled, activated) for site in sites]
    external_metrics = {}
    speed_groups = {"fronte", "asse_strada", "centro_strada"}
    for name, points in external.items():
        external_metrics[name] = rename_case(group_summary(points, fixed, common, walls, name in speed_groups))
    return {
        "file_decompressi": {"fisso": fixed_files, "accoppiato": coupled_files},
        "controlli": checks,
        "geometria": {
            "cedimenti": sum(value is not None for value in coupling["onsets"]),
            "aperture": len(sites),
            "prima_apertura_s": min(openings),
            "ultima_apertura_s": max(openings),
            "celle_attivate": int(activated.sum()),
            "celle_attivate_raggiunte_5cm": int((coupled[1].max(axis=0)[activated] >= THRESHOLD_MM).sum()),
        },
        "estensione_5cm": rename_case(extent_summary(fixed, common, walls)),
        "sonde_esterne": external_metrics,
        "sonde_nei_passaggi": internal,
        "riepilogo_passaggi": internal_totals(internal),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=INPUT, help="Cartella del caso accoppiato")
    args = parser.parse_args()
    SCRATCH.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="compare-", dir=SCRATCH) as folder:
        result = compare(args.input, Path(folder))
    print(json.dumps(result, ensure_ascii=False, sort_keys=True, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
