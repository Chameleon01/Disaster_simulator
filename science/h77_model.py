"""Prepare and run the Sumba H77 research replay using GeoClaw 5.14.0."""
from __future__ import annotations

import argparse
import os
from dataclasses import dataclass
from pathlib import Path
import subprocess

from clawpack.clawutil.data import ClawRunData
from clawpack.geoclaw import dtopotools
from clawpack.geoclaw.data import DEG2RAD, LAT2METER
import numpy as np
from scipy.io import netcdf_file


SCIENCE = Path(__file__).resolve().parent
CACHE = SCIENCE / ".cache"
BUILD = CACHE / "clawpack-src"
EXECUTABLE = BUILD / "geoclaw/examples/tsunami/chile2010/xgeoclaw"
SOUTHEAST = (119.685, -11.278)
EPICENTER = (118.378, -11.164)
DISPLAY_BOUNDS = (114, -13, 121, -7)
DURATION = 4500
FRAME_STEP = 45
DRY_TOLERANCE = 0.001
GRAVITY = 9.81
EARTH_RADIUS = 6367500.0
MANNING = 0.025
FRICTION_DEPTH = 500.0
PROBES = (
    (1, "kuta", "Kuta", 116.275, -8.941666666667),
    (2, "seger", "Seger", 116.325, -8.941666666667),
    (3, "awang", "Awang", 116.425, -8.925),
)


@dataclass
class Relief:
    longitude: np.ndarray
    latitude: np.ndarray
    z: np.ndarray
    spacing: float
    bounds: tuple[float, float, float, float]


def read_relief(path: Path) -> Relief:
    """Load a native ERDDAP grid and reject missing or corrupted elevations."""
    with netcdf_file(path, mmap=False) as data:
        longitude = data.variables["longitude"][:].astype(float)
        latitude = data.variables["latitude"][:].astype(float)
        variable = data.variables["z"]
        if (variable.units, variable.positive, variable.vert_crs_epsg) != (
            b"meters", b"up", b"EPSG:3855"
        ):
            raise ValueError("Relief datum, unit or sign is invalid")
        elevation = variable[:].astype(np.float32)
    if longitude.size < 2 or latitude.size < 2:
        raise ValueError("Relief grid is incomplete")
    spacing = float(np.median(np.diff(longitude)))
    if (
        not any(np.isclose(spacing, 1 / n, rtol=0, atol=1e-10) for n in (60, 120))
        or not np.allclose(np.diff(longitude), spacing, rtol=0, atol=1e-10)
        or not np.allclose(np.diff(latitude), spacing, rtol=0, atol=1e-10)
    ):
        raise ValueError("Relief spacing or ordering is invalid")
    if (
        elevation.shape != (latitude.size, longitude.size)
        or not np.all(np.isfinite(elevation))
        or elevation.min() < -11000
        or elevation.max() > 6000
        or not (elevation.min() < -2000 and elevation.max() > 1000)
    ):
        raise ValueError("Relief contains no data, unphysical values or missing coverage")
    west = float(longitude[0] - spacing / 2)
    east = float(longitude[-1] + spacing / 2)
    south = float(latitude[0] - spacing / 2)
    north = float(latitude[-1] + spacing / 2)
    return Relief(longitude, latitude, elevation, spacing, (west, south, east, north))


def make_fault() -> dtopotools.SubFault:
    fault = dtopotools.SubFault()
    fault.length = 200_000.0
    fault.width = 70_000.0
    fault.strike = 270.0
    fault.dip = 45.0
    fault.rake = -70.0
    fault.depth = 1_000.0
    fault.slip = 3.0
    fault.mu = 64e9

    # GeoClaw's top upstrike corner is the southwest corner for a 270° strike.
    # GeoClaw computes corner longitudes at the center latitude. Ours is cardinal.
    fault.longitude = SOUTHEAST[0] - fault.length / (
        LAT2METER * np.cos(SOUTHEAST[1] * DEG2RAD)
    )
    fault.latitude = SOUTHEAST[1]
    fault.coordinate_specification = "top upstrike corner"
    return fault


def write_topography(path: Path, relief: Relief, values: np.ndarray) -> None:
    # Extend the edge by one sample using a constant pad, so GeoClaw can
    # integrate every boundary cell. The solver uses extrapolation outflow.
    ny, nx = values.shape
    dx = relief.spacing
    header = (
        f"{nx + 2} ncols\n{ny + 2} nrows\n"
        f"{relief.longitude[0] - dx:.14f} xlower\n"
        f"{relief.latitude[0] - dx:.14f} ylower\n"
        f"{dx:.15f} cellsize\n-99999 nodata_value"
    )
    np.savetxt(path, np.pad(values[::-1], 1, mode="edge"), fmt="%.8f", header=header, comments="")


