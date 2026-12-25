export type Grid = {west:number;south:number;east:number;north:number;width:number;height:number}
export type Station = {
  id:string; name:string; latitude:number; longitude:number; depthM:number; etaM:number[]
  arrivalS:number|null; peakS:number; peakM:number; x?:number; y?:number; observedM?:number[]; rmseM?:number
}
export type Traces = {timesS:number[]; stations:Station[]}
type Raster = {url:string; scaleM:number}
export type Manifest = {
  grid:Grid
  eta:Raster & {dryValue:number; timesS:number[]}
  topography:Raster
  probes:{url:string}
  source:{epicenter:[number,number];faultPolygon:[number,number][]}
}
export type Replay = {meta:Manifest; traces:Traces; eta:Int16Array; elevation:Int16Array}
export type Terrain = {bounds:number[]; elevation:{file:string;width:number;height:number;min:number;max:number;units:string};texture:{file:string};coast:{file:string}}

export const scenarios = {
  h77:{title:'Lombok',location:'Indonesia',date:'19 agosto 1977',category:'Tsunami',start:1650,rate:30,rates:[1,5,15,30,60,120],source:'H77 · GeoClaw',path:'/sim/h77.json'},
  street:{title:'Kuta',location:'Lungomare',date:'Scena illustrativa',category:'Tsunami',start:0,rate:1,rates:[.25,.5,1,2,4],source:'Spiaggia sintetica',path:'/street/bore.i16.gz'},
  monai:{title:'Monai',location:'Giappone',date:'Vasca in scala 1∶400',category:'Laboratorio',start:13.7,rate:1,rates:[.1,.25,.5,1,2],source:'CRIEPI · NOAA',path:'/lab/monai.json'}
} as const
export type Scenario = keyof typeof scenarios
export const clamp=(x:number,min:number,max:number)=>Math.min(max,Math.max(x,min))
export function bracket(times:number[],t:number) {
  let i=0,j=times.length-1
  while(j-i>1){const k=(i+j)>>1;if(times[k]>t)j=k;else i=k}
  return {i,j,f:clamp((t-times[i])/(times[j]-times[i]),0,1)}
}
export function sample(t:number,ts:number[],vs:number[]){
  const {i,j,f}=bracket(ts,t)
  return vs[i]*(1-f)+vs[j]*f
}
export function verifyElevation(data:Int16Array,width:number,height:number,min:number,max:number) {
  if(data.length!==width*height || min< -11500 || max>9000 || !(min<0 && max>0)) throw Error('Dimensioni o intervallo altimetrico non validi')
  let lo=Infinity,hi=-Infinity
  for(let i=0;i<data.length;i++){lo=Math.min(lo,data[i]);hi=Math.max(hi,data[i])}
  if(lo<min||hi>max||lo>=0||hi<=0)throw Error('Quote fuori intervallo. Dettaglio disattivato.')
}
export function verifyTrace({stations,timesS}:Traces){
  if(stations.length!==3 || timesS.length<2 || timesS.some((t,i)=>!Number.isFinite(t)||i>0&&t<=timesS[i-1])
   ||stations.some(p=>p.etaM.length!==timesS.length||p.etaM.some(v=>!Number.isFinite(v))))throw Error('Serie temporali incomplete')
}
export async function get(url:string){
  const r=await fetch(url)
  if(!r.ok || r.headers.get('content-type')?.includes('text/html'))throw Error('Risorsa non disponibile · '+url)
  return r
}
export async function readJson<T>(url:string):Promise<T>{return (await get(url)).json()}
export async function unpack(url:string){
  const r=await get(url)
  if(!r.body)throw Error('Dati mancanti')
  // A static server may already have supplied Content-Encoding: gzip.
  const bytes=await r.arrayBuffer()
  if(new DataView(bytes).getUint16(0)!==0x1f8b)return new Int16Array(bytes)
  const result=new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')))
  return new Int16Array(await result.arrayBuffer())
}
export async function loadH77(path:string=scenarios.h77.path):Promise<Replay>{
  const meta=await readJson<Manifest>(path)
  const [eta,elevation,traces]=await Promise.all([unpack(meta.eta.url),unpack(meta.topography.url),readJson<Traces>(meta.probes.url)])
  const {width,height}=meta.grid
  verifyElevation(elevation,width,height,-11500,9000)
  verifyTrace(traces)
  if(eta.length!==width*height*meta.eta.timesS.length||meta.eta.timesS.length<2||!meta.eta.scaleM)throw Error('Campo oceanico incompleto')
  return {meta,eta,elevation,traces}
}
export function formatTime(s:number,lab=false) {
  if(lab)return s.toFixed(1).replace('.',',')+' s'
  const pad=(n:number)=>Math.floor(n).toString().padStart(2,'0')
  return [pad(s/3600),pad(s%3600/60),pad(s%60)].join(':')
}
export function signed(v:number,precision=2){
  const num=Math.abs(v).toFixed(precision)
  return (Number(num)===0?'':v>0?'+':'−')+num.replace('.',',')
}
