"""Genera un caso idraulico sintetico con parametri JSON letti da stdin."""

import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from typing import TextIO

import numpy as np


ROOT = Path(__file__).resolve().parents[2]
SCRATCH = ROOT / ".cache/b-generate"
SOURCE = ROOT / "street/bore.cpp"
PARAMETERS = {
    "amplitude": (2.4, 0.5, 7.0),
    "duration": (5.3, 3.0, 8.0),
    "drawdown": (1.0, 0.0, 2.0),
    "direction": (0.0, -25.0, 25.0),
    "resistance": (1.0, 0.75, 1.25),
}
GRID = {"width": 513, "height": 457, "spacingMeters": 0.5, "minX": -128, "minZ": -108}
FLOW_GRID = {"width": 257, "height": 139, "spacingMeters": 1, "minX": -128, "minZ": -18}
FRAME_INTERVAL = 0.25
DURATION = 60
FRAME_COUNT = 241
REACH_THRESHOLD_MM = 50
CFL_LIMIT = 0.85
CFL_RETRY_STATUS = 4
SUBSTEPS_PER_FRAME = (25, 50, 100, 200, 400)


def unique_object(pairs):
    values = {}
    for name, value in pairs:
        if name in values:
            raise ValueError(f"Parametro duplicato: {name}")
        values[name] = value
    return values


def invalid_constant(value):
    raise ValueError(f"Valore non finito: {value}")


def parse_parameters(stream: TextIO) -> dict[str, float]:
    values = json.load(stream, object_pairs_hook=unique_object, parse_constant=invalid_constant)
    if not isinstance(values, dict):
        raise ValueError("I parametri devono essere un oggetto JSON")
    unknown = values.keys() - PARAMETERS.keys()
    if unknown:
        raise ValueError(f"Parametri sconosciuti: {', '.join(sorted(unknown))}")
    parameters = {}
    for name, (default, minimum, maximum) in PARAMETERS.items():
        value = values.get(name, default)
        if type(value) not in (float, int) or not minimum <= value <= maximum:
            raise ValueError(f"{name} deve essere un numero finito tra {minimum:g} e {maximum:g}")
        parameters[name] = float(value)
    if parameters["resistance"] not in (0.75, 1.0, 1.25):
        raise ValueError("resistance deve essere 0.75, 1 o 1.25")
    return parameters


