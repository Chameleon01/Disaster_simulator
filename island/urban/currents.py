"""Pack onshore depth-averaged velocities for the detailed mega streets."""
from pathlib import Path
import gzip
import json
import numpy as np

root = Path(__file__).resolve().parents[2]
field=root/'public/coast/mega'
out=root/'public/island/backwash'
cache=root/'.cache/c-mega/inner'

def currents():
    meta=json.loads((field/'manifest.json').read_text())
    index=np.frombuffer(gzip.decompress((field/meta['files']['indices']['file']).read_bytes()),dtype='<u4')
    frames,count=meta['frames'],meta['width']*meta['height']
    raw=np.memmap(cache/'uv.i16', mode='r', dtype='<i2',shape=(frames,count,2))
    uv=np.empty((frames,len(index),2),dtype='i1')
    for t in range(frames):
        uv[t]=np.clip(np.rint(raw[t,index,:]/125),-127,127)
    # Columns are exactly those of the regional sparse depth texture.
    out.mkdir(exist_ok=True,parents=True)
    (out/'currents.i8.gz').write_bytes(gzip.compress(uv.tobytes(),compresslevel=5,mtime=0))
    print(frames,len(index),uv.min(),uv.max(),(out/'currents.i8.gz').stat().st_size)

if __name__=='__main__':
    currents()
