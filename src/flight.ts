import * as T from 'three'
import {urbanPose} from './groundCamera'
import {clamp} from './data'
import {geoBasis,position,preset, type Earth, type View} from './earth'
import {advanceLogDistance,flightLoadingFloor,interpolateHeading} from './flightMath'
import {R} from './island/projection'
import type {citySites} from './island'
import {bounds as cityBounds} from './island/terrain'
import sites from './island/sites.json'
import type {BayView} from './bay'
import type {createStreet} from './street'

type Walk=Awaited<ReturnType<typeof createStreet>>
export type Destination=View|'bay'|'street'
export const near=1.67,far=38_000_000
export const lower=303,upper=8700
export const streetReach=720
export const urbanNear=1.7
const closeRange=85
const deg=Math.PI/180
const smooth=T.MathUtils.smoothstep,mix=T.MathUtils.lerp
const eastPerDegree=109995,northPerDegree=110605
// E, N in the UTM 50S model, relative to 116.280 E, 8.899 S.
const center={east:-34,north:661}
const kuta={lon:116.28+center.east/eastPerDegree,lat:-8.899+center.north/northPerDegree}
const kutaBounds=[116.28-2950/eastPerDegree,-8.899-2950/northPerDegree,
  116.28+3150/eastPerDegree,-8.899+3000/northPerDegree] as const
