"""Export a custom regional GeoClaw run in the H77 replay wire format."""
from __future__ import annotations

import gzip
import json
from pathlib import Path

import numpy as np

from h77_export import (
    DRY_VALUE, ETA_SCALE, MIN_REPORT_DEPTH, PROBE_STEP, field_window,
    geo_frame, place_index, write_json, file_hash, law_file, read_series,
    stability, summarize,
)
from h77_model import DISPLAY_BOUNDS, DRY_TOLERANCE, DURATION, FRAME_STEP, PROBES


def _url(prefix: str, name: str) -> str:
    return f"{prefix.rstrip('/')}/{name}"


def _station_geometry(relief, longitude: float, latitude: float) -> tuple[int, int, int, int]:
    row, col = place_index(relief, longitude, latitude)
    west, south, east, north = DISPLAY_BOUNDS
    dy, dx = relief.spacing, relief.spacing
    replay_row = int((north - latitude) / dy)
    replay_col = int((longitude - west) / dx)
    if not (0 <= row < relief.latitude.size and 0 <= col < relief.longitude.size):
        raise ValueError("Probe lies outside the GeoClaw grid")
    if not (0 <= replay_row < 360 and 0 <= replay_col < 420):
        raise ValueError("Probe lies outside the replay grid")
    if abs((relief.latitude[row] - latitude)) > dy / 2 + 1e-8 or abs(relief.longitude[col] - longitude) > dx / 2 + 1e-8:
        raise ValueError("Probe does not associate with its nearest model cell")
    return row, col, replay_row, replay_col


