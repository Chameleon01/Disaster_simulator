"""Confronta due copie del solver nativo con una sola apertura imposta."""

import csv
import hashlib
import json
from pathlib import Path
import subprocess
from tempfile import mkdtemp


ROOT = Path(__file__).resolve().parents[2]
SCRATCH = ROOT / ".cache/b-opening"
OPEN_STEP = 2900
DT = 0.01
WET_DEPTH = 0.05
SAMPLE_STEPS = (2800, 2900, 2925, 3000, 3200, 3500, 4500, 6000)

DIAGNOSTICS = r"""
struct CompensatedSum {
 double value=0, carry=0;
 void add(double increment){
  const double adjusted=increment-carry;
  const double next=value+adjusted;
  carry=(next-value)-adjusted;
  value=next;
 }
};
CompensatedSum exterior_flux, door_flux, clamp_volume;

constexpr int opening_step=@OPEN_STEP@;
constexpr double wet_depth=@WET_DEPTH@;
constexpr int cell(double x,double z){return int((z+land)/dx)*W+int((x+128)/dx);}
constexpr int door[]={cell(-.5,-8.5),cell(0,-8.5),cell(.5,-8.5)};
int room[171], room_count=0;

struct Probe { const char *name; double x,z; };
constexpr Probe probes[]={
 {"interno",0,-12.0},
 {"fronte",0,-8.0},
 {"strada",0,0},
 {"vicolo",5,-11.5},
 {"retro",0,-20}
};

bool define_room(){
 for(int i=0;i<N;i++){
  const double x=dx*(i%W)-128,z=dx*(i/W)-land;
  const bool inside=-3<=x&&x<=3.5&&-14.5<=z&&z<=-9;
  const bool threshold=abs(x)<=.5&&z==-8.5;
  if(!inside&&!threshold)continue;
  if(!solid[i]||room_count==171)return false;
  room[room_count++]=i;
 }
 if(room_count!=171)return false;
 // These three faces must be the only connections to pre-existing fluid cells.
 int external_faces=0;
 for(int i:room){
  for(int j:{i-1,i+1,i-W,i+W}){
   if(solid[j])continue;
   if(j!=i+W||std::find(std::begin(door),std::end(door),i)==std::end(door))
    return false;
   external_faces++;
  }
 }
 return external_faces==3;
}

bool save_preopening_state(){
 FILE *state=fopen("preopening.bin","wb");
 if(!state)return false;
 const bool written=fwrite(q,sizeof(q),1,state)==1;
 return fclose(state)==0&&written;
}

bool activate_room(){
 for(int i:room)
  if(q[i].h!=0||q[i].x!=0||q[i].y!=0)return false;
 for(int i:room)solid[i]=false;
 return true;
}

void measure_probes(FILE *output,int step){
 for(const Probe& p:probes){
  const State& a=q[cell(p.x,p.z)];
  const double speed=a.h>=wet_depth?hypot(a.x,a.y)/a.h:0;
  fprintf(output,"%d,%s,%.17g,%.17g\n",step,p.name,a.h,speed);
 }
}

void measure_budget(FILE *output,int step){
 CompensatedSum total,inside;
 for(const State& a:q)total.add(a.h*dx*dx);
 for(int i:room)inside.add(q[i].h*dx*dx);
 fprintf(output,"%d,%.17g,%.17g,%.17g,%.17g,%.17g\n",
         step,total.value,inside.value,exterior_flux.value,door_flux.value,
         clamp_volume.value);
}
"""


def instrument(source):
    start_output = source.index(" if(!out||!velocity)return 2;")
    end_output = source.index("  if(step==6000)break;")
    initial_cells = source[source.index(" for(int i=0;i<N;i++){", start_output):]
    initial_cells = initial_cells.split("  data[i]=round(bed[i]*1000.);", 1)[0]
    source = (
        source[:source.index("int main(){")]
        + DIAGNOSTICS.replace("@OPEN_STEP@", str(OPEN_STEP)).replace("@WET_DEPTH@", str(WET_DEPTH))
        + r"""
int main(int argc,char **argv){
 const bool opening=argc==2&&std::strcmp(argv[1],"open")==0;
 if(argc!=1&&!opening)return 2;
 FILE *probes_output=fopen("probes.csv","w");
 FILE *budget_output=fopen("budget.csv","w");
 if(!probes_output||!budget_output)return 2;
 fprintf(probes_output,"step,probe,depth,speed\n");
 fprintf(budget_output,"step,total,inside,sea,door,clamp\n");
"""
        + initial_cells
        + """ }
 if(!define_room())return 4;
 for(int step=0;step<=6000;step++){
  if(step==opening_step){
   if(!save_preopening_state())return 5;
   if(opening&&!activate_room())return 6;
  }
  measure_probes(probes_output,step);
  if(step%25==0||step==opening_step+1)measure_budget(budget_output,step);
"""
        + source[end_output:]
    )
    replacements = (
        ("#include <algorithm>", "#include <algorithm>\n#include <cstring>\n#include <iterator>"),
        ("template<bool X> inline void flux(", "template<bool X> inline double flux("),
        (
            "if(X){da.x-=dp;db.x-=dp;}else{da.y-=dp;db.y-=dp;}",
            "if(X){da.x-=dp;db.x-=dp;}else{da.y-=dp;db.y-=dp;}\n return fh;",
        ),
        (
            "  for(int k=0;k<N-W;k++)face<false>(k,k+W);",
            """  for(int k=0;k<N-W;k++)face<false>(k,k+W);
  if(opening&&step>=opening_step){
   for(int i:door){
    State inside{},outside{};
    const double fh=flux<false>(v[i],v[i+W],bed[i+W]-bed[i],inside,outside);
    door_flux.add(-fh*dx*dt);
   }
  }""",
        ),
        (
            "flux<false>(a,{(plus-minus)*(plus-minus)/(16*g),0,.5*(plus+minus)},0,dq[j],dummy);",
            "const double fh=flux<false>(a,{(plus-minus)*(plus-minus)/(16*g),0,.5*(plus+minus)},0,dq[j],dummy);\n"
            "   exterior_flux.add(-fh*dx*dt);",
        ),
        (
            "if(a.h<eps)a={max(0.,a.h),0,0};",
            "if(a.h<0)clamp_volume.add(-a.h*dx*dx);\n   if(a.h<eps)a={max(0.,a.h),0,0};",
        ),
        (
            "fclose(velocity);fclose(out);",
            "const int probes_status=fclose(probes_output), budget_status=fclose(budget_output);\n"
            " if(probes_status||budget_status)return 7;",
        ),
    )
    for original, replacement in replacements:
        if source.count(original) != 1:
            raise ValueError(f"Strumentazione non univoca nel sorgente: {original}")
        source = source.replace(original, replacement)
    return source