def solver_source(source, parameters, substeps):
    diagnostics_stride = 8 * substeps
    problems = {
        'fwrite(data,sizeof(data),1,out);': (
            'if(fwrite(data,sizeof(data),1,out)!=1){fprintf(stderr,"Scrittura profondità fallita\\n");return 2;}'
        ),
        'fwrite(data,sizeof(int16_t),p,velocity);': (
            'if(fwrite(data,sizeof(int16_t),p,velocity)!=size_t(p)){fprintf(stderr,"Scrittura flusso fallita\\n");return 2;}'
        ),
        'if(!isfinite(speed)||abs(speed)>32767)return 3;': (
            'if(!isfinite(speed)||abs(speed)>32767){fprintf(stderr,"Velocità fuori formato a t=%g s\\n",step*dt);return 3;}'
        ),
    }
    for original, replacement in problems.items():
        expected = 2 if original == 'fwrite(data,sizeof(data),1,out);' else 1
        if source.count(original) != expected:
            raise ValueError(f"Istruzione di scrittura inattesa in bore.cpp: {original}")
        source = source.replace(original, replacement)

    replacements = (
        ('int main(){', (
            '#include "response.hpp"\n#include "openings.hpp"\n'
            'int main(){\n int opened[failure::site_count]={};'
        )),
        (' for(int step=0;', ' passage::init();\n for(int step=0;'),
        ('2*(land-8)', '2*(land-18)'),
        # First archive the intact hydraulic state and integrate the interval
        # just completed for *all* shops. Change only the next flux evaluation.
        ('   if(step%200==0){', (
            f'   const int frame=step/{substeps};\n'
            f'   failure::advance(frame,{float(parameters.get("resistance", 1.)).hex()});\n'
            '   for(int id=0;id<failure::site_count;id++){\n'
            '    if(failure::onset[id]<0.||opened[id])continue;\n'
            '    passage::open(id);\n'
            '    opened[id]=frame;\n'
            '   }\n'
            f'   if(step%{diagnostics_stride}==0){{'
        )),
        ('else if(a.h<4.)', 'else if(a.h<4. || passage::debris(k))'),
        ('double m=.024;', 'const double m=passage::manning(k);'),
        ('dx=.5,dt=.01,g=9.81,eps=1e-5;', (
            f'dx=.5,dt=.25/{substeps},g=9.81,eps=1e-5;\n'
            f'constexpr double amplitude={parameters["amplitude"].hex()}, '
            f'duration={parameters["duration"].hex()}, drawdown={parameters["drawdown"].hex()};\n'
            f'constexpr double direction={parameters["direction"].hex()};\n'
            f'constexpr double cfl_limit={CFL_LIMIT.hex()};'
        )),
        ('static int16_t data[N];', (
            'static int16_t data[N];\n'
            ' double max_cfl_2d=0.,max_initial_boundary_deviation=0.;\n'
            ' const double slowness=.011+sin(direction*acos(-1.)/180.)/8.65;'
        )),
        ('data[i]=round(bed[i]*1000.);', (
            'const double mm=round(bed[i]*1000.);\n'
            '  if(!isfinite(mm)||mm< -32768||mm>32767){fprintf(stderr,"Quota fuori formato\\n");return 3;}\n'
            '  data[i]=int16_t(mm);'
        )),
        ('step<=6000', f'step<={240 * substeps}'),
        ('step==6000', f'step=={240 * substeps}'),
        ('step%25==0', f'step%{substeps}==0'),
        ('step/100', f'step/{4 * substeps}'),
        ('  for(int k=0;k<N;k++){\n   State s=q[k];', (
            '  double max_x=0.,max_z=0.;\n'
            '  for(int k=0;k<N;k++){\n   State s=q[k];'
        )),
        ('State{s.h,0,0};dq[k]={};', (
            'State{s.h,0,0};dq[k]={};\n'
            '   const double c=sqrt(g*s.h);\n'
            '   max_x=max(max_x,abs(v[k].x)+c);\n'
            '   max_z=max(max_z,abs(v[k].y)+c);'
        )),
        ('step*dt-.011*x', 'step*dt-slowness*x'),
        ('-1.0*exp(-pow((t-6)/3.6,2.))+2.4*exp(-pow((t-16.)/5.3,2.))', (
            '-drawdown*exp(-pow((t-6)/3.6,2.))+amplitude*exp(-pow((t-16.)/duration,2.))'
        )),
        ('   double c0=sqrt((-2.3-bed[j])*g)', (
            '   if(!isfinite(z)||z<bed[j]||-2.3<bed[j]){fprintf(stderr,"Condizione al mare non fisica\\n");return 3;}\n'
            '   if(step==0)max_initial_boundary_deviation=max(max_initial_boundary_deviation,abs(z+2.3));\n'
            '   double c0=sqrt((-2.3-bed[j])*g)'
        )),
        ('   flux<false>(a,{(plus-minus)*(plus-minus)/(16*g),0,.5*(plus+minus)},0,dq[j],dummy);', (
            '   const State ghost{(plus-minus)*(plus-minus)/(16*g),0,.5*(plus+minus)};\n'
            '   if(!isfinite(ghost.h)||!isfinite(ghost.y)){fprintf(stderr,"Condizione al mare non finita\\n");return 3;}\n'
            '   const double c=sqrt(g*ghost.h);\n'
            '   max_x=max(max_x,c);\n'
            '   max_z=max(max_z,abs(ghost.y)+c);\n'
            '   flux<false>(a,ghost,0,dq[j],dummy);'
        )),
        ('  for(int k=0;k<N;k++){\n   State &a=q[k];', (
            '  const double cfl=dt/dx*(max_x+max_z);\n'
            '  if(!isfinite(cfl)){fprintf(stderr,"CFL non finito\\n");return 3;}\n'
            '  if(cfl>cfl_limit){fprintf(stderr,"CFL %.17g a t=%g s\\n",cfl,step*dt);return 4;}\n'
            '  max_cfl_2d=max(max_cfl_2d,cfl);\n'
            '  for(int k=0;k<N;k++){\n   State &a=q[k];'
        )),
        ('   if(!(a.h>=-1e-8&&a.h<25.)){fprintf(stderr,"unstable at %d\\n",step);return 1;}', (
            '   if(!(a.h>=-1e-8&&isfinite(a.h)&&isfinite(a.x)&&isfinite(a.y))){\n'
            '    fprintf(stderr,"Instabilità a t=%g s, x=%g m, z=%g m, h=%g m, q=(%g,%g), CFL=%g\\n",'
            'step*dt,dx*(k%W)-128,dx*(k/W)-land,a.h,a.x,a.y,cfl);return 1;\n'
            '   }\n'
            '   if(a.h*1000.>=32767.5){fprintf(stderr,"Profondità fuori formato a t=%g s, x=%g m, z=%g m, h=%g m\\n",'
            'step*dt,dx*(k%W)-128,dx*(k/W)-land,a.h);return 3;}'
        )),
        (' fclose(velocity);fclose(out);', (
            ' FILE* events=fopen(".cache/events.csv","w");\n'
            ' if(!events)return 2;\n'
            ' for(int id=0;id<failure::site_count;id++)\n'
            '  if(fprintf(events,"%d,%.17g,%d\\n",id,failure::onset[id],opened[id])<0)return 2;\n'
            ' if(fclose(events))return 2;\n'
            ' const int flow_close=fclose(velocity),depth_close=fclose(out);\n'
            ' if(flow_close||depth_close){fprintf(stderr,"Chiusura dei binari fallita\\n");return 2;}\n'
            ' printf("max_cfl_2d=%.17g\\nmax_initial_boundary_deviation=%.17g\\n",'
            'max_cfl_2d,max_initial_boundary_deviation);'
        )),
    )
    for original, replacement in replacements:
        if source.count(original) != 1:
            raise ValueError(f"Sostituzione non univoca in bore.cpp: {original}")
        source = source.replace(original, replacement)
    return source


