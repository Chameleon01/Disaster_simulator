"""Replica nativa con aperture parziali imposte dai tempi della scena."""

from array import array
import csv
import gzip
import json
from math import ceil, isclose, sin
from pathlib import Path
import subprocess
import sys
from tempfile import mkdtemp


ROOT = Path(__file__).resolve().parents[2]
SCRATCH = ROOT / ".cache/b-partial"
SNAPSHOT = Path(__file__).with_name("onsets.json")
WIDTH, HEIGHT = 513, 457
FLOW_WIDTH, FLOW_HEIGHT = 257, 129
DX, DT, FRAME_STEPS, STOP_STEP = 0.5, 0.01, 25, 6000
FRAMES = STOP_STEP // FRAME_STEPS + 1
DOOR_CELLS, SILL_M = 3, 0.30


AUDIT = r"""
struct Sum {
 double value=0, carry=0;
 void add(double increment){
  const double adjusted=increment-carry;
  const double next=value+adjusted;
  carry=(next-value)-adjusted;
  value=next;
 }
};

struct Site {
 int id, step;
 double x;
};
constexpr Site sites[]={@SITES@};
constexpr int door_cells=@DOOR_CELLS@;
constexpr double sill=@SILL_M@;
constexpr int site_count=sizeof(sites)/sizeof(sites[0]);
struct Room {
 std::vector<int> cells;
 std::array<int,door_cells> door{};
 Sum net;
};
Room rooms[site_count];
Sum sea, clamp_volume;

bool define_rooms(FILE *geometry){
 fprintf(geometry,"id,col_lo,col_hi,row_lo,row_hi,door_col_lo,door_col_hi,"
                  "door_row,retained_solid_cells\n");
 for(int n=0;n<site_count;n++){
  const Site& s=sites[n];
  Room& room=rooms[n];
  int left=W,right=-1,inland=H,front=-1,count=0;
  for(int i=0;i<N;i++){
   const double x=dx*(i%W)-128;
   if(!solid[i]||int(round(x/10.2))+12!=s.id)continue;
   left=min(left,i%W);right=max(right,i%W);
   inland=min(inland,i/W);front=max(front,i/W);
   count++;
  }
  const int middle=int(round((s.x+128)/dx));
  const int half=door_cells/2;
  if(left<1||right>=W-1||inland<1||front>=H-1||
     inland+2>front||middle-half<=left||middle+half>=right)return false;
  for(int row=inland+1;row<front;row++)
   for(int col=left+1;col<right;col++){
    const int i=row*W+col;
    if(!solid[i])return false;
    for(int j:{i-1,i+1,i-W,i+W})if(!solid[j])return false;
    room.cells.push_back(i);
   }
  for(int j=0;j<door_cells;j++){
   const int i=front*W+middle-half+j;
   if(!solid[i]||!solid[i-W]||!solid[i-1]||!solid[i+1]||solid[i+W])
    return false;
   room.cells.push_back(i);
   room.door[j]=i;
   // Raised bed is in a solid cell until the event, outside the active flow.
   bed[i]+=sill;
  }
  fprintf(geometry,"%d,%d,%d,%d,%d,%d,%d,%d,%d\n",s.id,left+1,right-1,
          inland+1,front-1,middle-half,middle+half,front,count-int(room.cells.size()));
 }
 return true;
}

bool activate(int step){
 for(int n=0;n<site_count;n++){
  if(step!=sites[n].step)continue;
  for(int i:rooms[n].cells)
   if(!solid[i]||q[i].h!=0||q[i].x!=0||q[i].y!=0)return false;
  for(int i:rooms[n].cells)solid[i]=false;
 }
 return true;
}

void account_door_flux(int step){
 for(int n=0;n<site_count;n++){
  if(step<sites[n].step)continue;
  for(int i:rooms[n].door){
   State inside{},outside{};
   const double fh=flux<false>(v[i],v[i+W],bed[i+W]-bed[i],inside,outside);
   rooms[n].net.add(-fh*dx*dt);
  }
 }
}

void account_budget(FILE *budget,int step){
 Sum domain, inside;
 double room_error=0;
 for(const State& a:q)domain.add(a.h*dx*dx);
 for(const Room& room:rooms){
  Sum storage;
  for(int i:room.cells)storage.add(q[i].h*dx*dx);
  inside.add(storage.value);
  room_error=max(room_error,abs(storage.value-room.net.value));
 }
 fprintf(budget,"%d,%.17g,%.17g,%.17g,%.17g,%.17g\n",
         step,domain.value,inside.value,sea.value,clamp_volume.value,room_error);
}
"""


