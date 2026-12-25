import * as T from 'three'
import type {Earth} from '../../earth'
import type {BayView} from '../../bay'
import {localFrame} from '../projection'
import sites from '../sites.json'
import {createIslandSurface} from './near'
import {createDetail} from './detail'
import {createDrift} from './drift'
import {createWhole} from './whole'
import {setImpactMap} from './impact'
import {loadPlayback,type UrbanPlayback} from './playback'
import {loadDebris} from './debris'
import {createUrbanWater} from './water'
import type {UrbanGrid,UrbanStatus} from './types'
export type {UrbanStatus} from './types'

function placement(earth:Earth,grid:UrbanGrid,bay?:BayView){
  const [west,south,east,north]=grid.bounds
  if(grid.id==='kuta'){
    if(!bay)throw Error('Scena di Kuta assente')
    return {scene:bay.scene, group:new T.Group(),point:(u:number,v:number)=>{
      const x=west+u*(east-west),n=south+v*(north-south)
      return new T.Vector3(x,Math.max(0,bay.heightAt(x,n)),-n)
    }}
  }
  const s=sites.find(v=>v.id===grid.id)
  if(!s||west!==s.west||south!==s.south||Math.abs(east-west-s.cols*.006)>1e-7||
    Math.abs(north-south-s.rows*.006)>1e-7)throw Error('Estensione urbana incoerente')
  const frame=localFrame(s,{col:(s.cols-1)/2,row:(s.rows-1)/2},earth.groundMeters)
  return {scene:earth.scene,group:frame.group,
    point:(u:number,v:number)=>frame.point(u*s.cols*6000,v*s.rows*6000)}
}

function countAt(times:number[],t:number){
  let first=0,last=times.length
  while(first<last){
    const mid=(first+last)>>>1
    if(times[mid]<=t)first=mid+1
    else last=mid
  }
  return first
}

// Regional and local clocks are separate. Dropping a view also cancels packet
// fetches so that a late response can never attach to the next town.
export function createUrbanReplay(earth:Earth,notify:(text:string)=>void){
  const wide=createWhole(earth,notify),mega=createWhole(earth,notify,'mega')
  const surface=createIslandSurface(earth),detail=createDetail(earth),drift=createDrift(earth,notify)
  let whole=wide,clock=0
  let active:string|null=null,controller=new AbortController()
  let origin:ReturnType<typeof placement>|undefined,water:ReturnType<typeof createUrbanWater>|undefined
  let debris:Awaited<ReturnType<typeof loadDebris>>|undefined
  let playback:UrbanPlayback|undefined,times:number[]=[]
  let ready=false,failed=false,displayed=-1

  function clear(){
    controller.abort()
    detail.clear()
    if(active==='mega')drift.update(null)
    if(active==='lombok'||active==='mega'){
      whole.update(null)
      surface.clear()
      setImpactMap(earth.scene,null,0)
    }
    earth.scene.userData.wholeIsland=false
    if(origin){
      setImpactMap(origin.scene,null,0)
      origin.group.removeFromParent()
    }
    debris?.dispose();water?.dispose();playback?.dispose()
    playback=water=debris=origin=undefined
    times=[];ready=failed=false;displayed=-1;active=null
  }

  function failure(error:unknown,signal:AbortSignal){
    if(signal.aborted||failed)return
    failed=true;ready=false
    if(origin){
      origin.group.visible=false
      setImpactMap(origin.scene,null,0)
    }
    console.warn('Campo urbano non disponibile',error)
    notify('Impossibile caricare il replay urbano')
  }

  function enter(site:string){
    active=site
    if(site==='lombok'||site==='mega'){
      whole=site==='mega'?mega:wide
      earth.scene.userData.wholeIsland=true
      return
    }
    controller=new AbortController()
    const {signal}=controller
    void loadPlayback(site,signal).then(data=>{
      if(signal.aborted){data.dispose();return}
      playback=data
      times=Array.from(data.events.values()).sort((a,b)=>a-b)
    }).catch(error=>failure(error,signal))
  }

  function update(site:string|null,t:number,bay?:BayView){
    if(active!==site){
      clear()
      if(site)enter(site)
    }
    if(!site||failed)return
    if(site==='lombok'||site==='mega'){
      clock=t
      whole.update(t)
      surface.update(t)
      if(site==='mega')drift.update(t)
      const replaced=whole.status().ready?detail.update(site,t,whole.onset):undefined
      setImpactMap(earth.scene,detail.events(whole.events()),t,replaced)
      return
    }
    if(!playback)return
    const {signal}=controller
    try{
      const sample=playback.frame(t)
      ready=false
      if(!sample)return
      if(!origin||!water){
        if(site==='kuta'?!bay:!earth.uniforms.hasFine.value)return
        origin=placement(earth,playback.grid,bay)
        const {scene,group,point}=origin
        water=createUrbanWater(playback.grid,group,point)
        scene.add(group)
        void loadDebris(playback.grid,group,point,signal).then(layer=>{
          if(signal.aborted)layer.dispose()
          else debris=layer
        }).catch(error=>{
          if(!signal.aborted)console.warn('Detriti illustrativi non disponibili',error)
        })
      }
      water.update(sample.a,sample.b,sample.f,t)
      debris?.update(t)
      const events=playback.events
      const replaced=detail.update(site,t,id=>events.get(id)??Infinity,site==='kuta'?bay:undefined,
        {...sample,bounds:playback.grid.bounds})
      setImpactMap(origin.scene,events,t,replaced)
      displayed=countAt(times,t)
      ready=true
    }catch(error){failure(error,signal)}
  }
  function status():UrbanStatus{
    const detailLoading=detail.loading()
    if(active==='lombok'||active==='mega')return {...whole.status(),detailLoading,
      ...(active==='mega'?drift.stats(clock):null)}
    return {ready,failed,detailLoading,collapsed:displayed,total:playback?.total??-1,truncatedAtS:playback?.truncatedAtS??null,
      peakDepth:playback?.peakDepth??-1,dx:playback?.grid.dx??-1,amplitude:playback?.amplitude??-1}
  }
  return {update,status,dispose(){clear();wide.dispose();mega.dispose();drift.dispose()}}
}
