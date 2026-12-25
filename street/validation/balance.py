"""Misura bilancio di volume, flussi alle pareti e CFL nella replica nativa."""

import csv
import gzip
import hashlib
import json
import math
from pathlib import Path
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "street/bore.cpp"
PUBLIC = ROOT / "public/street"
SCRATCH = ROOT / ".cache/b-balance"
COMPILER = ("c++", "-std=c++17", "-O3", "-ffp-contract=off")
DT = 0.01
DX = 0.5


AUDIT = """
enum class Boundary { interior, solid, outer, open };

struct Sum {
 double total=0, correction=0;
 void add(double value){
  const double adjusted=value-correction;
  const double next=total+adjusted;
  correction=(next-total)-adjusted;
  total=next;
 }
};

struct FluxAudit {
 Sum inward, outward;
 double max_abs=0;
 void add(double normal_flux){
  inward.add(max(0.,-normal_flux));
  outward.add(max(0.,normal_flux));
  max_abs=max(max_abs,abs(normal_flux));
 }
};

FluxAudit open_edge, solid_walls, outer_walls;
double max_face_speed=0;
"""


def instrument(source):
    replacements = (
        (
            "bool solid[N];",
            "bool solid[N];\n" + AUDIT,
        ),
        (
            "template<bool X> inline void flux(",
            "template<bool X,Boundary side=Boundary::interior,int normal=1> inline void flux(",
        ),
        (
            " // Local pressure correction",
            """ max_face_speed=max(max_face_speed,s);
 if constexpr(side==Boundary::open)open_edge.add(normal*fh);
 if constexpr(side==Boundary::solid)solid_walls.add(normal*fh);
 if constexpr(side==Boundary::outer)outer_walls.add(normal*fh);
 // Local pressure correction""",
        ),
        (
            "flux<X>(image,fluid,0,dummy,db)",
            "flux<X,Boundary::solid,-1>(image,fluid,0,dummy,db)",
        ),
        (
            "flux<X>(fluid,image,0,da,dummy)",
            "flux<X,Boundary::solid>(fluid,image,0,da,dummy)",
        ),
        (
            "flux<true>({a.h,-a.x,a.y},a,0,dummy,dq[j])",
            "flux<true,Boundary::outer,-1>({a.h,-a.x,a.y},a,0,dummy,dq[j])",
        ),
        (
            "flux<true>(a,{a.h,-a.x,a.y},0,dq[j],dummy)",
            "flux<true,Boundary::outer>(a,{a.h,-a.x,a.y},0,dq[j],dummy)",
        ),
        (
            "flux<false>({a.h,a.x,-a.y},a,0,dummy,dq[i])",
            "flux<false,Boundary::outer,-1>({a.h,a.x,-a.y},a,0,dummy,dq[i])",
        ),
        (
            "flux<false>(a,{(plus-minus)",
            "flux<false,Boundary::open>(a,{(plus-minus)",
        ),
        (
            " if(!out||!velocity)return 2;",
            """ FILE *audit=fopen(".cache/balance.csv","w");
 if(!out||!velocity||!audit)return 2;
 fprintf(audit,"step,volume,solid_volume,open_in,open_out,solid_abs,outer_abs,"
               "solid_peak,outer_peak,clamp,cfl_cell,cfl_face,cfl_index\\n");
 Sum initial_volume,initial_solid;""",
        ),
        (
            "  data[i]=round(bed[i]*1000.);",
            """  initial_volume.add(q[i].h*dx*dx);
  if(solid[i])initial_solid.add(q[i].h*dx*dx);
  data[i]=round(bed[i]*1000.);""",
        ),
        (
            " fwrite(data,sizeof(data),1,out);\n for(int step",
            """ fprintf(audit,"0,%.17g,%.17g,0,0,0,0,0,0,0,0,0,-1\\n",
         initial_volume.total,initial_solid.total);
 fwrite(data,sizeof(data),1,out);
 for(int step""",
        ),
        (
            "  if(step==6000)break;",
            """  if(step==6000)break;
  open_edge={};
  solid_walls={};
  outer_walls={};
  max_face_speed=0;
  double max_cell_cfl=0;
  int cfl_index=-1;""",
        ),
        (
            "dq[k]={};",
            """dq[k]={};
   if(!solid[k]){
    const double cfl=(dt/dx)*(abs(v[k].x)+abs(v[k].y)+2*sqrt(g*v[k].h));
    if(cfl>max_cell_cfl){
     max_cell_cfl=cfl;
     cfl_index=k;
    }
   }""",
        ),
        (
            "  for(int k=0;k<N;k++){\n   State &a=q[k];",
            """  Sum volume,solid_volume,clamp;
  for(int k=0;k<N;k++){
   State &a=q[k];""",
        ),
        (
            "   if(a.h<eps)a={max(0.,a.h),0,0};",
            """   clamp.add(max(0.,-a.h)*dx*dx);
   if(a.h<eps)a={max(0.,a.h),0,0};""",
        ),
        (
            "  }\n }\n fclose(velocity);",
            """   volume.add(a.h*dx*dx);
   if(solid[k])solid_volume.add(a.h*dx*dx);
  }
  fprintf(audit,"%d,%.17g,%.17g,%.17g,%.17g,%.17g,%.17g,%.17g,%.17g,%.17g,"
                "%.17g,%.17g,%d\\n",step+1,volume.total,solid_volume.total,
          open_edge.inward.total*dx*dt,open_edge.outward.total*dx*dt,
          (solid_walls.inward.total+solid_walls.outward.total)*dx*dt,
          (outer_walls.inward.total+outer_walls.outward.total)*dx*dt,
          solid_walls.max_abs,outer_walls.max_abs,clamp.total,
          max_cell_cfl,max_face_speed*(dt/dx),cfl_index);
 }
 fclose(audit);
 fclose(velocity);""",
        ),
    )
    for original, replacement in replacements:
        if source.count(original) != 1:
            raise ValueError(f"Strumentazione non univoca nel sorgente: {original}")
        source = source.replace(original, replacement)
    return source


