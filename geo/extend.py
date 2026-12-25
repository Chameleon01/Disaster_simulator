"""Build the simulation-domain satellite texture and coastline mask."""

from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from rasterio.enums import Resampling

from build_terrain import (
    CACHE,
    CRS,
    ETOPO,
    EOX,
    OUTPUT,
    Grid,
    download,
    land_coverage,
    mosaic,
    sample_rgb,
    satellite_jobs,
    shade_rgb,
    worldcover,
    write_webp,
)


DOMAIN = Grid((114.0, -13.0, 121.0, -7.0), 3600, 3100)
YEAR = 2025
DOMAIN_OUTPUT = OUTPUT / "domain"


def load_inputs():
    with ThreadPoolExecutor(max_workers=10) as executor:
        imagery = [
            (executor.submit(download, EOX, name, params=params), window)
            for params, name, window in satellite_jobs(DOMAIN, YEAR)
        ]
        relief = [
            executor.submit(download, ETOPO, "etopo.tif"),
            executor.submit(download, ETOPO.replace("N00E105", "N00E120"), "etopo-N00E120.tif"),
        ]
        covers = [executor.submit(worldcover, lon, lat) for lon, lat in DOMAIN.indices(3)]
    return (
        [(job.result(), window) for job, window in imagery],
        [job.result() for job in relief],
        [path for job in covers if (path := job.result()) is not None],
    )


def main():
    CACHE.mkdir(exist_ok=True)
    imagery, relief, covers = load_inputs()
    elevation = mosaic(relief, DOMAIN, Resampling.bilinear)
    classification = mosaic(covers, DOMAIN, Resampling.nearest, dtype=np.uint8)
    land = land_coverage(classification, elevation, elevation)
    if not np.any(land) or not np.any(~land):
        raise RuntimeError("Expected both land and sea within the simulation domain")

    rgb = sample_rgb(imagery, DOMAIN)
    coast = np.zeros((*DOMAIN.shape, 3), dtype=np.uint8)
    coast[..., 0] = np.where(land, 255, 0)

    metadata = {
        "projection": CRS,
        "bounds": list(DOMAIN.bounds),
        "boundsOrder": ["west", "south", "east", "north"],
        "registration": "cell centers, north to south row order, west to east column order",
        "texture": {
            "file": "land.webp", "width": DOMAIN.width, "height": DOMAIN.height,
            "colorSpace": "sRGB",
        },
        "coast": {
            "file": "coast.webp", "width": DOMAIN.width, "height": DOMAIN.height,
            "colorSpace": "data, no color space conversion",
            "r": "1 = land, 0 = sea",
        },
        "sources": [
            {
                "name": "EOxCloudless by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025)",
                "url": "https://cloudless.eox.at/",
                "license": "https://creativecommons.org/licenses/by-nc-sa/4.0/",
            },
            {
                "name": "NOAA NCEI ETOPO 2022 15 arc-second Global Relief Model",
                "url": "https://doi.org/10.25921/fd45-gt74",
                "usage": "Hillshade and land detection where WorldCover is absent",
            },
            {
                "name": "ESA WorldCover 2021 v200 © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021)",
                "url": "https://doi.org/10.5281/zenodo.7254221",
                "license": "https://creativecommons.org/licenses/by/4.0/",
            },
        ],
    }
    DOMAIN_OUTPUT.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=CACHE, prefix="domain-") as directory:
        staging = Path(directory)
        print("Color grading and baking hillshade", flush=True)
        write_webp(shade_rgb(rgb, elevation, land, DOMAIN), staging / "land.webp")
        write_webp(coast, staging / "coast.webp", lossless=True)
        (staging / "metadata.json").write_text(json.dumps(metadata, indent=2) + "\n")
        for name in ("land.webp", "coast.webp", "metadata.json"):
            (staging / name).replace(DOMAIN_OUTPUT / name)
    print(f"Built {DOMAIN_OUTPUT}", flush=True)


if __name__ == "__main__":
    main()
