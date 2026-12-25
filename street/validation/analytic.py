"""Verifica il solver locale con la rottura di diga di Ritter su fondo asciutto."""

import math
from pathlib import Path
from statistics import median
import subprocess
import tempfile
from time import perf_counter


ROOT = Path(__file__).resolve().parents[2]
SOLVER = ROOT / "street" / "bore.cpp"
SCRATCH = ROOT / ".cache" / "b-analytic"
WIDTH = 3
Z_MIN, Z_MAX = -80, 100
LEFT_DEPTH = 2.0
G = 9.81
END = 8.0
SPACINGS = (1.0, 0.5, 0.25, 0.125)
THRESHOLDS = (0.005, 0.05)
TIMING_RUNS = 3


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise ValueError(f"street/bore.cpp: attesa una occorrenza di {old!r}")
    return source.replace(old, new, 1)


def replace_span(source, start, end, replacement):
    left = source.index(start)
    right = source.index(end, left + len(start))
    return replace_once(source, source[left:right], replacement)


def benchmark_source(source):
    source = '#include <chrono>\n' + source
    # Le macro DX, ROWS e STEPS sono definite in compilazione.
    source = replace_once(
        source, "W=513,H=457", f"W={WIDTH},H=ROWS",
    )
    source = replace_once(source, "dx=.5,dt=.01", "dx=DX,dt=DX*.02")
    source = replace_span(
        source, " FILE *out=", "  for(int k=0;k<N;k++){\n   State s=q[k]",
        f""" static_assert(g == {G});
 for(int i=0;i<N;i++){{
  const double z={Z_MIN}+(i/W+.5)*dx;
  q[i]={{z<0 ? {LEFT_DEPTH} : 0.,0.,0.}};
 }}
 const auto start=std::chrono::steady_clock::now();
 for(int step=0;step<STEPS;step++){{
""",
    )
    source = replace_span(
        source, "   double x=.5*i-128", "\n  }\n  for(int k=0;k<N;k++){\n   State &a=q[k]",
        "   flux<false>(a,{a.h,a.x,-a.y},0,dq[j],dummy);",
    )
    # Il problema di Ritter richiede attrito nullo. Il cut-off asciutto resta attivo.
    source = replace_once(source, "double m=.024;", "double m=0.;")
    return replace_once(
        source, " fclose(velocity);fclose(out);",
        """ const auto elapsed=std::chrono::steady_clock::now()-start;
 printf("%.9g\\n",std::chrono::duration<double>(elapsed).count());
 for(int row=0;row<H;row++){
  const State center=q[row*W+W/2];
  double lateral=0.;
  for(int col=0;col<W;col++){
   const State a=q[row*W+col];
   lateral=max({lateral,abs(a.h-center.h),abs(a.y-center.y),abs(a.x)});
  }
  printf("%.17g %.17g %.17g\\n",center.h,center.y,lateral);
 }""",
    )


def ritter_mean(edge, dx):
    """Medie esatte di profondità e portata unitaria sulla cella."""
    c0 = math.sqrt(G * LEFT_DEPTH)
    left = -c0 * END
    right = 2 * c0 * END
    upstream_length = max(0.0, min(edge + dx, left) - edge)
    depth = upstream_length * LEFT_DEPTH
    discharge = 0.0
    a, b = max(edge, left), min(edge + dx, right)
    if a < b:
        sa = 2 * c0 - a / END
        sb = 2 * c0 - b / END
        cubic = sa**3 - sb**3
        depth += END * cubic / (27 * G)
        discharge += 2 * END * (c0 * cubic - (sa**4 - sb**4) / 4) / (27 * G)
    return depth / dx, discharge / dx


def level_position(depths, dx, threshold):
    """Intersezione più a valle tra i centri di due celle adiacenti."""
    last = max(i for i, depth in enumerate(depths) if depth >= threshold)
    fraction = (depths[last] - threshold) / (depths[last] - depths[last + 1])
    return Z_MIN + (last + 0.5 + fraction) * dx


def run(source, directory, dx):
    rows = round((Z_MAX - Z_MIN) / dx)
    steps = round(END / (0.02 * dx))
    start = perf_counter()
    subprocess.run(
        ["c++", "-std=c++17", "-O3", "-ffp-contract=off", f"-DDX={dx}",
         f"-DROWS={rows}", f"-DSTEPS={steps}", str(source), "-o", "ritter"],
        cwd=directory, check=True,
    )
    compile_time = perf_counter() - start
    runs = [subprocess.check_output(["./ritter"], cwd=directory, text=True).splitlines()
            for _ in range(TIMING_RUNS)]
    solver_time = median(float(lines[0]) for lines in runs)
    depth, discharge, lateral = zip(*(map(float, line.split()) for line in runs[0][1:]))
    if len(depth) != rows or not all(math.isfinite(v) for v in (*depth, *discharge, *lateral)):
        raise ValueError("Profilo del solver incompleto o non finito")
    if min(depth) < 0 or max(lateral) > 1e-12:
        raise ValueError("Profondità negativa o moto non uniforme nella direzione trasversale")

    exact_depth, exact_discharge = zip(*(ritter_mean(Z_MIN + i * dx, dx) for i in range(rows)))
    depth_error = (math.fsum(abs(a - b) for a, b in zip(depth, exact_depth))
                   / math.fsum(exact_depth))
    discharge_error = (math.fsum(abs(a - b) for a, b in zip(discharge, exact_discharge))
                       / math.fsum(exact_discharge))
    mass_initial = -Z_MIN * LEFT_DEPTH
    mass_error = (dx * math.fsum(depth) - mass_initial) / mass_initial
    if abs(mass_error) > 1e-12:
        raise ValueError(f"Variazione relativa della massa {mass_error:+.3e}")

    c0 = math.sqrt(G * LEFT_DEPTH)
    shifts = []
    for threshold in THRESHOLDS:
        exact_position = END * (2 * c0 - 3 * math.sqrt(G * threshold))
        shifts.append(level_position(depth, dx, threshold) - exact_position)

    print(f"{dx:5.3f} | {0.02 * dx:6.4f} | {depth_error:9.3%} | {discharge_error:9.3%} |"
          f" {mass_error:+.2e} | {shifts[0]:+7.3f} | {shifts[1]:+7.3f} |"
          f" {WIDTH * rows * steps:>11,d} | {solver_time:8.4f} | {compile_time:7.3f}")
    return depth_error, discharge_error, *map(abs, shifts)


def main():
    SCRATCH.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="ritter-", dir=SCRATCH) as temp:
        directory = Path(temp)
        source = directory / "ritter.cpp"
        source.write_text(benchmark_source(SOLVER.read_text()))
        print("Δz m  | Δt s   | L1 h      | L1 hu     | Δ massa   | Δz 5mm m | Δz 5cm m |"
              " celle·passi | solver s | build s")
        results = [run(source, directory, dx) for dx in SPACINGS]
    for name, errors in zip(("h", "hu", "5 mm", "5 cm"), zip(*results)):
        if any(finer >= coarser for coarser, finer in zip(errors, errors[1:])):
            raise ValueError(f"L'errore di {name} non cala a ogni raffinamento: {errors}")


if __name__ == "__main__":
    main()
