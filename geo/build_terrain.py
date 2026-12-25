"""Build registered visualization rasters for Lombok from public geospatial data."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import json
import math
from pathlib import Path
from tempfile import TemporaryDirectory
import time

import numpy as np
from PIL import Image
import rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_bounds
from rasterio.warp import reproject
import requests
from scipy import ndimage as ndi


HERE = Path(__file__).resolve().parent
CACHE = HERE / ".cache"
OUTPUT = HERE.parent / "public" / "terrain"
CRS = "EPSG:4326"
EOX = "https://tiles.maps.eox.at/map"
ETOPO = (
    "https://www.ngdc.noaa.gov/mgg/global/relief/ETOPO2022/data/15s/"
    "15s_surface_elev_gtif/ETOPO_2022_v1_15s_N00E105_surface.tif"
)
COP_DEM = "https://copernicus-dem-30m.s3.amazonaws.com"
WORLDCOVER = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map"
DISTANCE_LIMIT = 30_000.0


@dataclass(frozen=True)
class Grid:
    bounds: tuple[float, float, float, float]
    width: int
    height: int

    @property
    def transform(self):
        return from_bounds(*self.bounds, self.width, self.height)

    @property
    def shape(self):
        return self.height, self.width

    @property
    def spacing(self):
        west, south, east, north = self.bounds
        return (
            (north - south) * 111_195 / self.height,
            (east - west) * 111_195 * math.cos(math.radians((north + south) / 2)) / self.width,
        )

    def indices(self, degrees):
        west, south, east, north = self.bounds
        for lat in range(math.floor(south / degrees) * degrees, math.ceil(north / degrees) * degrees, degrees):
            for lon in range(math.floor(west / degrees) * degrees, math.ceil(east / degrees) * degrees, degrees):
                yield lon, lat


REGIONAL = (114.0, -11.0, 119.0, -7.0)
LOMBOK = (115.72, -9.095, 116.82, -8.14)
KUTA = (116.22, -8.99, 116.42, -8.79)


def download(url, name, *, params=None, missing_ok=False):
    destination = CACHE / name
    if destination.exists():
        return destination
    if missing_ok and destination.with_suffix(".missing").exists():
        return None
    for attempt in range(3):
        try:
            with requests.get(url, params=params, stream=True, timeout=(12, 60)) as response:
                if missing_ok and response.status_code in (403, 404):
                    destination.with_suffix(".missing").touch()
                    return None
                response.raise_for_status()
                temporary = destination.with_suffix(destination.suffix + ".part")
                with temporary.open("wb") as stream:
                    for chunk in response.iter_content(256 * 1024):
                        stream.write(chunk)
                temporary.replace(destination)
                print(f"Downloaded {name} ({destination.stat().st_size / 1e6:.1f} MB)", flush=True)
                return destination
        except requests.RequestException:
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def latitude_code(lat):
    return f"{'S' if lat < 0 else 'N'}{abs(lat):02d}"


def longitude_code(lon):
    return f"{'W' if lon < 0 else 'E'}{abs(lon):03d}"


def copernicus(lon, lat):
    tile = f"Copernicus_DSM_COG_10_{latitude_code(lat)}_00_{longitude_code(lon)}_00_DEM"
    return download(f"{COP_DEM}/{tile}/{tile}.tif", f"{tile}.tif", missing_ok=True)


def worldcover(lon, lat):
    filename = f"ESA_WorldCover_10m_2021_v200_{latitude_code(lat)}{longitude_code(lon)}_Map.tif"
    return download(f"{WORLDCOVER}/{filename}", filename, missing_ok=True)


def satellite_jobs(grid, year):
    west, south, east, north = grid.bounds
    # The service supports rendering the source mosaic in geographic coordinates.
    # Requests are kept under 2000 pixels and share exact bounding edges.
    nrows = math.ceil(grid.height / 1600)
    ncols = math.ceil(grid.width / 1600)
    row_edges = np.linspace(0, grid.height, nrows + 1).astype(int)
    col_edges = np.linspace(0, grid.width, ncols + 1).astype(int)
    for top, bottom in zip(row_edges[:-1], row_edges[1:]):
        for left, right in zip(col_edges[:-1], col_edges[1:]):
            bbox = (
                west + left / grid.width * (east - west),
                north - bottom / grid.height * (north - south),
                west + right / grid.width * (east - west),
                north - top / grid.height * (north - south),
            )
            # The regional display uses the separate ocean shader south of the islands.
            if grid.bounds == REGIONAL and bbox[3] < -9.25:
                continue
            params = {
                "service": "WMS",
                "version": "1.1.1",
                "request": "GetMap",
                "layers": "s2cloudless" if year == 2016 else f"s2cloudless-{year}",
                "styles": "",
                "srs": CRS,
                "bbox": ",".join(f"{x:.10f}" for x in bbox),
                "width": right - left,
                "height": bottom - top,
                "format": "image/jpeg",
            }
            name = "eo-" + str(year) + "-" + "-".join(
                [f"{x:.7f}" for x in bbox] + [str(right - left), str(bottom - top)]
            ) + ".jpg"
            yield params, name, (slice(top, bottom), slice(left, right))


def load_inputs(grid, year):
    with ThreadPoolExecutor(max_workers=6) as executor:
        imagery = [
            (executor.submit(download, EOX, name, params=params), window)
            for params, name, window in satellite_jobs(grid, year)
        ]
        relief = executor.submit(download, ETOPO, "etopo.tif")
        elevation = [
            executor.submit(copernicus, lon, lat)
            for lon, lat in grid.indices(1)
            if lat >= -10
        ]
        cover = [executor.submit(worldcover, lon, lat) for lon, lat in grid.indices(3)]
    return (
        [(job.result(), window) for job, window in imagery],
        relief.result(),
        [path for job in elevation if (path := job.result())],
        [path for job in cover if (path := job.result())],
    )


def mosaic(paths, grid, method, *, dtype=np.float32, fill=0):
    data = np.full(grid.shape, fill, dtype=dtype)
    for path in paths:
        with rasterio.open(path) as src:
            reproject(
                rasterio.band(src, 1), data,
                src_crs=CRS,
                dst_crs=CRS, dst_transform=grid.transform,
                resampling=method,
                init_dest_nodata=False,
                num_threads=3,
            )
    return data


def sample_rgb(imagery, grid):
    rgb = np.empty((*grid.shape, 3), dtype=np.uint8)
    rgb[:] = [13, 29, 44]
    for path, window in imagery:
        with Image.open(path) as tile:
            rgb[window] = np.asarray(tile.convert("RGB"))
    return rgb


def smoothstep(lower, upper, value):
    t = np.clip((value - lower) / (upper - lower), 0, 1)
    return t * t * (3 - 2 * t)


def shade_rgb(rgb, elevation, land, grid):
    rgb = rgb.astype(np.float32) / 255
    y_step, x_step = grid.spacing
    relief = ndi.gaussian_filter(np.maximum(elevation, 0), 0.85)
    dy, dx = np.gradient(relief, y_step, x_step)
    exaggeration = 1.65
    dx *= exaggeration
    dy *= exaggeration
    unit = np.sqrt(1 + dx * dx + dy * dy)
    # Light from the northwest at 38°, with a large diffuse sky contribution.
    oblique = np.maximum(0, (.62 + 0.61 * dx + 0.49 * dy) / unit)
    shade = 0.61 + 0.59 * oblique
    # Terrain curvature separates dark ravines from bright exposed crests.
    mass = ndi.gaussian_filter(relief, max(2, 700 / x_step))
    local = np.clip((relief - mass) / max(45., x_step * 0.8), -1, 1)
    shade *= 1 + 0.15 * local
    # Lift shadows while retaining texture and warm the gravel/pale agricultural areas.
    y = rgb[..., 0] * 0.23 + rgb[..., 1] * 0.69 + rgb[..., 2] * 0.08
    lift = np.power(y, 0.78)
    vegetation = smoothstep(0, 0.09, (rgb[..., 1] - rgb[..., 0]) + 0.45 * (rgb[..., 1] - rgb[..., 2]))
    warmth = smoothstep(0.19, 0.49, y) * (1 - vegetation * 0.77)
    high_ground = smoothstep(1850, 3250, elevation) * (1 - vegetation)
    exposure = (shade * (0.78 + 0.30 * smoothstep(0.30, 0.88, oblique))).astype(np.float32)
    graded = np.empty_like(rgb)
    graded[..., 0] = (lift * 0.94 + (rgb[..., 0] - y) * 1.20 + warmth * 0.105 + high_ground * 0.026) * exposure
    graded[..., 1] = (lift * 1.12 + (rgb[..., 1] - y) * 1.30 + vegetation * 0.055 + warmth * 0.034) * exposure
    graded[..., 2] = (lift * 0.81 + (rgb[..., 2] - y) * 0.85 - warmth * 0.018 + 0.017) * (exposure * 0.86 + 0.12)
    # Borrow the actual satellite's near-shore color while erasing open-ocean JPEG noise.
    coast = np.clip((rgb[..., 1] - 0.13) * 2.65, 0, 0.82)
    for axis, (deep, lagoon) in enumerate(zip((8, 24, 37), (51, 163, 148))):
        graded[..., axis] = np.where(land, graded[..., axis], (deep + (lagoon - deep) * coast) / 255)
    return np.rint(np.clip(graded, 0, 1) * 255).astype(np.uint8)


def land_coverage(classification, elevation, bathymetry):
    # With the 10 m WorldCover coastline, disconnected inland water still belongs to
    # the island mesh. Fill those basins, including Rinjani's crater lake.
    terrestrial = (classification != 0) & (classification != 80)
    missing = classification == 0
    terrestrial |= missing & ((elevation > 1.0) | (bathymetry > 0))
    return ndi.binary_fill_holes(terrestrial)


def write_webp(pixels, output, *, lossless=False):
    with Image.fromarray(pixels) as img:
        img.save(output, "WEBP", quality=92 if not lossless else 100, method=5, lossless=lossless)


def build(grid, h_grid, output, year):
    imagery, bathymetry, dem_sources, cover_sources = load_inputs(grid, year)
    print("Projecting bathymetry, elevation and coastline", flush=True)
    bath_at_tex = mosaic([bathymetry], grid, Resampling.bilinear)
    elev_at_tex = mosaic(dem_sources, grid, Resampling.bilinear)
    world_at_tex = mosaic(cover_sources, grid, Resampling.nearest, dtype=np.uint8)
    land_at_tex = land_coverage(world_at_tex, elev_at_tex, bath_at_tex)
    terrain_at_tex = np.where(land_at_tex, np.maximum(elev_at_tex, 0), np.minimum(bath_at_tex, 0))

    rgb = sample_rgb(imagery, grid)
    print("Color grading and baking hillshade", flush=True)
    write_webp(shade_rgb(rgb, terrain_at_tex, land_at_tex, grid), output / "land.webp")
    coast_width = min(grid.width, 3600)
    coast_height = round(coast_width * grid.height / grid.width)
    if (coast_width, coast_height) == (grid.width, grid.height):
        mask, shallow = land_at_tex, bath_at_tex
        coast_spacing = grid.spacing
    else:
        coast_grid = Grid(grid.bounds, coast_width, coast_height)
        recent_cover = mosaic(cover_sources, coast_grid, Resampling.nearest, dtype=np.uint8)
        shallow = mosaic([bathymetry], coast_grid, Resampling.bilinear)
        recent_elev = mosaic(dem_sources, coast_grid, Resampling.bilinear)
        mask = land_coverage(recent_cover, recent_elev, shallow)
        coast_spacing = coast_grid.spacing
    print("Encoding coastal land mask and signed elevation", flush=True)
    distance = ndi.distance_transform_edt(~mask, sampling=coast_spacing)
    # Pixel centers lie ~one cell offshore at the water edge.
    # Shift by half a cell to approximate the actual coastline.
    distance = np.maximum(0, distance - min(coast_spacing) * 0.5)
    coast = np.empty((coast_height, coast_width, 3), dtype=np.uint8)
    coast[..., 0] = mask.astype(np.uint8) * 255
    coast[..., 1] = np.rint(np.sqrt(np.minimum(distance / DISTANCE_LIMIT, 1)) * 255).astype(np.uint8)
    # A simple cartographic shelf visibility weight based on bathymetry and proximity.
    shelf = np.exp(np.minimum(shallow, 0) / 52.0 - distance / 4400.0)
    coast[..., 2] = np.rint(np.where(mask, 0, shelf * 255)).astype(np.uint8)
    write_webp(coast, output / "coast.webp", lossless=True)

    elevation = mosaic(dem_sources, h_grid, Resampling.bilinear)
    bath = mosaic([bathymetry], h_grid, Resampling.bilinear)
    world_height = mosaic(cover_sources, h_grid, Resampling.nearest, dtype=np.uint8)
    land = land_coverage(world_height, elevation, bath)
    # Coarse bathymetry may straddle the higher-resolution shoreline. Clamp the
    # sign at that shoreline, preserving signed depths offshore and DSM on land.
    combined = np.where(land, np.maximum(elevation, 1), np.minimum(bath, -1))
    combined = np.rint(combined).astype("<i2")
    combined.tofile(output / "elevation.bin")
    if not (-8000 < combined.min() < -30 and 5 < combined.max() < 4200):
        raise RuntimeError(f"Unexpected elevation range ({combined.min()}, {combined.max()})")
    metadata = {
        "projection": CRS,
        "bounds": list(grid.bounds),
        "boundsOrder": ["west", "south", "east", "north"],
        "registration": "cell centers, north to south row order, west to east column order",
        "elevation": {
            "file": "elevation.bin", "width": h_grid.width, "height": h_grid.height,
            "encoding": "little-endian signed int16", "units": "m",
            "min": int(combined.min()), "max": int(combined.max()),
        },
        "texture": {
            "file": "land.webp", "width": grid.width, "height": grid.height,
            "colorSpace": "sRGB",
        },
        "coast": {
            "file": "coast.webp", "width": coast_width, "height": coast_height,
            "colorSpace": "data, no color space conversion",
            "r": "1 = land, 0 = sea",
            "g": "sqrt(distanceMeters / 30000), clamped to [0,1], 0 on land",
            "b": "shelf visibility in [0,1], 0 on land and in deep water",
            "distanceMaxMeters": DISTANCE_LIMIT,
        },
        "sources": [
            {
                "name": f"EOxCloudless by EOX IT Services GmbH (Contains modified Copernicus Sentinel data {year})",
                "url": "https://cloudless.eox.at/",
                "license": "https://creativecommons.org/licenses/" + ("by/4.0/" if year == 2016 else "by-nc-sa/4.0/"),
            },
            {
                "name": "Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.",
                "url": "https://registry.opendata.aws/copernicus-dem/",
            },
            {
                "name": "NOAA National Centers for Environmental Information, ETOPO 2022 15 arc-second Global Relief Model",
                "url": "https://doi.org/10.25921/fd45-gt74",
            },
            {
                "name": "ESA WorldCover 2021 v200 © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021)",
                "url": "https://doi.org/10.5281/zenodo.7254221",
                "license": "https://creativecommons.org/licenses/by/4.0/",
            },
        ],
        "usage": "Visualization terrain. Coastal depth resolution remains limited by the regional bathymetry source.",
    }
    (output / "metadata.json").write_text(json.dumps(metadata, indent=2) + "\n")
    print(f"Packaged elevations from {combined.min()} to {combined.max()} m", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--quality", choices=("preview", "full", "lombok", "kuta"), default="full")
    parser.add_argument("--year", type=int, default=2025, choices=range(2016, 2026))
    parser.add_argument("--download", action="store_true", help="Only cache the input rasters")
    args = parser.parse_args()
    CACHE.mkdir(exist_ok=True)
    config = {
        "preview": (REGIONAL, (2400, 1920), (1200, 960), OUTPUT),
        "full": (REGIONAL, (6400, 5120), (3840, 3072), OUTPUT),
        "lombok": (LOMBOK, (4000, 3472), (3600, 3125), OUTPUT / "lombok"),
        "kuta": (KUTA, (2048, 2048), (900, 900), OUTPUT / "kuta"),
    }
    bounds, tex_size, height_size, output = config[args.quality]
    grid = Grid(bounds, *tex_size)
    if args.download:
        load_inputs(grid, args.year)
    else:
        output.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(dir=CACHE, prefix="build-") as directory:
            staging = Path(directory)
            build(grid, Grid(bounds, *height_size), staging, args.year)
            for name in ("land.webp", "coast.webp", "elevation.bin", "metadata.json"):
                (staging / name).replace(output / name)
        print(f"Built {output.relative_to(HERE.parent)}", flush=True)


if __name__ == "__main__":
    main()
