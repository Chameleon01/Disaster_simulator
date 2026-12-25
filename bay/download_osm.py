from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import os, re, subprocess, tempfile

root = Path(__file__).resolve().parent
url = "https://download.geofabrik.de/asia/indonesia/nusa-tenggara/nusa-tenggara-261224.osm.pbf"
size = 178023562
chunk = 7_500_000
temp = Path(tempfile.mkdtemp(dir=root,prefix=".parts-"))
def fetch(start):
    end = min(start+chunk,size)-1
    local = temp / f"part-{start}"
    head = temp / f"headers-{start}"
    subprocess.run(["curl","-fSsL","--max-time","55","--retry","2","--range",f"{start}-{end}","-D",str(head),"-o",str(local),f"{url}?chunk={start}"],check=True)
    if local.stat().st_size != end + 1 - start or f"content-range: bytes {start}-{end}/{size}" not in head.read_text().lower():
        raise ValueError(f"Bad OSM byte range: {start}-{end}")
    print("OSM acquired",start,end,flush=True)
    return local
with ThreadPoolExecutor(max_workers=16) as e:
    parts = list(e.map(fetch,range(0,size,chunk)))
with (temp / "joined").open("wb") as f:
    for part in parts:
        f.write(part.read_bytes())
os.replace(temp/"joined",root/"osm.pbf")
import shutil
shutil.rmtree(temp)
