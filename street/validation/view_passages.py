"""Pack a small region of the two original depth fields into an offline viewer."""
from base64 import b64encode
import gzip
import json
from pathlib import Path

import numpy as np

from compare_coupled import passages
from compare_partial import X, Z, shop_mask
from obstacles import PUBLIC, ROOT, HEIGHT, WIDTH, FRAMES


def main():
    summary = json.loads((PUBLIC / "coupled/summary.json").read_text())
    walls, ids = shop_mask()
    _, openings = passages(summary["coupling"], walls, ids)
    # Code 255 is permanent wall, 0 free cell, 1..241 first open frame + 1.
    mask = np.where(walls, 255, 0).astype("u1")
    for lot, time in enumerate(summary["coupling"]["openings"]):
        if time is not None:
            mask[openings & (ids == lot)] = round(time * 4) + 1
    region = np.ix_((Z >= -34) & (Z <= 6), abs(X) <= 36)
    data = [mask[region].tobytes()]
    for source in [PUBLIC, PUBLIC / "coupled"]:
        with gzip.open(source / "bore.i16.gz") as stream:
            depth = np.frombuffer(stream.read(), "<i2").reshape(FRAMES + 1, HEIGHT, WIDTH)[1:]
        data.append(depth[(slice(None), *region)].tobytes())
    payload = b64encode(gzip.compress(b"".join(data), compresslevel=6, mtime=0)).decode()
    view = Path(__file__).with_name("passages.html").read_text()
    output = ROOT / "artifacts/strata-b/Confronto.html"
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(view.replace("__FIELDS__", payload))
    print(output)


if __name__ == "__main__":
    main()
