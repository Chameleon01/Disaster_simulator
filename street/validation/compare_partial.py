"""Confronta le aperture parziali prescritte con i campi stradali pubblicati."""

import argparse
import hashlib
import json
from pathlib import Path
import tempfile

import numpy as np

from obstacles import (
    DEPTH_DX,
    FLOW_DX,
    FLOW_Z_MIN,
    FRAME_INTERVAL,
    HEIGHT,
    ROOT,
    THRESHOLD_MM,
    WIDTH,
    X_MIN,
    Z_MIN,
    decompress_published,
    read_fields,
    reach_comparison,
)


SCRATCH = ROOT / ".cache/b-partial"
X = X_MIN + DEPTH_DX * np.arange(WIDTH)
Z = Z_MIN + DEPTH_DX * np.arange(HEIGHT)
DT = 0.01


def shop_mask():
    """Riproduce shop(x,z) del solver, inclusa la convenzione di std::round."""
    ratio = X / 10.2
    ids = (np.sign(ratio) * np.floor(abs(ratio) + 0.5)).astype(int) + 12
    centers = (ids - 12) * 10.2 + np.sin(ids * 4.77) * 0.34
    fronts = -8 - (0.5 + np.sin(ids * 8.13)) * 0.22
    valid = (ids >= 0) & (ids <= 24) & (abs(X - centers) <= 4.1)
    walls = valid & (Z[:, None] <= fronts) & (Z[:, None] >= fronts - 7.25)
    return walls, ids


def indices(values, origin, spacing):
    cell = (np.asarray(values) - origin) / spacing
    if not np.all(cell == np.rint(cell)):
        raise ValueError("Sonda fuori dai centri della griglia")
    return cell.astype(int)


def door_cells(event):
    door = event["door"]
    first, last = door["col"]
    cols = np.arange(first, last + 1)
    return cols, int(door["row"])


def validate_series(metadata, fixed, partial, walls):
    events = metadata["events"]
    fixed_bed, fixed_depth, fixed_flow = fixed
    partial_bed, partial_depth, partial_flow = partial
    door_mask = np.zeros_like(walls)
    for event in events:
        cols, row = door_cells(event)
        if cols.size != 3 or not walls[row, cols].all() or walls[row + 1, cols].any():
            raise ValueError(f"Varchi non compatibili con la maschera pubblicata: {event['id']}")
        door_mask[row, cols] = True
        if not np.isclose(event["t"], event["step"] * DT):
            raise ValueError(f"Tempo di attivazione incoerente: {event['id']}")
    bed_delta = partial_bed.astype(int) - fixed_bed
    if not np.array_equal(bed_delta, 300 * door_mask):
        raise ValueError("Variazione di quota diversa dalla soglia prevista di 0,30 m ai varchi")
    if fixed_depth[:, walls].any():
        raise ValueError("La maschera delle impronte intercetta celle fluide nei dati pubblicati")
    first_event = min(event["t"] for event in events)
    sample_times = np.arange(fixed_depth.shape[0]) * FRAME_INTERVAL
    identical_frames = int(np.searchsorted(sample_times, first_event, side="right"))
    if not np.array_equal(fixed_depth[:identical_frames], partial_depth[:identical_frames]) or not np.array_equal(
        fixed_flow[:identical_frames], partial_flow[:identical_frames]
    ):
        raise ValueError("I campi di profondità o velocità differiscono prima della prima apertura")
    return identical_frames