def simulate(workdir, source, parameters):
    raw = workdir / ".cache"
    raw.mkdir()
    variant = workdir / "bore.cpp"
    for substeps in SUBSTEPS_PER_FRAME:
        variant.write_text(solver_source(source, parameters, substeps))
        subprocess.run(
            ["c++", "-std=c++17", "-O3", "-ffp-contract=off", "-I", str(SOURCE.parent / "validation"),
             "bore.cpp", "-o", "solver"],
            cwd=workdir, check=True,
        )
        run = subprocess.run(["./solver"], cwd=workdir, capture_output=True, text=True)
        if run.returncode == CFL_RETRY_STATUS:
            continue
        if run.returncode:
            raise ValueError(f"Solutore interrotto ({run.returncode}): {run.stderr.strip()}")
        lines = run.stdout.splitlines()[-2:]
        diagnostics = dict(line.split("=", 1) for line in lines if "=" in line)
        if diagnostics.keys() != {"max_cfl_2d", "max_initial_boundary_deviation"}:
            raise ValueError("Diagnostica del solutore incompleta")
        cfl = float(diagnostics["max_cfl_2d"])
        boundary_deviation = float(diagnostics["max_initial_boundary_deviation"])
        if not math.isfinite(cfl) or not 0 < cfl <= CFL_LIMIT:
            raise ValueError(f"CFL fuori limite: {cfl}")
        if not math.isfinite(boundary_deviation) or boundary_deviation < 0:
            raise ValueError(f"Scarto iniziale al bordo non valido: {boundary_deviation}")
        return raw, FRAME_INTERVAL / substeps, cfl, boundary_deviation
    raise ValueError(f"CFL sopra {CFL_LIMIT:g} anche a dt={FRAME_INTERVAL / SUBSTEPS_PER_FRAME[-1]:g} s")


def read_coupling(raw, parameters):
    rows = (raw / "events.csv").read_text().splitlines()
    if len(rows) != 25:
        raise ValueError("Numero di lotti inatteso")
    onsets, openings = [], []
    for index, row in enumerate(rows):
        shop, onset, frame = row.split(",")
        onset, frame = float(onset), int(frame)
        opening = frame * FRAME_INTERVAL
        if int(shop) != index or not (
            (onset == -1 and frame == 0)
            or (0 < onset <= opening <= DURATION and opening - FRAME_INTERVAL < onset)
        ):
            raise ValueError(f"Sequenza di apertura non valida al lotto {index + 1}")
        onsets.append(onset if frame else None)
        openings.append(opening if frame else None)
    return {
        "resistance": parameters.get("resistance", 1.),
        "onsets": onsets,
        "openings": openings,
        "openingWidthMeters": 4.5,
        "rubbleManning": 0.10,
    }


