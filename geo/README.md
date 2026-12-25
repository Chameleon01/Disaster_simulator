# Lombok terrain assets

Build the bundled geographic rasters with Python 3.12.

```sh
python3.12 -m venv geo/.venv
geo/.venv/bin/python -m pip install -r geo/requirements.txt
geo/.venv/bin/python geo/build_terrain.py --quality full
geo/.venv/bin/python geo/build_terrain.py --quality lombok
```

The script caches public inputs in `geo/.cache/`. The initial build needs network access. `--quality preview` writes smaller regional assets to the same path for development. `--quality kuta` builds an optional close-up of the Kuta–Seger coastline.

## Spatial registration

Both sets use WGS 84 longitude/latitude, EPSG:4326. The regional bounds are 114° E to 119° E, 11° S to 7° S. The Lombok detail bounds are 115.72° E to 116.82° E, 9.095° S to 8.14° S.

Every file within a set covers its full extent. Pixels are cell-centered, starting at the northwest and progressing east before the next row south. A pixel centered at column `i`, row `j` represents longitude `west + (i + 0.5) / width × (east − west)` and latitude `north − (j + 0.5) / height × (north − south)`. The exact grid sizes and extent are in the corresponding `metadata.json`.

| Asset | Encoding |
| --- | --- |
| `land.webp` | sRGB satellite texture, with northwest hillshade and ridge and ravine shading. |
| `elevation.bin` | Headerless little-endian signed 16-bit integers, in meters. Land is positive and sea is negative. |
| `coast.webp` | Lossless RGB data. Red is 1 on land and 0 at sea. Distance to land in meters is 30,000 × Green². Blue is a shelf visibility weight based on depth and proximity. Channels are normalized to [0, 1]. |

The land mesh uses Copernicus GLO-30 surface elevation. The ocean uses NOAA ETOPO 2022 bathymetry at a native 15 arc-second spacing. Interpolated pixels do not increase source resolution. The build preserves the input vertical references and uses ESA WorldCover to choose land or sea at the coast. In closed inland basins, the build uses the land surface to preserve features such as Rinjani's crater lake.

These assets are for visualization. See [the bundled source credits and licenses](../public/terrain/credits.md).