export class Flight{
  goal=129000
  range=129000
  offsetYaw=0
  offsetPitch=0
  east=0
  north=0
  yaw=0
  tilt=0
  lon=0
  lat=0
  source=false
  city?:typeof citySites[number]
  epicenter?:[number,number]
  locating=false
  urban=false
  urbanBay=true
  islandMinimum=150
  depthAt?:(lon:number,lat:number)=>number
  get onFoot(){return this.urban&&this.range<7}
  get nearDistrict(){return this.urban&&this.range<closeRange}
  private viewingAngle=0
  private roadAim=0
  private streetPose(ground:(lon:number,lat:number)=>number,scene:T.Scene){
    const asphalt=.11*(1-smooth(this.range,2,16))
    // In a street fly-in, aim a short way along the clear road. Return to the exact
    // walking anchor as the orbit descends to first person or zooms out to the district.
    const lead=this.roadAim*smooth(this.range,5,42)*(1-smooth(this.range,48,closeRange))
    const lon=this.lon-lead*Math.sin(this.yaw*deg)/eastPerDegree
    const lat=this.lat+lead*Math.cos(this.yaw*deg)/northPerDegree
    const pose=urbanPose({lon,lat,yaw:-this.yaw,range:this.range,pitch:this.currentPitch,ground:(x,y)=>ground(x,y)+asphalt,
      water:this.depthAt?(x,y)=>ground(x,y)+Math.max(0,this.depthAt!(x,y)):undefined})
    this.viewingAngle=mix(innerWidth<innerHeight?75:66,39,smooth(this.range,3,closeRange))
    scene.userData.streetView={lon:pose.eye.lon,lat:pose.eye.lat,yaw:T.MathUtils.euclideanModulo(-this.yaw,360),
      range:this.range,eyeLevel:this.onFoot}
    return pose
  }
  get minimum(){
    if(this.locating)return 80000
    if(this.urban)return this.city||this.urbanBay?urbanNear:this.islandMinimum
    return this.city?250:near
  }
  private originFocus=0
  private currentYaw=0
  private currentPitch=0
  private mapEast=0
  private mapNorth=0
  private transfer?:{east:number,north:number,from:number,apex:number,elapsed:number}
  get inTransit(){return !!this.transfer}
  constructor(){this.to('island',true)}
  to(place:Destination,instant=false){
    this.transfer=undefined
    this.roadAim=0
    this.goal=place==='street'?(this.urban?this.minimum:near):place==='bay'?2350:preset(place).dist*1000
    this.source=place==='source'
    this.offsetYaw=this.offsetPitch=this.east=this.north=0
    if(instant){
      this.range=this.goal
      this.originFocus=+this.source
      this.mapEast=this.mapNorth=this.currentYaw=this.currentPitch=0
    }
  }
  set(m:number){
    this.goal=clamp(m,this.minimum,this.locating?2200000:far)
    if(!this.locating&&(this.goal<355000||this.goal>1600000))this.source=false
    if(!this.urban&&this.goal<8){this.east=this.north=0}
  }
  focusIsland(lon:number,lat:number,range=1500,instant=false){
    if(!this.urban||this.urbanBay||this.city||this.locating||!Number.isFinite(lon)||!Number.isFinite(lat))return
    this.roadAim=0
    const anchor=preset('island')
    const currentLon=anchor.lon+this.mapEast/eastPerDegree
    const delta=T.MathUtils.euclideanModulo(lon-currentLon+180,360)-180
    this.east=this.mapEast+delta*eastPerDegree
    this.north=(clamp(lat,-86,86)-anchor.lat)*northPerDegree
    this.set(range)
    // Lift clear of both neighbourhoods before crossing the island. Lateral motion
    // stays above street detail, even for a trip from one eye-level camera to another.
    const distance=Math.hypot(this.east-this.mapEast,this.north-this.mapNorth)
    this.transfer=!instant&&distance>1800&&this.range<12000&&this.goal<12000?
      {east:this.mapEast,north:this.mapNorth,from:this.range,apex:Math.max(this.range,this.goal,Math.min(110000,distance*1.2)),elapsed:0}:undefined
    if(instant)this.snapTarget()
  }
  focusLocal(lon:number,lat:number,range:number,yaw:number,instant=false){
    if(!this.urban||this.locating||!(this.city||this.urbanBay))return
    if(![lon,lat,range,yaw].every(Number.isFinite))return
    this.roadAim=0
    const origin=this.city??kuta
    this.east=(lon-origin.lon)*eastPerDegree
    this.north=(lat-origin.lat)*northPerDegree
    // Take the shorter orbit when revisiting a site from the opposite side.
    this.offsetYaw=this.currentYaw+T.MathUtils.euclideanModulo(yaw-preset('island').yaw-this.currentYaw+180,360)-180
    this.offsetPitch=17
    this.set(range)
    if(instant)this.snapTarget()
  }
  // Bearings on the map are clockwise from north. The Three.js orbit uses the opposite sign.
  streetView(lon:number,lat:number,bearing:number,range:number,instant=false){
    if(!this.urban||this.locating||![lon,lat,bearing,range].every(Number.isFinite))return
    if(this.city||this.urbanBay)this.focusLocal(lon,lat,range,-bearing)
    else this.focusIsland(lon,lat,range)
    this.roadAim=lon<116.12?20:9
    this.offsetYaw=this.currentYaw+T.MathUtils.euclideanModulo(-bearing-preset('island').yaw-this.currentYaw+180,360)-180
    this.offsetPitch=0
    if(instant)this.snapTarget()
  }
  orient(bearing:number|null,tilt:number|null,instant=false){
    if(!this.urban)return
    const d=this.goal
    const planet=smooth(Math.log(d),Math.log(140000),Math.log(2150000))
    const anchor=preset('island')
    if(bearing!==null&&Number.isFinite(bearing)){
      const base=mix(anchor.yaw,2,planet)
      this.offsetYaw=this.currentYaw+T.MathUtils.euclideanModulo(-bearing-base-this.currentYaw+180,360)-180
    }
    if(tilt!==null&&Number.isFinite(tilt)){
      const base=d<closeRange?urbanPose({lon:0,lat:0,yaw:0,range:d,pitch:0,ground:()=>0}).tilt:
        mix(mix(42,anchor.tilt,smooth(Math.log(d),Math.log(104),Math.log(1800))),.1,planet)
      this.offsetPitch=clamp(tilt-base,-70,64)
    }
    if(instant)this.snapTarget()
  }
  private snapTarget(){
    this.transfer=undefined
    this.range=this.goal
    this.currentPitch=this.offsetPitch
    this.currentYaw=this.offsetYaw
    this.mapEast=this.east
    this.mapNorth=this.north
  }
  // Planar displacements in the camera's local east/north basis.
  travel(right:number,forward:number){
    const a=this.yaw*deg
    this.east+=right*Math.cos(a)-forward*Math.sin(a)
    this.north+=right*Math.sin(a)+forward*Math.cos(a)
    if(this.range<upper&&!this.city&&!this.urban){
      const local=smooth(this.range,70,650)
      this.east=clamp(this.east,-115-local*1800,115+local*1800)
      this.north=clamp(this.north,-44-local*1500,16+local*1500)
    }
  }
  rotate(dx:number,dy:number,pan:boolean){
    if(this.range>1900000&&!this.locating){
      this.east-=dx*.17*110000
      this.north=clamp(this.north+dy*.17*110000,-78*110000,87*110000)
    }else if(pan||this.locating){
      const s=Math.max(this.urban?9:0,this.range)*.75/innerHeight
      this.travel(-dx*s,dy*s)
    }else{
      this.offsetYaw-=dx*(this.onFoot?.15:.23)
      this.offsetPitch=clamp(this.offsetPitch-dy*.15,-70,64)
    }
  }
  advance(dt:number,bayReady:boolean,walkReady:boolean){
    const limit=this.city||this.locating||this.urban&&!this.urbanBay?this.minimum:
      this.urban?flightLoadingFloor(bayReady,true,urbanNear):flightLoadingFloor(bayReady,walkReady,near,streetReach)
    const trip=this.transfer
    if(trip){
      // Log range preserves detail on descent. Use a shared easing curve so the
      // camera settles over its destination before the final street-level zoom.
      trip.elapsed=Math.min(1,trip.elapsed+dt/1.85)
      const a=trip.elapsed
      const near=a<.5?trip.from:Math.max(limit,this.goal)
      this.range=a===1?near:Math.exp(mix(Math.log(near),Math.log(trip.apex),smooth(Math.min(a,1-a),0,.5)))
      if(a===1)this.transfer=undefined
    }else this.range=advanceLogDistance(this.range,this.goal,dt,limit)
    const d=this.range,ease=1-Math.exp(-dt*7)
    const local=smooth(Math.log(d),Math.log(5300),Math.log(106000))
    const planet=smooth(Math.log(d),Math.log(140000),Math.log(2150000))
    const nearStreet=smooth(Math.log(d),Math.log(104),Math.log(1800))
    this.originFocus+=(+this.source-this.originFocus)*ease
    this.currentYaw+=(this.offsetYaw-this.currentYaw)*ease
    this.currentPitch+=(this.offsetPitch-this.currentPitch)*ease
    const anchor=preset('island'),s=preset('source'),focus=this.originFocus
    const urban=this.urban&&!this.locating
    const orbit=urban?1:smooth(Math.log(d),Math.log(3),Math.log(27))
    this.yaw=mix(urban?anchor.yaw:mix(17,anchor.yaw,nearStreet),2,urban?planet:planet+(1-planet)*focus)+this.currentYaw*orbit
    this.tilt=clamp(mix(mix(urban?42:51,anchor.tilt,nearStreet),0.1,planet)+this.currentPitch*orbit,2,76)
    if(!urban)this.tilt=mix(this.tilt,this.locating?.1:clamp(s.tilt+this.currentPitch,2,70),focus)
    const reposition=smooth(Math.log(d),Math.log(11500),Math.log(105000))
    const target=this.city??kuta
    const [sx,sy]=this.locating?[117.5,-10]:this.epicenter??[s.lon,s.lat]
    const freeIsland=urban&&!this.urbanBay&&!this.city
    const lon=freeIsland?anchor.lon:mix(mix(target.lon,anchor.lon,local),sx,focus*reposition)
    const lat=freeIsland?anchor.lat:mix(mix(target.lat,anchor.lat,local),sy,focus*reposition)
    if(urban){
      const site=sites.find(s=>s.id===this.city?.id)
      const [west,south,east,north]=freeIsland?[-Infinity,-86,Infinity,86]:site?cityBounds(site):kutaBounds
      // Expand the available area gradually as the view leaves the mapped district.
      const pad=freeIsland?0:Math.min(19e6,Math.max(0,d-12500)*.7)
      const origin=freeIsland?anchor:target
      this.east=clamp(this.east,(west-origin.lon)*eastPerDegree-pad,(east-origin.lon)*eastPerDegree+pad)
      this.north=clamp(this.north,(south-origin.lat)*northPerDegree-pad,(north-origin.lat)*northPerDegree+pad)
    }
    if(trip){
      const fraction=smooth(trip.elapsed,.29,.71)
      this.mapEast=mix(trip.east,this.east,fraction)
      this.mapNorth=mix(trip.north,this.north,fraction)
    }else{
      this.mapEast+=(this.east-this.mapEast)*ease
      this.mapNorth+=(this.north-this.mapNorth)*ease
    }
    if(urban){
      const longitude=lon+this.mapEast/eastPerDegree
      this.lon=freeIsland?T.MathUtils.euclideanModulo(longitude+180,360)-180:longitude
      this.lat=clamp(lat+this.mapNorth/northPerDegree,-86,86)
      return
    }
    const grip=this.city||this.locating?1:mix(clamp(Math.max(145,d*.56)/Math.max(1,Math.hypot(this.mapNorth,this.mapEast)),0,1)*orbit,1,smooth(d,1650000,4500000))
    const east=this.mapEast*grip,north=this.mapNorth*grip
    // Keep drift from an earlier globe pan out of the street camera.
    const a=this.city?1:smooth(d,90,680)
    this.lon=lon+mix(clamp(east,-128,128),east,a)/eastPerDegree
    this.lat=clamp(lat+mix(clamp(north,-44,16),north,a)/northPerDegree,-86,86)
  }
  globe(earth:Earth,t:number,dt:number){
    const {lon,lat,yaw,range}=this
    if(this.nearDistrict){
      const {target,distance,tilt}=this.streetPose(earth.groundMeters,earth.scene)
      const orbit={lon:target.lon,lat:target.lat,altitudeM:target.altitudeM,yaw,tilt,dist:distance/1000,
        nearM:mix(.06,.42,smooth(range,4,closeRange)),fovDeg:this.viewingAngle}
      earth.update(t,dt,orbit)
      // The map's north-up reference becomes parallel to a horizontal line of sight.
      // Use the local vertical at eye level so the horizon stays upright at any pitch.
      earth.camera.up.copy(geoBasis(target.lon,target.lat).up)
      earth.camera.lookAt(position(target.lon,target.lat,target.altitudeM*.001))
      earth.camera.updateMatrixWorld()
      return
    }
    if(earth.scene)earth.scene.userData.streetView=undefined
    let tilt=this.tilt
    if(this.urban&&range<4000){
      const radius=R*1000
      const origin=radius+earth.groundMeters(lon,lat)
      const sinLat=Math.sin(lat*deg),cosLat=Math.cos(lat*deg)
      const sinYaw=Math.sin(yaw*deg),cosYaw=Math.cos(yaw*deg)
      const clearance=Math.min(6,range*.25)
      const safe=(angle:number)=>{
        // Match Earth's orbit in metres before converting the eye point to lon/lat.
        const radial=origin+range*Math.cos(angle*deg),tangent=range*Math.sin(angle*deg)
        const north=-tangent*cosYaw,east=tangent*sinYaw
        const meridian=radial*cosLat-north*sinLat
        const eyeLat=Math.atan2(radial*sinLat+north*cosLat,Math.hypot(meridian,east))/deg
        const eyeLon=lon+Math.atan2(east,meridian)/deg
        const eyeHeight=Math.hypot(radial,tangent)-radius
        return eyeHeight>=earth.groundMeters(eyeLon,eyeLat)+clearance
      }
      if(!safe(tilt)){
        // Keep the same distance and aim point. Find a steeper orbit clear of the nearby hillside.
        let clear=Math.max(0,tilt-8),blocked=tilt
        while(clear>0&&!safe(clear)){
          blocked=clear
          clear=Math.max(0,clear-8)
        }
        for(let i=0;i<8;i++){
          const middle=(clear+blocked)/2
          if(safe(middle))clear=middle
          else blocked=middle
        }
        tilt=clear
      }
    }
    earth.update(t,dt,{lon,lat,yaw,tilt,dist:range/1000})
  }
  district(bay:BayView & {heightAt?:(x:number,north:number)=>number},dt:number,earth?:Earth){
    const d=this.range,angle=this.yaw*deg,tilt=this.tilt*deg
    if(this.nearDistrict){
      const east=(lon:number)=>(lon-116.28)*eastPerDegree
      const north=(lat:number)=>(lat+8.899)*northPerDegree
      const ground=(x:number,y:number)=>Math.max(0,bay.heightAt?.(east(x),north(y))??earth?.groundMeters(x,y)??0)
      const {eye,target}=this.streetPose(ground,bay.scene)
      const lift=2.6*smooth(d,45,closeRange)
      const place=()=>{
        bay.controls.target.set(east(target.lon),target.altitudeM+lift,-north(target.lat))
        bay.camera.position.set(east(eye.lon),eye.altitudeM+lift,-north(eye.lat))
        bay.camera.lookAt(bay.controls.target)
      }
      bay.camera.aspect=innerWidth/innerHeight
      bay.camera.fov=this.viewingAngle
      bay.camera.near=mix(.055,.085,smooth(d,5,closeRange))
      bay.camera.updateProjectionMatrix()
      place()
      bay.update(dt)
      // OrbitControls also runs for sky and ocean updates. Restore the precise walking pose.
      place()
      return
    }
    if(bay.scene)bay.scene.userData.streetView=undefined
    const centerX=(this.lon-116.28)*eastPerDegree,centerZ=-(this.lat+8.899)*northPerDegree
    const altitude=this.urban?bay.heightAt?.(centerX,-centerZ)??earth?.groundMeters(this.lon,this.lat)??0:0
    bay.controls.target.set(centerX,Math.max(0,altitude)+2.6,centerZ)
    bay.camera.position.setFromSphericalCoords(d,tilt,angle).add(bay.controls.target)
    bay.camera.fov=39;bay.camera.aspect=innerWidth/innerHeight;bay.camera.near=Math.min(1.5,d*.001)
    bay.camera.updateProjectionMatrix()
    bay.update(dt)
    if(this.urban)bay.camera.lookAt(bay.controls.target)
  }
  ground(walk:Walk,dt:number,t:number){
    walk.update(dt,t)
    const {camera}=walk,d=this.range
    const fade=smooth(Math.log(d),Math.log(near),Math.log(67))
    if(fade<.00001)return
    const angle=interpolateHeading(camera.rotation.y,this.yaw*deg,fade)
    const tilt=mix(Math.PI*.5+camera.rotation.x,this.tilt*deg,fade)
    const pivot=camera.position.clone()
    pivot.addScaledVector(new T.Vector3().setFromSphericalCoords(near,Math.PI*.5+camera.rotation.x,camera.rotation.y),-1)
    pivot.multiplyScalar(1-fade)
    pivot.x+=(this.lon-kuta.lon)*109995
    pivot.z-=(this.lat-kuta.lat)*110605
    const eye=camera.position.y
    camera.position.setFromSphericalCoords(d,tilt,angle).add(pivot)
    camera.position.y=Math.max(eye,camera.position.y)
    camera.near=Math.max(.055,d*.001);camera.lookAt(pivot);camera.fov=mix(camera.fov,39,fade);camera.updateProjectionMatrix()
  }
}

