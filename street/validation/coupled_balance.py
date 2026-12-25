"""Verifica il bilancio di volume del caso accoppiato standard su ogni passo nativo."""

import argparse
import csv
import hashlib
import io
import json
import math
from pathlib import Path
import subprocess
import tempfile

from generate import FRAME_INTERVAL, ROOT, SOURCE, parse_parameters, read_coupling, solver_source


SCRATCH = ROOT / ".cache/b-coupled-balance"
SUBSTEPS = 25
DT = FRAME_INTERVAL / SUBSTEPS
STEPS = 6000
TOLERANCE = 1e-7

AUDIT_GLOBALS = r"""
namespace audit {
struct Sum {
 double value=0, correction=0;
 void add(double increment){
  const double adjusted=increment-correction;
  const double next=value+adjusted;
  correction=(next-value)-adjusted;
  value=next;
 }
};
struct Port {
 Sum in,out;
 int faces=0;
 void add(double into_room){
  in.add(max(0.,into_room)*dx);
  out.add(max(0.,-into_room)*dx);
  ++faces;
 }
};
constexpr int room_count=25;
struct Room {
 std::vector<int> cells;
 Port front,rear;
 int first_open=-1;
};
Room rooms[room_count];
int owner[N], first_face=N, last_face=-1;
Sum sea, walls, clamp;
FILE *domain_file=nullptr, *room_file=nullptr;

void require(bool condition,const char *message,int step,int id){
 if(condition)return;
 fprintf(stderr,"%s, passo %d, lotto %d\n",message,step,id);
 std::exit(8);
}

template<bool X>
void face(int i,int j,double fh,bool wall){
 if(wall){walls.add(abs(fh)*dx);return;}
 if(i<first_face||i>last_face)return;
 const int a=owner[i], b=owner[j];
 if(a==b)return;
 const int id=max(a,b);
 require(!X&&(a<0||b<0),"Faccia fluida non consentita sul perimetro",-1,id);
 if(a>=0)rooms[id].front.add(-fh);
 else rooms[id].rear.add(fh);
}
}
"""

AUDIT_DRIVER = r"""
namespace audit {
void init(){
 static_assert(room_count==failure::site_count);
 domain_file=fopen(".cache/native_domain.csv","w");
 room_file=fopen(".cache/native_rooms.csv","w");
 require(domain_file&&room_file,"Impossibile scrivere la diagnostica",0,-1);
 fprintf(domain_file,"step,volume,sea_in,wall_abs,clamp\n");
 fprintf(room_file,"step,id,volume,front_in,front_out,rear_in,rear_out,prior_open_step,prior_front_faces,prior_rear_faces\n");
 for(int k=0;k<N;++k){
  const int id=owner[k]=passage::owner(k);
  if(id<0)continue;
  require(id<room_count&&k>=W&&k<N-W,"Cella di stanza non valida",0,id);
  require(solid[k],"Cella di stanza inizialmente aperta",0,id);
  rooms[id].cells.push_back(k);
  first_face=min(first_face,k-W);
  last_face=max(last_face,k);
 }
}

void record(int step){
 Sum volume;
 for(const State& cell:q)volume.add(cell.h*dx*dx);
 fprintf(domain_file,"%d,%.17g,%.17g,%.17g,%.17g\n",
         step,volume.value,sea.value*dt,walls.value*dt,clamp.value);
 for(int id=0;id<room_count;++id){
  Room& room=rooms[id];
  Sum inside;
  for(const int k:room.cells)inside.add(q[k].h*dx*dx);
  const Port& f=room.front;
  const Port& r=room.rear;
  const bool was_open=room.first_open>=0;
  require(f.faces==(was_open?9:0)&&r.faces==(was_open?9:0),
          "Numero di facce di soglia attive inatteso",step,id);
  require(was_open||inside.value==0,"Acqua prima dell'apertura",step,id);
  fprintf(room_file,"%d,%d,%.17g,%.17g,%.17g,%.17g,%.17g,%d,%d,%d\n",
          step,id,inside.value,f.in.value,f.out.value,r.in.value,r.out.value,
          room.first_open,f.faces,r.faces);
 }
}

void begin(int step){
 sea={};
 walls={};
 clamp={};
 for(int id=0;id<room_count;++id){
  Room& room=rooms[id];
  room.front={};
  room.rear={};
  const bool allowed=failure::onset[id]>=0.&&failure::onset[id]<=step*dt+1e-12;
  require(!room.cells.empty(),"Impronta senza celle",step,id);
  const bool active=!solid[room.cells.front()];
  require(active==allowed,"Attivazione fuori dalla finestra consentita",step,id);
  for(const int k:room.cells)
   require(solid[k]!=active,"Attivazione parziale della stanza",step,id);
  if(active&&room.first_open<0)room.first_open=step;
 }
}

void close(){
 const int domain_status=fclose(domain_file), room_status=fclose(room_file);
 require(!domain_status&&!room_status,"Scrittura diagnostica fallita",-1,-1);
}
}
"""


