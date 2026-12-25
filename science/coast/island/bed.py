#!/usr/bin/env python3
"""Prepare signed regional Lombok bed and land mask from local raster cache."""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_bounds
from rasterio.warp import reproject
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parents[3]
CACHE = ROOT / "geo/.cache"
BOUNDS = (115.72, -9.095, 116.82, -8.14)


def warp(path: Path, transform, width, height, *, resampling, dtype="float32", fill=np.nan):
    out = np.full((height, width), fill, dtype=dtype)
    with rasterio.open(path) as src:
        reproject(
            rasterio.band(src, 1),
            out,
            src_transform=src.transform,
            src_crs=src.crs,
            dst_transform=transform,
            dst_crs="EPSG:4326",
            src_nodata=src.nodata,
            dst_nodata=fill,
            resampling=resampling,
            num_threads=2,
        )
    return out


def make_bed(width: int, height: int, outdir: Path, ramp_m: float = 1000.0):
    west, south, east, north = BOUNDS
    transform = from_bounds(*BOUNDS, width, height)
    # ETOPO is the regional bathymetry and fallback land relief; DSM supplies land heights.
    etopo = warp(CACHE / "etopo.tif", transform, width, height, resampling=Resampling.bilinear)
    dsm = np.full((height, width), np.nan, np.float32)
    sources = sorted(CACHE.glob("Copernicus_DSM_COG_10_S09_00_E11[56]_00_DEM.tif"))
    sources += sorted(CACHE.glob("Copernicus_DSM_COG_10_S10_00_E11[56]_00_DEM.tif"))
    for path in sources:
        layer = warp(path, transform, width, height, resampling=Resampling.bilinear)
        take = np.isfinite(layer)
        dsm[take] = layer[take]
    dsm_valid = np.isfinite(dsm)
    if not np.all(np.isfinite(etopo)):
        raise ValueError("Incomplete ETOPO coverage")
    # Match the terrain renderer's nearest-neighbour sampling and inland basins.
    # WorldCover filenames give the south-west corner of a 3° x 3° tile.
    cover = np.zeros((height, width), np.uint8)
    cover_files = [
        CACHE / f"ESA_WorldCover_10m_2021_v200_S{lat}E114_Map.tif" for lat in ("09", "12")
    ]
    for path in cover_files:
        layer = warp(
            path, transform, width, height, resampling=Resampling.nearest, dtype="uint8", fill=0
        )
        cover[layer != 0] = layer[layer != 0]
    raw_land = np.where(cover != 0, cover != 80, (dsm > 1.0) | (etopo > 0))
    land = ndi.binary_fill_holes(raw_land)
    labels, n = ndi.label(land, structure=np.ones((3, 3), np.uint8))
    # Lombok interior seed: west of Rinjani, well inside the main island.
    row = int((north - (-8.55)) / (north - south) * height)
    col = int((116.25 - west) / (east - west) * width)
    main_id = int(labels[min(max(row, 0), height - 1), min(max(col, 0), width - 1)])
    if main_id == 0:
        counts = np.bincount(labels.ravel(), minlength=n + 1)
        main_id = int(np.argmax(counts[1:]) + 1)
    main = labels == main_id
    mask = np.where(land, 2, 0).astype(np.uint8)
    mask[main] = 1

    # WorldCover defines the shoreline. ETOPO pixels that straddle it are unreliable:
    # use a smooth, strictly negative shelf ramp in the repair band, anchored to nearby
    # trustworthy submerged ETOPO samples. This avoids artificial +/-1 m sign steps.
    water = ~land
    valid_deep = water & np.isfinite(etopo) & (etopo < -2.0)
    dist_to_land = ndi.distance_transform_edt(
        water,
        sampling=(
            (north - south) * 111195 / height,
            (east - west) * 111195 * math.cos(math.radians((south + north) / 2)) / width,
        ),
    )
    # Smooth transition to the native ETOPO depth across the repair band.
    reliable = np.where(valid_deep, etopo, np.nan)
    nearest = ndi.distance_transform_edt(~valid_deep, return_distances=False, return_indices=True)
    anchor = reliable[tuple(nearest)]
    ramp = np.minimum(1.0, np.maximum(0.02, dist_to_land / ramp_m))
    sea = np.where(valid_deep, etopo, np.minimum(-0.02, anchor * ramp))
    # Isolated holes/no bathymetry: conservative shallow negative value, recorded below.
    missing_sea = water & ~np.isfinite(sea)
    sea[missing_sea] = -0.25
    bed = np.where(land, np.maximum(0, np.where(dsm_valid, dsm, etopo)), sea).astype("<f4")
    if not np.all(np.isfinite(bed)) or np.any(bed[land] < 0) or np.any(bed[water] >= 0):
        raise RuntimeError("invalid/non-finite bed signs")

    outdir.mkdir(parents=True, exist_ok=True)
    bed.tofile(outdir / "bed.f32")
    mask.tofile(outdir / "mask.u8")

    def stats(a):
        return {"min_m": float(np.min(a)), "max_m": float(np.max(a)), "mean_m": float(np.mean(a))}

    metadata = {
        "crs": "EPSG:4326",
        "bounds": list(BOUNDS),
        "bounds_order": ["west", "south", "east", "north"],
        "width": width,
        "height": height,
        "registration": "cell centers; north-to-south rows, west-to-east columns (row-major)",
        "bed": {
            "file": "bed.f32",
            "dtype": "little-endian float32",
            "units": "m",
            "vertical_datum": "EGM2008",
            "land_positive_sea_negative": True,
            "statistics": stats(bed),
        },
        "mask": {
            "file": "mask.u8",
            "dtype": "uint8",
            "values": {"0": "ocean", "1": "main Lombok component", "2": "other land"},
        },
        "sources": [
            {
                "name": "NOAA NCEI ETOPO 2022 15 arc-second Global Relief Model",
                "file": "geo/.cache/etopo.tif",
                "doi": "https://doi.org/10.25921/fd45-gt74",
            },
            {
                "name": "Copernicus DEM GLO-30 DSM",
                "files": [str(p.relative_to(ROOT)) for p in sources],
                "url": "https://registry.opendata.aws/copernicus-dem/",
            },
            {
                "name": "ESA WorldCover 2021 v200",
                "url": "https://doi.org/10.5281/zenodo.7254221",
                "files": [str(p.relative_to(ROOT)) for p in cover_files],
            },
        ],
        "choices": [
            "Nearest WorldCover class 80 connected to the domain boundaries defines water. Missing classes use DSM > 1 m or ETOPO > 0 m for land. Land heights use nonnegative DSM, falling back to ETOPO.",
            "Only water connected to the grid boundary is ocean; closed inland water holes are dry land. Main component is selected from an interior Lombok seed cell.",
            f"Marine ETOPO samples >= -2 m use the nearest marine anchor below -2 m multiplied by distance to land divided by {ramp_m:g} m, clipped to [0.02,1].",
        ],
        "diagnostics": {
            "ramp_m": ramp_m,
            "cover_missing_cells": int(np.count_nonzero(cover == 0)),
            "dsm_missing_main_cells": int(np.count_nonzero(main & ~dsm_valid)),
            "repaired_sea_cells": int(np.count_nonzero(water & ~valid_deep)),
            "dsm_sources_found": len(sources),
            "dsm_valid_cells": int(np.count_nonzero(dsm_valid)),
            "land_cells": int(np.count_nonzero(land)),
            "main_component_cells": int(np.count_nonzero(main)),
            "components": int(n),
            "missing_ocean_fallback_cells": int(np.count_nonzero(missing_sea)),
            "land_zero_cells": int(np.count_nonzero(land & (bed == 0))),
            "etopo_missing_cells": int(np.count_nonzero(~np.isfinite(etopo))),
            "main_island_area_km2_approx": float(
                np.count_nonzero(main)
                * ((north - south) * 111.195 / height)
                * ((east - west) * 111.195 * math.cos(math.radians((north + south) / 2)) / width)
            ),
        },
        "limitations": [
            "DSM is 30 m class product, resampled to the requested grid; it is not a bare-earth DTM.",
            "Nearshore ramp is a documented numerical repair, not higher-resolution sounding data.",
        ],
    }
    (outdir / "bed.json").write_text(json.dumps(metadata, indent=2) + "\n")
    return metadata


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--width", type=int, default=1200)
    p.add_argument("--height", type=int, default=1040)
    p.add_argument("--out", type=Path, default=ROOT / ".cache/c-swe")
    a = p.parse_args()
    if a.width < 2 or a.height < 2:
        p.error("width and height must be at least 2")
    m = make_bed(a.width, a.height, a.out)
    print(json.dumps(m["diagnostics"], indent=2))


if __name__ == "__main__":
    main()
