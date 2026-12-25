"""Local GeoClaw CLI. A JSON object on stdin, four verified replay files on success."""
from __future__ import annotations

import argparse
from contextlib import redirect_stdout
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

import numpy as np

from experiment import ROOT, SCIENCE, SOURCES, initialize_surface, model, relief
from export_regional import export_regional
from prepare import digest
from source import make_source

FILES = {"eta": "eta.i16.gz", "topography": "elevation.i16.gz", "probes": "probes.json"}
NAME = "manifest.json"


def parse_request(raw):
    def unique(pairs):
        obj = {}
        for key, value in pairs:
            if key in obj:
                raise ValueError("Parametro duplicato nella richiesta")
            obj[key] = value
        return obj
    if not 0 < len(raw) <= 4096:
        raise ValueError("Richiesta vuota o superiore a 4096 byte")
    return json.loads(raw, object_pairs_hook=unique)


def validate_prefix(prefix):
    prefix = prefix.removesuffix("/")
    if len(prefix) > 256 or not re.fullmatch(r"(/[a-zA-Z0-9_-]+)+", prefix):
        raise ValueError("Serve un percorso URL locale assoluto senza parametri")
    return prefix


def fingerprint(source):
    h = hashlib.sha256(json.dumps(source, sort_keys=True, allow_nan=False).encode())
    here = Path(__file__).resolve().parent
    for path in (model.EXECUTABLE, SCIENCE / "h77_model.py", SCIENCE / "h77_export.py",
                 here / "regional.py", here / "source.py", here / "export_regional.py", here / "experiment.py"):
        h.update(digest(path).encode())
    h.update(SOURCES["subsets"]["etopo60.nc"]["sha256"].encode())
    return h.hexdigest()


def cached(out, prefix, key):
    # The manifest is the commit marker. Treat an incomplete/corrupt destination
    # as an error, never mix two runs or replace another job's files.
    if not (out / NAME).exists():
        if any((out / f).exists() for f in FILES.values()):
            raise ValueError("Destinazione con file parziali, usare una cartella libera")
        return False
    previous = json.loads((out / NAME).read_text())
    if previous.get("simulationSha256") != key:
        raise ValueError("La destinazione contiene già un altro scenario o un'altra versione")
    for kind, name in FILES.items():
        item = previous[kind]
        if item["url"] != f"{prefix}/{name}" or item["sha256"] != digest(out / name):
            raise ValueError("Cache dello scenario incoerente")
    return True


def simulate(request, out, prefix, threads=6):
    start = time.monotonic()
    prefix = validate_prefix(prefix)
    fault, source = make_source(request)
    if not 1 <= threads <= 12:
        raise ValueError("Numero di thread fuori intervallo")
    if not model.EXECUTABLE.is_file():
        raise ValueError("GeoClaw locale mancante. Eseguire science/prepare.py")
    grid = relief(60)
    key = fingerprint(source)
    out = Path(out).resolve()
    warm = cached(out, prefix, key)
    if not warm:
        scratch = ROOT / ".cache"
        scratch.mkdir(exist_ok=True)
        if shutil.disk_usage(scratch).free < 2 * (1 << 30):
            raise OSError("Servono almeno 2 GiB liberi per i fotogrammi temporanei")
        with TemporaryDirectory(dir=scratch, prefix="c-regional-") as tmp:
            work = Path(tmp)

            def displacement(xx, yy):
                # model.write_displacement supplies a mesh of grid edges.
                with np.errstate(divide="ignore", invalid="ignore"):
                    dz = fault.okada(xx[0, :], yy[:, 0], set_dtopo=False).dZ[0]
                if not np.isfinite(dz).all():
                    raise ValueError("Deformazione Okada non finita per questa geometria")
                return dz

            model.prepare(work, grid, model.DURATION, initial_eta=displacement)
            initialize_surface(work)
            model.run(work, threads)
            out.mkdir(parents=True, exist_ok=True)
            with TemporaryDirectory(dir=out, prefix=".writing-") as staged:
                target = Path(staged)
                manifest = export_regional(work, target, prefix, source, grid)
                manifest["simulationSha256"] = key
                manifest["run_id"] = "regional-" + key[:16]
                manifest["model"].update({
                    "version": "5.14.0", "computeBounds": [111, -16, 125, -5],
                    "numCells": [840, 660], "qinitType": 4,
                    "gravityMPerS2": model.GRAVITY, "earthRadiusM": model.EARTH_RADIUS,
                    "manning": model.MANNING, "manningDepthLimitM": model.FRICTION_DEPTH,
                    "seaLevelM": 0, "coriolis": False, "license": "BSD-3-Clause",
                    "reference": "https://www.clawpack.org/geoclaw.html",
                })
                manifest["topography"]["inputSha256"] = SOURCES["subsets"]["etopo60.nc"]["sha256"]
                manifest["topography"]["license"] = SOURCES["license"]
                (target / NAME).write_text(json.dumps(manifest, ensure_ascii=False, allow_nan=False, indent=2) + "\n")
                if not cached(target, prefix, key):
                    raise ValueError("Esportazione incompleta")
                # Atomic creation, no clobber. The server may read only after exit 0.
                for name in [*FILES.values(), NAME]:
                    os.link(target / name, out / name)
    return {"ok": True, "cached": warm, "manifest": f"{prefix}/{NAME}", "simulationSha256": key,
            "elapsedS": round(time.monotonic() - start, 3), "magnitude": source["fault"]["momentMagnitude"],
            "slipM": source["fault"]["slipM"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--url-prefix", required=True)
    parser.add_argument("--threads", type=int, default=6)
    args = parser.parse_args()

    def cancel(_signal, _frame):
        # Interrupt subprocess.run so that the solver is reaped and its scratch
        # directory cleaned even when the calling server cancels the job.
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, cancel)
    try:
        with redirect_stdout(sys.stderr):
            result = simulate(parse_request(sys.stdin.buffer.read(4097)), args.out, args.url_prefix, args.threads)
    except KeyboardInterrupt:
        return 130
    except (ValueError, KeyError, OSError, OverflowError, RuntimeError, ArithmeticError, subprocess.SubprocessError) as exc:
        print(str(exc), file=sys.stderr)
        return 1
    print(json.dumps(result, allow_nan=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