def instrument(source):
    replacements = (
        ("template<bool X> inline void wall(", "template<bool X> inline double wall(", 2),
        ("bool solid[N];", "bool solid[N];\n#include <cstdlib>\n#include <vector>\n" + AUDIT_GLOBALS, 1),
        ("template<bool X> inline void flux(", "template<bool X> inline double flux(", 1),
        (
            "if(X){da.x-=dp;db.x-=dp;}else{da.y-=dp;db.y-=dp;}",
            "if(X){da.x-=dp;db.x-=dp;}else{da.y-=dp;db.y-=dp;}\n return fh;", 1,
        ),
        (
            "if(left)flux<X>(image,fluid,0,dummy,db);\n else flux<X>(fluid,image,0,da,dummy);",
            "if(left)return flux<X>(image,fluid,0,dummy,db);\n return flux<X>(fluid,image,0,da,dummy);", 1,
        ),
        (
            " if(!solid[i]&&!solid[j])flux<X>(v[i],v[j],bed[j]-bed[i],dq[i],dq[j]);\n"
            " else if(solid[i]!=solid[j])wall<X>(v[i],v[j],solid[i],dq[i],dq[j]);",
            """ if(!solid[i]&&!solid[j]){
  const double fh=flux<X>(v[i],v[j],bed[j]-bed[i],dq[i],dq[j]);
  audit::face<X>(i,j,fh,false);
 }else if(solid[i]!=solid[j]){
  const double fh=wall<X>(v[i],v[j],solid[i],dq[i],dq[j]);
  audit::face<X>(i,j,fh,true);
 }""", 1,
        ),
        ('#include "openings.hpp"', '#include "openings.hpp"\n' + AUDIT_DRIVER, 1),
        (" passage::init();", " passage::init();\n audit::init();", 1),
        (" for(int step=0;step<=6000;step++){", " for(int step=0;step<=6000;step++){\n  audit::record(step);", 1),
        ("  if(step==6000)break;", "  audit::begin(step);\n  if(step==6000)break;", 1),
        (
            "flux<true>({a.h,-a.x,a.y},a,0,dummy,dq[j]);",
            "audit::walls.add(abs(flux<true>({a.h,-a.x,a.y},a,0,dummy,dq[j]))*dx);", 1,
        ),
        (
            "flux<true>(a,{a.h,-a.x,a.y},0,dq[j],dummy);",
            "audit::walls.add(abs(flux<true>(a,{a.h,-a.x,a.y},0,dq[j],dummy))*dx);", 1,
        ),
        (
            "flux<false>({a.h,a.x,-a.y},a,0,dummy,dq[i]);",
            "audit::walls.add(abs(flux<false>({a.h,a.x,-a.y},a,0,dummy,dq[i]))*dx);", 1,
        ),
        (
            "flux<false>(a,ghost,0,dq[j],dummy);",
            "audit::sea.add(-flux<false>(a,ghost,0,dq[j],dummy)*dx);", 1,
        ),
        (
            "   if(a.h<eps)a={max(0.,a.h),0,0};",
            "   if(a.h<0)audit::clamp.add(-a.h*dx*dx);\n   if(a.h<eps)a={max(0.,a.h),0,0};", 1,
        ),
        (' FILE* events=fopen', ' audit::close();\n FILE* events=fopen', 1),
    )
    for old, new, count in replacements:
        if source.count(old) != count:
            raise ValueError(f"Strumentazione non univoca: {old}")
        source = source.replace(old, new)
    return source


def read_records(path):
    with path.open(newline="") as stream:
        rows = [{key: float(value) for key, value in row.items()} for row in csv.DictReader(stream)]
    if any(not math.isfinite(value) for row in rows for value in row.values()):
        raise ValueError(f"Diagnostica non finita: {path.name}")
    return rows


def budget(volumes, net):
    cumulative = []
    errors = []
    for value, increment in zip(volumes, net, strict=True):
        cumulative.append(increment)
        errors.append(value - volumes[0] - math.fsum(cumulative))
    return {
        "volumeInizialeM3": volumes[0],
        "volumeFinaleM3": volumes[-1],
        "volumeNettoEntranteM3": math.fsum(net),
        "residuoFinaleM3": errors[-1],
        "residuoCumulativoMassimoAssolutoM3": max(map(abs, errors)),
    }


def port(rows, prefix):
    inward = [row[prefix + "_in"] for row in rows]
    outward = [row[prefix + "_out"] for row in rows]
    net = [i - o for i, o in zip(inward, outward, strict=True)]
    peaks = (max(range(1, len(net)), key=net.__getitem__), min(range(1, len(net)), key=net.__getitem__))
    first_transfer = next((i for i in range(1, len(net)) if inward[i] or outward[i]), None)
    return {
        "ingressoM3": math.fsum(inward) * DT,
        "uscitaM3": math.fsum(outward) * DT,
        "primaPortataNonNullaS": round((first_transfer - 1) * DT, 2) if first_transfer is not None else None,
        "piccoEntranteM3S": max(0., net[peaks[0]]),
        "tempoPiccoEntranteS": round((peaks[0] - 1) * DT, 2) if net[peaks[0]] > 0 else None,
        "piccoUscenteM3S": max(0., -net[peaks[1]]),
        "tempoPiccoUscenteS": round((peaks[1] - 1) * DT, 2) if net[peaks[1]] < 0 else None,
    }, net


