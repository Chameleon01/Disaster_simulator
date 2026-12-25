"""Read the Kuta window of the WorldCover annual Sentinel-2 composite via HTTP ranges."""
import rasterio
from rasterio.windows import from_bounds
from pathlib import Path

HERE = Path(__file__).resolve().parent
SENTINEL_URL = "https://esa-worldcover-s2.s3.eu-central-1.amazonaws.com/rgbnir/2021/S09/ESA_WorldCover_10m_2021_v200_S09E116_S2RGBNIR.tif"

def extract():
    settings = {"GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR", "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif",
                "GDAL_HTTP_MAX_RETRY": "2", "GDAL_HTTP_TIMEOUT": "16"}
    with rasterio.Env(**settings):
        with rasterio.open(SENTINEL_URL) as source:
            print(source.crs, source.descriptions, source.count, source.res, source.tags(), flush=True)
            window = from_bounds(116.245,-8.936,116.315,-8.865,transform=source.transform)
            window = window.round_offsets().round_lengths()
            profile = dict(driver="GTiff",crs=source.crs,width=int(window.width),height=int(window.height),
                           transform=source.window_transform(window),dtype="uint16",count=3,nodata=0,compress="deflate")
            data = source.read(indexes=[1,2,3],window=window)
            if data.shape[1] != profile["height"] or data.shape[2] != profile["width"]:
                raise ValueError("Unexpected Sentinel-2 tile extent.")
            with rasterio.open(HERE/"sentinel-kuta.tif","w",**profile) as destination:
                destination.write(data)
            print("Sentinel-2 window extracted.", flush=True)

if __name__ == "__main__":
    extract()
