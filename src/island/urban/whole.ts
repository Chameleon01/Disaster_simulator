import * as T from 'three'
import type {Earth} from '../../earth'
import type {buildTile} from '../geometry'
import type {Site} from '../terrain'
import type {Sight} from '../tiles'
import {buildOverview,overviewLimitKm,overviewNearKm} from './overview'
import type {UrbanStatus} from './types'

const blockPath='/island/blocks/'
const step=.01, detailLimitKm=5.4, never=65535
const width=1200,height=1040
// C's cell edges in absolute microdegrees, with rows running north to south.
const west=115720000,south=-9095000,east=116820000,north=-8140000
const cellWidthM=101

type Tile=Awaited<ReturnType<typeof buildTile>>
type Block={col:number,row:number,count:number,offset:number}
type Index={west:number,south:number,total:number,tiles:Map<string,Block>}
type Candidate={block:Block,distance:number}
type Pending={controller:AbortController,tile?:Tile,ids?:number[],arrived?:number,failed?:boolean}
type Thresholds={times:Uint16Array,cumulative:Uint32Array}
type Overview=Awaited<ReturnType<typeof buildOverview>>

function key(col:number,row:number){return col+'-'+row}

async function bytesAt(path:string,signal:AbortSignal){
  const response=await fetch(path,{signal})
  if(!response.ok||response.headers.get('content-type')?.includes('text/html'))
    throw Error('Risorsa di Lombok non disponibile · '+path)
  let bytes=await response.arrayBuffer()
  // A server can decode the gzip before passing the response to fetch.
  if(bytes.byteLength>=2&&new DataView(bytes).getUint16(0)===0x1f8b){
    bytes=await new Response(new Blob([bytes]).stream()
      .pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  }
  signal.throwIfAborted()
  return bytes
}

function decodeIndex(bytes:ArrayBuffer):Index{
  const raw=JSON.parse(new TextDecoder().decode(bytes))
  if(!raw||raw.step!==step||!Number.isFinite(raw.west)||!Number.isFinite(raw.south)||
    Math.abs(raw.west)>180||Math.abs(raw.south)>90||!Array.isArray(raw.tiles)||
    !Number.isSafeInteger(raw.total)||raw.total<0)
    throw Error('Indice delle impronte di Lombok non valido')
  const tiles=new Map<string,Block>()
  let offset=0
  // Offset follows the wire order, independently of spatial sorting.
  for(const entry of raw.tiles){
    const {col,row,count}=entry
    if(!Number.isSafeInteger(col)||!Number.isSafeInteger(row)||
      !Number.isSafeInteger(count)||count<1||tiles.has(key(col,row)))
      throw Error('Tassello di Lombok non valido')
    tiles.set(key(col,row),{col,row,count,offset})
    offset+=count
  }
  if(offset!==raw.total)throw Error('Totale delle impronte di Lombok incoerente')
  return {west:raw.west,south:raw.south,total:raw.total,tiles}
}

function decodeBlock(bytes:ArrayBuffer,{count}:Block){
  const raw=JSON.parse(new TextDecoder().decode(bytes))
  if(!Array.isArray(raw?.houses)||raw.houses.length!==count)
    throw Error('Conteggio delle impronte del tassello incoerente')
  for(const h of raw.houses){
    if(!Array.isArray(h)||h.length<10||h.length>2052||h.length%2||!h.every(Number.isSafeInteger)||
      h[0]<1||h[1]<10||h[1]>1600||h[2]<0||h[2]>2||h[3]<0||h[3]>1||h[3]===1&&h.length!==12)
      throw Error('Impronta di Lombok non valida')
  }
  const roads:number[][]=raw.roads??[]
  if(!Array.isArray(roads)||roads.length>50000||roads.some(r=>
    !Array.isArray(r)||r.length<5||r.length%2!==1||r.length>10000||
    !r.every(v=>Number.isSafeInteger(v)&&v>=-1&&v<=10001)||r[0]<1||r[0]>24))
    throw Error('Rete viaria di Lombok non valida')
  return {houses:raw.houses as number[][],roads}
}

async function decodeThresholds(
  points:DataView,load:ArrayBuffer,total:number,signal:AbortSignal,durationS:number,
):Promise<Thresholds>{
  if(points.byteLength!==8*total||load.byteLength!==2*width*height)
    throw Error('Dimensioni dei dati di carico di Lombok incoerenti')
  const grid=new DataView(load)
  const times=new Uint16Array(total).fill(never)
  const cumulative=new Uint32Array(durationS+1)
  let tick=performance.now()
  for(let i=0;i<total;i++){
    const lon=points.getInt32(i*8,true),lat=points.getInt32(i*8+4,true)
    if(lon>=west&&lon<east&&lat>south&&lat<=north){
      const x=Math.floor((lon-west)*width/(east-west))
      const y=Math.floor((north-lat)*height/(north-south))
      const t=grid.getUint16(2*(y*width+x),true)
      if(t<=durationS){times[i]=t;cumulative[t]++}
    }
    if(i%8192===8191&&performance.now()-tick>3){
      await new Promise(requestAnimationFrame)
      signal.throwIfAborted()
      tick=performance.now()
    }
  }
  for(let i=1;i<cumulative.length;i++)cumulative[i]+=cumulative[i-1]
  return {times,cumulative}
}

function select(index:Index,{lon,lat,dist}:Sight,mobile:boolean){
  const radius=Math.min(3.4,.9+dist)
  const northKm=111.195,eastKm=northKm*Math.cos(lat*Math.PI/180)
  if(Math.abs(lon)>180||Math.abs(lat)>90||eastKm<1)return []
  const x=(lon-index.west)/step-.5,y=(lat-index.south)/step-.5
  const dc=radius/(step*eastKm),dr=radius/(step*northKm)
  const candidates:Candidate[]=[]
  for(let row=Math.ceil(y-dr);row<=Math.floor(y+dr);row++){
    for(let col=Math.ceil(x-dc);col<=Math.floor(x+dc);col++){
      const block=index.tiles.get(key(col,row))
      if(!block)continue
      const distance=Math.hypot((col-x)*step*eastKm,(row-y)*step*northKm)
      if(distance<=radius)candidates.push({block,distance})
    }
  }
  candidates.sort((a,b)=>a.distance-b.distance)
  const selected:Candidate[]=[]
  const limit=mobile?8:12,budget=mobile?6500:11000
  let count=0
  for(const candidate of candidates){
    if(selected.length===limit)break
    const next=count+candidate.block.count
    if(next>budget)continue
    selected.push(candidate)
    count=next
  }
  return selected
}

export function createWhole(earth:Earth,notify:(s:string)=>void,scenario:'island'|'mega'='island'){
  const durationS=scenario==='mega'?7200:2400
  const root=new T.Group()
  root.name='Impronte OSM · Lombok'
  const cache=new Map<Block,Pending>()
  let index:Index|undefined,thresholds:Thresholds|undefined
  let points:DataView|undefined,overview:Overview|undefined,building:AbortController|undefined
  let overviewFailed=false
  let loading:AbortController|undefined,active=false,failed=false,disposed=false,tileWarning=false
  let selected:Candidate[]=[],sight:Sight|undefined,mobile=false
  let time=0,eventsDirty=true,impactEvents:ReadonlyMap<string,number>|null=null

  function clearTiles(){
    for(const [block,slot] of cache){
      slot.controller.abort()
      slot.tile?.dispose()
      overview?.setDetail(block.offset,0)
    }
    cache.clear()
    selected=[]
    sight=undefined
    eventsDirty=true
    impactEvents=null
    root.removeFromParent()
  }

  function leave(){
    active=false
    loading?.abort()
    loading=undefined
    building?.abort()
    building=undefined
    overview?.update(null)
    clearTiles()
  }

  function ensureOverview(){
    const {dist}=earth.pose
    if(overview||overviewFailed||building||!index||!thresholds||!points||
      !earth.uniforms.hasFine.value||!(dist>overviewNearKm&&dist<overviewLimitKm))return
    const request=new AbortController()
    const {signal}=request
    building=request
    const catalog={west:index.west,south:index.south,blocks:index.tiles.values()}
    void buildOverview(earth,catalog,points,thresholds.times,signal).then(result=>{
      if(signal.aborted){result.dispose();return}
      overview=result
      points=undefined
      updateOverview()
    }).catch(()=>{
      if(signal.aborted)return
      overviewFailed=true
      notify('Vista panoramica delle impronte di Lombok non disponibile.')
    }).finally(()=>{
      if(building===request)building=undefined
    })
  }

  function updateOverview(){
    if(!overview)return
    const now=performance.now(),{dist}=earth.pose
    const close=1-T.MathUtils.smoothstep(dist,2.6,5.4)
    for(const [block,slot] of cache)if(slot.arrived!==undefined){
      overview.setDetail(block.offset,close*T.MathUtils.smoothstep(now-slot.arrived,0,350))
    }
    overview.update(time)
  }

  function loadIndexAndThresholds(){
    const request=new AbortController()
    const {signal}=request
    loading=request
    const catalog=index?Promise.resolve(index):bytesAt(blockPath+'index.json',signal)
      .then(bytes=>index=decodeIndex(bytes))
    void Promise.allSettled([
      catalog,bytesAt(blockPath+'centres.i32.gz',signal),bytesAt('/coast/'+scenario+'/load-threshold.u16.gz',signal),
    ]).then(async ([data,centres,load])=>{
      signal.throwIfAborted()
      if(data.status==='rejected'||centres.status==='rejected'||load.status==='rejected')
        throw Error('Risorse di carico di Lombok incomplete')
      const centroids=new DataView(centres.value)
      const dataSet=await decodeThresholds(centroids,load.value,data.value.total,signal,durationS)
      if(signal.aborted)return
      points=centroids
      thresholds=dataSet
      eventsDirty=true
      ensureOverview()
    }).catch(()=>{
      if(signal.aborted)return
      failed=true
      notify('Dati di carico delle impronte di Lombok non disponibili.')
    }).finally(()=>{
      if(loading===request)loading=undefined
    })
  }

  async function loadTile(data:Index,{block,distance}:Candidate,slot:Pending){
    const {signal}=slot.controller
    const {col,row}=block
    const id=key(col,row)
    try{
      const [bytes,geometry]=await Promise.all([
        bytesAt(blockPath+id+'.json.gz',signal),import('../geometry'),
      ])
      signal.throwIfAborted()
      const {houses,roads}=decodeBlock(bytes,block)
      const west=data.west+col*step,south=data.south+row*step
      const site:Site={id:'lombok/'+id,name:'Lombok',west,south,
        lon:west+step/2,lat:south+step/2,cols:1,rows:1}
      const tile=await geometry.buildTile(site,{
        version:1,site:site.id,col:0,row:0,houses,roads,details:[],
      },earth,signal)
      if(signal.aborted){tile.dispose();return}
      slot.tile=tile
      slot.ids=houses.map(h=>h[0])
      slot.arrived=performance.now()
      tile.show(distance,earth.pose.dist)
      root.add(tile.group)
      if(!root.parent)earth.scene.add(root)
      eventsDirty=true
    }catch{
      if(signal.aborted)return
      slot.failed=true
      if(!tileWarning){
        tileWarning=true
        notify('Alcune impronte di Lombok non sono disponibili.')
      }
    }
  }

  function stream(data:Index){
    const {pose}=earth
    const small=globalThis.innerWidth<760
    if(!sight||mobile!==small||Math.abs(sight.lon-pose.lon)>.0004||Math.abs(sight.lat-pose.lat)>.0004||
      Math.abs(sight.dist-pose.dist)>Math.max(.04,sight.dist*.06)){
      sight={lon:pose.lon,lat:pose.lat,dist:pose.dist}
      mobile=small
      selected=select(data,sight,mobile)
      const wanted=new Set(selected.map(candidate=>candidate.block))
      for(const [block,slot] of cache){
        if(wanted.has(block))continue
        slot.controller.abort()
        slot.tile?.dispose()
        overview?.setDetail(block.offset,0)
        cache.delete(block)
        eventsDirty=true
      }
    }
    let pending=0
    for(const slot of cache.values())if(!slot.tile&&!slot.failed)pending++
    for(const candidate of selected){
      const slot=cache.get(candidate.block)
      if(slot)slot.tile?.show(candidate.distance,pose.dist)
      else if(pending<2){
        const entry={controller:new AbortController()}
        cache.set(candidate.block,entry)
        pending++
        void loadTile(data,candidate,entry)
      }
    }
  }

  return {
    update(t:number|null){
      if(disposed)return
      if(t===null){
        if(active)leave()
        return
      }
      if(!active){
        active=true
        failed=tileWarning=false
        overviewFailed=false
      }
      time=t
      if(!thresholds&&!loading&&!failed)loadIndexAndThresholds()
      const {lon,lat,dist}=earth.pose
      if(index&&earth.uniforms.hasFine.value&&Number.isFinite(lon)&&Number.isFinite(lat)&&
        dist>=0&&dist<detailLimitKm)stream(index)
      else if(sight)clearTiles()
      ensureOverview()
      updateOverview()
    },
    status():UrbanStatus{
      const total=active&&thresholds?index?.total??-1:-1
      const ready=total>=0
      const at=Number.isFinite(time)?Math.floor(time):-1
      const collapsed=thresholds&&ready?(at<0?0:thresholds.cumulative[Math.min(at,durationS)]):-1
      return {ready,failed:active&&failed,collapsed,total,peakDepth:-1,dx:ready?cellWidthM:-1,amplitude:-1}
    },
    onset(id:string,blockId?:string,ordinal?:number){
      const block=blockId&&index?.tiles.get(blockId)
      if(!thresholds||!block||ordinal===undefined||ordinal<0||ordinal>=block.count)return Infinity
      const value=thresholds.times[block.offset+ordinal]
      return value===never?Infinity:value
    },
    events():ReadonlyMap<string,number>|null{
      if(!active||!thresholds)return null
      if(eventsDirty){
        const map=new Map<string,number>()
        const {times}=thresholds
        for(const [block,slot] of cache)slot.ids?.forEach((id,i)=>{
          const t=times[block.offset+i]
          if(t!==never)map.set(String(id),t)
        })
        impactEvents=map
        eventsDirty=false
      }
      return impactEvents
    },
    dispose(){
      leave()
      disposed=true
      index=thresholds=undefined
      points=undefined
      overview?.dispose()
      overview=undefined
    },
  }
}
