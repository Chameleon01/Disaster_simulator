/** Camera cues only. The water and the building loads always use the regional clock.
 * Along column 661 of the 1,200 × 1,040 field the signal rises offshore at 640–680 s.
 * Row 836 wets between 680 and 700 s. The waterfront load threshold follows at 704 s.
 * Aim slightly ahead of the rise to keep the dry street visible until inundation. */
export const waveStart=674
export const waveEnd=720
export const waveSpeed=2
export const waveDistrict={lon:116.3260286,lat:-8.9077696}
export const waveShore={lon:waveDistrict.lon,lat:-8.90905}

const ease=(t:number,from:number,to:number)=>{
  const u=Math.max(0,Math.min(1,(t-from)/(to-from)))
  return u*u*(3-2*u)
}
export function waveCamera(t:number,portrait=false){
  const travel=ease(Math.max(waveStart,t),660,708)
  const turn=ease(t,waveStart,waveEnd)
  const approach=ease(t,waveStart,712)
  return {
    lon:waveDistrict.lon,
    lat:waveDistrict.lat-(1-travel)*.00265,
    range:(148-60*approach)*(portrait?1.08:1),
    yaw:62+turn*40,
    tilt:75-approach*12
  }
}
