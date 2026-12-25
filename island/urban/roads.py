"""Extract OSM roads into the regional building grid.

Run from the repository root with bay/.venv/bin/python -m island.urban.roads.
The default destination is .cache/d-islandroads. Use --merge to also copy
the generated road arrays into the existing regional building tiles.
"""

import argparse
import gzip
import hashlib
import json
from itertools import groupby
from pathlib import Path
from tempfile import NamedTemporaryFile

import osmium as osm
from shapely.geometry import LineString, box

from island.extract import ROAD_WIDTH
from .inventory import OUT, PBF, ROOT, SCALE, compact

CACHE = ROOT / ".cache/d-islandroads"
SIMPLIFY = 1.5  # microdegrees, about 0.17 m
MIN_LENGTH = 2  # discard fragments that disappear at microdegree precision


def read_index(directory):
    index = json.loads((directory / "index.json").read_bytes())
    origin = tuple(round(index[axis] * SCALE) for axis in ("west", "south"))
    step = round(index["step"] * SCALE)
    if step <= 0:
        raise ValueError("The regional building grid has an invalid step")
    tiles = {(entry["col"], entry["row"]): entry["count"] for entry in index["tiles"]}
    if not tiles or len(tiles) != len(index["tiles"]):
        raise ValueError("The regional building grid is empty or contains duplicate tiles")
    return index, origin, step, tiles


def path_for(directory, tile):
    col, row = tile
    return directory / f"{col}-{row}.json.gz"


def save(path, value):
    data = gzip.compress(compact(value), compresslevel=5, mtime=0)
    with NamedTemporaryFile(dir=path.parent, prefix=".road-", delete=False) as stream:
        temp = Path(stream.name)
        try:
            stream.write(data)
        except BaseException:
            temp.unlink(missing_ok=True)
            raise
    temp.chmod(path.stat().st_mode & 0o777 if path.exists() else 0o644)
    temp.replace(path)


def decode(path):
    return json.loads(gzip.decompress(path.read_bytes()))


def write_fragment(road, width, lines, x0, y0, step):
    if road.geom_type != "LineString" or road.is_empty or road.length <= MIN_LENGTH:
        return
    # Rounding after clipping preserves a common position on both sides of
    # each tile boundary. Consecutive coordinates can collapse under rounding.
    coords = tuple(point for point, _ in groupby((
        min(step, max(0, round(x - x0))),
        min(step, max(0, round(y - y0))),
    ) for x, y in road.coords))
    if len(coords) >= 2:
        key = min(coords, coords[::-1])
        lines[key] = max(width, lines.get(key, 0))


def extract_roads(source=PBF, building_directory=OUT, road_directory=CACHE):
    index, (west, south), step, tile_counts = read_index(building_directory)
    with source.open("rb") as stream:
        source_hash = hashlib.file_digest(stream, "sha256").hexdigest()
    if source_hash != index["source"]["sha256"]:
        raise ValueError("The road extract differs from the regional building source")

    tiles = {tile: {} for tile in tile_counts}
    origins = {(col, row): (west + col * step, south + row * step) for col, row in tiles}
    rectangles = {tile: box(x, y, x + step, y + step) for tile, (x, y) in origins.items()}
    west_edge = min(x for x, _ in origins.values())
    east_edge = max(x for x, _ in origins.values()) + step
    south_edge = min(y for _, y in origins.values())
    north_edge = max(y for _, y in origins.values()) + step
    ways = (osm.FileProcessor(source).with_locations("flex_mem")
            .with_filter(osm.filter.EntityFilter(osm.osm.WAY))
            .with_filter(osm.filter.KeyFilter("highway")))

    selected_ways = 0
    for way in ways:
        tags = way.tags
        width = ROAD_WIDTH.get(tags.get("highway", "").removesuffix("_link"))
        if not width or tags.get("tunnel") == "yes" or tags.get("location") == "underground":
            continue
        nodes = [(node.lon * SCALE, node.lat * SCALE) for node in way.nodes
                 if node.location.valid()]
        if len(nodes) < 2 or len(nodes) != len(way.nodes):
            continue
        xmin, ymin = map(min, zip(*nodes))
        xmax, ymax = map(max, zip(*nodes))
        if xmax < west_edge or xmin > east_edge or ymax < south_edge or ymin > north_edge:
            continue
        min_col, max_col = int((xmin - west) // step), int((xmax - west) // step)
        min_row, max_row = int((ymin - south) // step), int((ymax - south) // step)
        candidate_tiles = [
            (col, row)
            for row in range(min_row, max_row + 1)
            for col in range(min_col, max_col + 1)
            if (col, row) in tiles
        ]
        if not candidate_tiles:
            continue
        line = LineString(nodes)
        if len(nodes) > 2:
            line = line.simplify(SIMPLIFY, preserve_topology=False)
        single_cell = min_col == max_col and min_row == max_row
        for tile in candidate_tiles:
            x0, y0 = origins[tile]
            clipped = line if single_cell else line.intersection(rectangles[tile])
            for part in getattr(clipped, "geoms", (clipped,)):
                write_fragment(part, width, tiles[tile], x0, y0, step)
        selected_ways += 1

    road_directory.mkdir(parents=True, exist_ok=True)
    total_bytes = total_roads = nonempty = 0
    for tile, lines in tiles.items():
        path = path_for(road_directory, tile)
        roads = [[width, *(coordinate for point in line for coordinate in point)]
                 for line, width in lines.items()]
        save(path, {"roads": roads})
        total_bytes += path.stat().st_size
        total_roads += len(roads)
        nonempty += bool(roads)
    print(f"{selected_ways:,} OSM ways; {total_roads:,} road fragments; "
          f"{nonempty:,}/{len(tiles):,} tiles with roads; {total_bytes / 1_000_000:.2f} MB")
    return total_roads


def merge_roads(road_directory=CACHE, building_directory=OUT):
    """Use the cached extraction to update an existing regional inventory."""
    _, _, step, tiles = read_index(building_directory)
    expected = {path_for(road_directory, tile) for tile in tiles}
    if not expected.issubset(road_directory.glob("*-*.json.gz")):
        raise ValueError("The road extraction does not cover the regional building grid")

    pending = []
    for tile, count in tiles.items():
        path = path_for(building_directory, tile)
        block = decode(path)
        roads = decode(path_for(road_directory, tile))["roads"]
        if len(block["houses"]) != count:
            raise ValueError(f"Building count differs for {path.name}")
        if any(len(road) < 5 or len(road) % 2 != 1 or road[0] not in ROAD_WIDTH.values()
               or any(type(value) is not int or not 0 <= value <= step for value in road[1:])
               for road in roads):
            raise ValueError(f"Invalid road data in {path.name}")
        if block.get("roads") != roads:
            pending.append((path, roads))

    for path, roads in pending:
        block = decode(path)
        block["roads"] = roads
        save(path, block)
    print(f"Updated the road data in {len(pending):,} of {len(tiles):,} building tiles")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=CACHE)
    parser.add_argument("--merge", action="store_true")
    args = parser.parse_args()
    extract_roads(road_directory=args.output)
    if args.merge:
        merge_roads(road_directory=args.output)
