"""Convert geographic inputs into coastal display geometry and textures."""
import hashlib
import json
from collections import Counter

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
import rasterio
from rasterio.features import rasterize
from rasterio.transform import from_bounds
from rasterio.warp import reproject, Resampling
from scipy.ndimage import distance_transform_edt, gaussian_filter, map_coordinates, zoom
from shapely.geometry import LineString, Point
from shapely.ops import polygonize, unary_union
from shapely.prepared import prep

from extract import EXTENT, HERE, METRIC_BOX, ORIGIN_X, ORIGIN_Y, PUBLIC, RELEASE, PARQUET, json_write, parts
from extract_imagery import SENTINEL_URL

W,S,E,N = EXTENT
SIZE = 1536
GRID = (481, 481)
CONTEXT_EXTENT = (-22600, -10800, 22500, 27500)
CONTEXT_GRID = (361, 307)
VERTICAL_SCALE = 1.18
RNG = np.random.default_rng(285)
DEM_NOTICE = "Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved."
COVER_NOTICE = "© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium"
ODBL_NOTICE = "© OpenStreetMap contributors · Overture Maps Foundation buildings, ODbL 1.0"
DEM_URL = "https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_S09_00_E116_00_DEM/Copernicus_DSM_COG_10_S09_00_E116_00_DEM.tif"
OSM_URL = "https://download.geofabrik.de/asia/indonesia/nusa-tenggara/nusa-tenggara-261224.osm.pbf"
OVERTURE_URL = f"https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/release/{RELEASE}/theme=buildings/type=building/{PARQUET}"
COVER_URL = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_S09E114_Map.tif"

def source_raster(file, method, dtype, band=1, extent=EXTENT, dimensions=(SIZE, SIZE)):
    west, south, east, north = extent
    width, height = dimensions
    dst = np.zeros((height, width), dtype=dtype)
    transform = from_bounds(west + ORIGIN_X, south + ORIGIN_Y, east + ORIGIN_X, north + ORIGIN_Y, width, height)
    with rasterio.open(HERE / file) as src:
        if src.crs is None or src.count < band:
            raise ValueError(f"Invalid source CRS or band count for {file}.")
        reproject(rasterio.band(src,band),dst,
                  src_transform=src.transform,src_crs=src.crs,
                  dst_transform=transform,dst_crs="EPSG:32750",resampling=method)
    return dst

def world_to_pixel(x, y):
    return (x-W)*SIZE/(E-W),(N-y)*SIZE/(N-S)

def coast_mask(lines):
    clipped = []
    left_tests = []
    for points in lines:
        g = LineString(points)
        for line in parts(g.intersection(METRIC_BOX), "LineString"):
            if line.length < 2:
                continue
            clipped.append(line)
            for distance in np.arange(4, line.length-2, 34):
                a, b = line.interpolate(distance-1), line.interpolate(distance+1)
                v = np.array([b.x-a.x,b.y-a.y])
                length = np.hypot(*v)
                if length < 0.4:
                    continue
                normal = 3.4 * np.array([-v[1],v[0]])/length
                p = line.interpolate(distance)
                left_tests.append((Point(p.x+normal[0],p.y+normal[1]),Point(p.x-normal[0],p.y-normal[1])))
    polygons = list(polygonize(unary_union([METRIC_BOX.boundary, *clipped])))
    land = []
    for p in polygons:
        prepared = prep(p)
        yes = sum(prepared.covers(a) for a,_ in left_tests)
        no = sum(prepared.covers(b) for _,b in left_tests)
        if yes > no:
            land.append(p)
    area = sum(p.area for p in land) / METRIC_BOX.area
    if len(clipped) < 2 or area < 0.2 or area > 0.8:
        raise ValueError(f"OSM coastline failed validation: {len(clipped)} ways and land fraction {area:.3f}.")
    print(f"Validated {len(clipped)} coastline pieces, land fraction {area:.3f}")
    return rasterize(land, out_shape=(SIZE,SIZE),transform=from_bounds(W,S,E,N,SIZE,SIZE),dtype="uint8").astype(bool)

