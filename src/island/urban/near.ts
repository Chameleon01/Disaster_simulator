import * as T from 'three'
import type {Earth} from '../../earth'
import {turbulence} from './texture'
import {bindIslandDepth,clearDepth} from './hydro/depth'
import {waveGrid} from './hydro/grid'
import {createHorizon} from './hydro/horizon'
import {createBore,cellLon,cellLat} from './hydro/bore'
import {createRollers} from './rollers'
import vertexShader from './hydro/ocean.vert?raw'
import fragmentShader from './hydro/ocean.frag?raw'

type Fields=Parameters<typeof createBore>[1] & Record<string,T.IUniform>
function makeSurface(earth:Earth,u:Fields,cx:number,cy:number,range:number){
  const bore=createBore(earth,u)
  const material=new T.ShaderMaterial({
    uniforms:{...u,megaNear:earth.uniforms.megaNear,crestTimes:{value:bore.crest},
      replayTime:{value:0},ripples:{value:turbulence()}},
    vertexShader,fragmentShader,transparent:true,depthWrite:false,
    polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,
  })
  const {geometry,group}=waveGrid(earth,cx,cy,range)
  const mesh=new T.Mesh(geometry,material)
  mesh.name='Superficie SWE di Lombok'
  mesh.frustumCulled=false
  mesh.renderOrder=3
  group.add(mesh)
  earth.scene.add(group)
  const rollers=createRollers(group)
  function update(t:number,blend:number,x:number,y:number,rangeM:number){
    if(Math.hypot((cx-x)*100.78,(cy-y)*102.11)>T.MathUtils.clamp(rangeM*.22,26,240)
       ||(rangeM<1250)!==(range<1250)){
      cx=x;cy=y;range=rangeM
      const grid=waveGrid(earth,cx,cy,rangeM)
      mesh.geometry.dispose()
      mesh.geometry=grid.geometry
      group.matrix.copy(grid.group.matrix)
      group.matrixWorldNeedsUpdate=true
    }
    u.islandNear.value=blend
    earth.uniforms.megaNear.value=blend*u.islandOuterEnabled.value
    material.uniforms.replayTime.value=t
    bore.setTime(t)
    bindIslandDepth(u.islandLand.value,u.islandSea.value,u.islandMask.value,u.islandMix.value,
      u.islandFlow.value,earth.uniforms.megaNear.value,u.islandBed.value,u.islandSeaFlow.value,bore.shown)
    rollers.update(bore.rollers(cx,cy,rangeM),t,rangeM)
  }
  return {owner:u.islandNear,update,dispose(){
    clearDepth()
    u.islandNear.value=0
    earth.uniforms.megaNear.value=0
    rollers.dispose()
    group.removeFromParent()
    mesh.geometry.dispose()
    material.uniforms.ripples.value.dispose()
    material.dispose()
    bore.dispose()
  }}
}

export function createIslandSurface(earth:Earth){
  let surface:ReturnType<typeof makeSurface>|undefined
  let horizon:ReturnType<typeof createHorizon>|undefined
  function drop(){
    surface?.dispose();surface=undefined
  }
  function clear(){
    drop()
    horizon?.dispose();horizon=undefined
  }
  function update(t:number){
    const {dist,lon,lat}=earth.pose
    const blend=1-T.MathUtils.smoothstep(dist,2.7,5)
    const cx=(lon-115.72)/cellLon,cy=(lat+9.095)/cellLat
    if(blend<=0||cx<0||cx>1200||cy<0||cy>1040){clear();return}
    horizon??=createHorizon(earth)
    horizon.update()
    const overlay=earth.scene.getObjectByName('Regional SWE field overlay')
    if(!earth.uniforms.hasFine.value||!(overlay instanceof T.Mesh)||
       !(overlay.material instanceof T.ShaderMaterial)||!overlay.visible){drop();return}
    const u=overlay.material.uniforms as Fields
    if(!u.islandNear||!u.islandSurface||!u.islandArrival){drop();return}
    if(surface&&surface.owner!==u.islandNear)drop()
    surface??=makeSurface(earth,u,cx,cy,dist*1000)
    surface.update(t,blend,cx,cy,dist*1000)
  }
  return {update,clear}
}
