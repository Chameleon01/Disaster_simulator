"""Make a seamless numerical slope LUT for the water material (no weather data)."""
from pathlib import Path
import numpy as np
n=512
rng=np.random.default_rng(77)
y,x=np.meshgrid(np.fft.fftfreq(n),np.fft.fftfreq(n),indexing='ij')
p=(x*.8-y*.6)**2*.6+(x*.6+y*.8)**2*2
spectrum=np.exp(-.00026/(p+1e-8))*(p+.00005)**-1.85*np.exp(-4*p)
f=np.fft.fft2(rng.normal(size=(n,n)))*np.sqrt(spectrum)
fields=[np.fft.ifft2(f*v).real for v in (x*1j,y*1j,1,-p)]
data=np.stack([np.clip(128+v/v.std()*39,0,255).astype('u1') for v in fields],axis=2)
Path('public/earth/sea.bin').write_bytes(data.tobytes())
