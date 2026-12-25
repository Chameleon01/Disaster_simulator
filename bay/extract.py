"""Extract dated geographic inputs into a reproducible local metric display dataset."""
from pathlib import Path
import json
import sys

import numpy as np
import osmium
import pyarrow.parquet as pq
import pyarrow.fs as fs
from pyproj import Transformer
from shapely import from_wkb
from shapely.geometry import LineString, box
from shapely.ops import transform

HERE = Path(__file__).resolve().parent
PUBLIC = HERE.parent / "public" / "bay"
SOURCE_BOUNDS = (116.249, -8.931, 116.311, -8.869)
PILOT_BOUNDS = (116.2742, -8.8978, 116.2878, -8.8842)
ORIGIN_LON_LAT = (116.280, -8.899)
METRIC = Transformer.from_crs(4326, 32750, always_xy=True)
ORIGIN_X, ORIGIN_Y = METRIC.transform(*ORIGIN_LON_LAT)
# West to east, south to north in the local UTM frame.
EXTENT = (-2950, -2950, 3150, 3000)
METRIC_BOX = box(*EXTENT)
NODES_BOUNDS = box(*SOURCE_BOUNDS)
RELEASE = "2026-12-16.0"
PARQUET = "part-00330-2da88428-4c81-5332-bac9-2dc3a95c01e6-c000.zstd.parquet"

def project(lons, lats):
    x, y = METRIC.transform(lons, lats)
    return np.asarray(x) - ORIGIN_X, np.asarray(y) - ORIGIN_Y

def coords(polyline):
    return [[round(x, 2), round(y, 2)] for x, y in polyline]

def json_write(path, data):
    path.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False))

def in_metric(geom):
    return transform(project, geom)

def parts(geom, type_name):
    if geom.geom_type == type_name:
        yield geom
    elif hasattr(geom, "geoms"):
        for g in geom.geoms:
            yield from parts(g, type_name)

def rings(poly):
    return [coords(r.coords[:-1]) for r in [poly.exterior, *poly.interiors]]

def parse_overture():
    s3 = fs.S3FileSystem(anonymous=True, region="us-west-2")
    table = pq.ParquetFile(f"overturemaps-us-west-2/release/{RELEASE}/theme=buildings/type=building/{PARQUET}", filesystem=s3)
    schema = table.metadata.schema
    col_indices = {schema.column(i).path: i for i in range(table.metadata.num_columns)}
    stats_keys = [col_indices[f"bbox.{field}"] for field in ("xmin", "ymin", "xmax", "ymax")]
    lo, la, hi, ha = SOURCE_BOUNDS
    matches = []
    for i in range(table.num_row_groups):
        group = table.metadata.row_group(i)
        b = [group.column(k).statistics for k in stats_keys]
        if not all(v and v.has_min_max for v in b) or not (b[0].min > hi or b[1].min > ha or b[2].max < lo or b[3].max < la):
            matches.append(i)
    print("Overture overlapping row groups", matches, flush=True)
    columns = ["id", "geometry", "bbox", "sources", "height", "num_floors", "roof_shape", "roof_height", "is_underground"]
    buildings = {}
    pilot = set()
    for i in matches:
        d = table.read_row_group(i, columns)
        for row in d.to_pylist():
            bound = row["bbox"]
            if bound["xmin"] > hi or bound["ymin"] > ha or bound["xmax"] < lo or bound["ymax"] < la:
                continue
            if row["is_underground"]:
                continue
            b = row["bbox"]
            x, y = (b["xmin"] + b["xmax"]) / 2, (b["ymin"] + b["ymax"]) / 2
            if PILOT_BOUNDS[0] <= x <= PILOT_BOUNDS[2] and PILOT_BOUNDS[1] <= y <= PILOT_BOUNDS[3]:
                pilot.add(row["id"])
            g = in_metric(from_wkb(row["geometry"]))
            if not g.is_valid:
                g = g.buffer(0)
            if g.is_empty or not METRIC_BOX.covers(g.centroid):
                continue
            pieces = [p.simplify(0.18, preserve_topology=True) for p in parts(g, "Polygon") if p.area >= 4]
            if not pieces:
                continue
            sources = row["sources"] or [{}]
            building = {"id":row["id"], "source":sources[0].get("dataset", "Overture"),
                        "polygons":[rings(p) for p in pieces]}
            for src,dest in [("height","h"),("num_floors","floors"),("roof_shape","roof"),("roof_height","roofHeight")]:
                if row[src] is not None:
                    building[dest] = row[src]
            buildings[row["id"]] = building
    print(f"Overture {len(buildings)} displayable buildings, {len(pilot)} in dossier pilot bounds", flush=True)
    json_write(HERE / "overture.json", {"buildings": list(buildings.values()), "pilotCount": len(pilot), "rowGroups": matches})

