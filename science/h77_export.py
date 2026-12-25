"""Export GeoClaw H77 frames, gauges and reproducibility metadata."""
from __future__ import annotations

import argparse
import gzip
from hashlib import sha256
import json
from pathlib import Path
import re

import numpy as np

from h77_model import (
    CACHE, DISPLAY_BOUNDS, DRY_TOLERANCE, DURATION, EARTH_RADIUS, EPICENTER,
    FRAME_STEP, FRICTION_DEPTH, GRAVITY, MANNING, PROBES, SCIENCE, SOUTHEAST,
    make_fault, read_relief,
)


OUTPUT = SCIENCE.parent / "public/sim"
DRY_VALUE = -32768
ETA_SCALE = 0.005
MIN_REPORT_DEPTH = 5.0
PROBE_STEP = 5
ARRIVAL_THRESHOLD = 0.05
ARRIVAL_DURATION = 30
ETOPO_DOI = "https://doi.org/10.25921/fd45-gt74"
GUSMAN_DOI = "https://doi.org/10.1785/0120080324"
ITIC_URL = "https://tsunami.ioc.unesco.org/sites/default/files/medias/fichiers/2025/09/ITICreport77-12.pdf"
NOAA_EVENTS = "https://www.ngdc.noaa.gov/hazel/hazard-service/api/v1/tsunamis/events?minYear=1977&maxYear=1977"
NOAA_RUNUP = "https://www.ngdc.noaa.gov/hazel/hazard-service/api/v1/tsunamis/runups?tsunamiEventId=2092"
USGS_EVENT = "https://earthquake.usgs.gov/earthquakes/eventpage/iscgem694739"
GRID_QUERY = (
    "https://oceanwatch.pifsc.noaa.gov/erddap/griddap/ETOPO_2022_v1_60s.nc"
    "?z[(-15.991666666667):(-5.008333333333)][(111.008333333333):(124.991666666667)]"
)


def write_json(path: Path, value: dict) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, allow_nan=False, indent=2) + "\n")


def file_hash(path: Path) -> str:
    with path.open("rb") as file:
        digest = sha256()
        for block in iter(lambda: file.read(1 << 20), b""):
            digest.update(block)
        return digest.hexdigest()


def parse_meta(path: Path) -> list[str]:
    return [line.split()[0] for line in path.read_text().splitlines() if line.strip()]


def geo_frame(work: Path, frame: int, relief) -> tuple[float, np.ndarray]:
    suffix = f"{frame:04}"
    metadata = parse_meta(work / f"fort.t{suffix}")
    time = float(metadata[0])
    fields, patches, _, dimensions, ghost = map(int, metadata[1:6])
    if fields != 4 or dimensions != 2 or metadata[6] != "binary32":
        raise ValueError(f"Unexpected GeoClaw output format for frame {frame}")
    headers = np.asarray(parse_meta(work / f"fort.q{suffix}"), dtype=float).reshape(patches, 8)
    nx, ny = relief.longitude.size, relief.latitude.size
    cells = np.full((ny, nx, fields), np.nan, dtype=np.float32)
    west, south, _, _ = relief.bounds
    with (work / f"fort.b{suffix}").open("rb") as data:
        for _, level, mx, my, xlow, ylow, dx, dy in headers:
            if level != 1 or not np.allclose([dx, dy], relief.spacing, rtol=0, atol=1e-10):
                raise ValueError("GeoClaw grid differs from the manifest grid")
            width, height = int(mx), int(my)
            ix, iy = round((xlow - west) / dx), round((ylow - south) / dy)
            padded_w, padded_h = width + 2 * ghost, height + 2 * ghost
            patch = np.fromfile(data, dtype=np.float32, count=padded_w * padded_h * fields)
            patch = patch.reshape(padded_h, padded_w, fields)
            cells[iy:iy + height, ix:ix + width, :] = patch[
                ghost:ghost + height, ghost:ghost + width, :
            ]
        if data.read(1):
            raise ValueError(f"Unrecognized trailing data in GeoClaw frame {frame}")
    if not np.all(np.isfinite(cells)) or np.min(cells[:, :, 0]) < -1e-7:
        raise ValueError(f"GeoClaw frame {frame} has a gap, NaN or negative depth")
    return time, cells


