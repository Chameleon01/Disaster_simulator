"""Tile the local Geofabrik extract for the regional Lombok building layer."""

import gzip
import hashlib
import json
import struct
from collections import Counter, defaultdict
from itertools import pairwise
from pathlib import Path

import osmium as osm
from shapely import STRtree, intersects_xy, make_valid, prepare, union_all
from shapely.geometry import LineString, Point, Polygon
from shapely.geometry.polygon import orient
from shapely.ops import polygonize

ROOT = Path(__file__).resolve().parents[2]
PBF = ROOT / "bay/osm.pbf"
OUT = ROOT / "public/island/blocks"
WEST, SOUTH, STEP = 115_800_000, -9_040_000, 10_000
SCALE = 1_000_000
STUDY = (115.75, -9.04, 116.82, -8.17)
LOMBOK = {7219495, 14315479, 14315480, 14315481, 14315482, 14315483}
NEIGHBOURS = {7219492, 13263884, 13263883, 14264457}
NOT_BUILDINGS = {None, "no", "construction", "ruins"}
SIMPLIFY = 2.5  # microdegrees, about 0.28 m before rounding


def point_in_window(x, y, window):
    west, south, east, north = window
    return west <= x <= east and south <= y <= north


def relations():
    shore_ways = {}
    relation_ways = {}
    reader = osm.FileProcessor(PBF, osm.osm.RELATION)
    for relation in reader:
        if relation.id in LOMBOK | NEIGHBOURS:
            for member in relation.members:
                if member.type == "w" and member.role in ("", "outer"):
                    shore_ways[member.ref] = relation.id in LOMBOK
        if (relation.tags.get("type") == "multipolygon"
            and relation.tags.get("building") not in NOT_BUILDINGS):
            # The assembled outer ring determines membership, including ways
            # with stale roles that libosmium resolves from the topology.
            relation_ways[relation.id] = {
                member.ref for member in relation.members
                if member.type == "w"
            }
    return shore_ways, relation_ways


def coastline_mask(shore_ways):
    lines = []
    markers = []
    window = (115.60, -9.08, 116.92, -8.12)
    ways = (osm.FileProcessor(PBF).with_locations("flex_mem")
            .with_filter(osm.filter.EntityFilter(osm.osm.WAY))
            .with_filter(osm.filter.TagFilter(("natural", "coastline"))))
    for way in ways:
        if len(way.nodes) < 2 or not all(n.location.valid() for n in way.nodes):
            continue
        coords = [(node.lon, node.lat) for node in way.nodes]
        if not any(point_in_window(x, y, window) for x, y in coords):
            continue
        line = LineString(coords)
        lines.append(line)
        if way.id in shore_ways:
            markers.append((line.interpolate(0.5, normalized=True), shore_ways[way.id]))

    polygons = list(polygonize(union_all(lines)))
    mainland = max(polygons, key=lambda polygon: polygon.area)
    if not mainland.covers(Point(116.2, -8.55)) or not 0.36 < mainland.area < 0.39:
        raise ValueError("The OSM coastline does not form the expected Lombok landmass")

    boundaries = STRtree([polygon.boundary for polygon in polygons])
    ownership = defaultdict(Counter)
    for point, is_lombok in markers:
        for index in boundaries.query(point, predicate="dwithin", distance=1e-8):
            ownership[int(index)][is_lombok] += 1

    included = []
    for i, polygon in enumerate(polygons):
        point = polygon.representative_point()
        if not point_in_window(point.x, point.y, STUDY):
            continue
        if ownership[i][False] > ownership[i][True]:
            continue
        if ownership[i][True] or polygon.distance(mainland) <= 0.035:
            included.append(polygon)

    mask = union_all(included)
    for x, y in [(116.036, -8.350), (116.057, -8.350), (116.081, -8.358),
                 (115.923, -8.745), (116.531, -8.817), (116.725, -8.328)]:
        if not intersects_xy(mask, x, y):
            raise ValueError(f"Expected offshore island missing at {x}, {y}")
    for x, y in [(115.625, -8.779), (116.78, -8.543), (116.791, -8.518),
                 (116.716, -8.750), (116.87, -8.511)]:
        if intersects_xy(mask, x, y):
            raise ValueError(f"A neighbouring landmass was selected at {x}, {y}")
    # A small tolerance allows digitizing differences between shoreline and a
    # footprint centroid while preserving the gaps between islands.
    buffered = mask.buffer(0.00009)
    prepare(buffered)
    print(f"Coastline mask ready ({len(included)} land polygons)", flush=True)
    return buffered, len(included)