// The district lives in UTM metres. The pedestrian scene uses an east/south
// tangent frame with its own origin. Project the local footprint into each
// view, feathering only the edge, so stopping mid-zoom keeps one street.
export function compositor(renderer:T.WebGLRenderer){
  const target=new T.WebGLRenderTarget(1,1,{depthBuffer:true})
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,0,2)
  const uniforms={
    overview:{value:target.texture},fraction:{value:0},street:{value:0},
    rays:{value:new T.Matrix4()},origin:{value:new T.Vector3()}
  }
  const mat=new T.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,depthTest:false,toneMapped:false,
    vertexShader:`
      varying vec2 vUv;
      void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:`
      varying vec2 vUv;
      uniform sampler2D overview;
      uniform float fraction, street;
      uniform mat4 rays;
      uniform vec3 origin;
      void main(){
        float detail=fraction;
        if(street>0.5){
          vec3 delta=(rays*vec4(vUv*2.-1.,1.,1.)).xyz;
          vec2 ground=origin.xz+delta.xz*(origin.y/max(.00001,-delta.y));
          // Narrow feather along the back street, broader offshore.
          vec2 r=abs(ground)/vec2(166.,ground.y>0.?90.:109.);
          float border=pow(pow(r.x,4.)+pow(r.y,4.),.25);
          float inside=1.-smoothstep(.80,1.,border);
          detail*=mix(1.,inside,smoothstep(48.,94.,street));
        }
        gl_FragColor=vec4(texture2D(overview,vUv).rgb,1.-detail);
        #include <colorspace_fragment>
      }`
  })
  const quad=new T.Mesh(new T.PlaneGeometry(2,2),mat);quad.frustumCulled=false;scene.add(quad)
  return function composite(f:number,a:()=>void,b:()=>void,view?:T.PerspectiveCamera,d=0){
    if(f<=0)return a()
    if(f>=1&&(!view||d<=48))return b()
    const canvas=renderer.domElement
    target.setSize(canvas.width,canvas.height)
    renderer.setRenderTarget(target);a()
    renderer.setRenderTarget(null);b()
    uniforms.fraction.value=f;uniforms.street.value=d
    if(view){
      uniforms.rays.value.extractRotation(view.matrixWorld).multiply(view.projectionMatrixInverse)
      uniforms.origin.value.copy(view.position)
    }
    renderer.autoClear=false
    renderer.render(scene,camera);renderer.autoClear=true
  }
}
