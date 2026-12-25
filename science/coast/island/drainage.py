"""Recompute the MEGA end-of-run drainage diagnostics from inner SWE snapshots.

Run after mega.py inner with science/.venv/bin/python science/coast/island/drainage.py.
All numbers refer to the regional grid, including the 5 km disks around city pins.
"""
from __future__ import annotations

import heapq
import json

import numpy as np

from phases import SITES, site_cells
from verify_mega import OUT, WORK, mapped, read_json


def spill_depth(z, main, shore, width):
    """Height above bed of lowest spill path to sea, using solver face adjacency."""
    # Flood inland in order of increasing lowest saddle. A cell is first
    # reached via its lowest accessible saddle, since the heap pops minima.
    spill = np.full_like(z, np.inf)
    coast = np.unique(shore)
    spill[coast] = z[coast]
    queue = [(float(z[i]), int(i)) for i in coast]
    heapq.heapify(queue)
    while queue:
        height, i = heapq.heappop(queue)
        for j in (i - 1, i + 1, i - width, i + width):
            if main[j] and spill[j] == np.inf:
                level = max(height, z[j])
                spill[j] = level
                heapq.heappush(queue, (level, j))
    # A disconnected piece linked only by a diagonal has no hydraulic outlet
    # and cannot be supplied by the solver either.
    return spill - z


def shore_flux(z, mask, width, dx, dy, depth, velocity):
    """Reconstruct instantaneous solver.cpp face mass fluxes, positive seaward."""
    land = np.flatnonzero(mask == 1)
    if np.any((land < width) | (land >= len(mask)-width) | (land % width == 0) | (land % width == width-1)):
        raise ValueError("Main island must be interior to the regional grid")
    edges, values = [], []
    for stride, axis, length in [(1, 0, dy), (width, 1, dx)]:
        for sign in [-1, 1]:
            offset = sign * stride
            a = land[mask[land + offset] == 0]
            b = a + offset
            # The land side is always higher, so only the sea depth is truncated.
            ha = depth[:, a].astype(float)
            hb = np.maximum(0, depth[:, b].astype(float) + z[b] - z[a])
            ua = velocity[:, a, axis] * (.001 * sign)
            ub = velocity[:, b, axis] * (.001 * sign)
            speed = np.maximum(abs(ua)+np.sqrt(9.81*ha), abs(ub)+np.sqrt(9.81*hb))
            edges.append(a)
            values.append(.5 * length * (ha*(ua+speed)+hb*(ub-speed)))
    return np.concatenate(edges), np.concatenate(values, axis=1)


def main():
    inner = WORK / "inner"
    cfg = read_json(inner / "solver.json")
    bounds = read_json(inner / "bed.json")["bounds"]
    w, h = cfg["width"], cfg["height"]
    step, end = cfg["stepS"], cfg["durationS"]
    dx, dy = cfg["dxM"], cfg["dyM"]
    n, nt = w*h, end//step + 1
    z = mapped(inner / "bed.f32", "<f4", (n,)).astype(float)
    mask = mapped(inner / "mask.u8", "u1", (n,))
    depth = mapped(inner / "frame.f32", "<f4", (nt, n))
    velocity = mapped(inner / "uv.i16", "<i2", (nt, n, 2))
    wet = cfg["landWetThresholdM"]
    shore, flux = shore_flux(z, mask, w, dx, dy, depth, velocity)
    land = mask == 1
    storage = spill_depth(z, land, shore, w)
    report = {
        "step_s": step, "end_s": end, "wet_threshold_m": wet, "cell_area_m2": dx*dy,
        "methods": [
            "Main Lombok and 5 km cell-centre disks as in phases.py. Wet area uses h >= threshold. Land volume includes even thinner films.",
            "Shore flux is positive toward sea. Reconstructed hydrostatic Rusanov face fluxes use saved 20 s h and east/south velocity snapshots, not internal solver timesteps. Disk volumes may also change across inland disk edges.",
            "Slow means speed < 0.05 m/s in a wet land cell at end, not permanent stagnation.",
            "Below-spill volume sums min(depth, lowest saddle to sea minus terrain elevation) over land cells using four-neighbour paths. Static diagnostic only: momentum, tides, subgrid drainage and DSM errors limit any inference of long-term retention."
        ],
        "regions": {}
    }
    regions = {"lombok": land}
    for name, (lon, lat) in SITES.items():
        region = np.zeros(n, dtype=bool)
        region[[i for i, _ in site_cells(bounds, w, h, lon, lat)]] = True
        regions[name] = region & land

    start = (end - 1800)//step
    for name, region in regions.items():
        ids = np.flatnonzero(region)
        vol, area = np.empty(nt), np.empty(nt)
        for t in range(nt):
            column = depth[t, ids]
            vol[t] = column.sum(dtype=float)*dx*dy
            area[t] = np.count_nonzero(column >= wet)*dx*dy/1e6
        wet_ids = ids[depth[-1, ids] >= wet]
        speed = np.linalg.norm(velocity[-1, wet_ids].astype(float), axis=1)*.001
        below = np.minimum(depth[-1, ids], storage[ids]).sum()*dx*dy
        q = flux[:, region[shore]]
        net = q.sum(axis=1)
        out = q.clip(min=0).sum(axis=1)
        data = {
            "peak_area_km2": round(area.max(), 4), "peak_area_s": int(area.argmax()*step),
            "peak_volume_m3": round(vol.max()), "peak_volume_s": int(vol.argmax()*step),
            "final_slow_wet_pct": round(float(np.mean(speed < .05)*100), 2) if speed.size else None,
            "final_speed_median_mps": round(float(np.median(speed)), 4) if speed.size else None,
            "final_speed_p95_mps": round(float(np.percentile(speed, 95)), 4) if speed.size else None,
            "final_volume_below_spill_m3": round(below),
            "final_volume_below_spill_pct": round(100*below/vol[-1], 2) if vol[-1] else None,
            "last_30min_volume_change_m3": round(vol[-1]-vol[start]),
            "last_30min_shore_net_out_m3": round(.5*step*(net[start:-1]+net[start+1:]).sum()),
            "last_30min_area_increasing_steps": int(np.count_nonzero(np.diff(area[start:]) > 0)),
            "last_30min_volume_increasing_steps": int(np.count_nonzero(np.diff(vol[start:]) > 0)),
            "last_30min_samples": [
                {"t_s": t*step, "area_km2": round(area[t], 4), "volume_m3": round(vol[t]),
                 "shore_out_m3s": round(out[t], 1), "shore_in_m3s": round(out[t]-net[t], 1),
                 "shore_net_out_m3s": round(net[t], 1)}
                for t in range(start, nt, 300//step)
            ]
        }
        report["regions"][name] = data
        print(name, data)
    (OUT / "drainage.json").write_text(json.dumps(report, indent=2, allow_nan=False) + "\n")


if __name__ == "__main__":
    main()