def write_displacement(path: Path, relief: Relief, initial_eta=None) -> None:
    # The qinit format stores an initial eta disturbance on the still ocean.
    # Evaluate at the model grid's edges, which cover every cell exactly.
    dx = relief.spacing
    west, south, _, _ = relief.bounds
    longitude = west + dx * np.arange(relief.longitude.size + 1)
    latitude = south + dx * np.arange(relief.latitude.size + 1)
    xx, yy = np.meshgrid(longitude, latitude)
    if initial_eta is None:
        deformation = make_fault().okada(longitude, latitude, set_dtopo=False).dZ[0]
    else:
        deformation = initial_eta(xx, yy)
    if not np.all(np.isfinite(deformation)):
        raise ValueError("The deformation field contains a non-finite value")
    np.savetxt(path, np.column_stack((xx.ravel(), yy[::-1].ravel(), deformation[::-1].ravel())), fmt="%.12f")


def prepare(
    work: Path, relief: Relief, duration: int, static: bool = False,
    probe_only: bool = False, initial_eta=None, probes=PROBES,
) -> None:
    work.mkdir(parents=True, exist_ok=True)
    topo_path = work / "etopo.tt3"
    write_topography(topo_path, relief, relief.z)
    rundata = ClawRunData("geoclaw", 2)
    claw = rundata.clawdata
    west, south, east, north = relief.bounds
    claw.lower = [west, south]
    claw.upper = [east, north]
    claw.num_cells = [relief.longitude.size, relief.latitude.size]
    claw.num_eqn = 3
    claw.num_aux = 3
    claw.capa_index = 2
    claw.output_style = 1
    claw.tfinal = duration
    claw.num_output_times = 1 if probe_only or static else duration // FRAME_STEP
    claw.output_t0 = True
    claw.output_format = "binary32"
    claw.verbosity = 1
    claw.dt_variable = True
    claw.dt_initial = 0.5
    claw.dt_max = 5.0
    claw.cfl_desired = 0.75
    claw.cfl_max = 0.95
    claw.steps_max = 5000
    claw.order = 2
    claw.dimensional_split = "unsplit"
    claw.transverse_waves = 2
    claw.num_waves = 3
    claw.limiter = ["mc", "mc", "mc"]
    claw.use_fwaves = True
    claw.source_split = "godunov"
    claw.num_ghost = 2
    boundary = "wall" if static else "extrap"
    claw.bc_lower = [boundary, boundary]
    claw.bc_upper = [boundary, boundary]
    rundata.amrdata.max1d = 72
    rundata.amrdata.amr_levels_max = 1
    rundata.amrdata.aux_type = ["center", "capacity", "yleft"]
    rundata.amrdata.flag2refine = False
    geo = rundata.geo_data
    geo.gravity = GRAVITY
    geo.coordinate_system = 2
    geo.earth_radius = EARTH_RADIUS
    geo.coriolis_forcing = False
    geo.sea_level = 0.0
    geo.dry_tolerance = DRY_TOLERANCE
    geo.friction_forcing = True
    geo.manning_coefficient = MANNING
    geo.friction_depth = FRICTION_DEPTH
    rundata.topo_data.topofiles = [[3, str(topo_path)]]
    if not static:
        source_path = work / "fault.xyz"
        write_displacement(source_path, relief, initial_eta)
        rundata.qinit_data.qinit_type = 1
        rundata.qinit_data.qinitfiles = [[str(source_path)]]
        rundata.gaugedata.gauges = [
            [number, lon, lat, 0, duration] for number, _, _, lon, lat in probes
        ]
        rundata.gaugedata.min_time_increment = 0.0
    rundata.write(out_dir=work)


def run(work: Path, threads: int) -> None:
    env = dict(os.environ, OMP_NUM_THREADS=str(threads))
    log_path = work / "geoclaw.log"
    with log_path.open("w") as log:
        subprocess.run(
            [str(EXECUTABLE)], cwd=work, env=env,
            stdout=log, stderr=subprocess.STDOUT, check=True,
        )
    # Fortran STOP can exit with a zero status even when the integration failed.
    if "Total time:" not in log_path.read_text():
        raise RuntimeError(f"GeoClaw stopped before completing the run. See {log_path}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--relief", default=CACHE / "etopo60.nc", type=Path)
    parser.add_argument("--work", default=CACHE / "h77", type=Path)
    parser.add_argument("--threads", default=6, type=int)
    parser.add_argument("--duration", default=DURATION, type=int)
    parser.add_argument("--static", action="store_true")
    parser.add_argument("--probe-only", action="store_true")
    args = parser.parse_args()
    if not (args.static or args.probe_only or args.duration % FRAME_STEP == 0):
        parser.error("Duration must be a multiple of the output frame step")
    work = args.work.resolve()
    prepare(work, read_relief(args.relief), args.duration, args.static, args.probe_only)
    run(work, args.threads)


if __name__ == "__main__":
    main()
