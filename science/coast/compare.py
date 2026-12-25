"""Export simultaneous offshore H77 gauges and audit them against the public replay."""
from __future__ import annotations

import argparse
from pathlib import Path
import hashlib
import json
import re

import numpy as np

from experiment import CASES, OUT, SIM, SITES, SOURCES, WORK, model, position, probes, relief
from h77_export import (
    ARRIVAL_DURATION, ARRIVAL_THRESHOLD, ETA_SCALE, MIN_REPORT_DEPTH, PROBE_STEP,
    file_hash, geo_frame, law_file, read_series, stability, summarize,
)
from replay import load_replay

TIMES = np.arange(0, model.DURATION + 1, PROBE_STEP)
HEADER = {"schemaVersion": 1, "scenarioId": "H77"}


def compact(value):
    return (json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n").encode()


def read_gauge(work, number, lon, lat, max_step):
    path = work / f"gauge{number:05}.txt"
    with path.open() as f:
        loc = re.search(r"gauge_id=\s*(\d+)\s+location=\(\s*(\S+)\s+(\S+)\s*\)", f.readline())
    if not loc or int(loc[1]) != number or not np.allclose(
        [float(loc[2]), float(loc[3])], [lon, lat], rtol=0, atol=1e-7
    ):
        raise ValueError(f"Wrong gauge location or index for {path}")
    g = law_file(work, number)
    gaps = np.diff(np.append(g[:, 1], TIMES[-1]))
    if gaps.max() > max_step or gaps[-1] < 0 or not np.all(g[:, 0] == 1):
        raise ValueError(f"Gap, incorrect level or time range in {path}")
    # Fixed bathymetry: h - eta must remain constant, within the e15.7 ASCII precision.
    if np.ptp(g[:, 2] - g[:, 5]) > 0.0002:
        raise ValueError(f"Non-stationary bed in {path}")
    return g


def check_neighbours(gauge, cells):
    if any(not np.array_equal(c[:, 1], gauge[:, 1]) for c in cells):
        raise ValueError("Mismatching gauge time axes")
    err = float(np.max(np.abs(np.mean([c[:, 5] for c in cells], axis=0) - gauge[:, 5])))
    if err > 2e-6 or any(np.min(c[:, 2]) <= MIN_REPORT_DEPTH for c in cells):
        raise ValueError("Dry neighbour or invalid bilinear interpolation")
    return err


def collect(case):
    dx, topo = CASES[case]
    grid = relief(dx)
    folder = WORK / case
    end = 1 if dx == 30 else model.DURATION // model.FRAME_STEP
    stats = stability(folder / "geoclaw.log")
    if stats["maxCflFromLog"] > 0.95 or stats["minStepSFromLog"] <= 0:
        raise ValueError("Invalid CFL or time step")
    t0, initial = geo_frame(folder, 0, grid)
    tf, final = geo_frame(folder, end, grid)
    if t0 != 0 or tf != TIMES[-1]:
        raise ValueError(f"Missing endpoint in {case}")
    min_depth = initial[:, :, 0].min()
    if min_depth < 0 or final[:, :, 0].min() < 0:
        raise ValueError(f"Negative water depth in {case}")
    max_step = 3 if dx == 30 else 6
    records = {n: read_gauge(folder, n, lon, lat, max_step) for n, _, _, lon, lat in probes(case)}
    stats.update({
        "gridArcsec": dx, "etopoArcsec": topo, "qinitType": 1 if case == "base" else 4,
        "initialWetAboveZeroCells": int(np.sum((initial[:, :, 3] > initial[:, :, 0]) & (initial[:, :, 0] > 0))),
        "nativeSamples": int(len(records[1])), "lastGaugeS": float(records[1][-1, 1]),
        "maxBilinearErrorM": 0.0, "gauges": len(records),
    })
    results = {}
    for n, (key, _, _, x, y, _) in enumerate(SITES, 1):
        gauge = records[n]
        if not np.array_equal(records[1][:, 1], gauge[:, 1]):
            raise ValueError("Mismatching time grids across stations")
        lon, lat = position(x, y)
        iy = np.flatnonzero(np.abs(grid.latitude - lat) < 0.51 * grid.spacing)
        ix = np.flatnonzero(np.abs(grid.longitude - lon) < 0.51 * grid.spacing)
        if len(ix) != 60 // dx or len(iy) != 60 // dx:
            raise ValueError(f"Wrong cell support at {key}")
        initial_cells = initial[np.ix_(iy, ix)].astype(float)
        final_cells = final[np.ix_(iy, ix)].astype(float)
        depth = gauge[0, 2] - gauge[0, 5]
        support = [gauge]
        if dx == 30:
            support = [records[100 + 4 * n + k] for k in range(4)]
            err = check_neighbours(gauge, support)
            stats["maxBilinearErrorM"] = max(stats["maxBilinearErrorM"], round(err, 9))
        min_h = min(float(min(c[:, 2].min() for c in support)), float(final_cells[:, :, 0].min()))
        bed_depth = initial_cells[:, :, 0] - initial_cells[:, :, 3]
        if (min_h <= MIN_REPORT_DEPTH or bed_depth.min() <= MIN_REPORT_DEPTH or
                abs(bed_depth.mean() - depth) > 0.0002 or
                abs(initial_cells[:, :, 3].mean() - gauge[0, 5]) > 2e-6):
            raise ValueError(f"Grid and gauge inconsistent or too shallow at {case}/{key}")
        eta = read_series(gauge, TIMES, float(final_cells[:, :, 3].mean())).round(6)
        results[key] = (eta, {"depthM": round(float(depth), 4), "minSupportHM": round(min_h, 4),
                              **summarize(TIMES, eta)})
    return results, stats


def metrics(ref, changed):
    before, b = ref
    after, a = changed
    delta = a["peakM"] - b["peakM"]
    comparable = b["arrivalS"] is not None and a["arrivalS"] is not None
    # Do not report a ratio to a small crest in sheltered waters.
    return {
        "rmseM": round(float(np.sqrt(np.mean((after - before)**2))), 6),
        "crestChangeM": round(delta, 6),
        "crestChangeFraction": round(delta / b["peakM"], 6) if b["peakM"] >= ARRIVAL_THRESHOLD else None,
        "arrivalChangeS": a["arrivalS"] - b["arrivalS"] if comparable else None,
        "sameArrivalSign": a["arrivalSign"] == b["arrivalSign"] if comparable else None,
    }


def replay_error(replay, x, y, eta, depth):
    series = replay.eta_m[:, y, x]
    if (not np.isfinite(series).all() or abs(float(replay.bed_m[y, x]) + depth) > 0.501 or
            not np.allclose([replay.lons[x], replay.lats[y]], position(x, y), rtol=0, atol=1e-9)):
        raise ValueError("Invalid position, mask or depth relative to the H77 replay")
    error = float(np.max(np.abs(series - eta[replay.times_s.astype(int) // PROBE_STEP])))
    if error > ETA_SCALE / 2 + 1e-6:
        raise ValueError(f"Discrepancy with H77 exceeds quantization: {error}")
    return round(error, 7)


def sector_summary(rows):
    arrivals = [r["arrivalChangeS"] for r in rows if r["arrivalChangeS"] is not None]
    ratios = [r["crestChangeFraction"] for r in rows if r["crestChangeFraction"] is not None]
    return {
        "count": len(rows),
        "bothArrivals": len(arrivals),
        "onlyOneArrival": sum((r["base"]["arrivalS"] is None) != (r["fine"]["arrivalS"] is None) for r in rows),
        "oppositeSigns": sum(r["sameArrivalSign"] is False for r in rows),
        "over60s": sum(abs(delta) > 60 for delta in arrivals),
        "eligibleCrests": len(ratios),
        "over10Percent": sum(abs(delta) > 0.1 for delta in ratios),
        "maxAbsCrestChangeM": max(abs(r["crestChangeM"]) for r in rows),
        "maxRmseM": max(r["rmseM"] for r in rows),
    }


def export(output):
    meta = json.loads((SIM / "h77.json").read_text())
    replay = load_replay(SIM)
    if not np.array_equal(replay.times_s, np.arange(0, model.DURATION + 1, model.FRAME_STEP)):
        raise ValueError("Unexpected H77 time axis")
    data, runs = {}, {}
    for case in CASES:
        data[case], runs[case] = collect(case)
    stations, series = [], []
    for key, name, side, x, y, main in SITES:
        base, fine, bathy = [data[c][key] for c in ("base", "fine", "bathy")]
        error = replay_error(replay, x, y, base[0], base[1]["depthM"])
        lon, lat = position(x, y)
        stations.append({
            "id": key, "name": name, "sector": side, "featured": main, "longitude": lon, "latitude": lat,
            "replayRow": y, "replayColumn": x, "maxReplayErrorM": error,
            "base": base[1], "fine": fine[1], "bathy": bathy[1],
            **metrics(base, fine), "bathyMinusBase": metrics(base, bathy), "fineMinusBathy": metrics(bathy, fine),
        })
        series.append({"id": key, **{c: data[c][key][0].tolist() for c in CASES}})
    payload = compact({**HEADER, "timesS": TIMES.tolist(), "stations": series})
    # Repeat the older sensitivity window exactly. Its gauge ended just
    # before 3600 s, so the last shared complete sample was at t = 3595 s.
    older = {}
    for key in ("kuta", "seger"):
        traces = [data[case][key][0][TIMES < 3600] for case in ("base", "fine")]
        older[key] = metrics(*[(a, summarize(TIMES[TIMES < 3600], a)) for a in traces])
    summary = {
        **HEADER, "reference": "/sim/h77.json", "referenceRunId": meta["run_id"],
        "referenceSha256": file_hash(SIM / "h77.json"),
        "seriesUrl": "/coast/series.json", "seriesSha256": hashlib.sha256(payload).hexdigest(),
        "durationS": model.DURATION, "stepS": PROBE_STEP, "arrivalThresholdM": ARRIVAL_THRESHOLD,
        "arrivalPersistenceS": ARRIVAL_DURATION, "arrivalReference": "eta(t) - eta(0)",
        "quantity": "eta", "units": "m", "positive": "up", "seaLevelM": 0,
        "verticalCrs": SOURCES["verticalCrs"], "horizontalCrs": SOURCES["horizontalCrs"],
        "engine": "GeoClaw 5.14.0", "source": meta["source"]["reference"],
        "bathymetry": {k: SOURCES[k] for k in ("product", "doi", "license")} |
                      {"sha256": {k: SOURCES["subsets"][k]["sha256"] for k in ("etopo60.nc", "etopo30.nc")}},
        "runs": runs, "summary": sector_summary(stations),
        "sectors": {side: sector_summary([s for s in stations if s["sector"] == side]) for side in "NESW"},
        "firstHourCheck": {"lastCommonSampleS": 3595, "stations": older},
        "stations": stations,
        "limits": [
            "Sonde simulate al largo. Nessuna misura di risalita, inondazione, danno urbano o tempo di evacuazione.",
            "Settori campionati in punti discreti. Fondale moderno e griglie chilometriche.",
            "Scarti fra soluzioni, senza validazione mareografica indipendente a Lombok.",
            "Arrivo assente se la soglia persistente non è raggiunta entro la finestra di 75 minuti.",
            "I massimi a 4500 s sono estremi della finestra. Un massimo successivo resta possibile.",
            "Awang sud è distinta da Awang. Una cella di supporto a 30″ della sonda originale è emersa.",
        ],
    }
    output.mkdir(exist_ok=True, parents=True)
    for name, data in [("series.json", payload), ("comparison.json", compact(summary))]:
        path = output / name
        temp = path.with_suffix(".tmp")
        temp.write_bytes(data)
        temp.replace(path)
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=OUT)
    result = export(parser.parse_args().out)
    for st in result["stations"]:
        print(st["sector"], st["id"], st["base"]["peakM"], st["fine"]["peakM"],
              st["base"]["arrivalS"], st["fine"]["arrivalS"], st["rmseM"])