def summarize(raw, parameters):
    coupling = read_coupling(raw, parameters)
    domain = read_records(raw / "native_domain.csv")
    rooms = read_records(raw / "native_rooms.csv")
    ids = range(len(coupling["openings"]))
    if [row["step"] for row in domain] != list(range(STEPS + 1)):
        raise ValueError("Sequenza dei passi globali incompleta")
    if [(row["step"], row["id"]) for row in rooms] != [(step, id) for step in range(STEPS + 1) for id in ids]:
        raise ValueError("Sequenza dei passi per stanza incompleta")
    global_balance = budget([row["volume"] for row in domain], [row["sea_in"] for row in domain])
    global_balance["volumeAssolutoAlleParetiM3"] = math.fsum(row["wall_abs"] for row in domain)
    global_balance["volumeCorrezioneAltezzeNegativeM3"] = math.fsum(row["clamp"] for row in domain)
    shops = []
    all_volumes = []
    for id, (onset, opening) in enumerate(zip(coupling["onsets"], coupling["openings"], strict=True)):
        series = rooms[id::len(ids)]
        opening_step = round(opening / DT) if opening is not None else STEPS
        for step, row in enumerate(series):
            active = step > opening_step
            if (
                row["prior_open_step"] != (opening_step if active else -1)
                or row["prior_front_faces"] != (9 if active else 0)
                or row["prior_rear_faces"] != (9 if active else 0)
                or (not active and any(row[k] for k in ("volume", "front_in", "front_out", "rear_in", "rear_out")))
            ):
                raise ValueError(f"Stato incoerente con il primo passo consentito: lotto {id}, passo {step}")
        volumes = [row["volume"] for row in series]
        all_volumes.append(volumes)
        if opening is None:
            continue
        front, front_net = port(series, "front")
        rear, rear_net = port(series, "rear")
        peak = max(range(len(volumes)), key=volumes.__getitem__)
        shops.append({
            "lottoId": id,
            "cedimentoS": onset,
            "aperturaS": opening,
            "facciata": front,
            "retro": rear,
            "piccoVolumeM3": volumes[peak],
            "tempoPiccoVolumeS": round(peak * DT, 2),
            "bilancio": budget(volumes, [(a + b) * DT for a, b in zip(front_net, rear_net, strict=True)]),
        })
    totals = [math.fsum(step) for step in zip(*all_volumes, strict=True)]
    peak_total = max(range(len(totals)), key=totals.__getitem__)
    if not shops:
        raise ValueError("Nessuna apertura misurata nel caso standard")
    interior_residual = max(shop["bilancio"]["residuoCumulativoMassimoAssolutoM3"] for shop in shops)
    if max(global_balance["residuoCumulativoMassimoAssolutoM3"],
           global_balance["volumeAssolutoAlleParetiM3"], interior_residual) > TOLERANCE:
        raise ValueError("Residuo di volume oltre la tolleranza di 10⁻⁷ m³")
    return {
        "parametri": parameters,
        "passoS": DT,
        "passi": STEPS,
        "aperture": len(shops),
        "controlliSu25Lotti": {"asciuttiESenzaPortataFinoAllApertura": True, "facceAttivePerSoglia": 9},
        "bilancioGlobale": global_balance,
        "interno": {
            "piccoVolumeComplessoM3": totals[peak_total],
            "tempoPiccoVolumeComplessoS": round(peak_total * DT, 2),
            "volumeFinaleComplessoM3": totals[-1],
            "residuoCumulativoMassimoPerLottoM3": interior_residual,
        },
        "lottiAperti": shops,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, help="Destinazione del rapporto JSON")
    args = parser.parse_args()
    parameters = parse_parameters(io.StringIO("{}"))
    SCRATCH.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="verifica-", dir=SCRATCH) as directory:
        workdir = Path(directory)
        raw = workdir / ".cache"
        raw.mkdir()
        (workdir / "bore.cpp").write_text(instrument(solver_source(SOURCE.read_text(), parameters, SUBSTEPS)))
        subprocess.run(
            ["c++", "-std=c++17", "-O3", "-ffp-contract=off", "-I", str(SOURCE.parent / "validation"),
             "bore.cpp", "-o", "solver"], cwd=workdir, check=True,
        )
        with (workdir / "solver.log").open("w") as log:
            subprocess.run(["./solver"], cwd=workdir, stdout=log, check=True)
        result = summarize(raw, parameters)
        result["sha256CampioniDecompressi"] = {}
        for field in ("bore", "flow"):
            with (raw / f"{field}.bin").open("rb") as stream:
                result["sha256CampioniDecompressi"][field] = hashlib.file_digest(stream, "sha256").hexdigest()
    report = json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False)
    if args.output:
        args.output.write_text(report + "\n")
    else:
        print(report)


if __name__ == "__main__":
    main()
