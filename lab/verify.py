"""Compare 50 ms virtual samples against the three physical gauges (no time shift)."""
import csv, json, math, hashlib
from pathlib import Path
import xlrd
data = xlrd.open_workbook("lab/MonaiValley_WaveGages.xls").sheet_by_index(0)
rows = list(csv.reader(open(".cache/monai.csv")))
assert len(rows)==451
stations=[]
for j in range(1,4):
    a = [float(r[j]) for r in rows]
    b = [round(float(data.cell_value(k+1,j))/100,7) for k in range(len(rows))]
    assert max(abs(float(r[0])-float(data.cell_value(k+1,0))) for k,r in enumerate(rows)) < 1e-6
    err = math.sqrt(sum((x-y)**2 for x,y in zip(a,b))/len(a))
    print(j,"RMSE mm",err*1000,"max m",max(a),max(b))
    stations.append(dict(id="g"+str(j),name="Sonda "+str(j),x=4.522,y=[1.19,1.694,2.198][j-1],etaM=a,observedM=b,rmseM=err,peakS=a.index(max(a))*.05,peakM=max(a)))
path=Path('public/lab/monai.bin.gz')
assert path.exists()
hashes={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in [*Path("lab").glob("MonaiValley_*"),path,Path("lab/monai.cpp")]}
Path('public/lab/monai.json').write_text(json.dumps(dict(timesS=[float(r[0]) for r in rows],stations=stations,source='https://nctr.pmel.noaa.gov/benchmark/Laboratory/Laboratory_MonaiValley/index.html',hashes=hashes,grid=dict(width=393,height=244,stepM=.014,frameStepS=.1,scaleM=1e-5,dtS=.0025),model='First order hydrostatic FV, local Lax–Friedrichs. CRIEPI 1:400 tank. Uncalibrated.',layout='Int16 LE, bed then 226 depths, increasing Y then X (fast)')))
