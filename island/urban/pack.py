"""Package urban SWE frames for random-access playback in the browser."""

import argparse
import hashlib
import json
import os
import re
import tempfile
import zlib
from math import isfinite
from pathlib import Path


FRAME_COUNT = 121
FRAME_STEP = 4
PACKET_FRAMES = 6
MAX_CELLS = 1_000_000


def finite(value):
    return type(value) in (int, float) and isfinite(value)


def write_atomic(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        partial = Path(temp.name)
        try:
            temp.write(data)
            temp.close()
            os.chmod(partial, 0o644)
            partial.replace(path)
        finally:
            partial.unlink(missing_ok=True)


def gzip_bytes(data):
    compressor = zlib.compressobj(level=6, wbits=31)
    return compressor.compress(data) + compressor.flush()


def encode_packet(raw, frame_bytes):
    compressed = gzip_bytes(raw)
    if len(raw) == frame_bytes:
        return "rgba", raw, compressed

    delta = bytearray(raw[:frame_bytes])
    # XOR big integers applies the same operation to each corresponding byte in C.
    previous = int.from_bytes(delta, "little")
    for offset in range(frame_bytes, len(raw), frame_bytes):
        current = int.from_bytes(raw[offset:offset + frame_bytes], "little")
        delta.extend((current ^ previous).to_bytes(frame_bytes, "little"))
        previous = current
    delta_compressed = gzip_bytes(delta)
    if len(delta_compressed) < len(compressed):
        return "xor", delta, delta_compressed
    return "rgba", raw, compressed


def validate_grid(grid):
    if not isinstance(grid.get("id"), str) or not re.fullmatch(r"[a-z0-9-]+", grid["id"]):
        raise ValueError("invalid grid id")
    nx, ny = grid["nx"], grid["ny"]
    if type(nx) is not int or type(ny) is not int or min(nx, ny) < 1 or nx * ny > MAX_CELLS:
        raise ValueError("invalid grid size")
    if any(not finite(grid[key]) or grid[key] <= 0 for key in ("dx", "dy")):
        raise ValueError("invalid grid spacing")
    bounds = grid["bounds"]
    if len(bounds) != 4 or not all(map(finite, bounds)) or bounds[0] >= bounds[2] or bounds[1] >= bounds[3]:
        raise ValueError("invalid grid bounds")
    return nx * ny * 4


def validate_events(total, events):
    if type(total) is not int or not isinstance(events, list) or total < len(events):
        raise ValueError("invalid event count")
    seen = set()
    duration = (FRAME_COUNT - 1) * FRAME_STEP
    for event in events:
        if not isinstance(event, list) or len(event) != 2:
            raise ValueError("invalid event")
        key, time = event
        if not isinstance(key, str) or not key or key in seen or not finite(time) or not 0 <= time <= duration:
            raise ValueError(f"invalid event: {event}")
        seen.add(key)


def pack(source, output):
    grid = json.loads((source / "grid.json").read_text())
    metrics = json.loads((source / "metrics.json").read_text())
    impacts = json.loads((source / "events.json").read_text())
    frame_bytes = validate_grid(grid)
    if any(not finite(metrics[key]) or metrics[key] < 0 for key in ("peakDepth", "amplitude")):
        raise ValueError("invalid replay metrics")
    validate_events(impacts["total"], impacts["events"])
    frames = source / "frames.rgba"
    if frames.stat().st_size != frame_bytes * FRAME_COUNT:
        raise ValueError(f"unexpected frame data size: {frames}")

    packets = []
    output.mkdir(parents=True, exist_ok=True)
    with frames.open("rb") as stream:
        for start in range(0, FRAME_COUNT, PACKET_FRAMES):
            count = min(PACKET_FRAMES, FRAME_COUNT - start)
            raw = stream.read(frame_bytes * count)
            if len(raw) != frame_bytes * count:
                raise ValueError(f"incomplete frame data: {frames}")
            encoding, unpacked, compressed = encode_packet(raw, frame_bytes)
            sha256 = hashlib.sha256(unpacked).hexdigest()
            content_hash = hashlib.sha256(compressed).hexdigest()
            file = f"frames-{start:03d}-{content_hash[:16]}.rgba.gz"
            write_atomic(output / file, compressed)
            packets.append(dict(start=start, count=count, encoding=encoding, file=file, sha256=sha256))

    manifest = dict(
        version=1,
        grid={**grid, "dt": FRAME_STEP, "frames": FRAME_COUNT},
        metrics=metrics,
        total=impacts["total"],
        events=impacts["events"],
        packets=packets,
    )
    write_atomic(output / "manifest.json", (json.dumps(manifest, separators=(",", ":"), allow_nan=False) + "\n").encode())
    size = sum((output / packet["file"]).stat().st_size for packet in packets)
    print(f"{grid['id']}: {len(packets)} packets, {size / 1024**2:.2f} MiB")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    pack(args.source, args.output)