def export_regional(work: Path, output: Path, url_prefix: str, source: dict, relief) -> dict:
    """Write H77-compatible replay assets from an already completed GeoClaw run.

    Resample native discharge, water depth and surface elevation at five-second
    intervals. Only the missing endpoint is supplied by the final solver field.
    """
    work, output = Path(work), Path(output)
    output.mkdir(parents=True, exist_ok=True)
    times = np.arange(0, DURATION + 1, FRAME_STEP, dtype=int)
    probe_times = np.arange(0, DURATION + 1, PROBE_STEP, dtype=int)
    grid = {"west": DISPLAY_BOUNDS[0], "south": DISPLAY_BOUNDS[1],
            "east": DISPLAY_BOUNDS[2], "north": DISPLAY_BOUNDS[3],
            "width": 420, "height": 360, "rowOrder": "north-to-south",
            "cellRegistration": "pixel"}
    _, initial = geo_frame(work, 0, relief)
    bed = initial[:, :, 3] - initial[:, :, 0]
    bed_window = field_window(relief, bed)
    if bed_window.shape != (360, 420):
        raise ValueError("Regional display grid is not 420 by 360")
    bed_path = output / "elevation.i16.gz"
    with bed_path.open("wb") as raw, gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0, compresslevel=6) as gz:
        gz.write(np.rint(bed_window).astype("<i2").tobytes())
    wet_offshore = bed_window < -MIN_REPORT_DEPTH

    eta_path = output / "eta.i16.gz"
    frame_values = []
    eta_min, eta_max = np.inf, -np.inf
    max_quantization_error = 0.0
    geometry = [_station_geometry(relief, lon, lat) for _, _, _, lon, lat in PROBES]
    with eta_path.open("wb") as raw, gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0, compresslevel=6) as gz:
        for index, expected in enumerate(times):
            actual, cells = geo_frame(work, index, relief)
            if actual != expected:
                raise ValueError(f"Unexpected GeoClaw frame time: {actual} != {expected}")
            h = field_window(relief, cells[:, :, 0])
            eta = field_window(relief, cells[:, :, 3])
            wet = wet_offshore & (h > DRY_TOLERANCE)
            vals = eta[wet]
            if vals.size == 0:
                raise ValueError(f"No wet display cells at frame {expected}")
            scaled = np.rint(vals.astype(float) / ETA_SCALE)
            if scaled.min() <= DRY_VALUE or scaled.max() > np.iinfo(np.int16).max:
                raise ValueError("Eta values exceed signed int16 replay range")
            packed = np.full((360, 420), DRY_VALUE, dtype="<i2")
            packed[wet] = scaled.astype("<i2")
            gz.write(packed.tobytes())
            eta_min, eta_max = min(eta_min, float(vals.min())), max(eta_max, float(vals.max()))
            max_quantization_error = max(max_quantization_error, float(np.max(np.abs(vals - scaled * ETA_SCALE))))
            frame_values.append([cells[r, c, :].astype(float) for r, c, _, _ in geometry])

    fields = np.asarray(frame_values)
    probes = {"timesS": probe_times.tolist(), "stations": []}
    max_gauge_error = 0.0
    for ix, (number, identifier, label, lon, lat) in enumerate(PROBES):
        _, _, replay_row, replay_col = geometry[ix]
        if not wet_offshore[replay_row, replay_col] or np.any(fields[:, ix, 0] <= MIN_REPORT_DEPTH):
            raise ValueError(f"Probe {identifier} is not continuously wet and offshore")
        gauge = law_file(work, number)
        # The native gauge stops just before tfinal. Append the observation at
        # the same 60″ cell centre, then interpolate conserved variables.
        if np.diff(gauge[:, 1]).max() > 6 or gauge[-1, 1] > DURATION:
            raise ValueError(f"Missing native samples for {identifier}")
        h_series, hu, hv, eta_series = [
            read_series(gauge[:, [0, 1, k + 2]], probe_times, fields[-1, ix, k])
            for k in range(4)
        ]
        u_series, v_series = hu / h_series, hv / h_series
        if np.ptp(h_series - eta_series) > 0.0002:
            raise ValueError(f"Depth and elevation inconsistent for {identifier}")
        frame_samples = eta_series[::FRAME_STEP // PROBE_STEP]
        packed_eta = np.rint(fields[:, ix, 3] / ETA_SCALE) * ETA_SCALE
        max_gauge_error = max(max_gauge_error, float(np.max(np.abs(frame_samples - packed_eta))))
        summary = summarize(probe_times, eta_series)
        probes["stations"].append({
            "id": identifier, "name": label, "longitude": lon, "latitude": lat,
            "depthM": round(float(gauge[0, 2] - gauge[0, -1]), 4),
            "replayRow": replay_row, "replayColumn": replay_col,
            "etaM": np.round(eta_series, 6).tolist(),
            "uMps": np.round(u_series, 6).tolist(),
            "vMps": np.round(v_series, 6).tolist(),
            "hM": np.round(h_series, 6).tolist(),
            **summary,
        })
    if max_gauge_error > 0.0026:
        raise ValueError(f"Native gauge eta differs from replay-cell frames by {max_gauge_error:.6g} m")
    probes_path = output / "probes.json"
    write_json(probes_path, probes)

    manifest = {
        "schema_version": "1.0", "scenario_id": source.get("scenarioId", "regional-custom"),
        "run_id": source.get("runId", "regional-geoclaw"), "status": "research-replay",
        "modelAuthor": "Disaster Simulator", "title": source.get("title", "Scenario regionale Lombok"),
        "grid": grid,
        "eta": {"url": _url(url_prefix, eta_path.name), "dtype": "int16-le", "scaleM": ETA_SCALE,
                "dryValue": DRY_VALUE, "layout": "time-major,row-major", "timesS": times.tolist(),
                "minM": eta_min, "maxM": eta_max, "units": "m", "positive": "up",
                "datum": "Model sea level fixed at 0 m relative to EGM2008",
                "sha256": file_hash(eta_path), "compressedBytes": eta_path.stat().st_size,
                "uncompressedBytes": len(times) * 360 * 420 * 2},
        "topography": {"url": _url(url_prefix, bed_path.name), "dtype": "int16-le", "scaleM": 1,
                       "sha256": file_hash(bed_path), "compressedBytes": bed_path.stat().st_size,
                       "name": "NOAA ETOPO 2022", "source": "https://doi.org/10.25921/fd45-gt74",
                       "crs": "EPSG:4326", "verticalCrs": "EGM2008 (EPSG:3855)",
                       "units": "m", "positive": "up", "description": "GeoClaw bed elevation, rounded to nearest metre."},
        "probes": {"url": _url(url_prefix, probes_path.name), "sha256": file_hash(probes_path),
                   "stepS": PROBE_STEP},
        "source": source,
        "model": {"engine": "GeoClaw", "equations": "Nonlinear depth-averaged shallow-water equations",
                  "durationS": DURATION, "frameStepS": FRAME_STEP,
                  "spacingArcseconds": round(relief.spacing * 3600),
                  "numericalDryToleranceM": DRY_TOLERANCE, "reportMinimumOffshoreDepthM": MIN_REPORT_DEPTH},
        "validation": {"replayMaxQuantizationErrorM": max_quantization_error,
                       "maxGaugeVsReplayFrameErrorM": max_gauge_error,
                       "solver": stability(work / "geoclaw.log"),
                       "allGaugesOffshoreAndWet": True,
                       "probeVelocityDerivation": "Interpolate native h, hu, hv to 5 s, then compute hu/h and hv/h. Final sample from last solver frame.",
                       "probeGridAssociation": "same nearest replay pixel used for eta, h and velocity"},
        "limits": ["Regional ocean replay. Cells with undisturbed depth <= 5 m are excluded.",
                   "Total offshore signal, including reflected waves. No estimate of incident waves alone.",
                   "This replay does not calculate coastal inundation."],
    }
    if manifest["validation"]["solver"]["maxCflFromLog"] > 0.95:
        raise ValueError("GeoClaw CFL exceeds the configured limit")
    manifest_path = output / "manifest.json"
    write_json(manifest_path, manifest)
    return manifest