def load_sites():
    sites = json.loads(SNAPSHOT.read_text())
    if sorted(site["id"] for site in sites) != list(range(25)):
        raise ValueError("Attesi 25 ID distinti di shop()")
    for site in sites:
        id_ = site["id"]
        x = (id_ - 12) * 10.2 + sin(id_ * 4.77) * 0.34
        z = -8 - (0.5 + sin(id_ * 8.13)) * 0.22
        if not (isclose(x, site["x"], abs_tol=1e-10) and isclose(z, site["z"], abs_tol=1e-10)):
            raise ValueError(f"Coordinate diverse da shop() per {id_}")
        onset = site["onset"]
        step = ceil(onset / DT - 1e-9) if onset is not None else None
        site["step"] = step if step is not None and 0 <= step < STOP_STEP else None
        site["t"] = round(site["step"] * DT, 2) if site["step"] is not None else None
        site["status"] = (
            "activated" if site["step"] is not None
            else "no_onset" if onset is None else "outside_horizon"
        )
    return sites


def instrument(source, events):
    site_initializers = ",".join(
        f"{{{site['id']},{site['step']},{site['x']!r}}}" for site in events
    )
    audit = (
        AUDIT.replace("@SITES@", site_initializers)
        .replace("@DOOR_CELLS@", str(DOOR_CELLS))
        .replace("@SILL_M@", str(SILL_M))
    )
    replacements = (
        ("#include <algorithm>", "#include <algorithm>\n#include <array>\n#include <vector>"),
        ("template<bool X> inline void flux(", "template<bool X> inline double flux("),
        (
            "if(X){da.x-=dp;db.x-=dp;}else{da.y-=dp;db.y-=dp;}",
            "if(X){da.x-=dp;db.x-=dp;}else{da.y-=dp;db.y-=dp;}\n return fh;",
        ),
        ("int main(){", audit + "\nint main(){"),
        (
            " if(!out||!velocity)return 2;",
            """ FILE *budget=fopen(".cache/budget.csv","w");
 FILE *geometry=fopen(".cache/geometry.csv","w");
 if(!out||!velocity||!budget||!geometry)return 2;
 fprintf(budget,"step,domain,inside,sea,clamp,room_error\\n");""",
        ),
        (
            "  data[i]=round(bed[i]*1000.);\n }",
            """ }
 if(!define_rooms(geometry))return 4;
 if(fclose(geometry))return 5;
 for(int i=0;i<N;i++)data[i]=round(bed[i]*1000.);""",
        ),
        (
            " for(int step=0;step<=6000;step++){\n  if(step%25==0){",
            """ for(int step=0;step<=6000;step++){
  if(!activate(step))return 6;
  if(step%25==0){
   account_budget(budget,step);""",
        ),
        (
            "  for(int k=0;k<N-W;k++)face<false>(k,k+W);",
            "  for(int k=0;k<N-W;k++)face<false>(k,k+W);\n  account_door_flux(step);",
        ),
        (
            "flux<false>(a,{(plus-minus)*(plus-minus)/(16*g),0,.5*(plus+minus)},0,dq[j],dummy);",
            "const double fh=flux<false>(a,{(plus-minus)*(plus-minus)/(16*g),0,.5*(plus+minus)},0,dq[j],dummy);\n"
            "   sea.add(-fh*dx*dt);",
        ),
        (
            "if(a.h<eps)a={max(0.,a.h),0,0};",
            "if(a.h<0)clamp_volume.add(-a.h*dx*dx);\n   if(a.h<eps)a={max(0.,a.h),0,0};",
        ),
        (
            " fclose(velocity);fclose(out);",
            """ const int depth_status=fclose(out), flow_status=fclose(velocity), budget_status=fclose(budget);
 if(depth_status||flow_status||budget_status)return 7;""",
        ),
    )
    for original, replacement in replacements:
        if source.count(original) != 1:
            raise ValueError(f"Strumentazione non univoca nel solver: {original[:70]}")
        source = source.replace(original, replacement)
    return source


def read_csv(path):
    with path.open(newline="") as stream:
        return list(csv.DictReader(stream))


def add_geometry(events, path):
    geometry = {
        int(row["id"]): {key: int(value) for key, value in row.items()}
        for row in read_csv(path)
    }
    if set(geometry) != {event["id"] for event in events}:
        raise ValueError("Geometria di apertura incompleta")
    for event in events:
        row = geometry[event["id"]]
        event["interior"] = {
            "col": [row["col_lo"], row["col_hi"]],
            "row": [row["row_lo"], row["row_hi"]],
        }
        event["door"] = {
            "col": [row["door_col_lo"], row["door_col_hi"]],
            "row": row["door_row"],
        }
        event["retained_solid_cells"] = row["retained_solid_cells"]


