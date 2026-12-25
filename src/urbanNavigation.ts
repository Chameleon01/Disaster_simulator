import {megaPhases,megaSource} from './coast/mega'
import streets from './streetSpots.json'
import type {Flight} from './flight'

export type StreetSpot={
  lon:number,lat:number,yaw:number,t:number,tDry:number,x?:number,north?:number
}
export const streetSpots:Record<string,readonly StreetSpot[]>=streets
export function nearestStreet(lon:number,lat:number){
  let best='ampenan',distance=Infinity
  for(const [key,points] of Object.entries(streetSpots)){
    const d=Math.hypot((points[0].lon-lon)*.988,points[0].lat-lat)
    if(d<distance){best=key;distance=d}
  }
  return best
}
export function streetPosition(spot:StreetSpot,bay:boolean):[number,number]{
  // Bay meshes use offsets from their original UTM anchor instead of a spherical Earth.
  return bay&&spot.x!==undefined&&spot.north!==undefined?
    [116.28+spot.x/109995,-8.899+spot.north/110605]:[spot.lon,spot.lat]
}
export function lookAtStreet(flight:Flight,spot:StreetSpot,range:number,instant=false){
  const [lon,lat]=streetPosition(spot,flight.urbanBay)
  flight.streetView(lon,lat,spot.yaw,range,instant)
}
export function timeAtStreet(spot:StreetSpot,mega:boolean){
  const arrival=mega?megaPhases(spot.lon,spot.lat).arrival:spot.tDry
  return arrival===null?0:Math.max(0,Math.floor(arrival)-(mega?45:18))
}
export function sourceView(flight:Flight,instant=false){
  const {longitude,latitude,lengthKm}=megaSource
  flight.offsetPitch=-40
  flight.offsetYaw=21
  flight.focusIsland(longitude,latitude+.28,lengthKm*1700*Math.max(.76,innerHeight/innerWidth),instant)
  flight.orient(0,18,instant)
}

// Curated viewpoints in the same regional field. These are camera cues in
// simulation seconds, separate from the 5 km phase statistics and local tests.
export const megaImpacts=[
  {city:'kuta',name:'Kuta',lon:116.2808077,lat:-8.8908724,range:39,yaw:188.2,tilt:49,time:815},
  {city:'',name:'Costa sud',lon:116.5062519,lat:-8.8904456,range:44,yaw:110.8,tilt:49,time:880},
  {city:'ampenan',name:'Ampenan',lon:116.0731305,lat:-8.5633428,range:37,yaw:0,tilt:43,time:1680}
] as const
export const megaBeach={city:'kuta',name:'Kuta',lon:116.28853,lat:-8.89492,range:52,yaw:7,tilt:47,time:753}
