"""Run the independent Okada source case on an outer and a nested SWE grid."""
from __future__ import annotations

import argparse
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
WORK = ROOT / '.cache/c-mega'
sys.path.insert(0,str(HERE.parent))
OUTER = (112., -13.5, 120., -6.5)
INNER = (115.72,-9.095,116.82,-8.14)
END = 7200
WIDTH, HEIGHT = 960,840


def grid(bounds,w,h):
    west,south,east,north=bounds
    dx=(east-west)/w
    dy=(north-south)/h
    scale=math.pi*6371000./180.
    return (west+dx*(np.arange(w)+.5),north-dy*(np.arange(h)+.5),
            dx*scale*math.cos(math.radians((north+south)/2)),dy*scale)


def outer_bed(folder,w,h):
    # Use the original relief tile, keeping land in the parent computational domain.
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.windows import from_bounds
    with rasterio.open(ROOT/'geo/.cache/etopo.tif') as raster:
        z=raster.read(1,window=from_bounds(*OUTER,transform=raster.transform),
                      out_shape=(h,w),resampling=Resampling.average,masked=True)
        if z.mask.any() or not np.isfinite(z).all():
            raise ValueError('Incomplete ETOPO source coverage')
    (folder/"bed.json").write_text(json.dumps(dict(width=w,height=h,bounds=OUTER,source="NOAA ETOPO 2022 15 arcsec averaged to 30 arcsec"))+"\n")
    z.data.astype('<f4').tofile(folder/'bed.f32')
    np.where(z<0,0,2).astype('u1').tofile(folder/'mask.u8')


def initialize(folder,bounds,w,h):
    from source import make_source
    request=json.loads((HERE/'mega.json').read_text())
    fault,source=make_source(request)
    x,y,dx,dy=grid(bounds,w,h)
    z=np.fromfile(folder/'bed.f32','<f4').reshape(h,w)
    # GeoClaw uses south-to-north coordinates. Revert to the solver's north-first rows.
    parts=[]
    for chunk in np.array_split(y[::-1],8):
        parts.append(fault.okada(x,chunk,set_dtopo=False).dZ[0].astype('<f4'))
    dz=np.concatenate(parts)[::-1]
    if not np.isfinite(dz).all() or dz.shape!=z.shape:
        raise ValueError('Unusable Okada deformation')
    dz.tofile(folder/'init.f32')
    source.update({'bounds':list(bounds),'request':request,
                   'marineDisplacementM':[float(dz[z<0].min()),float(dz[z<0].max())],
                   'initialDryMarineCells':int(((z<0)&(dz<=z)).sum())})
    (folder/'source.json').write_text(json.dumps(source,indent=2)+'\n')
    print(folder.name,source['marineDisplacementM'],dx,dy,flush=True)
    return dx,dy


def run(folder,w,h,dx,dy,step,threads,mode):
    compiler=os.environ.get('CXX') or shutil.which('g++-14') or 'g++'
    exe=folder/'solver'
    subprocess.run([compiler,'-O3','-std=c++17','-march=native','-fno-math-errno','-fopenmp',
                    HERE/'solver.cpp','-o',exe],check=True)
    start=time.perf_counter()
    (folder/'solver.json').unlink(missing_ok=True)
    subprocess.run([exe,str(w),str(h),str(dx),str(dy),str(END),str(step),'0',str(threads),mode],
                   cwd=folder,check=True)
    print(f'Elapsed {time.perf_counter()-start:.1f} s',flush=True)


def main():
    p=argparse.ArgumentParser()
    p.add_argument('phase',choices=['outer','inner'])
    p.add_argument('--threads',type=int,default=5)
    args=p.parse_args()
    folder=WORK/args.phase
    folder.mkdir(parents=True,exist_ok=True)
    if args.phase=='outer':
        subprocess.run([ROOT/'geo/.venv/bin/python','-c',
                        'from mega import outer_bed,WORK,WIDTH,HEIGHT; outer_bed(WORK/"outer",WIDTH,HEIGHT)'],
                       cwd=HERE,check=True)
        dx,dy=initialize(folder,OUTER,WIDTH,HEIGHT)
        run(folder,WIDTH,HEIGHT,dx,dy,20,args.threads,'outer')
    else:
        for name in ('bed.f32','bed.json','mask.u8'):
            shutil.copyfile(ROOT/'.cache/c-swe'/name,folder/name)
        dx,dy=initialize(folder,INNER,1200,1040)
        from nest import drive
        drive(WORK/'outer',folder,INNER,1200,1040)
        run(folder,1200,1040,dx,dy,20,args.threads,'inner')


if __name__=='__main__':
    main()