def tagged_number(tags, key, limit):
    try:
        value = float(tags[key].rstrip(" m"))
        return value if 1 <= value <= limit else None
    except (KeyError, ValueError):
        return None


def canonical_ring(ring):
    first = ring.index(min(ring))
    forward = ring[first:] + ring[:first]
    reverse = (forward[0], *forward[:0:-1])
    return min(forward, reverse)


def ring_coordinates(nodes):
    return [(node.lon * SCALE, node.lat * SCALE) for node in nodes]


def building_record(polygon, way_id, tags, mask, stats):
    if polygon.is_empty or not polygon.is_valid:
        repaired = make_valid(polygon)
        if repaired.geom_type != "Polygon" or repaired.is_empty:
            stats["unusableGeometry"] += 1
            return None
        polygon = repaired
    centre = polygon.centroid
    if not intersects_xy(mask, centre.x / SCALE, centre.y / SCALE):
        stats["outsideCoast"] += 1
        return None
    simple = orient(polygon.simplify(SIMPLIFY, preserve_topology=True), sign=1)
    ring = tuple(dict.fromkeys(
        (round(x), round(y)) for x, y in list(simple.exterior.coords)[:-1]
    ))
    outline = Polygon(ring) if len(ring) >= 3 else Polygon()
    if outline.is_empty or not outline.is_valid:
        # Keep the unsimplified outline if quantization collapsed a small feature.
        ring = tuple(dict.fromkeys(
            (round(x), round(y)) for x, y in list(orient(polygon, sign=1).exterior.coords)[:-1]
        ))
        outline = Polygon(ring) if len(ring) >= 3 else Polygon()
        if outline.is_empty or not outline.is_valid:
            stats["unusableGeometry"] += 1
            return None

    area = polygon.area * 0.0122
    height = tagged_number(tags, "height", 160)
    floors = tagged_number(tags, "building:levels", 45)
    estimate = 2.6 if area < 18 else 6.4 if area > 650 else 4.7 if area > 220 else 3.5
    estimate += (way_id * 37 % 13) * 0.1
    dm = round(10 * (height or (3.15 * floors if floors else estimate)))
    source = 2 if height else 1 if floors else 0
    roof_shape = tags.get("roof:shape")
    hipped = int(len(ring) == 4 and outline.equals(outline.convex_hull) and (
        roof_shape == "hipped" or (roof_shape is None and 18 < area < 900
                                  and way_id % 7 != 0 and simple.equals(simple.convex_hull))
    ))
    return (way_id, dm, source, hipped, ring, round(centre.x), round(centre.y))


def extract(mask, relation_ways):
    outputs = {}
    shapes = {}
    stats = Counter()
    member_ids = set().union(*relation_ways.values())
    member_segments = {}
    relation_polygons = []
    processor = (osm.FileProcessor(PBF).with_locations("flex_mem")
                 .with_areas(osm.filter.KeyFilter("building"))
                 .with_filter(osm.filter.EntityFilter(osm.osm.WAY | osm.osm.AREA)))

    def keep(record, from_relation=False):
        if record is None:
            return
        way_id, _, source, _, ring, _, _ = record
        shape = canonical_ring(ring)
        other_id = shapes.get(shape)
        previous = outputs.get(way_id)
        if other_id is not None and other_id != way_id:
            stats["duplicates"] += 1
            if source <= outputs[other_id][2]:
                return
            del outputs[other_id]
        if previous is not None:
            if not from_relation:
                stats["duplicates"] += 1
                return
            previous_shape = canonical_ring(previous[4])
            if shapes.get(previous_shape) == way_id:
                del shapes[previous_shape]
        outputs[way_id] = record
        shapes[shape] = way_id

    for obj in processor:
        if obj.is_way():
            tags = obj.tags
            building = tags.get("building") not in NOT_BUILDINGS
            is_member = obj.id in member_ids
            if not (building or is_member) or len(obj.nodes) < 2:
                continue
            first = obj.nodes[0]
            if not first.location.valid() or not point_in_window(first.lon, first.lat, STUDY):
                continue
            if not all(node.location.valid() for node in obj.nodes):
                stats["missingNodes"] += 1
                continue
            if is_member:
                member_segments[obj.id] = {
                    tuple(sorted((a.ref, b.ref))) for a, b in pairwise(obj.nodes)
                }
            if not building or tags.get("location") == "underground":
                continue
            if not obj.is_closed() or len(obj.nodes) < 4:
                stats["unusableGeometry"] += 1
                continue
            record = building_record(Polygon(ring_coordinates(obj.nodes)), obj.id, tags, mask, stats)
            keep(record)
            continue

        if obj.from_way() or obj.orig_id() not in relation_ways:
            continue
        if obj.tags.get("location") == "underground":
            continue
        for outer in obj.outer_rings():
            first = outer[0]
            if not first.location.valid() or not point_in_window(first.lon, first.lat, STUDY):
                continue
            inner = [ring_coordinates(nodes) for nodes in obj.inner_rings(outer)]
            segments = {tuple(sorted((a.ref, b.ref))) for a, b in pairwise(outer)}
            relation_polygons.append((obj.orig_id(), segments, dict(obj.tags),
                                      Polygon(ring_coordinates(outer), inner)))

    for relation_id, segments, tags, polygon in relation_polygons:
        members = sorted(way for way in relation_ways[relation_id]
                         if member_segments.get(way, set()) & segments)
        if not members:
            stats["unresolvedMultipolygon"] += 1
            continue
        record = building_record(polygon, members[0], tags, mask, stats)
        if record:
            # Standalone member records describe the same exterior here.
            for way_id in members[1:]:
                previous = outputs.pop(way_id, None)
                if previous is not None:
                    shape = canonical_ring(previous[4])
                    if shapes.get(shape) == way_id:
                        del shapes[shape]
            keep(record, from_relation=True)
            stats["multipolygonExteriors"] += 1
            stats["interiorRingsOmitted"] += len(polygon.interiors)

    return outputs.values(), stats