def verify_binaries(data, events, first_step):
    depth_size = 2 * WIDTH * HEIGHT
    flow_size = 4 * FLOW_WIDTH * FLOW_HEIGHT
    pre_frames = first_step // FRAME_STEPS + 1
    sizes = {"bore.bin": depth_size * (FRAMES + 1), "flow.bin": flow_size * FRAMES}
    sill_indices = {
        event["door"]["row"] * WIDTH + col
        for event in events
        for col in range(event["door"]["col"][0], event["door"]["col"][1] + 1)
    }
    for field, frame_size in (("bore", depth_size), ("flow", flow_size)):
        path = data / f"{field}.bin"
        if path.stat().st_size != sizes[path.name]:
            raise ValueError(f"Dimensione inattesa per {path.name}")
        with path.open("rb") as variant, gzip.open(ROOT / f"public/street/{field}.i16.gz", "rb") as base:
            if field == "bore":
                base_bed = array("h", base.read(frame_size))
                if sys.byteorder != "little":
                    base_bed.byteswap()
                for i in sill_indices:
                    base_bed[i] += round(SILL_M * 1000)
                if sys.byteorder != "little":
                    base_bed.byteswap()
                if variant.read(frame_size) != base_bed.tobytes():
                    raise ValueError("Quote modificate oltre alle soglie")
            for frame in range(pre_frames):
                if variant.read(frame_size) != base.read(frame_size):
                    raise ValueError(f"{field} differente dal caso base al frame {frame}")
    return {"file_bytes": sizes, "identical_frames_to_baseline": pre_frames}


def verify_budget(path, first_step):
    rows = [{key: float(value) for key, value in row.items()} for row in read_csv(path)]
    if len(rows) != FRAMES or any(row["step"] != i * FRAME_STEPS for i, row in enumerate(rows)):
        raise ValueError("Serie di bilancio incompleta")
    initial = rows[0]["domain"]
    domain_error = max(abs(row["domain"] - initial - row["sea"] - row["clamp"]) for row in rows)
    room_error = max(row["room_error"] for row in rows)
    if domain_error > 1e-7 or room_error > 1e-7 or rows[-1]["clamp"] != 0:
        raise ValueError("Bilancio di volume fuori tolleranza")
    if any(row["inside"] != 0 for row in rows if row["step"] <= first_step):
        raise ValueError("Volume interno presente prima della prima apertura")
    peak = max(rows, key=lambda row: row["inside"])
    if peak["inside"] <= 0:
        raise ValueError("Nessuna apertura ha fatto entrare acqua")
    return {
        "initial_volume_m3": initial,
        "max_domain_residual_m3": domain_error,
        "max_single_room_residual_m3": room_error,
        "volume_clamp_m3": rows[-1]["clamp"],
        "max_combined_indoor_volume_m3": peak["inside"],
        "max_combined_indoor_volume_t_s": round(peak["step"] * DT, 2),
        "final_combined_indoor_volume_m3": rows[-1]["inside"],
        "net_seaward_inflow_m3": rows[-1]["sea"],
    }


def main():
    if sys.byteorder != "little":
        raise SystemExit("Il solver nativo scrive interi little-endian su una macchina little-endian.")
    sites = load_sites()
    events = [site for site in sites if site["status"] == "activated"]
    first_step = min(event["step"] for event in events)
    SCRATCH.mkdir(parents=True, exist_ok=True)
    run = Path(mkdtemp(prefix="run-", dir=SCRATCH))
    data = run / ".cache"
    data.mkdir()
    variant = run / "bore.cpp"
    variant.write_text(instrument((ROOT / "street/bore.cpp").read_text(), events))
    subprocess.run(
        ["c++", "-std=c++17", "-O3", "-ffp-contract=off", "bore.cpp", "-o", "bore"],
        cwd=run,
        check=True,
    )
    with (run / "solver.log").open("w") as log:
        subprocess.run(["./bore"], cwd=run, stdout=log, check=True)
    add_geometry(events, data / "geometry.csv")
    report = {
        "onset_snapshot": "street/validation/onsets.json",
        "first_event_s": round(first_step * DT, 2),
        "events": events,
        "inactive": [site for site in sites if site["status"] != "activated"],
        "grid": {"width": WIDTH, "height": HEIGHT, "dx": DX, "x0": -128, "z0": -108, "indexing": "zero-based, inclusive bounds"},
        "flow_grid": {"width": FLOW_WIDTH, "height": FLOW_HEIGHT, "dx": 1, "x0": -128, "z0": -8},
        "recording": {"steps": STOP_STEP, "dt": DT, "frame_steps": FRAME_STEPS, "frames": FRAMES, "format": "signed int16 little-endian"},
        "opening": {"width_m": DOOR_CELLS * DX, "sill_m_above_existing_grade": SILL_M, "manning": 0.024},
        "budget": verify_budget(data / "budget.csv", first_step),
        **verify_binaries(data, events, first_step),
    }
    (data / "metadata.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    for name in ("bore.bin", "flow.bin", "metadata.json"):
        (data / name).replace(SCRATCH / name)
    print(SCRATCH / "metadata.json")


if __name__ == "__main__":
    main()