class LocalOSM(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.coast = []
        self.roads = []
        self.water = []
        self.trees = []
        self.buildings = []

    def node(self, node):
        if not node.location.valid() or node.tags.get("natural") != "tree":
            return
        x, y = node.location.lon, node.location.lat
        l,b,r,t = SOURCE_BOUNDS
        if l <= x <= r and b <= y <= t:
            self.trees.append(coords([project(x,y)])[0])

    def way(self, w):
        road = w.tags.get("highway")
        coast = w.tags.get("natural") == "coastline"
        water = w.tags.get("natural") == "water" or w.tags.get("waterway") in {"riverbank","river","canal","stream","drain"}
        building = w.tags.get("building")
        if not (road or coast or water or building and building != "no"):
            return
        ns = [(n.location.lon,n.location.lat) for n in w.nodes if n.location.valid()]
        if len(ns) < 2:
            return
        xs, ys = zip(*ns)
        l,b,r,t = SOURCE_BOUNDS
        if max(xs) < l or min(xs)>r or max(ys)<b or min(ys)>t:
            return
        g = in_metric(LineString(ns))
        if coast:
            self.coast.append(coords(g.coords))
        if road:
            for part in parts(g.intersection(METRIC_BOX), "LineString"):
                if part.length >= 4:
                    record = {"id":w.id, "type":road, "line":coords(part.simplify(0.24).coords)}
                    if w.tags.get("name"):
                        record["name"] = w.tags["name"]
                    if w.tags.get("surface"):
                        record["surface"] = w.tags["surface"]
                    self.roads.append(record)
        if water and g.intersects(METRIC_BOX):
            self.water.append({"type":w.tags.get("waterway") or "water", "line":coords(g.coords)})
        if building and building != "no" and g.is_ring and METRIC_BOX.intersects(g):
            from shapely.geometry import Polygon
            p = Polygon(g)
            if p.is_valid and p.area >= 4 and METRIC_BOX.covers(p.centroid):
                row = {"id": f"osm-{w.id}", "source":"OpenStreetMap", "polygons":[rings(p)]}
                for src,dest in [("height","h"),("building:levels","floors"),("roof:height","roofHeight")]:
                    try:
                        row[dest] = float(w.tags[src].replace(" m", "").strip())
                    except (ValueError,KeyError):
                        pass
                if w.tags.get("roof:shape"):
                    row["roof"] = w.tags["roof:shape"]
                self.buildings.append(row)

def parse_osm():
    h = LocalOSM()
    h.apply_file(HERE / "osm.pbf", locations=True, idx="flex_mem")
    print(f"OSM {len(h.coast)} coast segments, {len(h.roads)} roads, {len(h.water)} waterways, {len(h.buildings)} buildings", flush=True)
    json_write(HERE / "osm.json", dict(coast=h.coast, roads=h.roads, water=h.water, trees=h.trees, buildings=h.buildings))

if __name__ == "__main__":
    (parse_osm if sys.argv[1] == "osm" else parse_overture)()