def compact(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()


def write(records, stats, coastline_count, source):
    tiles = defaultdict(list)
    for way_id, dm, height_source, hipped, ring, lon, lat in records:
        col, row = (lon - WEST) // STEP, (lat - SOUTH) // STEP
        origin_x, origin_y = WEST + col * STEP, SOUTH + row * STEP
        local = [coordinate for x, y in ring for coordinate in (x - origin_x, y - origin_y)]
        tiles[col, row].append(([way_id, dm, height_source, hipped, *local], lon, lat))

    OUT.mkdir(parents=True, exist_ok=True)
    entries = []
    active = set()
    height_counts = Counter()
    centres = bytearray()
    for (col, row), houses in sorted(tiles.items(), key=lambda item: (item[0][1], item[0][0])):
        houses.sort(key=lambda record: record[0][0])
        filename = f"{col}-{row}.json.gz"
        active.add(filename)
        tile = {"houses": [house for house, _, _ in houses]}
        (OUT / filename).write_bytes(gzip.compress(compact(tile), 5, mtime=0))
        for house, lon, lat in houses:
            centres.extend(struct.pack("<ii", lon, lat))
            height_counts[house[2]] += 1
        entries.append(dict(col=col, row=row, count=len(houses)))

    (OUT / "centres.i32.gz").write_bytes(gzip.compress(centres, 5, mtime=0))
    total = len(centres) // 8
    index = {
        "west": WEST / SCALE, "south": SOUTH / SCALE, "step": STEP / SCALE,
        "tiles": entries, "total": total,
        "centres": {"file": "centres.i32.gz", "encoding": "int32-le",
                    "fields": ["longitude", "latitude"], "unit": "microdegrees WGS84"},
        "source": source,
        "coastline": {"landPolygons": coastline_count, "centroidToleranceMetres": 10},
        "heightSources": {"estimated": height_counts[0], "levels": height_counts[1],
                          "taggedHeight": height_counts[2]},
        "limits": [
            "Inventario cartografico OSM, con copertura variabile. Comprende Lombok, "
            "Gili e isole minori limitrofe nella maschera costiera.",
            "Altezze per lo più stimate e geometria dei tetti indicativa. "
            "I contorni interni dei poligoni non sono rappresentati.",
            "Edifici in costruzione, rovine e geometrie inutilizzabili sono esclusi.",
        ],
        "diagnostics": dict(stats),
    }
    (OUT / "index.json").write_bytes(compact(index) + b"\n")
    for path in OUT.glob("*-*.json.gz"):
        if path.name not in active:
            path.unlink()
    size = sum(path.stat().st_size for path in OUT.iterdir() if path.is_file())
    print(f"{total:,} buildings in {len(entries):,} tiles, {size / 1e6:.2f} MB", flush=True)


def main():
    source = json.loads((ROOT / "public/bay/manifest.json").read_text())["sources"][0]
    with PBF.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    if digest != source["sha256"]:
        raise ValueError("OSM extract differs from public/bay/manifest.json")
    source = dict(source, layer="Impronte e costa di OpenStreetMap")
    shore_ways, relation_ways = relations()
    mask, coastline_count = coastline_mask(shore_ways)
    records, stats = extract(mask, relation_ways)
    write(records, stats, coastline_count, source)


if __name__ == "__main__":
    main()
