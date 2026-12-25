/** Hypothetical upper-limit case. Source checked against the Okada manifest. */
export const megaStart = 0
export const megaDuration = 7200
export const megaSource = {
  longitude: 116.28, latitude: -9.55, magnitude: 9.3,
  lengthKm: 420, widthKm: 140, topDepthKm: 5,
  strikeDeg: 270, dipDeg: 15, rakeDeg: 90,
  slipM: 29.815541408959536,
  faultPolygon: [
    [114.367140130642, -10.158408813794036], [114.367140130642, -8.941591186205965],
    [118.192859869358, -8.941591186205965], [118.192859869358, -10.158408813794036],
  ] as [number,number][],
}

export type MegaPhases = {drawdown:number|null,arrival:number|null,retreat:number|null}
import phases from './megaPhases.json'

type PhaseSite = {lon:number,lat:number,drawdown:number|null,arrival:number|null,retreat:number|null}
const phaseSites = (phases as {sites?:Record<string,PhaseSite>}).sites ?? {}

/** Return the measured phase times for the closest coastal replay station. */
export function megaPhases(lon:number,lat:number):MegaPhases{
  if(!Number.isFinite(lon)||!Number.isFinite(lat))return {drawdown:null,arrival:null,retreat:null}
  let nearest:PhaseSite|undefined
  let best=Infinity
  for(const site of Object.values(phaseSites)){
    const dy=(site.lat-lat)*111.195
    const dx=(site.lon-lon)*111.195*Math.cos((lat+site.lat)*Math.PI/360)
    const distance=dx*dx+dy*dy
    if(distance<best){best=distance;nearest=site}
  }
  return nearest?{drawdown:nearest.drawdown,arrival:nearest.arrival,retreat:nearest.retreat}:
    {drawdown:null,arrival:null,retreat:null}
}
