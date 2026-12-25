# Kuta · Mandalika

The interactive viewport covers 6.10 × 5.95 km of the south Lombok coast. The checked-in display inventory has 8,959 building footprints, including 2,112 within dossier window A, and 678 mapped road segments. The UTM Zone 50S scene origin is 116.280° E, 8.899° S. Coordinates and distances use metres.

A coarser ring of Copernicus DEM and ESA WorldCover extends the landscape around the detailed 6.10 × 5.95 km inventory. The GLO-30 surface is resampled for display and vertically exaggerated by 1.18×. The shoreline constrains the terrain mesh at the fixed water plane. The water color and ripples are visual effects. Building heights use nine available storey counts and estimated heights elsewhere. Roof and facade geometry, plant positions are illustrative. Bathymetry and tsunami inundation are outside this viewer’s scope.

## Sources

- Building footprints are from the Overture Maps Foundation December 16, 2026 release and its OpenStreetMap, Google Open Buildings and Microsoft inputs. The building data in the local extract is available under ODbL 1.0. [Overture licensing and attribution](https://docs.overturemaps.org/attribution/)
- Roads, inland waterways and the shoreline are © OpenStreetMap contributors. The corresponding local extract is available under ODbL 1.0. [OpenStreetMap copyright and license](https://www.openstreetmap.org/copyright) · [Geofabrik extract](https://download.geofabrik.de/asia/indonesia/nusa-tenggara.html)
- Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. [Copernicus DEM](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM)
- © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium. ESA WorldCover 10 m 2021 v200 and the Sentinel-2 annual RGB composite are available under CC BY 4.0. [WorldCover data access](https://esa-worldcover.org/en/data-access) · [Land-cover dataset citation](https://doi.org/10.5281/zenodo.7254221)

The packaged [scene manifest](../public/bay/manifest.json) lists the exact geographic sources and checksums. Plant models are original and come from [vegetation.blend](vegetation.blend).

## Regenerate

The web viewer uses the assets under `public/bay/` without contacting data providers. To regenerate them from the project root using Python 3.11+ and Blender 4.4, run the commands below. The Copernicus and WorldCover raster URLs refer to the exact source tiles in the manifest.

```sh
uv venv bay/.venv
uv pip install --python bay/.venv/bin/python numpy scipy pillow rasterio shapely pyproj pyarrow osmium
bay/.venv/bin/python bay/download_osm.py
curl -fL https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_S09_00_E116_00_DEM/Copernicus_DSM_COG_10_S09_00_E116_00_DEM.tif -o bay/copernicus-s09e116.tif
curl -fL https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_S09E114_Map.tif -o bay/landcover.tif
bay/.venv/bin/python bay/extract.py osm
bay/.venv/bin/python bay/extract.py overture
bay/.venv/bin/python bay/extract_imagery.py
bay/.venv/bin/python bay/prepare.py
/Applications/Blender.app/Contents/MacOS/Blender --background --python bay/vegetation.py
```