def verify_published(output):
    for field in ("bore", "flow"):
        with (output / f"{field}.bin").open("rb") as generated:
            generated_hash = hashlib.file_digest(generated, "sha256").digest()
        with gzip.open(PUBLIC / f"{field}.i16.gz", "rb") as published:
            published_hash = hashlib.file_digest(published, "sha256").digest()
        if generated_hash != published_hash:
            raise ValueError(f"Replica strumentata diversa dall'archivio pubblicato: {field}")


def summarize(path):
    with path.open(newline="") as stream:
        rows = [{field: float(value) for field, value in row.items()} for row in csv.DictReader(stream)]
    if [row["step"] for row in rows] != list(range(6001)):
        raise ValueError("Mancano passi temporali nella misura")
    if not all(math.isfinite(value) for row in rows for value in row.values()):
        raise ValueError("La misura contiene un valore non finito")

    def total(field):
        return math.fsum(row[field] for row in rows)

    def maximum(field):
        return max(row[field] for row in rows)

    initial = rows[0]["volume"]
    final = rows[-1]["volume"]
    incoming, outgoing = total("open_in"), total("open_out")
    delta, net = final - initial, incoming - outgoing
    cumulative = []
    residuals = []
    for row in rows:
        cumulative.append(row["open_in"] - row["open_out"])
        residuals.append(row["volume"] - initial - math.fsum(cumulative))
    step_residual = max(
        abs(after["volume"] - before["volume"] - after["open_in"] + after["open_out"])
        for before, after in zip(rows, rows[1:])
    )
    cell = max(rows, key=lambda row: row["cfl_cell"])
    z, x = divmod(int(cell["cfl_index"]), 513)
    return {
        "replicaIdenticaAiDatiPubblicatiDecompressi": True,
        "volumeInizialeM3": initial,
        "volumeFinaleM3": final,
        "deltaVolumeM3": delta,
        "bordoApertoIngressoM3": incoming,
        "bordoApertoUscitaM3": outgoing,
        "bordoApertoNettoEntranteM3": net,
        "residuoFinaleM3": delta - net,
        "residuoCumulativoMassimoAssolutoM3": max(map(abs, residuals)),
        "residuoPerPassoMassimoAssolutoM3": step_residual,
        "volumeDaCorrezioneAltezzeNegativeM3": total("clamp"),
        "paretiImpronteVolumeAssolutoM3": total("solid_abs"),
        "paretiEsterneVolumeAssolutoM3": total("outer_abs"),
        "paretiImprontePiccoFlussoAssolutoM2S": maximum("solid_peak"),
        "paretiEsternePiccoFlussoAssolutoM2S": maximum("outer_peak"),
        "impronteVolumeMassimoM3": maximum("solid_volume"),
        "cflLocaleMassimo": {
            "valore": cell["cfl_cell"],
            "tempoS": round((cell["step"] - 1) * DT, 2),
            "xM": x * DX - 128,
            "zM": z * DX - 108,
        },
        "cflMassimoSuUnaFaccia": maximum("cfl_face"),
        "cflBidimensionaleLimiteSuperioreDalleFacce": 2 * maximum("cfl_face"),
    }


def main():
    SCRATCH.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="misura-", dir=SCRATCH) as directory:
        workdir = Path(directory)
        output = workdir / ".cache"
        output.mkdir()
        variant = workdir / "bore.cpp"
        variant.write_text(instrument(SOURCE.read_text()))
        subprocess.run([*COMPILER, "bore.cpp", "-o", "bore"], cwd=workdir, check=True)
        with (workdir / "solver.log").open("w") as log:
            subprocess.run(["./bore"], cwd=workdir, stdout=log, check=True)
        verify_published(output)
        result = summarize(output / "balance.csv")
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if result["residuoCumulativoMassimoAssolutoM3"] > 1e-7:
        raise SystemExit("Residuo cumulativo di volume superiore a 10⁻⁷ m³")
    if max(result["paretiImpronteVolumeAssolutoM3"], result["paretiEsterneVolumeAssolutoM3"]) > 1e-7:
        raise SystemExit("Flusso integrato attraverso parete superiore a 10⁻⁷ m³")
    if result["impronteVolumeMassimoM3"] > 0:
        raise SystemExit("Acqua all'interno delle impronte solide")
    if result["cflBidimensionaleLimiteSuperioreDalleFacce"] >= 1:
        raise SystemExit("Maggiorante CFL bidimensionale maggiore o uguale a 1")


if __name__ == "__main__":
    main()