def place_index(relief, longitude: float, latitude: float) -> tuple[int, int]:
    west, south, _, _ = relief.bounds
    return int((latitude - south) / relief.spacing), int((longitude - west) / relief.spacing)


def field_window(relief, cells: np.ndarray) -> np.ndarray:
    west, south, east, north = DISPLAY_BOUNDS
    # Offset slightly inward to avoid rounding to the preceding sample.
    epsilon = relief.spacing / 1000
    ay, ax = place_index(relief, west + epsilon, south + epsilon)
    by, bx = place_index(relief, east - epsilon, north - epsilon)
    return cells[ay:by + 1, ax:bx + 1][::-1]


def law_file(work: Path, number: int) -> np.ndarray:
    data = np.loadtxt(work / f"gauge{number:05}.txt")
    if data.ndim != 2 or data.shape[1] != 6 or not np.all(np.isfinite(data)):
        raise ValueError(f"Gauge {number} file is missing or malformed")
    if not np.all(np.diff(data[:, 1]) > 0) or data[0, 1] != 0:
        raise ValueError(f"Gauge {number} times are incomplete or unordered")
    if np.min(data[:, 2]) <= MIN_REPORT_DEPTH:
        raise ValueError(f"Gauge {number} falls outside of the offshore depth requirement")
    return data


def summarize(times: np.ndarray, eta: np.ndarray) -> dict:
    departure = eta - eta[0]
    # Samples at both ends of the 30 s persistence window must qualify.
    window = ARRIVAL_DURATION // PROBE_STEP + 1
    arrival, sign = None, None
    for index, values in enumerate(np.lib.stride_tricks.sliding_window_view(departure, window)):
        if np.all(values >= ARRIVAL_THRESHOLD) or np.all(values <= -ARRIVAL_THRESHOLD):
            arrival, sign = int(times[index]), "positive" if values[0] > 0 else "negative"
            break
    crest, trough = int(np.argmax(eta)), int(np.argmin(eta))
    return {
        "arrivalS": arrival,
        "arrivalSign": sign,
        "peakS": int(times[crest]),
        "peakM": round(float(eta[crest]), 6),
        "troughS": int(times[trough]),
        "troughM": round(float(eta[trough]), 6),
    }


def read_series(gauge: np.ndarray, times: np.ndarray, final_eta: float | None = None) -> np.ndarray:
    gauge_t, gauge_eta = gauge[:, 1], gauge[:, -1]
    if times[-1] > gauge_t[-1]:
        if final_eta is None or times[-1] - gauge_t[-1] > 6:
            raise ValueError("The gauge record does not cover the replay duration")
        gauge_t = np.append(gauge_t, times[-1])
        gauge_eta = np.append(gauge_eta, final_eta)
    return np.interp(times, gauge_t, gauge_eta)


def stability(log: Path) -> dict:
    content = log.read_text()
    match = re.findall(r"CFL =\s*([.0-9E+\-]+)\s+dt =\s*([.0-9E+\-]+)", content)
    if not match or "Total" not in content:
        raise ValueError("GeoClaw log contains no completed integration")
    cfl, dt = np.asarray(match, dtype=float).T
    return {
        "maxCflFromLog": float(cfl.max()),
        "largestStepSFromLog": float(dt.max()),
        "minStepSFromLog": float(dt.min()),
        "steps": int(cfl.size),
    }


