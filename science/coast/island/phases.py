#!/usr/bin/env python3
"""Extract site-level MEGA phases from the regional shallow-water replay.

Input frame.f32 stores water depth (m), north-to-south rows, frames every
20 seconds. Drawdown is the minimum signed free-surface elevation h+z on
marine cells before local land arrival; arrival is first land depth >= 0.05 m
for two frames; retreat is the first post-peak time local inundated area is
<=70% of its peak, with mean wet-ocean flow directed along outward local
shoreline normals.
"""
from __future__ import annotations

import argparse
import json
import math
import mmap
import os
import struct
from pathlib import Path

SITES = {
    "kuta": (116.2797, -8.893),
    "ampenan": (116.0743, -8.57085),
    "labuhan": (116.6641926, -8.5021693),
    "tanjung": (116.1584128, -8.3553822),
    "lembar": (116.0745585, -8.7267571),
}


def site_cells(bounds, nx, ny, lon, lat):
    """Linear indices and squared distances (km²) of cell centres within 5 km."""
    west, south, east, north = bounds
    dx, dy = (east-west)/nx, (north-south)/ny
    kx, ky = 111.2*math.cos(math.radians(lat)), 111.2
    cr, cc = math.floor((north-lat)/dy), math.floor((lon-west)/dx)
    rpad, cpad = math.ceil(5.0/(ky*dy)), math.ceil(5.0/(kx*dx))
    for r in range(max(0, cr-rpad), min(ny, cr+rpad+1)):
        dlat = (north-(r+.5)*dy-lat)*ky
        for c in range(max(0, cc-cpad), min(nx, cc+cpad+1)):
            dlon = (west+(c+.5)*dx-lon)*kx
            d2 = dlat*dlat + dlon*dlon
            if d2 <= 5.0**2:
                yield r*nx+c, d2


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--field", type=Path, default=Path(".cache/c-mega/inner"))
    ap.add_argument("--output", type=Path, default=Path("src/coast/megaPhases.json"))
    ap.add_argument("--step-s", type=int, default=20)
    ap.add_argument("--duration-s", type=int, default=7200)
    args = ap.parse_args()
    root = args.field
    bed_meta = json.loads((root / "bed.json").read_text())
    nx, ny = bed_meta["width"], bed_meta["height"]
    ncell = nx * ny
    nframe = args.duration_s // args.step_s + 1
    frame_path, mask_path, bed_path = root / "frame.f32", root / "mask.u8", root / "bed.f32"
    uv_path = root / "uv.i16"
    sizes = {p.name: p.stat().st_size for p in (frame_path, mask_path, bed_path, uv_path)}
    assert sizes["frame.f32"] == nframe * ncell * 4, f"frame bytes mismatch: {sizes['frame.f32']}"
    assert sizes["mask.u8"] == ncell and sizes["bed.f32"] == ncell * 4
    assert sizes["uv.i16"] == nframe * ncell * 4, f"uv bytes mismatch: {sizes['uv.i16']}"

    # Site disks include coast cells near the city pin; the pin itself can be inland.
    sites: dict[str, dict] = {}
    for name, (lon, lat) in SITES.items():
        cells = list(site_cells(bed_meta["bounds"], nx, ny, lon, lat))
        sites[name] = {"lon":lon,"lat":lat,"cells":cells}

    result = {"stepS": args.step_s, "durationS": args.duration_s, "criteria": {
        "drawdown": "lowest signed h+z on wet marine cells before local land arrival, within 5 km",
        "arrival": "first of two consecutive frames with land depth >= 0.05 m within 5 km",
        "retreat": "first post-peak frame with wet area <=70% of peak and mean flow >0.5 mm/s along local outward shoreline normals, if peak >=10 cells",
        "wetDepthM": 0.05, "retreatAreaFraction": 0.70,
    }, "sites": {}}

    # mmap keeps the multi-gigabyte replay virtual; only each site's small disk is read per frame.
    with open(frame_path, "rb") as ff, open(mask_path, "rb") as mf, open(bed_path, "rb") as bf, open(uv_path, "rb") as uf:
        frames = mmap.mmap(ff.fileno(), 0, access=mmap.ACCESS_READ)
        mask = mmap.mmap(mf.fileno(), 0, access=mmap.ACCESS_READ)
        bed = mmap.mmap(bf.fileno(), 0, access=mmap.ACCESS_READ)
        uv = mmap.mmap(uf.fileno(), 0, access=mmap.ACCESS_READ)
        for name, site in sites.items():
            cells = site["cells"]
            ocean = [(i,d2) for i,d2 in cells if mask[i] == 0 and struct.unpack_from("<f", bed, i*4)[0] < 0]
            land = [i for i,_ in cells if mask[i] == 1]
            if not ocean or not land:
                result["sites"][name] = {"lon":site["lon"],"lat":site["lat"],"drawdown":None,"arrival":None,"retreat":None}
                continue
            # Estimate each shore-normal from the closest 8-neighbour main-island cell.
            shore_normals = {}
            for i,_ in ocean:
                r,c=divmod(i,nx)
                neighbours=[]
                for rr in range(max(0,r-1),min(ny,r+2)):
                    for cc0 in range(max(0,c-1),min(nx,c+2)):
                        j=rr*nx+cc0
                        if mask[j]==1:
                            neighbours.append(j)
                if neighbours:
                    j=min(neighbours,key=lambda v:(v//nx-r)**2+(v%nx-c)**2)
                    dr=r-j//nx; dc=c-j%nx
                    norm=math.hypot(dc,dr)
                    shore_normals[i]=(dc/norm,dr/norm)
            lows = []
            wet_areas = []
            outward = []
            land_wet = []
            for k in range(nframe):
                base = k*ncell*4
                ub = k*ncell*4
                minimum = math.inf
                count = 0
                # Use signed free surface, including near-dry marine cells, until arrival.
                for i,_ in ocean:
                    h = struct.unpack_from("<f", frames, base+i*4)[0]
                    if h < 0.002: continue  # dryTolerance + margin; near-dry water is retained
                    eta = h + struct.unpack_from("<f", bed, i*4)[0]
                    minimum = min(minimum, eta)
                for i in land:
                    if struct.unpack_from("<f", frames, base+i*4)[0] >= 0.05:
                        count += 1
                # Mean flow projected onto per-cell outward normals at the shoreline.
                radial_sum = 0.0
                radial_n = 0
                for i,_ in ocean:
                    h = struct.unpack_from("<f", frames, base+i*4)[0]
                    if h < 0.05 or i not in shore_normals: continue
                    ve,vs=struct.unpack_from("<hh",uv,ub+i*4)
                    nxout,nyout=shore_normals[i]
                    # Solver velocity components point east and south, like columns and rows.
                    radial_sum += ve*nxout + vs*nyout
                    radial_n += 1
                lows.append(minimum); wet_areas.append(count); outward.append(radial_sum/radial_n if radial_n else 0.0)
                land_wet.append(count > 0)
            arrival = next((i*args.step_s for i in range(nframe-1) if land_wet[i] and land_wet[i+1]), None)
            prearrival_end = nframe if arrival is None else max(1,arrival//args.step_s)
            draw_i = min(range(prearrival_end), key=lows.__getitem__)
            drawdown = draw_i*args.step_s if math.isfinite(lows[draw_i]) and lows[draw_i] <= -0.05 else None
            peak_i = max(range(nframe), key=wet_areas.__getitem__)
            peak = wet_areas[peak_i]
            retreat = None
            if peak >= 10:  # below 10 cells, retreat timing is dominated by one-cell changes
                for i in range(peak_i+1,nframe):
                    if wet_areas[i] <= 0.70*peak and outward[i] > 0.5:
                        retreat=i*args.step_s; break
            result["sites"][name] = {"lon":site["lon"],"lat":site["lat"],"drawdown":drawdown,"arrival":arrival,"retreat":retreat,
                "diagnostics":{"minEtaM":lows[draw_i] if math.isfinite(lows[draw_i]) else None,"peakWetCells":peak,"peakTimeS":peak_i*args.step_s,
                               "retreatOutwardVelocityMmS":None if retreat is None else outward[retreat//args.step_s]}}
        for x in (frames,mask,bed,uv): x.close()
    args.output.parent.mkdir(parents=True,exist_ok=True)
    tmp=args.output.with_suffix(args.output.suffix+".tmp")
    tmp.write_text(json.dumps(result,indent=2)+"\n")
    os.replace(tmp,args.output)
    print(json.dumps({k:{p:v for p,v in val.items() if p in ("drawdown","arrival","retreat")} for k,val in result["sites"].items()}))

if __name__ == "__main__": main()
