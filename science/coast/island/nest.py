"""One-way forcing of the open fine-grid edges from the parent SWE solution."""
import json
import numpy as np


def drive(parent,child,bounds,w,h):
    meta=json.loads((parent/'solver.json').read_text())
    n=1+meta['durationS']//meta['stepS']
    rows,cols=meta['height'],meta['width']
    z=np.fromfile(parent/'bed.f32','<f4').reshape(rows,cols)
    zb=np.fromfile(child/'bed.f32','<f4').reshape(h,w)
    levels=np.memmap(parent/'frame.f32',mode='r',dtype='<f4',shape=(n,rows,cols))
    current=np.memmap(parent/'uv.i16',mode='r',dtype='<i2',shape=(n,rows,cols,2))
    west,south,east,north=bounds
    lo,bot,hi,top=json.loads((parent/'source.json').read_text())['bounds']
    x=west+(np.arange(w)+.5)*(east-west)/w
    y=north-(np.arange(h)+.5)*(north-south)/h
    # Inward normal components in the east/south solver convention.
    lines=[(y*0+west,y,zb[:,0],0,1),
           (y*0+east,y,zb[:,-1],0,-1),
           (x,x*0+north,zb[0,:],1,1),
           (x,x*0+south,zb[-1,:],1,-1)]
    edges=[]
    for lon,lat,bed,axis,sign in lines:
        u=(lon-lo)*cols/(hi-lo)-.5
        v=(top-lat)*rows/(top-bot)-.5
        i=u.astype(int); j=v.astype(int)
        a=u-i; b=v-j
        I=np.array([i,i+1,i,i+1])
        J=np.array([j,j,j+1,j+1])
        weights=np.array([(1-a)*(1-b),a*(1-b),(1-a)*b,a*b])
        wet=z[J,I]<0
        static=weights*wet
        d=np.maximum(0.,-bed.astype(float))
        values=np.zeros((n,len(i)),dtype='<f4')
        for t in range(n):
            H=levels[t,J,I].astype(float)
            wt=static*(H>.001)
            total=wt.sum(0)
            wt/=np.maximum(total,1.e-10)
            eta=(wt*(H+z[J,I])).sum(0)
            vn=(wt*current[t,J,I,axis]).sum(0)*(.001*sign)
            # Keep the child's own still-water depth. Only the incoming wave
            # characteristic is supplied. The other is obtained from inside.
            incoming=vn+2*(np.sqrt(9.81*np.maximum(0.,d+eta))-np.sqrt(9.81*d))
            values[t]=np.where((d>0)&(total>.01),incoming,0)
        edges.append(values)
    result=np.concatenate(edges,axis=1)
    if not np.isfinite(result).all(): raise ValueError('Non-finite incoming wave')
    result.astype('<f4').tofile(child/'edges.f32')
    print('Incoming invariant anomaly range in m/s',result.min(),result.max(),flush=True)