def draw_paths(roads, building_data):
    structures = Image.new("L",(SIZE,SIZE))
    shadow = Image.new("L",(SIZE,SIZE))
    widths = {"primary":12,"secondary":10,"tertiary":8,"residential":6,"unclassified":6,"service":4,"track":3,"path":2,"footway":2}
    foot = ImageDraw.Draw(structures)
    sh = ImageDraw.Draw(shadow)
    for b in building_data:
        for polygon in b["polygons"]:
            ring = [world_to_pixel(x,y) for x,y in polygon[0]]
            floor = b.get("floors") or 1
            shift = 1.15 + min(floor*0.42,3.3)
            foot.polygon(ring, fill=255)
            sh.polygon([(x+shift,y-shift*0.65) for x,y in ring],fill=255)
    roads_mask = Image.new("L",(SIZE,SIZE))
    rd = ImageDraw.Draw(roads_mask)
    for road in roads:
        width = widths.get(road["type"],3)
        rd.line([world_to_pixel(x,y) for x,y in road["line"]],width=max(2,round(width*SIZE/(E-W)+1)),fill=255)
    return np.array(structures)>0, np.array(shadow.filter(ImageFilter.GaussianBlur(0.85)))/255, np.array(roads_mask)>0

def fractal_noise():
    n = np.zeros((SIZE, SIZE), dtype=np.float32)
    for k, amplitude in ((12,0.55),(32,0.35),(64,0.23),(128,0.16),(256,0.11),(512,0.065)):
        n += zoom(RNG.normal(size=(k,k)).astype(np.float32), SIZE/k, order=1)[:SIZE,:SIZE] * amplitude
    return n

def plant_positions(classes, land, dem, beach_distance, obstacles, noise, true_trees):
    plants = []
    definite = 0
    placed = np.zeros(land.shape, dtype=bool)
    clearance = distance_transform_edt(~obstacles) * (E-W)/SIZE
    for x,y in true_trees:
        u,v = world_to_pixel(x,y)
        ix, iy = int(u), int(v)
        if 1 <= ix < SIZE-1 and 1 <= iy < SIZE-1 and land[iy,ix]:
            placed[iy-1:iy+2,ix-1:ix+2] = True
            plants.append([round(x,1),round(y,1),1,1.0,True])
            definite += 1
    samples = int(48000)
    for px, py, roll, species, height in RNG.random((samples,5)):
        ix,iy = int(2 + px*(SIZE-4)),int(2 + py*(SIZE-4))
        if not land[iy,ix] or placed[iy,ix] or clearance[iy,ix] < 4.5:
            continue
        category, distance = classes[iy,ix], beach_distance[iy,ix]
        probability = {10:0.36,20:0.14,30:0.065,40:0.03,50:0.05,60:0.03,95:0.28}.get(category,0)
        probability *= min(max(0.85 + noise[iy,ix]*0.55, 0.12),1.55)
        if 11 < distance < 85 and dem[iy,ix] < 15:
            probability += 0.26
        if roll > probability or distance < 10:
            continue
        tree = 0 if dem[iy,ix]<39 and species< (0.5 if distance<150 else 0.21) else 1
        plants.append([round(W+px*(E-W),1),round(N-py*(N-S),1),tree,round(0.80+height*0.84,2),False])
        rad = 2 if tree == 1 else 1
        placed[iy-rad:iy+rad+1,ix-rad:ix+rad+1] = True
    print(f"{len(plants)} display trees including {definite} mapped individual trees")
    pa = Image.new("L",(SIZE,SIZE))
    draw = ImageDraw.Draw(pa)
    for x,y, species, v,_ in plants:
        u,w = world_to_pixel(x,y)
        r = (0.6 if species==0 else 0.8) * v
        u += 0.8*v
        w -= 0.64*v
        draw.ellipse((u-r,w-r,u+r,w+r),fill=225 if species==1 else 164)
    return plants,np.array(pa.filter(ImageFilter.GaussianBlur(0.95)))/255

def write_context(local_height, palette):
    west, south, east, north = CONTEXT_EXTENT
    columns, rows = CONTEXT_GRID
    extent = (west - (east - west) / (2 * (columns - 1)), south - (north - south) / (2 * (rows - 1)),
              east + (east - west) / (2 * (columns - 1)), north + (north - south) / (2 * (rows - 1)))
    dem = source_raster("copernicus-s09e116.tif", Resampling.bilinear, np.float32,
                        extent=extent, dimensions=CONTEXT_GRID)
    classes = source_raster("landcover.tif", Resampling.mode, np.uint8,
                            extent=extent, dimensions=CONTEXT_GRID)
    on_land = (classes != 0) & (classes != 80)
    measured = np.where(on_land, np.maximum(0.18, dem * VERTICAL_SCALE), -12)
    y, x = np.meshgrid(np.linspace(north, south, rows), np.linspace(west, east, columns), indexing="ij")
    outside = np.maximum.reduce([W - x, x - E, S - y, y - N])

    # Match the local mesh around the seam and gradually blend into coarser regional relief.
    near_height = map_coordinates(local_height,
                                  [(N - y) * (GRID[1] - 1) / (N - S), (x - W) * (GRID[0] - 1) / (E - W)],
                                  order=1, mode="nearest")
    blend = np.clip((outside - 90) / 680, 0, 1)
    blend = blend * blend * (3 - 2 * blend)
    height = near_height * (1 - blend) + measured * blend
    height -= np.clip((110 - outside) / 95, 0, 1) * 18
    height.astype("<f4").tofile(PUBLIC / "context.f32")

    color = np.full((*classes.shape, 3), (117, 136, 93), dtype=np.float32)
    for category, value in palette.items():
        color[classes == category] = [int(value[i:i + 2], 16) for i in (1, 3, 5)]
    for channel in range(3):
        color[:, :, channel] = gaussian_filter(color[:, :, channel], 0.65)
    Image.fromarray(np.clip(color, 0, 255).astype(np.uint8)).save(PUBLIC / "context.jpg", quality=89, optimize=True)

