"""CC0 materials for the illustrative beach scene, from Poly Haven."""
import json,hashlib,concurrent.futures,subprocess,time
from pathlib import Path
out=Path('public/street/mats')
out.mkdir(parents=True,exist_ok=True)
specs={'sand':'coast_sand_01','road':'asphalt_02','walk':'herringbone_pavement_02','bark':'palm_tree_bark','stone':'concrete_pavement','wood':'wood_table_001','stucco':'rough_plaster_broken','sky':'kloofendal_48d_partly_cloudy_puresky','grass':'leafy_grass'}
def get(url,file):
 if not file.exists():
  subprocess.run(['curl','-fLsS','--max-time','60','--retry','2','-H','User-Agent: Strata 3D local educational demo',url,'-o',str(file)],check=True)
def download(pair):
 name,key=pair
 js=Path('.cache/'+key+'.json')
 get('https://api.polyhaven.com/files/'+key,js)
 variants=json.loads(js.read_text())
 results={}
 tex=[('Diffuse','diff','jpg'),('nor_gl','normal','jpg'),('Rough','rough','jpg')] if name!='sky' else [('hdri','sky','hdr')]
 for kind,suffix,ext in tex:
  res=('2k' if name in ['sky','sand','walk','road','bark'] and suffix!='rough' else '1k')
  meta=variants[kind][res][ext]
  p=out/(name+'-'+suffix+'.'+ext)
  get(meta['url'],p)
  assert hashlib.md5(p.read_bytes()).hexdigest()==meta['md5']
  results[p.name]=dict(url=meta['url'],source='https://polyhaven.com/a/'+key,sha256=hashlib.sha256(p.read_bytes()).hexdigest(),license='CC0')
  print(p,flush=True)
 return results
with concurrent.futures.ThreadPoolExecutor(6) as pool:
 results={}
 for job in [pool.submit(download,x) for x in specs.items()]:
  try:results.update(job.result())
  except Exception as exc:print(str(exc),flush=True)
 (out/'assets.json').write_text(json.dumps(results,indent=2))