def load_csv(path):
    with path.open(newline="") as stream:
        return list(csv.DictReader(stream))


def digest(path):
    with path.open("rb") as state:
        return hashlib.file_digest(state, "sha256").hexdigest()


def budgets(path):
    rows = [
        {key: float(value) for key, value in row.items()}
        for row in load_csv(path)
    ]
    initial = rows[0]["total"]
    for row in rows:
        row["residuo_dominio"] = row["total"] - initial - row["sea"] - row["clamp"]
        row["residuo_interno"] = row["inside"] - row["door"]
    max_domain = max(abs(row["residuo_dominio"]) for row in rows)
    max_room = max(abs(row["residuo_interno"]) for row in rows)
    if max(max_domain, max_room) > 1e-7 or rows[-1]["clamp"] != 0:
        raise ValueError("Bilancio di volume fuori tolleranza")
    peak = max(rows, key=lambda row: row["inside"])
    by_step = {int(row["step"]): row for row in rows}
    return {
        "volume_iniziale_m3": initial,
        "variazione_totale_m3": rows[-1]["total"] - initial,
        "netto_bordo_marino_m3": rows[-1]["sea"],
        "correzione_profondita_negative_m3": rows[-1]["clamp"],
        "residuo_massimo_dominio_m3": max_domain,
        "residuo_massimo_interno_m3": max_room,
        "picco_interno": {"t_s": peak["step"] * DT, "volume_m3": peak["inside"]},
        "interno_m3": {
            f"{step * DT:.2f}": by_step[step]["inside"]
            for step in (*SAMPLE_STEPS[:2], OPEN_STEP + 1, *SAMPLE_STEPS[2:])
        },
    }


def probes(path):
    measurements = {}
    for row in load_csv(path):
        h = float(row["depth"])
        speed = float(row["speed"]) if h >= WET_DEPTH else None
        measurements.setdefault(row["probe"], {})[int(row["step"])] = (h, speed)
    return measurements


def compare(base, opened):
    results = {}
    for name, series in base.items():
        variant = opened[name]
        if any(series[step] != variant[step] for step in range(OPEN_STEP + 1)):
            raise ValueError(f"Serie divergenti entro l'istante di apertura: {name}")
        depth_changes = []
        speed_changes = []
        for step in range(OPEN_STEP + 1, 6001):
            h0, speed0 = series[step]
            h1, speed1 = variant[step]
            depth_changes.append((step, h1 - h0, h0, h1))
            if speed0 is not None and speed1 is not None:
                speed_changes.append((step, speed1 - speed0, speed0, speed1))

        def peak(changes):
            step, delta, fixed, open_ = max(changes, key=lambda entry: abs(entry[1]))
            return {"t_s": step * DT, "delta": delta, "base": fixed, "aperto": open_}

        results[name] = {
            "picco_delta_profondita_m": peak(depth_changes) if name != "interno" else None,
            "picco_delta_modulo_velocita_ms": peak(speed_changes) if speed_changes else None,
            "campioni": {
                f"{step * DT:.2f}": {
                    "base_h_m_v_ms": series[step] if name != "interno" else None,
                    "aperto_h_m_v_ms": variant[step] if name != "interno" or step >= OPEN_STEP else None,
                }
                for step in SAMPLE_STEPS
            },
        }
    return results


def main():
    SCRATCH.mkdir(parents=True, exist_ok=True)
    run = Path(mkdtemp(prefix="run-", dir=SCRATCH))
    source = ROOT / "street/bore.cpp"
    variant = run / "bore.cpp"
    variant.write_text(instrument(source.read_text()))
    subprocess.run(
        ["c++", "-std=c++17", "-O3", "-ffp-contract=off", "bore.cpp", "-o", "bore"],
        cwd=run,
        check=True,
    )
    cases = {name: run / name for name in ("fisso", "aperto")}
    for name, directory in cases.items():
        directory.mkdir()
        args = ["../bore", "open"] if name == "aperto" else ["../bore"]
        subprocess.run(args, cwd=directory, check=True)
    hashes = {digest(directory / "preopening.bin") for directory in cases.values()}
    if len(hashes) != 1:
        raise ValueError("Stati nativi differenti prima dell'apertura")
    base, opened = (probes(directory / "probes.csv") for directory in cases.values())
    report = {
        "sorgente_sha256": digest(source),
        "stato_identico_prima_dell_apertura_sha256": hashes.pop(),
        "apertura_s": OPEN_STEP * DT,
        "bilanci": {name: budgets(directory / "budget.csv") for name, directory in cases.items()},
        "sonde": compare(base, opened),
    }
    (run / "risultati.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print(run / "risultati.json")


if __name__ == "__main__":
    main()
