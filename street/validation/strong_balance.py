"""Controlla volume, regime al bordo e profondità del caso da 5 m."""

import argparse
import csv
import gzip
import hashlib
import json
import math
from pathlib import Path
import subprocess
import tempfile

from balance import COMPILER, DT, DX, ROOT, SOURCE, instrument, summarize


SCRATCH = ROOT / ".cache/b-strong"
REFERENCE = ROOT / ".cache/b-cases/5-standard"

DIAGNOSTICS = """
struct Peak {
 double depth=-1;
 int step=-1,cell=-1;
 void add(double h,int t,int k){
  if(h>depth){depth=h;step=t;cell=k;}
 }
};

struct Froude {
 double maximum=-1,signed_maximum=0,min_depth=1e30;
 int step=-1,col=-1,first=-1,last=-1,entering=0,leaving=0,dry=0;
 void add(State state,int t,int i){
  min_depth=min(min_depth,state.h);
  if(state.h<=eps){dry++;return;}
  const double fr=state.y/sqrt(g*state.h);
  if(abs(fr)>maximum){maximum=abs(fr);signed_maximum=fr;step=t;col=i;}
  if(abs(fr)>1){
   if(first<0)first=t;
   last=t;
   if(fr<0)entering++;
   else leaving++;
  }
 }
};

Peak domain_peak, land_peak;
Froude inner_froude, ghost_froude;
"""


def strong_source(source):
    source = instrument(source)
    replacements = (
        ("double max_face_speed=0;", "double max_face_speed=0;" + DIAGNOSTICS),
        ("+2.4*exp(-pow((t-16.)/5.3,2.))", "+5.0*exp(-pow((t-16.)/5.3,2.))"),
        (
            "  initial_volume.add(q[i].h*dx*dx);",
            """  domain_peak.add(q[i].h,0,i);
  if(i/W<=2*land)land_peak.add(q[i].h,0,i);
  initial_volume.add(q[i].h*dx*dx);""",
        ),
        (
            "   flux<false,Boundary::open>(a,{(plus-minus)*(plus-minus)/(16*g),0,.5*(plus+minus)},0,dq[j],dummy);",
            """   const State ghost{(plus-minus)*(plus-minus)/(16*g),0,.5*(plus+minus)};
   inner_froude.add(a,step,i);
   ghost_froude.add(ghost,step,i);
   flux<false,Boundary::open>(a,ghost,0,dq[j],dummy);""",
        ),
        (
            "   volume.add(a.h*dx*dx);",
            """   domain_peak.add(a.h,step+1,k);
   if(k/W<=2*land)land_peak.add(a.h,step+1,k);
   volume.add(a.h*dx*dx);""",
        ),
        (
            " fclose(audit);",
            """ FILE *details=fopen(".cache/strong.csv","w");
 if(!details)return 2;
 fprintf(details,"name,maximum,step,cell,signed_fr,min_depth,first,last,entering,leaving,dry\\n");
 for(auto item:{make_pair("dominio",domain_peak),make_pair("zFinoA0",land_peak)}){
  const Peak peak=item.second;
  fprintf(details,"%s,%.17g,%d,%d,0,0,-1,-1,0,0,0\\n",
          item.first,peak.depth,peak.step,peak.cell);
 }
 for(auto item:{make_pair("statoInterno",inner_froude),make_pair("statoFantasma",ghost_froude)}){
  const Froude fr=item.second;
  fprintf(details,"%s,%.17g,%d,%d,%.17g,%.17g,%d,%d,%d,%d,%d\\n",
          item.first,fr.maximum,fr.step,(H-1)*W+fr.col,fr.signed_maximum,fr.min_depth,
          fr.first,fr.last,fr.entering,fr.leaving,fr.dry);
 }
 if(fclose(details))return 2;
 fclose(audit);""",
        ),
    )
    for old, new in replacements:
        if source.count(old) != 1:
            raise ValueError(f"Strumentazione non univoca: {old}")
        source = source.replace(old, new)
    return "#include <utility>\n" + source


def summarize_details(path):
    def time_of_step(step):
        return round(step * DT, 2) if step >= 0 else None

    peaks, boundary = {}, {}
    with path.open(newline="") as stream:
        rows = list(csv.DictReader(stream))
    for row in rows:
        label = row.pop("name")
        data = {key: float(value) for key, value in row.items()}
        if not all(math.isfinite(value) for value in data.values()):
            raise ValueError(f"Misura non finita: {label}")
        z, x = divmod(int(data["cell"]), 513)
        location = {
            "tempoS": time_of_step(data["step"]),
            "xM": x * DX - 128,
            "zM": z * DX - 108,
        }
        if label in ("dominio", "zFinoA0"):
            peaks[label] = {"profonditaM": data["maximum"], **location}
        else:
            boundary[label] = {
                "froudeNormaleAssolutoMassimo": data["maximum"],
                "froudeConSegnoAlMassimo": data["signed_fr"],
                **location,
                "profonditaMinimaM": data["min_depth"],
                "primoSuperamentoS": time_of_step(data["first"]),
                "ultimoSuperamentoS": time_of_step(data["last"]),
                "campioniSupercriticiEntranti": int(data["entering"]),
                "campioniSupercriticiUscenti": int(data["leaving"]),
                "campioniAsciutti": int(data["dry"]),
            }
    return peaks, boundary


def compare_reference(output, reference):
    for field in ("bore", "flow"):
        with (output / f"{field}.bin").open("rb") as replica:
            replica_hash = hashlib.file_digest(replica, "sha256").digest()
        with gzip.open(reference / f"{field}.i16.gz", "rb") as archive:
            archive_hash = hashlib.file_digest(archive, "sha256").digest()
        if replica_hash != archive_hash:
            raise ValueError(f"Replica da 5 m diversa dall'archivio di riferimento: {field}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--reference",
        type=Path,
        default=REFERENCE if REFERENCE.is_dir() else None,
        help="Cartella degli archivi del caso da 5 m per il controllo di identità",
    )
    reference = parser.parse_args().reference
    SCRATCH.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="misura-", dir=SCRATCH) as directory:
        workdir = Path(directory)
        output = workdir / ".cache"
        output.mkdir()
        (workdir / "bore.cpp").write_text(strong_source(SOURCE.read_text()))
        subprocess.run([*COMPILER, "bore.cpp", "-o", "bore"], cwd=workdir, check=True)
        with (workdir / "solver.log").open("w") as log:
            subprocess.run(["./bore"], cwd=workdir, stdout=log, check=True)
        if reference is not None:
            compare_reference(output, reference)
        balance = summarize(output / "balance.csv")
        peaks, boundary = summarize_details(output / "strong.csv")
    del balance["replicaIdenticaAiDatiPubblicatiDecompressi"]
    print(json.dumps({
        "replicaIdenticaAgliArchiviDecompressi": True if reference is not None else None,
        "bilancio": balance,
        "picchiProfondita": peaks,
        "regimeBordoMarino": boundary,
    }, ensure_ascii=False, indent=2))
    if balance["residuoCumulativoMassimoAssolutoM3"] > 1e-7:
        raise SystemExit("Residuo cumulativo di volume superiore a 10⁻⁷ m³")


if __name__ == "__main__":
    main()