def groups(events, walls, ids):
    fronts, back, alleys = [], [], set()
    alley_row = int(indices(-12, Z_MIN, DEPTH_DX))
    footprint_row = walls[alley_row]
    for event in events:
        cols, front_row = door_cells(event)
        x = int(np.rint(X[cols[len(cols) // 2]]))
        # La fascia esportata per la velocità inizia a z = −8 m.
        z = max(FLOW_Z_MIN, int(np.ceil(Z[front_row + 1])))
        fronts.append((x, z))
        back.append((x, -17))
        shop_id = event["id"]
        for left_id in (shop_id - 1, shop_id):
            left = np.flatnonzero(footprint_row & (ids == left_id))
            right = np.flatnonzero(footprint_row & (ids == left_id + 1))
            if left.size and right.size:
                center = (left[-1] + right[0]) // 2
                alleys.add((float(X[center]), -12))
    return {
        "fronte": fronts,
        "asse_strada": [(int(x), 0) for x in X[::2]],
        "centro_strada": [(0, 0)],
        "vicoli": sorted(alleys),
        "retro": back,
    }


def first_arrival(h):
    wet = h >= THRESHOLD_MM
    return np.where(wet.any(axis=0), wet.argmax(axis=0) * FRAME_INTERVAL, np.nan)


def time_summary(fixed, partial):
    both = np.isfinite(fixed) & np.isfinite(partial)
    delta = partial[both] - fixed[both]
    return {
        "primo_fisso_s": float(np.nanmin(fixed)) if np.isfinite(fixed).any() else None,
        "primo_parziale_s": float(np.nanmin(partial)) if np.isfinite(partial).any() else None,
        "delta_min_s": float(delta.min()) if delta.size else None,
        "delta_max_s": float(delta.max()) if delta.size else None,
        "anticipo": int(np.count_nonzero(delta < 0)),
        "uguale": int(np.count_nonzero(delta == 0)),
        "ritardo": int(np.count_nonzero(delta > 0)),
        "solo_fisso": int(np.count_nonzero(np.isfinite(fixed) & ~np.isfinite(partial))),
        "solo_parziale": int(np.count_nonzero(~np.isfinite(fixed) & np.isfinite(partial))),
    }


def largest_delta(fixed, partial, points):
    delta = partial - fixed
    if not np.isfinite(delta).any():
        return None
    frame, point = np.unravel_index(np.nanargmax(abs(delta)), delta.shape)
    return {
        "xz_m": [float(value) for value in points[point]],
        "t_s": int(frame) * FRAME_INTERVAL,
        "fisso": round(float(fixed[frame, point]), 3),
        "parziale": round(float(partial[frame, point]), 3),
        "delta": round(float(delta[frame, point]), 3),
    }


def peak(series, points):
    if not np.isfinite(series).any():
        return None
    frame, point = np.unravel_index(np.nanargmax(series), series.shape)
    return {
        "valore": round(float(series[frame, point]), 3),
        "t_s": int(frame) * FRAME_INTERVAL,
        "xz_m": [float(value) for value in points[point]],
    }


def change_summary(fixed, partial, points):
    fixed_peaks = np.max(np.where(np.isfinite(fixed), fixed, -np.inf), axis=0)
    partial_peaks = np.max(np.where(np.isfinite(partial), partial, -np.inf), axis=0)
    both = np.isfinite(fixed_peaks) & np.isfinite(partial_peaks)
    median_delta = np.median(partial_peaks[both] - fixed_peaks[both]) if both.any() else None
    return {
        "picco_fisso": peak(fixed, points),
        "picco_parziale": peak(partial, points),
        "mediana_delta_picchi": round(float(median_delta), 3) if median_delta is not None else None,
        "delta_assoluto_maggiore": largest_delta(fixed, partial, points),
    }


def group_summary(points, fixed, partial, walls, with_velocity):
    locations = np.asarray(points)
    cols = indices(locations[:, 0], X_MIN, DEPTH_DX)
    rows = indices(locations[:, 1], Z_MIN, DEPTH_DX)
    if walls[rows, cols].any():
        raise ValueError(f"Sonda in un'impronta: {points}")
    depths = [case[1][:, rows, cols] for case in (fixed, partial)]
    arrivals = [first_arrival(h) for h in depths]
    summary = {
        "punti": len(points),
        "profondita_m": change_summary(*(h / 1000 for h in depths), points),
        "arrivo_5cm": time_summary(*arrivals),
    }
    if with_velocity:
        flow_cols = indices(locations[:, 0], X_MIN, FLOW_DX)
        flow_rows = indices(locations[:, 1], FLOW_Z_MIN, FLOW_DX)
        speeds = []
        for case, depth in zip((fixed, partial), depths):
            velocity = case[2][:, flow_rows, flow_cols, :].astype(float)
            speed = np.hypot(velocity[..., 0], velocity[..., 1]) / 100
            speeds.append(np.where(depth >= THRESHOLD_MM, speed, np.nan))
        summary["velocita_ms"] = change_summary(*speeds, points)
    return summary


def extent_summary(fixed, partial, walls):
    reach = reach_comparison({"fisso": fixed[1:], "aperto": partial[1:]}, walls)
    return {
        "transetti": reach["transetti"],
        "fisso": reach["estensioneM"]["fisso"],
        "parziale": reach["estensioneM"]["aperto"],
        "delta_estensione_m": reach["apertoMenoFissoPerTransettoM"],
        "area_raggiunta_m2": {
            "fisso": reach["areaInizialmenteAsciuttaRaggiuntaM2"]["fisso"],
            "parziale": reach["areaInizialmenteAsciuttaRaggiuntaM2"]["aperto"],
        },
    }


def file_details(path):
    with path.open("rb") as stream:
        return {"byte": path.stat().st_size, "sha256": hashlib.file_digest(stream, "sha256").hexdigest()}


def geometry_summary(metadata):
    events = metadata["events"]
    door_count = sum(len(door_cells(event)[0]) for event in events)
    room_count = 0
    for event in events:
        col_start, col_end = event["interior"]["col"]
        row_start, row_end = event["interior"]["row"]
        room_count += (col_end - col_start + 1) * (row_end - row_start + 1)
    return {
        "aperture": len(events),
        "negozi_rimasti_impermeabili": len(metadata["inactive"]),
        "celle_soglia": door_count,
        "celle_interne_attivate": room_count,
        "celle_solide_residue_impronte_coinvolte": sum(event["retained_solid_cells"] for event in events),
    }


def compare(reference, experiment):
    metadata = json.loads((experiment / "metadata.json").read_text())
    fixed = read_fields(reference)
    partial = read_fields(experiment)
    walls, ids = shop_mask()
    frames_before = validate_series(metadata, fixed, partial, walls)
    events = metadata["events"]
    probes = groups(events, walls, ids)
    raw_files = ("bore.bin", "flow.bin")
    summary = {
        "file_pubblicati_decompressi": {name: file_details(reference / name) for name in raw_files},
        "file_parziali": {name: file_details(experiment / name) for name in raw_files},
        "geometria": geometry_summary(metadata),
        "primo_cedimento_s": min(event["t"] for event in events),
        "ultimo_cedimento_s": max(event["t"] for event in events),
        "fotogrammi_identici_prima": frames_before,
        "ultimo_fotogramma_identico_prima_s": (frames_before - 1) * FRAME_INTERVAL,
        "estensione_5cm": extent_summary(fixed, partial, walls),
        "profili": {
            name: group_summary(points, fixed, partial, walls, name in {"fronte", "asse_strada", "centro_strada"})
            for name, points in probes.items()
        },
        "fronti_per_cedimento": [],
    }
    for event, point in zip(events, probes["fronte"]):
        measurements = group_summary([point], fixed, partial, walls, True)
        summary["fronti_per_cedimento"].append({
            "id": event["id"],
            "xz_m": point,
            "attivazione_s": event["t"],
            "delta_h_maggiore": measurements["profondita_m"]["delta_assoluto_maggiore"],
            "delta_v_maggiore": measurements["velocita_ms"]["delta_assoluto_maggiore"],
        })
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=SCRATCH, help="Cartella dei due binari e dei metadati")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="compare-", dir=args.input) as folder:
        fixed = decompress_published(Path(folder))
        result = compare(fixed, args.input)
    print(json.dumps(result, indent=2, sort_keys=True, ensure_ascii=False, allow_nan=False))


if __name__ == "__main__":
    main()