def lake_check(work: Path, relief) -> dict:
    t0, initial = geo_frame(work, 0, relief)
    duration, final = geo_frame(work, 1, relief)
    latitude = np.deg2rad(relief.latitude)
    half_width = np.deg2rad(relief.spacing / 2)
    area = EARTH_RADIUS ** 2 * np.deg2rad(relief.spacing) * (
        np.sin(latitude + half_width) - np.sin(latitude - half_width)
    )
    v0 = np.sum(initial[:, :, 0] * area[:, None])
    vf = np.sum(final[:, :, 0] * area[:, None])
    relative_error = float(abs(vf - v0) / v0)
    max_displacement = float(np.max(np.abs(final[:, :, 3] - initial[:, :, 3])))
    max_flux = float(np.max(np.abs(final[:, :, 1:3])))
    return {
        "status": "pass" if max_displacement <= 1e-5 and relative_error < 0.001 else "fail",
        "durationS": duration - t0,
        "maxSurfaceDriftM": max_displacement,
        "maxDischargeM2S": max_flux,
        "relativeVolumeError": relative_error,
    }


def compare_probes(work: Path, relief, base: dict, duration: int) -> dict:
    actual_end = float(parse_meta(work / "fort.t0001")[0])
    if actual_end != duration:
        raise ValueError("Sensitivity run ended at an unexpected time")
    gauges = [law_file(work, probe[0]) for probe in PROBES]
    last_full_sample = min(int(gauge[-1, 1] // PROBE_STEP) * PROBE_STEP for gauge in gauges)
    times = np.arange(0, last_full_sample + 1, PROBE_STEP)
    rows = []
    for gauge, base_station in zip(gauges, base["stations"], strict=True):
        series = read_series(gauge, times)
        previous = np.asarray(base_station["etaM"])[:times.size]
        reference = summarize(times, previous)
        result = summarize(times, series)
        arrival_change = (
            None if result["arrivalS"] is None or reference["arrivalS"] is None
            else result["arrivalS"] - reference["arrivalS"]
        )
        rows.append({
            "id": base_station["id"],
            "arrivalChangeS": arrival_change,
            "crestChangeM": round(result["peakM"] - reference["peakM"], 6),
            "crestChangeFraction": round((result["peakM"] - reference["peakM"]) / reference["peakM"], 6),
            "rmseM": round(float(np.sqrt(np.mean((series - previous) ** 2))), 6),
            "peakM": result["peakM"],
            "depthM": round(float(gauge[0, 2] - gauge[0, -1]), 4),
        })
    grid = {
        "bounds": [round(number, 10) for number in relief.bounds],
        "spacingArcseconds": round(relief.spacing * 3600),
    }
    return {"durationS": duration, "lastCommonProbeSampleS": last_full_sample, "grid": grid, "stations": rows}


def make_source() -> dict:
    fault = make_fault()
    moment = fault.Mo()
    corners = np.asarray(fault.corners)
    north_amplitude, south_amplitude = fault.okada(
        np.array([118.77]), np.array([-10.95, -11.65]), set_dtopo=False
    ).dZ[0, :, 0]
    moment_magnitude = (np.log10(moment) - 9.1) / 1.5
    return {
        "kind": "historical-reconstruction",
        "eventId": 2092,
        "date": "1977-08-19",
        "originUtc": "1977-08-19T06:08:54.450Z",
        "eventName": "Sumba 1977",
        "eventMagnitude": 8.3,
        "epicenter": list(EPICENTER),
        "epicenterSource": NOAA_EVENTS,
        "originTimeSource": USGS_EVENT,
        "reference": GUSMAN_DOI,
        "faultPolygon": corners[:, :2].tolist(),
        "fault": {
            "strikeDeg": fault.strike,
            "dipDeg": fault.dip,
            "rakeDeg": fault.rake,
            "dipAzimuthDeg": 0,
            "lengthKm": fault.length / 1000,
            "widthKm": fault.width / 1000,
            "slipM": fault.slip,
            "topDepthKm": fault.depth / 1000,
            "bottomDepthKm": corners[1, 2] / 1000,
            "southeastTopCorner": list(SOUTHEAST),
            "cornersLonLatDepthM": corners.tolist(),
            "centroidLonLatDepthM": fault.centers[1],
            "geometryReference": "southeast corner of upper edge, north dipping",
            "rigidityGPa": fault.mu / 1e9,
            "rangeRigidityGPa": [60, 68],
            "momentNm": moment,
            "momentRangeNm": [60e9 * fault.length * fault.width * fault.slip,
                              68e9 * fault.length * fault.width * fault.slip],
            "momentMagnitude": float(moment_magnitude),
            "okadaSampleNorthM": float(north_amplitude),
            "okadaSampleSouthM": float(south_amplitude),
        },
        "initialCondition": (
            "Instantaneous vertical Okada deformation on the wet sea surface, zero initial "
            "momentum. Poisson ratio 0.25. Modern bathymetry held fixed."
        ),
    }


def export(work: Path, relief_path: Path, output: Path, lake: Path,
           refined: Path | None, wide: Path | None, wave_speed: Path | None) -> None:
    relief = read_relief(relief_path)
    output.mkdir(parents=True, exist_ok=True)
    eta_path = output / "h77-eta.i16.gz"
    elevation_path = output / "h77-elevation.i16.gz"
    probes_path = output / "h77-probes.json"
    manifest_path = output / "h77.json"
    times = np.arange(0, DURATION + 1, FRAME_STEP)
    probe_times = np.arange(0, DURATION + 1, PROBE_STEP)
    _, initial = geo_frame(work, 0, relief)
    bed = initial[:, :, 3] - initial[:, :, 0]
    packed_z = np.rint(field_window(relief, bed)).astype("<i2")
    with elevation_path.open("wb") as raw, gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as target:
        target.write(packed_z.tobytes())
    wet_offshore = field_window(relief, bed) < -MIN_REPORT_DEPTH
    height, width = wet_offshore.shape
    if (width, height) != (420, 360):
        raise ValueError("Displayed bounds do not match the 60 arc-second interface")
    gauge_cells = [place_index(relief, lon, lat) for _, _, _, lon, lat in PROBES]
    display_cells = [
        (int((DISPLAY_BOUNDS[3] - lat) / relief.spacing), int((lon - DISPLAY_BOUNDS[0]) / relief.spacing))
        for _, _, _, lon, lat in PROBES
    ]
    gauge_frames, packed_gauge_frames = [], []
    minimum, maximum = np.inf, -np.inf
    max_quantization_error = 0.0
    with eta_path.open("wb") as raw, gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0, compresslevel=6) as target:
        for index, expected_time in enumerate(times):
            time, cells = geo_frame(work, index, relief)
            if time != expected_time:
                raise ValueError(f"Unexpected time in GeoClaw frame {index}")
            eta = field_window(relief, cells[:, :, 3])
            wet = wet_offshore & (field_window(relief, cells[:, :, 0]) > DRY_TOLERANCE)
            values = eta[wet]
            low, high = float(values.min()), float(values.max())
            minimum, maximum = min(minimum, low), max(maximum, high)
            integral = np.rint(values.astype(float) / ETA_SCALE)
            if integral.min() <= DRY_VALUE or integral.max() > np.iinfo(np.int16).max:
                raise ValueError("Signed eta export loses values outside int16")
            packed = np.full((height, width), DRY_VALUE, dtype="<i2")
            packed[wet] = integral.astype("<i2")
            target.write(packed.tobytes())
            gauge_frames.append([float(cells[row, col, 3]) for row, col in gauge_cells])
            packed_gauge_frames.append([int(packed[row, col]) for row, col in display_cells])
            max_quantization_error = max(
                max_quantization_error, float(np.max(np.abs(values - integral * ETA_SCALE)))
            )

    probes: dict = {"timesS": probe_times.tolist(), "stations": []}
    geo_error = 0.0
    for ix, (number, identifier, label, lon, lat) in enumerate(PROBES):
        gauge = law_file(work, number)
        gauge_sampled = read_series(gauge, probe_times, gauge_frames[-1][ix])
        display_values = np.asarray(packed_gauge_frames)[:, ix]
        if np.any(display_values == DRY_VALUE):
            raise ValueError(f"Gauge {identifier} falls in an excluded replay cell")
        error = float(np.max(np.abs(gauge_sampled[times // PROBE_STEP] - display_values * ETA_SCALE)))
        geo_error = max(geo_error, error)
        probes["stations"].append({
            "id": identifier,
            "name": label,
            "longitude": lon,
            "latitude": lat,
            "depthM": round(float(gauge[0, 2] - gauge[0, -1]), 4),
            "replayRow": display_cells[ix][0],
            "replayColumn": display_cells[ix][1],
            "etaM": np.round(gauge_sampled, 6).tolist(),
            **summarize(probe_times, gauge_sampled),
        })
    if geo_error > 0.0026:
        raise ValueError("Exported values disagree with the model gauges")
    write_json(probes_path, probes)

    source = make_source()
    if (not np.allclose(source["faultPolygon"][-1], SOUTHEAST, atol=1e-8, rtol=0)
        or source["fault"]["okadaSampleNorthM"] >= 0 or source["fault"]["okadaSampleSouthM"] <= 0
        or not 2.5e21 <= source["fault"]["momentNm"] <= 2.9e21):
        raise ValueError("Fault geometry, moment or expected deformation polarity failed")

    lake_rest = lake_check(lake, relief)
    if lake_rest["status"] != "pass":
        raise ValueError("GeoClaw still-water validation failed")
    validation = {
        "lakeAtRest": lake_rest,
        "solver": stability(work / "geoclaw.log"),
        "replayMaxQuantizationErrorM": max_quantization_error,
        "maxGaugeVsReplayErrorM": geo_error,
        "allGaugesOffshoreAndWet": True,
        "faultCornerMomentAndPolarity": "pass",
        "historicalComparison": {
            "status": "qualitative",
            "reference": ITIC_URL,
            "catalogReference": NOAA_RUNUP,
            "observations": [
                {"site": "Kuta, villaggio", "elevationAboveHistoricalMslM": 4.3, "page": 7},
                {"site": "Kuta, lato ovest", "elevationAboveHistoricalMslM": 5.5, "page": 7},
                {"site": "Awang, moschea", "elevationAboveHistoricalMslM": 4.3, "page": 8},
            ],
            "description": "ITIC records eyewitness drawdown at Kuta and Awang and shoreline crest marks. "
                           "The three gauge series are synthetic offshore elevations.",
        },
    }
    if wave_speed is not None:
        validation["uniformDepthWaveSpeed"] = json.loads(wave_speed.read_text())
    if refined is not None:
        refined_relief = read_relief(CACHE / "etopo30.nc")
        comparison = compare_probes(refined, refined_relief, probes, 3600)
        comparison["trialTolerances"] = {"arrivalS": 60, "crestRelative": 0.10}
        comparison["allStationTolerancesMet"] = all(
            row["arrivalChangeS"] is not None
            and abs(row["arrivalChangeS"]) <= comparison["trialTolerances"]["arrivalS"]
            and abs(row["crestChangeFraction"]) <= comparison["trialTolerances"]["crestRelative"]
            for row in comparison["stations"]
        )
        validation["resolutionSensitivity"] = comparison
    if wide is not None:
        wide_relief = read_relief(CACHE / "etopo60-wide.nc")
        validation["boundarySensitivity"] = compare_probes(wide, wide_relief, probes, DURATION)

    z_hash = sha256(relief.z.astype("<f4").tobytes()).hexdigest()
    eta_hash = file_hash(eta_path)
    generator_sha = file_hash(SCIENCE / "h77_model.py")
    west, south, east, north = DISPLAY_BOUNDS
    write_json(manifest_path, {
        "schema_version": "1.0",
        "scenario_id": "H77",
        "run_id": "h77-geoclaw-60s-" + eta_hash[:12],
        "status": "research-replay",
        "modelAuthor": "Disaster Simulator",
        "title": "Tsunami di Sumba · 19 agosto 1977",
        "grid": {
            "west": west, "south": south, "east": east, "north": north,
            "width": width, "height": height,
            "rowOrder": "north-to-south", "cellRegistration": "pixel",
        },
        "eta": {
            "url": "/sim/h77-eta.i16.gz", "dtype": "int16-le", "scaleM": ETA_SCALE,
            "dryValue": DRY_VALUE, "layout": "time-major,row-major",
            "timesS": times.tolist(), "minM": minimum, "maxM": maximum,
            "units": "m", "positive": "up", "datum": "Model sea level fixed at 0 m relative to EGM2008",
            "sha256": eta_hash, "compressedBytes": eta_path.stat().st_size,
            "uncompressedBytes": len(times) * width * height * 2,
        },
        "topography": {
            "url": "/sim/h77-elevation.i16.gz", "dtype": "int16-le", "scaleM": 1,
            "sha256": file_hash(elevation_path), "compressedBytes": elevation_path.stat().st_size,
            "name": "NOAA ETOPO 2022", "version": "v1 60 arc-second surface",
            "source": ETOPO_DOI, "download": GRID_QUERY, "license": "Freely reusable NOAA NCEI product",
            "crs": "EPSG:4326", "verticalCrs": "EGM2008 (EPSG:3855)", "units": "m", "positive": "up",
            "inputGridValuesSha256": z_hash, "rawSampleOrder": "south-to-north Float32 LE",
            "inputMinElevationM": float(relief.z.min()), "inputMaxElevationM": float(relief.z.max()),
            "noDataCells": 0, "displayCoverageCells": int(wet_offshore.sum()),
            "description": "Cell-averaged GeoClaw bed elevation, rounded to the nearest metre for display.",
        },
        "probes": {
            "url": "/sim/h77-probes.json", "sha256": file_hash(probes_path), "stepS": PROBE_STEP,
            "arrivalThresholdM": ARRIVAL_THRESHOLD, "arrivalPersistenceS": ARRIVAL_DURATION,
            "arrivalReference": "Departure from each probe's initial surface elevation",
        },
        "source": source,
        "model": {
            "engine": "GeoClaw", "version": "5.14.0",
            "equations": "Nonlinear depth-averaged shallow-water equations in spherical coordinates",
            "scheme": "Second-order f-wave finite volume with MC limiter",
            "bathymetry": "modern ETOPO 2022",
            "computeBounds": [round(value, 10) for value in relief.bounds],
            "numCells": [int(relief.longitude.size), int(relief.latitude.size)],
            "spacingArcseconds": round(relief.spacing * 3600),
            "durationS": DURATION, "frameStepS": FRAME_STEP,
            "outerBoundaries": "Extrapolation outflow",
            "gravityMPerS2": GRAVITY, "earthRadiusM": EARTH_RADIUS, "seaLevelM": 0,
            "manning": MANNING, "manningDepthLimitM": FRICTION_DEPTH,
            "numericalDryToleranceM": DRY_TOLERANCE, "reportMinimumOffshoreDepthM": MIN_REPORT_DEPTH,
            "coriolis": False, "generatorSha256": generator_sha,
            "license": "BSD-3-Clause", "reference": "https://www.clawpack.org/geoclaw.html",
        },
        "validation": validation,
        "limits": [
            "Replay oceanico regionale. Celle con profondità indisturbata ≤ 5 m escluse.",
            "Fondale moderno a circa 1,8 km. Marea storica, reef, coste del 1977 e dinamica a terra non risolti.",
            "Le sonde virtuali misurano η in mare. Le tracce ITIC si riferiscono alla costa.",
            "Uso didattico. Gli arrivi delle sonde non sono tempi di evacuazione.",
        ],
    })
    print(json.dumps({"validation": validation, "compressedEtaBytes": eta_path.stat().st_size,
                      "extremaEtaM": [minimum, maximum]}, indent=2))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work", type=Path, default=CACHE / "h77")
    parser.add_argument("--relief", type=Path, default=CACHE / "etopo60.nc")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--lake", type=Path, default=CACHE / "lake-at-rest")
    parser.add_argument("--refined", type=Path)
    parser.add_argument("--wide", type=Path)
    parser.add_argument("--wave-speed", type=Path)
    args = parser.parse_args()
    export(args.work, args.relief, args.output, args.lake, args.refined, args.wide, args.wave_speed)


if __name__ == "__main__":
    main()