def measure(raw):
    path = raw / "bore.bin"
    shape = (FRAME_COUNT + 1, GRID["height"], GRID["width"])
    flow_bytes = 4 * FRAME_COUNT * FLOW_GRID["height"] * FLOW_GRID["width"]
    if path.stat().st_size != 2 * math.prod(shape) or (raw / "flow.bin").stat().st_size != flow_bytes:
        raise ValueError("Numero di campioni inatteso nei binari del solutore")
    fields = np.memmap(path, dtype="<i2", mode="r", shape=shape)
    depths = fields[1:]
    if int(depths.min()) < 0:
        raise ValueError("Profondità fuori intervallo")
    peak = depths.max(axis=0)
    initial_wet = depths[0] > 0
    wet = peak >= REACH_THRESHOLD_MM
    if not (initial_wet.any(axis=0) & wet.any(axis=0)).all():
        raise ValueError("Manca un riferimento di battigia per almeno un transetto")
    reach = GRID["spacingMeters"] * np.maximum(0, initial_wet.argmax(axis=0) - wet.argmax(axis=0))
    road_row = round(-GRID["minZ"] / GRID["spacingMeters"])
    road_col = round(-GRID["minX"] / GRID["spacingMeters"])
    road = depths[:, road_row, road_col]
    road_arrival = np.flatnonzero(road >= REACH_THRESHOLD_MM)
    land_arrival = np.flatnonzero((depths[:, 0, :] >= REACH_THRESHOLD_MM).any(axis=1))
    road_peak = int(road.max())
    return {
        "thresholdMeters": REACH_THRESHOLD_MM / 1000,
        "peakDepthMeters": int(peak.max()) / 1000,
        "roadPeakDepthMeters": road_peak / 1000,
        "roadPeakTimeSeconds": int(road.argmax()) * FRAME_INTERVAL if road_peak else None,
        "roadArrivalSeconds": int(road_arrival[0]) * FRAME_INTERVAL if road_arrival.size else None,
        "medianInlandReachMeters": float(np.median(reach)),
        "maximumInlandReachMeters": float(reach.max()),
        "landBoundaryReached": bool(land_arrival.size),
        "landBoundaryTransectCount": int(np.count_nonzero(wet[0])),
        "landBoundaryArrivalSeconds": int(land_arrival[0]) * FRAME_INTERVAL if land_arrival.size else None,
    }


def check_output(output):
    if output.is_symlink() or output.exists() and (not output.is_dir() or any(output.iterdir())):
        raise ValueError(f"La cartella di destinazione deve essere assente o vuota: {output}")


def publish(output, raw, summary):
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".strata-", dir=output.parent) as staging:
        stage = Path(staging) / "case"
        stage.mkdir()
        hashes = {}
        for field in ("bore", "flow"):
            archive = stage / f"{field}.i16.gz"
            with archive.open("wb") as stream:
                subprocess.run(["gzip", "-n", "-6", "-c", str(raw / f"{field}.bin")], stdout=stream, check=True)
            with archive.open("rb") as stream:
                hashes[archive.name] = hashlib.file_digest(stream, "sha256").hexdigest()
        summary["sha256"] = hashes
        report = json.dumps(summary, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
        (stage / "summary.json").write_text(report)
        check_output(output)
        os.rename(stage, output)
    return report


def generate(output, parameters):
    check_output(output)
    if sys.byteorder != "little":
        raise ValueError("Il formato C++ richiede un sistema little-endian")
    SCRATCH.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="scenario-", dir=SCRATCH) as directory:
        source = SOURCE.read_text()
        raw, dt, cfl, boundary_deviation = simulate(Path(directory), source, parameters)
        metrics = measure(raw)
        coupling = read_coupling(raw, parameters)
        limits = [
            "Terreno, edifici e onda al bordo sono sintetici. Il risultato ha finalità didattiche.",
            "Dopo il cedimento, i varchi idraulici si aprono al primo campione da 0,25 s utile. I fianchi restano solidi e le macerie sono rappresentate da attrito fisso.",
            "L’estensione è misurata dalla battigia iniziale a una soglia di 5 cm sui fotogrammi salvati.",
            "La profondità massima sull’intero dominio include il mare già presente allo stato iniziale.",
            "Il secondo impulso resta fissato a 0,72 m. L’angolo modifica il ritardo di fase lungo costa.",
            "La condizione imposta al bordo marino a t=0 può differire dal livello iniziale uniforme. Lo scarto massimo lungo il bordo è riportato in initialBoundaryDeviationMeters.",
        ]
        if metrics["landBoundaryReached"]:
            limits.append("Il fronte raggiunge il bordo terrestre riflettente. L’estensione è limitata dal dominio.")
        summary = {
            "parameters": parameters,
            "grid": GRID,
            "flowGrid": FLOW_GRID,
            "durationSeconds": DURATION,
            "frameIntervalSeconds": FRAME_INTERVAL,
            "frameCount": FRAME_COUNT,
            "timeStepSeconds": dt,
            "maximumCfl2D": cfl,
            "cflLimit": CFL_LIMIT,
            "initialBoundaryDeviationMeters": boundary_deviation,
            "metrics": metrics,
            "coupling": coupling,
            "limits": limits,
        }
        return publish(output, raw, summary)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", metavar="CARTELLA_OUTPUT", type=Path)
    args = parser.parse_args()
    try:
        parameters = parse_parameters(sys.stdin)
        report = generate(args.output.absolute(), parameters)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        print(f"generate.py: {exc}", file=sys.stderr)
        return 1
    sys.stdout.write(report)
    return 0


if __name__ == "__main__":
    sys.exit(main())