def main():
    osm = json.loads((HERE / "osm.json").read_text())
    inventory = json.loads((HERE / "overture.json").read_text())
    buildings = inventory["buildings"]
    land = coast_mask(osm["coast"])
    dem = source_raster("copernicus-s09e116.tif",Resampling.bilinear,np.float32)
    if not np.isfinite(dem).all() or np.percentile(dem[land], 99) < 30 or dem.max() > 1000 or np.min(dem[land]) < -30:
        raise ValueError("DEM sanity check failed, expected finite relief and metre units.")
    print("Source DSM elevations", np.round(np.percentile(dem[land],[0,10,50,90,99,100]),2))
    classes = source_raster("landcover.tif",Resampling.nearest,np.uint8)
    if not 10 in classes or not 80 in classes:
        raise ValueError("Expected both land cover and coastal water WorldCover classes.")
    spacing = ((N-S)/SIZE, (E-W)/SIZE)
    inland = distance_transform_edt(land,sampling=spacing)
    offshore = distance_transform_edt(~land,sampling=spacing)
    noise = fractal_noise()
    foot, building_shadow, road_mask = draw_paths(osm["roads"], buildings)
    plants, tree_shadow = plant_positions(classes,land,dem,inland,foot | road_mask,noise,osm["trees"])

    # OSM shoreline constrains the display mesh. Underwater values are only used to hide the visual mesh.
    land_height = np.maximum(0, gaussian_filter(dem,1.6)) * VERTICAL_SCALE
    shore_grade = np.clip(inland/28,0,1)
    land_height = np.maximum(inland*0.12,0.14)*(1-shore_grade)+land_height*shore_grade
    land_height += (noise*0.42) * np.clip(inland/35,0,1)
    display_height = np.where(land, np.maximum(0.12,land_height),-np.minimum(offshore*0.24,94))
    gy,gx=np.meshgrid(np.linspace(-0.5,SIZE-0.5,GRID[1]),np.linspace(-0.5,SIZE-0.5,GRID[0]),indexing="ij")
    grid=map_coordinates(display_height,np.array([gy,gx]),order=1,mode="nearest")
    grid.astype("<f4").tofile(PUBLIC / "relief.f32")

    # Grade the Sentinel-2 surface color against WorldCover land classes, then add contact shading.
    palette = {0:"#8d9a62",10:"#577b48",20:"#809b59",30:"#96a65d",40:"#a4ab65",50:"#ada38a",
               60:"#bcab83",70:"#b9bcaa",80:"#a0aa79",90:"#799873",95:"#668b4c",100:"#8a9a65"}
    write_context(grid, palette)
    rgb = np.zeros((SIZE,SIZE,3),dtype=np.float32)
    rgb[:]=[144,152,94]
    for category,c in palette.items():
        rgb[classes==category] = [int(c[i:i+2],16) for i in (1,3,5)]
    sigma = 1.20
    for i in range(3):
        rgb[:,:,i] = gaussian_filter(rgb[:,:,i],sigma)
    sentinel = np.stack([
        source_raster("sentinel-kuta.tif", Resampling.bilinear, np.float32, band)
        for band in range(1,4)
    ],axis=-1)
    if np.any(sentinel[land] == 0) or float(np.percentile(sentinel[land], 95)) > 10000:
        raise ValueError("Invalid Sentinel-2 reflectance within the land mask.")
    sunlight = np.array([1.42, 1.62, 1.35], dtype=np.float32)
    rgb_observed = 255 * np.power(np.clip(sentinel * sunlight / 10000, 0, 1),0.46)
    rgb = rgb * 0.31 + rgb_observed * 0.69
    slope_y,slope_x = np.gradient(gaussian_filter(dem,2.2),*spacing)
    slope = np.hypot(slope_x,slope_y)
    hillshade = np.clip((0.77+slope_x*0.42+slope_y*0.46) / np.sqrt(1+slope*slope),0.43,1.24)
    bright = (0.94+0.14*noise+0.14*hillshade) * (1-0.23*building_shadow-0.24*tree_shadow)
    bright += RNG.normal(0,0.018,bright.shape)
    rgb *= bright[:,:,None]
    beach = np.exp(-(inland/(14+7*(noise+1.1)))**2) * ((dem<14) & land)
    sand = np.array([222,199,153]) * (0.91+0.05*noise[:,:,None])
    rgb = rgb*(1-beach[:,:,None]) + sand*beach[:,:,None]
    rgb[~land] = [160,165,116]
    Image.fromarray(np.clip(rgb,0,255).astype(np.uint8)).save(PUBLIC / "ground.jpg",quality=87,subsampling=0,optimize=True)

    channels = np.zeros((SIZE,SIZE,3),dtype=np.uint8)
    channels[:,:,0] = np.clip(offshore/780*255,0,255)
    channels[:,:,1] = np.clip(offshore/70*255,0,255)
    channels[:,:,2] = np.clip((noise+1.5)/3*255,0,255)
    Image.fromarray(channels).save(PUBLIC/"shore.png",optimize=True)

    context = dict(extent=CONTEXT_EXTENT, mesh=CONTEXT_GRID)
    json_write(PUBLIC / "features.json", dict(extent=EXTENT, mesh=GRID, context=context, buildings=buildings,
                                             roads=osm["roads"], water=osm["water"], plants=plants))
    counts = Counter(b["source"] for b in buildings)
    limits = [
        "Cartografia 3D per orientamento. Le quote di GLO-30 descrivono la superficie, con passo nominale di 30 m e scala verticale 1,18×.",
        "Le altezze sono stimate, con nove conteggi dei piani disponibili. Tetti, facciate e posizione degli alberi sono illustrativi.",
        "Mare a livello fisso con increspature e colori illustrativi. La vista locale non dispone di batimetria utilizzabile o di un calcolo d’inondazione.",
    ]
    def sha(path):
        with path.open("rb") as f:
            return hashlib.file_digest(f,"sha256").hexdigest()
    actual_osm = OSM_URL if (HERE / "osm.pbf").exists() and (HERE / "osm.pbf").stat().st_size==178023562 else "https://overpass-api.de/api/interpreter"
    meta = dict(
        name="Kuta · Mandalika", boundsCrs="EPSG:32750", originUtm=[ORIGIN_X,ORIGIN_Y], boundsLocal=EXTENT,
        units="m", verticalScale=VERTICAL_SCALE, nominalTerrainResolutionMetres=30, elevationVerticalDatum="EGM2008",
        bayAreaKm2=round(METRIC_BOX.area / 1e6,2), roadWays=len(osm["roads"]), buildings=len(buildings),
        buildingSources=counts, taggedBuildingHeights=sum(b.get("h") is not None for b in buildings),
        taggedBuildingFloors=sum(b.get("floors") is not None for b in buildings),
        pilotBuildingCount=inventory["pilotCount"], context=context, limits=limits,
        sources=[
            dict(layer="Viabilità e costa",url=actual_osm,license="ODbL 1.0", attribution="© OpenStreetMap contributors",sha256=sha(HERE/"osm.pbf") if actual_osm == OSM_URL else sha(HERE/"overpass.json")),
            dict(layer="Impronte degli edifici",url=OVERTURE_URL,release=RELEASE,rowGroups=inventory["rowGroups"],license="ODbL 1.0",attribution="Overture Maps Foundation · © OpenStreetMap contributors · Google Open Buildings · Microsoft building footprints",sha256OfExtract=sha(HERE/"overture.json")),
            dict(layer="Rilievo di superficie",url=DEM_URL,license="Copernicus DEM GLO-30",attribution=DEM_NOTICE,sha256=sha(HERE/"copernicus-s09e116.tif")),
            dict(layer="Copertura del suolo",url=COVER_URL,release="2021 v200",license="CC BY 4.0",attribution=COVER_NOTICE,doi="10.5281/zenodo.7254221",sha256=sha(HERE/"landcover.tif")),
            dict(layer="Colore del suolo",url=SENTINEL_URL,release="2021 v200 S2RGBNIR",license="CC BY 4.0",attribution=COVER_NOTICE,sha256OfExtract=sha(HERE/"sentinel-kuta.tif")),
        ],
    )
    json_write(PUBLIC/"manifest.json",meta)
    print(f"Relief: {GRID[0]} × {GRID[1]}, {len(buildings)} buildings, {len(osm['roads'])} road segments")
    print(f"DSM display min/maximum {grid.min():.2f}/{grid.max():.2f} m. Sources {counts}")

if __name__ == "__main__":
    main()
