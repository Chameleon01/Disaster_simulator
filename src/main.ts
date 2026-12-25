import {sceneControls,waveAction} from './sceneControls'
import {waveCamera,waveStart,waveSpeed,waveDistrict} from './waveCamera'
import {megaPhases,megaSource} from './coast/mega'
import {megaBeach,megaImpacts,streetSpots,nearestStreet,lookAtStreet,sourceView,timeAtStreet} from './urbanNavigation'
import {urbanDepthAt} from './island/urban/hydro/depth'
import './style.css'
import {islandPoint} from './islandPick'
import {factors} from './structures/response'
import {createUrbanView,impactSites,impactStart,siteFor,urbanRates} from './urbanView'
import {urbanTicks} from './urbanClock'
import {createFaultPreview} from './faultPreview'
import {wheelZoomFactor} from './flightMath'
import {createIslandCities,citySites} from './island'
import {createLocalInspector} from './localInspect'
import {createCoastalUI} from './coastalUI'
import {createStructurePanel} from './structures/panel'
import type {StructuralModel} from './structures/fracture'
import {createEditor} from './editor'
import {compute,type RunKind} from './simulations'
import {mapPoint,loadExperiment,resultURL,type Experiment,type LocalSummary} from './experiments'
import { Flight, compositor, near, far, lower, upper, streetReach, type Destination } from './flight'
import * as T from 'three'
import {createIcons,createElement,Play,Pause,RotateCcw,Waves,ChevronDown,Earth,Mountain,Box,Layers,Info,Maximize,Minimize,Plus,Minus,LocateFixed,ArrowUpRight,ScanLine,X,Radio,Activity,FlaskConical,ChartNoAxesCombined,MapPin,Footprints,SwitchCamera,SlidersHorizontal,Building2,LayoutGrid,ChevronRight,ArrowLeft,Navigation,ZoomIn,EyeOff,Eye} from 'lucide'
import {makeEarth,type Earth as EarthModel,type View} from './earth'
import {readJson,clamp,formatTime,signed,sample,scenarios,type Scenario,type Replay,type Station,type Traces} from './data'

import './scene.css'
import './cleanPanels.css'

const icons={Play,Pause,RotateCcw,Waves,ChevronDown,Earth,Mountain,Box,Layers,Info,Maximize,Minimize,Plus,Minus,LocateFixed,ArrowUpRight,ScanLine,X,Radio,Activity,FlaskConical,ChartNoAxesCombined,MapPin,Footprints,SwitchCamera,SlidersHorizontal,Building2,LayoutGrid,ChevronRight,ArrowLeft,Navigation,ZoomIn,EyeOff,Eye}
const paintIcons=()=>createIcons({icons,attrs:{'stroke-width':'1.8'}})
const $=<E extends HTMLElement=HTMLElement>(selector:string)=>document.querySelector<E>(selector)!
const all=(s:string)=>[...document.querySelectorAll<HTMLElement>(s)]
const on=(s:string,f:()=>void)=>$(s).onclick=f
const show=(s:string,b:boolean)=>$(s).hidden=!b
const label=(s:string,v:string)=>$(s).textContent=v
const button=(el:HTMLElement,icon:typeof Play,name:string)=>{
  el.replaceChildren(createElement(icon,{class:'lucide lucide-'+name.toLowerCase()}))
  el.title=name;el.setAttribute('aria-label',name)
}
const canvas=$<HTMLCanvasElement>('#world'),seek=$<HTMLInputElement>('#seek')
const menu=$('#popover'),card=$('#station'),modal=$<HTMLDialogElement>('#details')
const closeButton='<button aria-label="Chiudi" class="x"><i data-lucide="x"></i></button>'
const controls=sceneControls(closeMenu)
const sceneLabel=$('#labels')
let renderer:T.WebGLRenderer,earth:EarthModel,replay:Replay
let bay:Awaited<ReturnType<typeof import('./bay/index').createBay>>|undefined
let tank:Awaited<ReturnType<typeof import('./lab').createLab>>|undefined
let street:Awaited<ReturnType<typeof import('./street/index').createStreet>>|undefined
let streetPromise:Promise<NonNullable<typeof street>>|undefined
let vantage=0,tracking=false
let scene:View|'bay'|'monai'|'street'='island',test:Scenario='h77',playing=false,selected=-1
let t:number=scenarios.h77.start,rate:number=scenarios.h77.rate,clockEnd=4500
let traces:Traces,noticeTimer:number,request=0,lastTime=0,activeMenu=''
const flight=new Flight()
flight.depthAt=urbanDepthAt
let cities:ReturnType<typeof createIslandCities>
let coast:ReturnType<typeof createCoastalUI>
let experiment:Experiment={warning:''}
let job:RunKind|undefined
let deferred:(()=>void)|undefined
let waves:ReturnType<typeof createUrbanView>
const impactAngles:Record<string,number>={kuta:148,ampenan:59,lembar:122,tanjung:28,labuhan:-59}
let impactNumber=0
let streetNumber=0,streetCity='',phaseCity='kuta',atSource=false
const seismic=()=>flight.urban&&waves.mega()
const sourceOutline=createFaultPreview()
const phases=()=>{const spot=streetSpots[phaseCity][0];return megaPhases(spot.lon,spot.lat)}
let waveMode:'free'|'joining'|'tracking'='free'
function freeCamera(){
  if(waveMode==='free')return
  const wasTracking=waveMode==='tracking'
  waveMode='free'
  earth.scene.userData.waveDistrict=undefined
  controls.wave('follow')
  const params=new URLSearchParams(location.search)
  params.delete('wave')
  // Keep the point at which manual control took over. The named Kuta
  // street preset is inland and would otherwise override this view on reload.
  if(wasTracking&&seismic()){
    const pose=waveCamera(t,innerHeight>innerWidth)
    params.delete('city')
    params.delete('play')
    for(const [key,value] of Object.entries({lon:pose.lon,lat:pose.lat,zoom:pose.range,yaw:pose.yaw,tilt:pose.tilt,t})){
      params.set(key,String(Number(value.toFixed(7))))
    }
  }
  history.replaceState(null,'',location.pathname+(params.size?'?'+params:''))
}
function placeWaveCamera(time:number,instant:boolean){
  const view=waveCamera(time,innerHeight>innerWidth)
  flight.focusIsland(view.lon,view.lat,view.range,instant)
  flight.orient(view.yaw,view.tilt,instant)
}
function followWave(instant=false){
  if(!seismic())return
  if(switching){const move=switching;switching=undefined;move()}
  closeMenu();clearKeys();sourceOutline.hide()
  atSource=false;streetNumber=0;streetCity=phaseCity='kuta'
  impactNumber=0
  label('h1','Kuta');label('#megaOrigin span','Faglia')
  label('#urbanImpact span','Vedi impatto')
  rate=waves.clock.rate=waveSpeed
  scrub(waveStart)
  waveMode=instant?'tracking':'joining'
  earth.scene.userData.waveDistrict=waveDistrict
  placeWaveCamera(t,instant)
  setPlay(!instant)
  if(!instant)streetLink({wave:'1',play:'1'})
}
on('#followWave',()=>{
  const action=waveAction(waveMode!=='free',playing,t)
  if(action==='release'){freeCamera();return}
  if(action==='resume'){setPlay(true);return}
  if(!seismic())chooseWave('mega')
  followWave()
})
let phaseSignature=''
function updatePhases(){
  const box=$('#megaPhases')
  if(!seismic()){box.hidden=true;phaseSignature='';return}
  const signature=phaseCity+'-'+Math.floor(t)
  if(!box.hidden&&signature===phaseSignature)return
  phaseSignature=signature
  const values=phases()
  let count=0
  for(const button of all('[data-phase]')){
    const phase=button.dataset.phase as keyof typeof values
    const time=values[phase]
    button.hidden=time===null
    if(time===null)continue
    count++
    button.title=siteFor(phaseCity)?.name+' · '+formatTime(time)
    button.setAttribute('aria-current',String(Math.abs(time-t)<10))
  }
  label('#megaPhases span',siteFor(phaseCity)!.name.split(' · ')[0])
  box.hidden=!count
}
function streetLink(extras:Record<string,string>={}){
  const args=new URLSearchParams(location.search)
  for(const k of ['city','zoom','lon','lat','yaw','tilt','source','wave','beach','impact','t','phase','streetview','play'])args.delete(k)
  args.set('view',seismic()?'mega':'urban')
  if(streetCity)args.set('city',streetCity)
  if(streetNumber)args.set('streetview',String(streetNumber))
  for(const [k,v] of Object.entries(extras))args.set(k,v)
  history.replaceState(null,'','?'+args)
}
let switching:undefined|(()=>void)
let returnTo:{scene:Destination|'monai',city:typeof flight.city,range:number,query:string}|undefined
function keepLocation(site:string){
  const args=new URLSearchParams(location.search)
  for(const key of ['t','probe','impact','spot','coast','play','zoom','lon','lat','yaw','tilt','source','wave','beach','phase','streetview'])args.delete(key)
  args.set('view',site==='mega'?'mega':'urban')
  if(site==='mega')args.delete('city')
  else args.set('city',site)
  history.replaceState(null,'','?'+args)
}
function chooseWave(id:string,instant=false,when?:number,distance?:number,arrival?:()=>void){
  freeCamera()
  const first=!flight.urban,previous=waves.clock.site
  const originalCity=flight.city
  const inBay=scene==='bay'
  if(first){
    returnTo={scene,city:flight.city,range:flight.goal,query:location.search}
    if(instant)returnTo={scene:'island',city:undefined,range:flight.goal,query:''}
    setPlay(false)
    if(scene!=='island')adapt('island')
    offscreen.time=t;offscreen.rate=rate
    flight.urban=true
    document.body.classList.remove('urban')
    document.body.classList.add('island-wave')
    earth.uniforms.intensity.value=0
    earth.uniforms.contours.value=0
    earth.uniforms.coverage.value=0
    earth.uniforms.grid.value=0
    earth.relief(false)
    for(const key of ['#epicenter','#walk','#bayNote','#damage','#coast','#layers','#mega','#urban','#locations','#legend'])show(key,false)
    show('#transport',true);show('#north',true);show('.rail',true)
    slider.setAttribute('aria-label','Distanza dalla superficie')
  }
  ++request;deferred=undefined;switching=undefined
  clearKeys();closeMenu();closeStation();toggleCoast(false)
  inspector.close();structural.close();editor.close()
  show('#notice',false)
  const site=waves.choose(id,when),target=waves.clock.site
  impactNumber=streetNumber=0;streetCity='';atSource=false
  sourceOutline.hide()
  document.body.classList.toggle('seismic',waves.mega())
  show('#megaOrigin',waves.mega())
  show('#backwash',waves.mega())
  controls.enableMetrics(true)
  label('#megaOrigin span','Faglia')
  phaseCity='kuta'
  flight.islandMinimum=waves.mega()?1.7:150
  label('#urbanStreet span','In strada')
  show('#urbanImpact',waves.mega()||!!impactSites[target]?.length)
  label('#urbanImpact span','Vedi impatto')
  const city=citySites.find(c=>c.id===target)
  const kuta=target==='kuta'
  const local=!!site
  const same=first?(kuta&&inBay||city&&originalCity===city):target===previous
  const range=distance??(same&&first&&flight.goal<=7000?flight.goal:!local?135000*Math.max(1,innerHeight/innerWidth):kuta?2150:1450)
  const move=()=>{
    flight.city=city
    flight.urbanBay=kuta
    flight.to('island',instant)
    flight.set(range)
    if(!local)flight.offsetPitch=-20
    if(instant)flight.range=flight.goal
    arrival?.()
  }
  if(kuta&&!bayPromise)void getBay().catch(e=>missing('bay',e))
  if(!instant&&!same&&flight.range<90000){
    switching=move
    flight.to('island')
  }else move()
  if(!instant&&!arrival)keepLocation(target)
  label('h1',site?.name.split(' · ')[0]??'Lombok')
  t=waves.clock.time;rate=waves.clock.rate
  timeline();updatePhases()
  setPlay(first?!instant:playing)
  size()
}
function leaveWave(restore=true){
  if(!flight.urban)return
  closeMenu();clearKeys()
  switching=undefined
  setPlay(false);waves.close()
  flight.urban=false;flight.city=undefined;flight.urbanBay=true
  document.body.classList.remove('island-wave','close-district','seismic')
  sourceOutline.hide()
  atSource=false;flight.islandMinimum=150
  phaseSignature=''
  freeCamera();controls.enableMetrics(false)
  show('#megaPhases',false);show('#pad',false)
  if(document.pointerLockElement===canvas)document.exitPointerLock()
  slider.setAttribute('aria-label','Zoom continuo dal globo alla strada')
  for(const key of ['intensity','contours','coverage','grid'] as const)earth.uniforms[key].value=Number(settings[key])
  earth.relief(settings.relief)
  show('#create',true);show('#locations',true)
  t=offscreen.time;rate=offscreen.rate
  const back=returnTo
  returnTo=undefined
  const original=new URLSearchParams(back?.query)
  if(!back?.query){
    for(const key of ['ocean','street'] as const)if(experiment[key])original.set(key,experiment[key]!.split('/').at(-1)!)
  }
  history.replaceState(null,'',location.pathname+(original.size?'?'+original:''))
  flight.to('island',true)
  adapt('island')
  if(!restore||!back)return
  if(back.city)goCity(back.city,true)
  else if(back.scene!=='island'){void changeScene(back.scene,true,back.range);return}
  flight.set(back.range)
}
on('#mega',()=>{chooseWave('mega');viewSource()})
function viewSource(instant=false){
  freeCamera()
  if(!seismic())return
  if(switching){const move=switching;switching=undefined;move()}
  atSource=true;streetCity='';streetNumber=0;phaseCity='kuta';updatePhases()
  sourceView(flight,instant)
  label('h1','Lombok')
  label('#megaOrigin span','Isola')
  if(!instant)streetLink({source:'1'})
}
on('#megaOrigin',()=>atSource?chooseWave('mega'):viewSource())
function backwash(instant=false){
  freeCamera()
  if(!seismic())return
  if(switching){const move=switching;switching=undefined;move()}
  atSource=false;sourceOutline.hide();streetNumber=0
  streetCity='';phaseCity='kuta'
  label('h1','Costa sud');label('#megaOrigin span','Faglia')
  flight.offsetPitch=-20;flight.offsetYaw=0
  flight.focusIsland(116.515203,-8.777352,136,instant)
  rate=waves.clock.rate=1
  scrub(2160)
  setPlay(!instant)
  if(!instant)streetLink({phase:'debris'})
}
on('#backwash',()=>backwash())
function approachStreet(id:string,index=0,instant=false,distance=48,preserve=false){
  freeCamera()
  const places=streetSpots[id]
  const spot=places?.[index]??places?.[0]
  if(!spot)return
  if(!seismic()&&waves.clock.site!==id){
    chooseWave(id,instant,timeAtStreet(spot,false),distance,()=>approachStreet(id,index,instant,distance,true))
    return
  }
  closeMenu();clearKeys()
  if(switching){const move=switching;switching=undefined;move()}
  streetNumber=places.indexOf(spot)+1;streetCity=phaseCity=id
  atSource=false;sourceOutline.hide()
  label('#megaOrigin span','Faglia')
  label('h1',siteFor(id)!.name.split(' · ')[0])
  lookAtStreet(flight,spot,distance,instant)
  if(!preserve){
    rate=waves.clock.rate=seismic()?4:1
    scrub(timeAtStreet(spot,seismic()))
  }else if(!seismic()){
    rate=waves.clock.rate=1;updateClock()
  }
  if(!instant)streetLink({...(distance===48?{}:{zoom:String(distance)}),...(preserve?{t:String(Math.floor(t))}:{})})
  updatePhases()
}
function showCoast(index:number|null,instant=false){
  freeCamera()
  const shot=index===null?megaBeach:megaImpacts[index]
  if(!seismic()||!shot)return
  if(switching){const move=switching;switching=undefined;move()}
  closeMenu();clearKeys();sourceOutline.hide()
  atSource=false;streetNumber=0;streetCity=shot.city;phaseCity=shot.city||nearestStreet(shot.lon,shot.lat)
  label('h1',shot.name);label('#megaOrigin span','Faglia')
  flight.focusIsland(shot.lon,shot.lat,shot.range,instant)
  flight.orient(shot.yaw,shot.tilt,instant)
  rate=waves.clock.rate=index===0?2:1
  scrub(shot.time)
  setPlay(!instant)
  impactNumber=index===null?0:(index+1)%megaImpacts.length
  label('#urbanImpact span',index===null?'Vedi impatto':'Altro impatto')
  if(!instant)streetLink(index===null?{beach:'1'}:{impact:String(index+1)})
}
function chooseArea(id:string){
  if(id==='beach'){showCoast(null);return}
  if(id==='shops'){showCoast(0);return}
  if(id==='another'){
    const area=streetCity||(waves.isIsland()?nearestStreet(flight.lon,flight.lat):waves.clock.site)
    approachStreet(area,streetNumber%streetSpots[area].length,false,flight.onFoot?1.7:48,seismic())
    return
  }
  closeMenu()
  if(seismic()&&streetSpots[id])approachStreet(id,0,false,48,true)
  else chooseWave(id)
}
on('#urbanStreet',()=>{
  freeCamera()
  const id=waves.isIsland()?streetCity||(flight.range<32000?nearestStreet(flight.lon,flight.lat):seismic()?'kuta':'ampenan'):waves.clock.site
  if(flight.nearDistrict&&!flight.onFoot){
    if(streetCity&&streetNumber)approachStreet(id,streetNumber-1,false,1.7,true)
    else flight.set(1.7)
  }else if(flight.onFoot){flight.set(48);flight.offsetPitch=0;if(streetNumber)streetLink({t:String(Math.floor(t))})}
  else approachStreet(id)
})
for(const b of all('[data-phase]'))b.onclick=()=>{
  freeCamera()
  closeMenu()
  const times=phases(),phase=b.dataset.phase as keyof typeof times
  const time=times[phase]
  if(time===null)return
  if(!streetCity||!streetNumber||atSource||flight.range>2800)approachStreet(phaseCity,0,false,1150,true)
  rate=waves.clock.rate=4
  scrub(time);setPlay(false)
  streetLink({phase,zoom:String(flight.goal)})
}
on('#urban',()=>chooseWave(scene==='bay'?'kuta':cityClose()?.id??'lombok'))
on('#exitUrban',()=>leaveWave())
on('#urbanRefocus',()=>chooseWave(waves.clock.site))
function observeImpact(index:number,instant=false){
  if(seismic()){showCoast(index,instant);return}
  const id=waves.clock.site
  const places=impactSites[id]
  const focus=places?.[index]
  if(!focus||!flight.urban||switching)return
  closeMenu()
  clearKeys()
  streetCity='';streetNumber=0
  flight.focusLocal(focus.lon,focus.lat,innerHeight>innerWidth?225:146,impactAngles[id],instant)
  rate=waves.clock.rate=1
  scrub(impactStart(focus.t))
  setPlay(!instant)
  impactNumber=(index+1)%places.length
  label('#urbanImpact span','Altro impatto')
  if(!instant){
    keepLocation(id)
    const args=new URLSearchParams(location.search)
    args.set('impact',String(index+1))
    history.replaceState(null,'','?'+args)
  }
}
on('#urbanImpact',()=>observeImpact(impactNumber))
function areaMenu(anchor:string){
  const cycle=flight.nearDistrict?'<button data-urban-site="another"><i data-lucide="footprints"></i><div>Altra via<small>Esplora un’altra strada del quartiere</small></div></button>':''
  openMenu(anchor,cycle+waves.menu(),290)
  all('[data-urban-site]').forEach(el=>el.onclick=()=>chooseArea(el.dataset.urbanSite!))
}
on('#urbanSites',()=>areaMenu('#urbanSites'))
const inspectAt=(time:number)=>{setPlay(false);scrub(time)}
const inspector=createLocalInspector(inspectAt,notify)
let recalculating=false
const structural=createStructurePanel((report,time)=>{
  street?.stop()
  flight.to('street')
  const narrow=innerWidth<670
  flight.set(narrow?50:42)
  // Leave room for the inspector at the right of the building or below it.
  flight.east=report.x+(narrow?0:6)
  flight.north=-report.z-(narrow?9:1)
  flight.offsetYaw=-9
  flight.offsetPitch=6
  rate=.5
  scrub(time)
  setPlay(time<clockEnd)
},async(index,report)=>{
  if(job||recalculating){structural.error('Attendi il completamento del calcolo in corso.');return}
  setPlay(false)
  const params={...(experiment.local?.parameters??{amplitude:2.4,duration:5.3,drawdown:1,direction:0}),resistance:factors[index]}
  recalculating=true
  try{
    const preset=index===1&&params.amplitude===2.4&&params.duration===5.3&&params.drawdown===1&&params.direction===0
    let args:URLSearchParams
    if(preset){
      args=new URLSearchParams({view:'street',impact:'1'})
      if(experiment.ocean)args.set('ocean',experiment.ocean.split('/').at(-1)!)
    }else{
      const id=await compute('street',params,message=>{
        structural.busy(message)
        label('#computing',message)
      })
      args=new URLSearchParams(resultURL('street',id,experiment))
    }
    args.set('lot',String(report.id))
    location.assign('?'+args)
  }catch(e){
    recalculating=false
    const message=e instanceof Error?e.message:'Errore nel calcolo di acqua e strutture.'
    structural.error(message)
    if(!structural.isOpen())notify(message)
  }
})
const footprint=createFaultPreview()
let outlinePoint:[number,number]|undefined
let pinCursor:T.Vector2|undefined
let draft={lengthKm:200,widthKm:70,dipDeg:45,strikeDeg:270}
function previewSource(){
  if(pinCursor){
    raycaster.setFromCamera(pinCursor,earth.camera)
    outlinePoint=mapPoint(raycaster.ray)??undefined
  }
  if(outlinePoint)footprint.update(earth,...outlinePoint,draft)
  else footprint.hide()
}
const editor=createEditor({
  map(){
    editor.close()
    const number=(name:string,fallback:number)=>{
      const input=$<HTMLInputElement>('#sourceEditor input[name="'+name+'"]')
      return input.validity.valid&&Number.isFinite(input.valueAsNumber)?input.valueAsNumber:fallback
    }
    pinCursor=undefined
    outlinePoint=[number('longitude',117.5),number('latitude',-10)]
    draft={lengthKm:number('lengthKm',200),widthKm:number('widthKm',70),dipDeg:number('dipDeg',45),strikeDeg:number('strikeDeg',270)}
    flight.locating=true
    earth.uniforms.coverage.value=1
    earth.uniforms.intensity.value=0
    document.body.classList.add('locating')
    show('#pointHelp',true)
    void changeScene('source',true).then(()=>{
      flight.set(Math.max(1130000,1330000*innerHeight/innerWidth))
      flight.range=flight.goal
      flight.advance(.1,true,true)
    })
  },
  async submit(kind,params){
    if(job)return
    if(kind==='street'&&params.amplitude===2.4&&params.duration===5.3&&params.direction===0&&params.drawdown===1){
      const query=new URLSearchParams({view:'street',impact:'1'})
      if(experiment.ocean)query.set('ocean',experiment.ocean.split('/').at(-1)!)
      location.assign('?'+query)
      return
    }
    job=kind
    try{
      const id=await compute(kind,params,message=>{
        editor.busy(message)
        label('#computing',message)
      })
      location.assign(resultURL(kind,id,experiment))
    }catch(error){
      job=undefined
      editor.busy(null)
      editor.open(kind)
      editor.error(error instanceof Error?error.message:'Calcolo interrotto. Riprova.')
    }
  }
})
function cancelPoint(){
  flight.locating=false
  footprint.hide()
  earth.uniforms.coverage.value=Number(settings.coverage)
  earth.uniforms.intensity.value=Number(settings.intensity)
  document.body.classList.remove('locating')
  show('#pointHelp',false)
  flight.to('source')
  editor.open('ocean')
}
on('#pointHelp button',cancelPoint)
function magnitude(){
  return 'Mw '+(experiment.fault?experiment.fault.momentMagnitude.toLocaleString('it-IT',{maximumFractionDigits:2}):'8,2')
}
function cityClose(){
  return flight.city&&flight.range<16000?flight.city:undefined
}
function toggleCoast(active:boolean){
  if(active){closeStation();coast.activate()}
  else coast?.deactivate()
  $('#coast').setAttribute('aria-pressed',String(active))
  updateLegend()
}
function openEditor(kind:RunKind){
  if(flight.urban)leaveWave(false)
  closeMenu();closeStation();toggleCoast(false)
  inspector.close();structural.close();setPlay(false)
  clearKeys()
  editor.open(job??kind)
}
on('#computing',()=>{if(recalculating)notify('Ricalcolo di acqua e strutture in corso.');else if(job)openEditor(job)})
on('#create',()=>{
  if(recalculating){notify('Ricalcolo di acqua e strutture in corso.');return}
  if(job){openEditor(job);return}
  openMenu('#create','<h3>Crea onda</h3>'+
    '<button data-create="ocean"><i data-lucide="earth"></i><div>Terremoto in mare<small>Posizione, magnitudo e faglia</small></div></button>'+
    '<button data-create="street"><i data-lucide="waves"></i><div>Onda sul lungomare<small>Kuta · Impatto sugli edifici</small></div></button>'+
    '<p>Due calcoli indipendenti. Il livello al largo da solo non descrive l’onda alla spiaggia.</p>'+
    (experiment.ocean||experiment.street?'<button id="defaults"><i data-lucide="rotate-ccw"></i>Ripristina entrambi</button>':''),282)
  all('[data-create]').forEach(b=>b.onclick=()=>openEditor(b.dataset.create as RunKind))
  if(document.getElementById('defaults'))on('#defaults',()=>location.assign(location.pathname))
})
on('#damage',()=>{
  if(structural.isOpen()){structural.close();return}
  inspector.close()
  structural.open()
})
on('#coast',()=>{
  const active=!coast.isActive()
  toggleCoast(active)
  if(active){
    if(flight.range>280000){flight.to('island');flight.set(180000)}
    notify('Tocca una sonda o scegli un punto in mare.')
  }
})
on('#locations',()=>{
  openMenu('#locations','<h3>Esplora Lombok</h3>'+
    '<button data-location="wave" class="urban-primary"><i data-lucide="waves"></i><div>Onda a Kuta<small>Simulazione su tutta la baia</small></div></button>'+
    '<button data-location="island"><i data-lucide="earth"></i>Tutta l’isola</button>'+
    '<button data-location="street"><i data-lucide="footprints"></i><div>Kuta<small>Lungomare · Simulazione locale</small></div></button>'+
    citySites.map(c=>'<button data-location="'+c.id+'" class="'+(flight.city===c?'chosen':'')+'"><i data-lucide="map-pin"></i>'+c.name+'</button>').join('')+
    '<p>Le altre città mostrano gli edifici in 3D con altezze stimate. Usa W A S D per sorvolarle.</p>',276)
  all('[data-location]').forEach(b=>b.onclick=()=>{
    const id=b.dataset.location!,city=citySites.find(c=>c.id===id)
    if(id==='wave'){chooseWave('kuta');return}
    if(city)goCity(city)
    else void changeScene(id==='street'?'street':'island')
  })
})
// Rise to regional scale before changing a nearby anchor, then descend.
function reposition(done:()=>void){
  if(flight.range>=106000||scene==='monai'){done();return}
  deferred=done
  flight.to('island')
}
function goCity(city:typeof citySites[number],instant=false){
  closeMenu();closeStation();toggleCoast(false)
  clearKeys();editor.close();structural.close();inspector.close()
  ++request;deferred=undefined
  const move=()=>{
    const immediate=instant||scene==='monai'
    flight.city=city;flight.to('island',immediate)
    flight.set(1250)
    if(immediate)flight.range=flight.goal
    if(immediate||scene==='island')adapt('island')
  }
  if(instant)move()
  else reposition(move)
}
let composite:ReturnType<typeof compositor>
const slider=$<HTMLInputElement>('#distance')
const settings={intensity:true,contours:true,grid:false,coverage:false,relief:true,labels:true}
const offscreen={time:t,rate}
const streetTime={time:0,rate:1}
const labTime={time:scenarios.monai.start as number,rate:1}
function notify(text:string,ms=3200){
  label('#notice',text);show('#notice',true);clearTimeout(noticeTimer)
  noticeTimer=window.setTimeout(()=>show('#notice',false),ms)
}
function closeMenu(){
  if(activeMenu)$(activeMenu).setAttribute('aria-expanded','false')
  activeMenu='';menu.hidden=true
}
function openMenu(anchor:string,html:string,width=268){
  if(activeMenu===anchor){closeMenu();return}
  closeMenu();activeMenu=anchor
  const node=$(anchor),nested=$('#explorer').contains(node)
  const r=(nested?$('#explore'):node).getBoundingClientRect()
  node.setAttribute('aria-expanded','true')
  menu.innerHTML=(nested?'<button id="backMenu"><i data-lucide="arrow-left"></i>Esplora</button>':'')+html
  menu.hidden=false
  menu.scrollTop=0
  if(nested)on('#backMenu',controls.back)
  const above=anchor==='#speed'
  const y=above?r.top-18:Math.min(innerHeight-148,r.bottom+10)
  width=Math.min(nested?322:width,innerWidth-24)
  menu.style.maxHeight=Math.max(80,(above?y:innerHeight-y)-14)+'px'
  menu.style.width=width+'px'
  menu.style.left=clamp(r.right-width,12,innerWidth-width-12)+'px'
  menu.style.top=anchor==='#speed'?'auto':y+'px'
  menu.style.bottom=anchor==='#speed'?innerHeight-y+'px':'auto'
  paintIcons()
  if(nested||node.matches(':focus-visible'))menu.querySelector<HTMLElement>('button')?.focus({preventScroll:true})
}
on('#choose',()=>{
  openMenu('#choose',`<h3>Scenari tsunami</h3>
    <button data-case="mega"><i data-lucide="waves"></i><div>Terremoto · Mw 9,3<small>Ipotesi sismica a sud di Kuta</small></div></button>
    <button data-case="lombok"><i data-lucide="earth"></i><div>Onda sull’isola<small>Prova da quattro lati · 40 minuti</small></div></button>
    <button data-case="kuta"><i data-lucide="building-2"></i><div>Onda locale<small>Kuta e altre quattro città · 8 minuti</small></div></button>
    <button data-case="street"><i data-lucide="footprints"></i><div>Lungomare di Kuta<small>Prova tra i negozi · 60 secondi</small></div></button>`+
    (['h77','monai'] as Scenario[]).map((id,i)=>`<button data-case="${id}" class="${!flight.urban&&test===id?'chosen':''}"><i data-lucide="${['waves','flask-conical'][i]}"></i><div>${scenarios[id].title}<small>${[(experiment.ocean?'Sorgente personalizzata':'Sumba · 1977')+' · Kuta','Laboratorio · Risalita a terra'][i]}</small></div>${!flight.urban&&test===id?'<span class="check">✓</span>':''}</button>`).join(''),282)
  all('[data-case]').forEach(b=>b.onclick=()=>{
    closeMenu()
    const id=b.dataset.case!
    if(id==='mega'){chooseWave('mega');viewSource();return}
    if(id==='lombok'||id==='kuta'){chooseWave(id);return}
    if(flight.urban)leaveWave(false)
    void changeScene(id==='h77'?'island':id==='street'?'street':'monai')
  })
})
on('#layers',()=>{
  const names={intensity:'Onda dello tsunami',contours:'Curve di profondità',grid:'Griglia geografica',coverage:'Copertura del modello',relief:'Rilievo amplificato',labels:'Sonde e luoghi'}
  openMenu('#layers','<h3>Livelli della mappa</h3>'+Object.entries(names).map(([key,title])=>`<label>${title}<input type="checkbox" role="switch" data-key="${key}" ${settings[key as keyof typeof settings]?'checked':''}/></label>`).join('')+'<p>Le aree tratteggiate indicano celle escluse dal replay. Il rilievo è amplificato fino a 4,2×.</p>')
  all('#popover input').forEach(el=>el.onchange=()=>{
    const b=el as HTMLInputElement,k=b.dataset.key as keyof typeof settings
    settings[k]=b.checked
    if(k==='relief')earth.relief(b.checked)
    else if(k!=='labels')earth.uniforms[k].value=Number(b.checked)
    else if(!b.checked)closeStation()
    updateLegend()
  })
})
on('#speed',()=>{
  openMenu('#speed','<h3>Velocità</h3>'+(flight.urban?urbanRates:scenarios[test].rates).map(x=>`<button data-speed="${x}" class="${rate===x?'chosen':''}">${String(x).replace('.',',')}× ${rate===x?'<span class="check">✓</span>':''}</button>`).join(''),138)
  all('[data-speed]').forEach(el=>el.onclick=()=>{rate=Number(el.dataset.speed);if(flight.urban)waves.clock.rate=rate;updateClock();closeMenu()})
})
function info(){
  setPlay(false);closeMenu();clearKeys()
  const f=experiment.fault,local=experiment.local?.metrics,params=experiment.local?.parameters,coupled=experiment.local?.coupling
  const n=(v:number)=>v.toLocaleString('it-IT',{maximumFractionDigits:2})
  const intro=flight.urban?waves.info():scene==='street'?`<h2>Kuta a piedi</h2><p>Lungomare immaginato a partire dal paesaggio di Lombok. Persone, negozi e arredi sono ricostruzioni artistiche.</p>
  <p class="caution">La scena usa una spiaggia sintetica e un’onda ipotetica. Non ricostruisce l’allagamento del 1977 e non va usata per valutare il rischio.</p>
  <h3>La simulazione di 60 secondi</h3><p>Una griglia con passo di 50 cm segue il ritiro e la risalita dell’acqua. ${coupled?'Inizialmente le pareti deviano l’acqua nei vicoli. A ogni cedimento si aprono varchi di 4,5 m davanti e dietro il negozio. I lati restano solidi e le macerie aumentano l’attrito.':'Questo replay precedente mantiene fisse le impronte. Cambia la resistenza per ricalcolare il flusso con aperture.'} La profondità e la velocità si riferiscono al centro della carreggiata. La corrente guida lo spostamento degli oggetti. L’impulso all’ingresso misura ${n(params?.amplitude??2.4)} m, con scala temporale di ${n(params?.duration??5.3)} s e ritiro di ${n(params?.drawdown??1)} m. Il calcolo è indipendente dal terremoto scelto al largo.</p>
  <h3>Quando cede un negozio</h3><p>Per ciascuna delle 25 facciate confrontiamo la pressione dovuta al dislivello dell’acqua e la spinta della corrente su nove sezioni. Il contributo maggiore muove un modello elastoplastico con una massa e uno smorzatore. Il cedimento inizia quando la deformazione permanente supera il limite assegnato al materiale. Puoi variare la resistenza del 25% in entrambe le direzioni.</p>
  <p>Le proprietà degli edifici sono ipotetiche. Il movimento dei frammenti è illustrativo. I varchi sono una semplificazione geometrica e la configurazione dei frammenti non modifica la corrente. Non si calcolano lo scalzamento delle fondazioni e l’urto dei detriti contro gli edifici.</p>
  <p><a href="https://www.govinfo.gov/content/pkg/GOVPUB-HS5_100-PURL-gpo59659/pdf/GOVPUB-HS5_100-PURL-gpo59659.pdf#page=103" target="_blank">FEMA P-646 · Trascinamento</a> · <a href="https://nhess.copernicus.org/articles/19/1807/2019/" target="_blank">Suppasri et al. · Strutture in legno</a></p>
  <h3>Fin dove arriva l’acqua</h3><p>Tocca i valori sopra la barra del tempo per sorvolare la costa. La linea arancione mostra il limite raggiunto fino a quell’istante, con almeno 5 cm d’acqua. Dalla battigia iniziale, il massimo sui 513 profili è ${local?.landBoundaryReached?'almeno ':''}${n(local?.maximumInlandReachMeters??125.5)} m e la mediana è ${n(local?.medianInlandReachMeters??110.5)} m. Al centro della strada il picco è di ${n(local?.roadPeakDepthMeters??2.641)} m sopra l’asfalto.</p>
  ${local?.landBoundaryReached?`<p class="caution">Il fronte raggiunge il bordo terrestre a ${n(local.landBoundaryArrivalSeconds!)} s. L’avanzamento è troncato e le riflessioni al bordo possono alterare i valori successivi.</p>`:''}
  <p>Per Kuta nel 1977 il <a href="https://tsunami.ioc.unesco.org/sites/default/files/medias/fichiers/2025/09/ITICreport77-12.pdf#page=7" target="_blank">rapporto ITIC</a> riporta circa 100 m nell’entroterra e una quota di 4,3 m sul livello medio del mare. I dati hanno orientato la scelta dell’impulso di riferimento da 2,4 m. La somiglianza delle distanze non convalida il modello.</p>
  <h3>Esplora</h3><p>Usa W A S D o le frecce per muoverti, Maiusc per correre. Trascina per voltarti o premi F per guardarti attorno con il mouse ed Esc per uscire. Seleziona un punto a terra per il grafico dell’acqua o un negozio per i carichi. La camera si alza automaticamente quando arriva l’acqua.</p>
  <p><a href="/street/mats/assets.json" target="_blank">Materiali Poly Haven · CC0</a> · <a href="${(experiment.street??'/street/coupled')+'/summary.json'}" target="_blank">Scena e parametri</a></p>`
  :cityClose()?`<h2>${cityClose()!.name}</h2>
  <p>Esplorazione urbana da 250 m di distanza. Gli edifici poggiano sul terreno Copernicus. Le forme derivano dalle impronte di OpenStreetMap. Quasi tutte le altezze sono stimate. Vegetazione e materiali sono indicativi.</p>
  <p class="caution">Il calcolo regionale termina al largo. Queste sei aree urbane non simulano l’allagamento delle vie o la tenuta degli edifici.</p>
  <p><a href="/island/manifest.json" target="_blank">Dati urbani</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank">© OpenStreetMap contributors · ODbL</a> · ESA WorldCover 2021</p>`
  :scene==='bay'?`<h2>Kuta in 3D</h2>
    <p>Vista esplorabile del quartiere attuale. Le impronte provengono da Overture Maps e la rete stradale da OpenStreetMap. Tetti, altezze, materiali e vegetazione sono illustrativi.</p>
    <p class="caution">Il fondale costiero e il rilievo della spiaggia non sono qualificati per calcolare l’inondazione o i danni ai singoli edifici.</p>
    <p><a href="/bay/manifest.json" target="_blank">Dati del quartiere</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank">© OpenStreetMap contributors</a></p>`
  :test==='monai'?`<h2>Monai · Laboratorio</h2><p>Modello in vasca CRIEPI, Giappone, in scala 1∶400. Durata e misure sono quelle del laboratorio. La scena è indipendente da Lombok.</p>
  <h3>Acqua sulla terraferma</h3><p>Equazioni non lineari in acque basse con celle bagnate e asciutte, passo di 14 mm e onda incidente misurata. Il grafico sovrappone simulazione e misura. L’errore quadratico medio delle tre sonde varia da 4,0 a 4,4 mm.</p>
  <p><a href="https://nctr.pmel.noaa.gov/benchmark/Laboratory/Laboratory_MonaiValley/index.html" target="_blank">Esperimento NOAA · Monai</a> · <a href="/lab/monai.json" target="_blank">Serie e parametri</a></p>`
  :f?`<h2>Sorgente personalizzata · ${magnitude()}</h2>
    <p class="caution">Esperimento ipotetico. Non usare per allerta, evacuazione o valutazioni di sicurezza.</p>
    <p>Centro del piano di faglia a ${n(replay.meta.source.epicenter[0])}° E, ${n(-replay.meta.source.epicenter[1])}° S. Faglia di ${n(f.lengthKm)} × ${n(f.widthKm)} km, bordo superiore a ${n(f.topDepthKm)} km, scorrimento di ${n(f.slipM)} m, direzione ${n(f.strikeDeg)}°, inclinazione ${n(f.requestedDipDeg)}°, angolo di scorrimento ${n(f.rakeDeg)}°.</p>
    <p>La magnitudo e lo scorrimento sono legati tramite il momento sismico e una rigidità ipotizzata di 64 GPa. Una dislocazione istantanea di Okada imposta l’onda iniziale. GeoClaw simula 75 minuti di propagazione su NOAA ETOPO 2022 con passo di 60″. La mappa mostra il livello relativo del mare e satura a ±0,5 m. Con onde più intense leggi i valori sulle sonde.</p>
    <p>Le condizioni locali a Kuta si impostano a parte. Questo calcolo offshore non determina l’altezza della piena nelle strade. I riferimenti storici dell’editor indicano la scala della sorgente scelta.</p>
    <p><a href="${experiment.ocean}/manifest.json" target="_blank">Parametri e campo</a> · <a href="${experiment.ocean}/probes.json" target="_blank">Sonde regionali</a></p>`
  :`<h2>Tsunami di Sumba</h2><p>19 agosto 1977 · H77 · Ricostruzione numerica</p>
    <p class="caution">Solo per studio. Non usare per allerta, evacuazione o valutazioni di sicurezza.</p>
    <h3>Dal terremoto alle sonde</h3>
    <p>Il catalogo NOAA indica M 8,3. La ricostruzione di Gusman et al. usa una faglia normale di 200 × 70 km con scorrimento di 3 m, pari a circa Mw 8,2. Il rettangolo tratteggiato mostra la proiezione della faglia, il punto arancione l’epicentro.</p>
    <p>GeoClaw 5.14 · fondale NOAA ETOPO 2022 · passo di circa 1,85 km. Il colore rappresenta lo scostamento del mare dallo zero del modello. Il blu indica un abbassamento, l’arancione un innalzamento. La scala satura a ±0,5 m. Fotogrammi ogni 45 s, sonde ogni 5 s, con interpolazione nel tempo.</p>
    <h3>Copertura e limiti</h3>
    <p>Il campo copre 114–121° E e 7–13° S. Le celle con profondità fino a 5 m sono escluse. Le sonde sono virtuali, al largo. Il fondale è moderno. Dimezzando il passo di griglia, la cresta della prima ora cambia del +10,7% a Kuta, −6,5% a Seger e −21,6% ad Awang. Ad Awang la prima variazione sopra soglia è positiva, mentre le testimonianze storiche descrivono un ritiro. La ricostruzione non è validata sulla costa.</p><p>In Sonde costiere confronta 24 stazioni con due griglie, a 60″ e 30″. La griglia più fine modifica il fondale e l’arrivo. Un punto scelto liberamente usa il solo campo da 60″, salvato ogni 45 secondi.</p>
    <p>Il rilievo visivo è amplificato fino a 4,2×. L’altezza del terreno visualizzato non modifica il calcolo. Per esplorare la risalita a terra, apri Esplora, scegli Tutti gli scenari e poi Monai.</p>
    <p><a href="/sim/h77.json" target="_blank">Manifesto H77</a> · <a href="/sim/h77-probes.json" target="_blank">Sonde</a> · <a href="https://doi.org/10.1785/0120080324" target="_blank">Gusman et al.</a> · <a href="https://tsunami.ioc.unesco.org/sites/default/files/medias/fichiers/2025/09/ITICreport77-12.pdf#page=7" target="_blank">Rapporto ITIC</a></p>`
  modal.innerHTML=closeButton+intro+(scene==='street'?'':`<h3>Comandi</h3><p>Trascina per ruotare. Usa due dita, la rotella o il cursore laterale per passare dal globo al lungomare di Kuta. Muoviti con W A S D o trascina con il tasto destro. Q allontana ed E avvicina. Esplora apre luoghi, scenari e strumenti. La bussola mostra lo zoom. H nasconde e ripristina i comandi. Doppio clic per ripristinare. Spazio per avviare o sospendere, frecce per cambiare tempo.</p>
    <h3>Cartografia</h3><p>EOxCloudless by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025), adattamento <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank">CC BY-NC-SA 4.0</a>. Copernicus DEM, ESA WorldCover, NOAA ETOPO 2022 e NASA Blue Marble. <a href="/terrain/credits.md" target="_blank">Crediti completi</a></p>`)
  paintIcons();on('#details .x',()=>modal.close());modal.showModal();modal.scrollTop=0
}
for(const s of ['#info','#credits','#attribution'])on(s,info)
modal.onclick=e=>{if(e.target===modal){const r=modal.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)modal.close()}}
document.addEventListener('pointerdown',e=>{
  if(activeMenu&&!menu.contains(e.target as Node)&&!$(activeMenu).contains(e.target as Node))closeMenu()
})
on('#full',async()=>{
  try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}
  catch{notify('Schermo intero non disponibile nel browser')}
})
document.onfullscreenchange=()=>button($('#full'),document.fullscreenElement?Minimize:Maximize,document.fullscreenElement?'Esci da schermo intero':'Schermo intero')
function updateLegend(){
  show('#legend',!flight.urban&&!coast?.isActive()&&!cityClose()&&scene!=='bay'&&test==='h77'&&settings.intensity&&selected===-1&&scene!=='globe')
}
function setPlay(yes:boolean){
  playing=yes&&scene!=='bay'
  if(flight.urban){
    waves.clock.toggle(playing)
    t=waves.clock.time
  }else if(playing&&t>=clockEnd)t=0
  controls.wave(waveAction(waveMode!=='free',playing,t))
  button($('#play'),playing?Pause:Play,playing?'Pausa':'Riproduci')
}
function format(v:number){return flight.urban?(waves.clock.end>=3600?formatTime(v):formatTime(v).slice(3)):formatTime(v,test!=='h77')}
function timeline(){
  if(flight.urban){
    clockEnd=waves.clock.end
    seek.max=String(clockEnd);seek.step='1'
    const ticks=urbanTicks(clockEnd)
    $('#ticks').innerHTML=Array.from({length:81},(_,i)=>'<i class="'+(i%5===0?'major':'')+'"></i>').join('')
    $('.minutes').innerHTML=ticks.map(v=>'<span style="left:'+100*v/clockEnd+'%">'+(v%60===0?v/60+'′':format(v))+'</span>').join('')
    label('#end',format(clockEnd));updateClock()
    return
  }
  clockEnd=test==='street'?60:traces.timesS.at(-1)!
  seek.max=String(clockEnd);seek.step=test!=='h77'?'.05':'1'
  const ticks=test==='monai'?90:test==='street'?60:75,step=test==='street'?10:15
  $('#ticks').innerHTML=Array.from({length:ticks+1},(_,i)=>'<i class="'+(i%5===0?'major':'')+'"></i>').join('')
  $('.minutes').innerHTML=Array.from({length:ticks/step+1},(_,i)=>{
    const v=clockEnd*i*step/ticks
    return `<span style="left:${i*step/ticks*100}%">${test!=='h77'?String(+v.toFixed(1)).replace('.',',')+' s':v/60+'′'}</span>`
  }).join('')
  label('#end',format(clockEnd));updateClock()
}
function streetReadout(){
  if(!street||scene!=='street')return
  if(inspector.isOpen()||structural.isOpen()){
    show('#extent',false);show('.walktips',false);return
  }
  const showGauge=tracking||t>=16||flight.range>10
  show('#extent',showGauge);show('.walktips',!showGauge)
  if(!showGauge)return
  const g=street.gauge(t)
  label('#roadDepth',g.depth.toFixed(2).replace('.',',')+' m')
  label('#roadSpeed',g.speed.toFixed(1).replace('.',',')+' m/s')
  const edge=experiment.local?.metrics.landBoundaryArrivalSeconds
  const limited=edge!=null&&t>=edge
  label('#reachTitle',limited?'Limite griglia':'Avanzamento max')
  $('#reachTitle').classList.toggle('limited',limited)
  label('#reach',(limited?'≥ ':'')+g.reach.toFixed(1).replace(/\.0$/,'').replace('.',',')+' m')
}
on('#extent',()=>{
  if(tracking){flight.to('street');return}
  flight.to('street');flight.set(288)
  flight.offsetYaw=innerWidth<innerHeight?85:-6
  flight.offsetPitch=-29
})
function updateClock(){
  if(seismic())updatePhases()
  controls.wave(waveAction(waveMode!=='free',playing,t))
  label('time',format(t));label('#speed span',String(rate).replace('.',',')+'×')
  seek.value=String(t);seek.setAttribute('aria-valuetext',format(t));$('#seekbar').style.setProperty('--progress',(t*100/clockEnd)+'%')
  if(selected>=0)plot()
}
function scrub(v:number){t=clamp(v,0,clockEnd);if(flight.urban)waves.clock.seek(t);updateClock()}
seek.oninput=()=>scrub(seek.valueAsNumber)
let resume=false
seek.onpointerdown=()=>{resume=playing;setPlay(false)}
seek.onpointerup=()=>{if(resume&&t<clockEnd)setPlay(true);resume=false}
seek.onpointermove=e=>{
  const f=clamp((e.clientX-seek.getBoundingClientRect().left)/seek.clientWidth,0,1)
  const el=$('#hoverTime');el.hidden=false;el.style.left=f*100+'%';el.textContent=format(f*clockEnd)
}
seek.onpointerleave=()=>show('#hoverTime',false)
on('#play',()=>setPlay(!playing))
on('#restart',()=>{setPlay(false);scrub(0)})
function closeStation(){
  selected=-1;card.hidden=true;updateLegend()
}
function station(index:number){
  const p=traces.stations[index]
  selected=index;card.hidden=false;updateLegend()
  const desc=test==='monai'?`Simulazione e misura · RMSE ${(p.rmseM!*1000).toFixed(1).replace('.',',')} mm`:`${Math.abs(p.latitude).toFixed(4)}° S · ${p.longitude.toFixed(4)}° E · Fondale ${p.depthM.toFixed(1).replace('.',',')} m`
  card.innerHTML=closeButton+`<h2>${p.name}</h2><p>${desc}</p>
   <div class="values"><div><span>Variazione</span><strong></strong></div>
   <button id="peak" title="Vai al massimo"><span>Massimo · ${format(p.peakS)}</span>${signed(p.peakM,3)} m ↗</button></div>
   <canvas id="chart" role="img" aria-label="Variazione del livello nel tempo. Seleziona un punto per cambiare il tempo."></canvas>
   <div class="axis"><span>${format(0)}</span><span>${test==='monai'?'Arancio · misura':'Sonda virtuale'}</span><span>${format(clockEnd)}</span></div>
   <div class="sensorNav">${traces.stations.map((s,i)=>`<button data-station="${i}" class="${i===index?'chosen':''}">${s.name}</button>`).join('')}</div>`
  if(test==='h77'&&p.name==='Kuta'){
    card.insertAdjacentHTML('beforeend','<button id="descend"><i data-lucide="footprints"></i> Scendi sul lungomare <i data-lucide="arrow-up-right"></i></button>')
    on('#descend',()=>{closeStation();void changeScene('street')})
  }
  paintIcons();on('#station .x',closeStation)
  on('#peak',()=>{setPlay(false);scrub(p.peakS)})
  all('[data-station]').forEach(b=>b.onclick=()=>station(Number(b.dataset.station)))
  const c=$('#chart')
  const go=(e:PointerEvent)=>{setPlay(false);scrub((e.clientX-c.getBoundingClientRect().left)/c.clientWidth*clockEnd)}
  c.onpointerdown=e=>{c.setPointerCapture(e.pointerId);go(e)}
  c.onpointermove=e=>{if(e.buttons)go(e)}
  plot()
}
function plot(){
  const p=traces.stations[selected],values=p.etaM
  const v=sample(t,traces.timesS,values)
  label('#station strong',signed(v,3)+' m')
  const chart=$<HTMLCanvasElement>('#chart'),ctx=chart.getContext('2d')!,w=chart.clientWidth,h=chart.clientHeight
  if(chart.width!==w*2||chart.height!==h*2){chart.width=w*2;chart.height=h*2}
  ctx.setTransform(2,0,0,2,0,0);ctx.clearRect(0,0,w,h)
  const scale=test==='monai'?.055:Math.max(.5,...values.map(v=>Math.abs(v)*1.08)),x=t/clockEnd*w,y=(v:number)=>h/2-v*h*.47/scale
  function draw(a:number[],color:string){
    ctx.strokeStyle=color;ctx.lineWidth=1.4;ctx.beginPath();a.forEach((val,i)=>ctx.lineTo(traces.timesS[i]*w/clockEnd,y(val)));ctx.stroke()
  }
  ctx.strokeStyle='#ffffff40';ctx.lineWidth=.8;ctx.beginPath();ctx.moveTo(0,h/2);ctx.lineTo(w,h/2);ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke()
  if(p.observedM)draw(p.observedM,'#ff814c')
  draw(values,'#59d6ef');ctx.beginPath();ctx.arc(x,y(v),3.5,0,Math.PI*2);ctx.fillStyle='white';ctx.fill()
}
type Point={x:number;y:number;visible:boolean}
let pins:HTMLElement[]=[],places:HTMLElement[]=[]
function makeLabels(){
  sceneLabel.replaceChildren()
  const create=(name:string,fn:()=>void)=>{
    const el=document.createElement('div');el.className='marker'
    el.innerHTML='<div class="stem"></div><button class="pin" tabindex="-1" aria-label="'+name+'"></button><button class="tag">'+name+'</button>'
    sceneLabel.append(el);el.querySelectorAll('button').forEach(b=>b.onclick=fn)
    return el
  }
  pins=traces.stations.map((s,i)=>create(s.name,()=>selected===i?closeStation():station(i)))
  pins.push(create('Lombok',()=>void changeScene('island')),create((experiment.ocean?'Centro · ':'Epicentro · ')+magnitude(),info))
  pins[4].classList.add('hot')
  places=['RINJANI','MATARAM','BALI','SUMBAWA','SUMBA'].map(name=>{
    const el=document.createElement('span');el.className='place';el.textContent=name;sceneLabel.append(el);return el
  })
}
function pinAt(i:number,p:Point,dx:number,dy:number){
  const el=pins[i]
  if(!p.visible||p.x<0||p.y<0||p.x>innerWidth||p.y>innerHeight-82)return
  el.hidden=false;el.classList.toggle('selected',selected===i)
  el.style.transform=`translate(${p.x}px,${p.y}px)`
  const stem=el.firstElementChild as HTMLElement,tag=el.lastElementChild as HTMLElement
  dx=clamp(dx,44-p.x,innerWidth-44-p.x)
  stem.style.height=Math.hypot(dx,dy)+'px';stem.style.transform='rotate('+Math.atan2(-dx,dy)+'rad)'
  tag.style.transform=`translate(${dx}px,${dy}px) translate(-50%,-50%)`
}
function drawLabels(){
  if(flight.urban||!pins.length)return
  for(const p of [...pins,...places])p.hidden=true
  if(scene==='bay'||scene==='street')return
  if(scene==='monai'){
    const pts=traces.stations.map(s=>tank!.project(s.x!,s.y!))
    const mid=pts[1],dir=mid.x>innerWidth-175?-1:1
    if(innerWidth<600){
      const left=clamp(mid.x-80,45,innerWidth-205)
      pts.forEach((p,i)=>pinAt(i,p,left+i*80-p.x,Math.min(...pts.map(a=>a.y))-52-p.y))
    }else{
      const ord=[0,1,2].sort((a,b)=>pts[a].y-pts[b].y)
      ord.forEach((k,i)=>pinAt(k,pts[k],dir*89,(i-1)*54+mid.y-pts[k].y-23))
    }
    return
  }
  if(!settings.labels||coast.isActive()||flight.locating||cityClose())return
  const {dist}=earth.pose,P=earth.project
  if(dist<320&&dist>9){
    const pts=traces.stations.map(s=>P(s.longitude,s.latitude,.03))
    const order=[0,1,2].sort((a,b)=>pts[a].x-pts[b].x)
    const gap=innerWidth<600?72:86
    const centers=order.map(i=>pts[i].x)
    const middle=centers[1]
    order.forEach((i,j)=>{
      const dx=j===0?Math.min(-18,middle-gap-centers[0]):j===1?0:Math.max(18,middle+gap-centers[2])
      pinAt(i,pts[i],dx,j===1?87:58)
    })
    if(dist>70){
      const where=[[116.46,-8.41,settings.relief?16.1:4],[116.095,-8.581,.7]]
      where.forEach(([lon,lat,z],i)=>{
        const v=P(lon,lat,z);if(!v.visible||v.y<86||v.x<260&&v.y<300)return
        places[i].hidden=false;places[i].style.transform=`translate(${v.x}px,${v.y}px) translate(-50%,-50%)`
      })
    }
  }else if(dist>=320){
    pinAt(3,P(116.32,-8.7,3),0,-42)
    if(dist<3800){
      pinAt(4,P(...replay.meta.source.epicenter,2),22,54)
      ;[[115.08,-8.41],[117.72,-8.6],[120.13,-9.76]].forEach(([lon,lat],i)=>{
        const v=P(lon,lat,4);if(!v.visible||v.y<90||v.x<285&&v.y<300)return
        places[i+2].hidden=false;places[i+2].style.transform=`translate(${v.x}px,${v.y}px) translate(-50%,-50%)`
      })
    }
  }
}
function orbitView(){return scene==='monai'?tank:undefined}
function cycleView(id:number,move=true){
  vantage=id;if(move)street?.reset(vantage)
  $('#epicenter').innerHTML='<i data-lucide="switch-camera"></i> '+['Vai in spiaggia','Vai ai negozi','Torna sul lungomare'][vantage]
  paintIcons()
}
function reset(){deferred=undefined;if(flight.urban){chooseWave(waves.clock.site);return}if(flight.city){goCity(flight.city);return}if(scene==='street'&&flight.range<5){cycleView(0);return}const o=orbitView();if(o)o.controls.reset();else flight.to('island')}
function zoom(f:number){
  freeCamera()
  if(switching){switching();switching=undefined}
  deferred=undefined
  const o=orbitView()
  if(o){
    const {camera,controls}=o
    camera.position.sub(controls.target).multiplyScalar(f).add(controls.target)
    controls.update()
  }else flight.set(flight.goal*f)
}
on('#home',reset);canvas.ondblclick=()=>{if(!flight.locating&&!editor.isOpen()&&!coast.isActive()){inspector.close();structural.close();reset()}}
on('#zoomIn',()=>zoom(orbitView()?.72:.48));on('#zoomOut',()=>zoom(orbitView()?1/.72:1/.48))
slider.oninput=()=>{freeCamera();if(switching){switching();switching=undefined}deferred=undefined;flight.set(far*Math.pow(flight.minimum/far,slider.valueAsNumber/1000))}
on('#north',()=>{
  freeCamera()
  const o=orbitView()
  if(!o)flight.offsetYaw+=-flight.yaw
  else{
    const a=o.camera.position.clone().sub(o.controls.target)
    o.camera.position.set(0,a.y,Math.hypot(a.x,a.z)).add(o.controls.target)
    o.controls.update()
  }
})
let bayPromise:Promise<NonNullable<typeof bay>>|undefined,labPromise:Promise<NonNullable<typeof tank>>|undefined
async function getBay(){
  bayPromise??=import('./bay/index').then(m=>m.createBay(renderer)).then(b=>{
    b.controls.enabled=false;b.controls.enableDamping=false;b.controls.maxDistance=14000
    b.scene.fog=new T.Fog(0x9db7bc,5300,22000)
    bay=b;return b
  })
  return bayPromise
}
async function getStreet(){
  streetPromise??=Promise.all([
    import('./street/index').then(m=>m.createStreet(experiment.street)),
    experiment.local??readJson<LocalSummary>('/street/coupled/summary.json')
  ]).then(([s,summary])=>{
    experiment.local=summary
    const model=s.scene.userData.structures as StructuralModel
    if(model){
      const factor=summary.coupling?.resistance??1
      const index=factors.findIndex(value=>value===factor)
      if(index===-1)throw Error('Resistenza associata al replay non riconosciuta')
      model.resistance=index
    }
    street=s;return s
  })
  return streetPromise
}
function missing(part:'street'|'bay',e:unknown){
  console.error(e)
  if(part==='street')streetPromise=undefined;else bayPromise=undefined
  flight.set(part==='street'?3400:79000)
  notify('Dettaglio locale non disponibile. Prova ad avvicinarti di nuovo.',5500)
}
async function changeScene(next:typeof scene,instant=false,restoreRange?:number){
  deferred=undefined
  if(flight.city&&!instant&&next!=='monai'&&flight.range<106000){
    closeMenu();reposition(()=>void changeScene(next));return
  }
  flight.city=undefined
  toggleCoast(false);inspector.close();structural.close();clearKeys()
  const ticket=++request
  closeStation();closeMenu();show('#notice',false)
  try{
    if(next==='monai'){
      if(!tank){
        notify('Caricamento della vasca di Monai…',60000)
        labPromise??=import('./lab').then(m=>m.createLab(renderer))
        tank=await labPromise
      }
      if(ticket===request)adapt('monai')
      return
    }
    if(instant&&next==='street')await Promise.all([getBay(),getStreet()])
    if(instant&&next==='bay')await getBay()
    if(ticket!==request)return
    flight.to(next,instant||scene==='monai')
    if(restoreRange!==undefined){flight.set(restoreRange);flight.range=flight.goal}
    if(instant||scene==='monai'||scene===next)adapt(next)
  }catch(e){
    if(next==='monai')labPromise=undefined
    else if(next==='bay')bayPromise=undefined
    else streetPromise=undefined
    console.error(e);notify('Dati locali non disponibili. Puoi riprovare.');if(instant)adapt('island')
  }
}
function adapt(next:typeof scene){
  closeStation();closeMenu()
  show('#notice',false)
  if(next==='bay'||scene==='monai'||next==='monai'||next==='street'||scene==='street')setPlay(false)
  if(next!=='street'){inspector.close();structural.close();if(document.pointerLockElement)document.exitPointerLock()}
  if(next==='bay'||next==='street'||next==='monai'||next==='globe')toggleCoast(false)
  clearKeys()
  const saved=test==='monai'?labTime:test==='street'?streetTime:offscreen
  saved.time=t;saved.rate=rate
  test=next==='monai'||next==='street'?next:'h77'
  const current=test==='monai'?labTime:test==='street'?streetTime:offscreen
  t=current.time;rate=current.rate
  scene=next
  if(bay)bay.controls.enabled=false
  if(tank)tank.controls.enabled=next==='monai'
  const walk=next==='street'
  renderer.shadowMap.type=T.PCFSoftShadowMap
  document.body.classList.toggle('walking',walk)
  const local=next==='bay',lab=next==='monai',origin=next==='source',globe=next==='globe'
  traces=lab?tank!.traces:replay.traces
  const city=cityClose(),custom=!!experiment.ocean
  document.body.classList.toggle('urban',!!city)
  show('#urban',!lab&&!walk&&!globe)
  show('#mega',!lab&&!walk&&!local&&!city)
  show('#damage',walk)
  show('#coast',!lab&&!local&&!walk&&!globe&&!city)
  show('.rail',!lab)
  show('#transport',!local&&!city);show('#layers',!local&&!lab&&!walk&&!city);show('#walk',walk);show('#bayNote',local)
  show('#epicenter',!lab);show('#north',!lab&&!walk)
  label('h1',city?.name.split(' · ')[0]??(walk||local?'Kuta':lab?'Monai':origin?(custom?'Sorgente':'Sumba'):'Lombok'))
  label('#mode',city?'ESPLORAZIONE 3D':walk?'ONDA IPOTETICA':local?'QUARTIERE 3D':lab?'LABORATORIO':custom?'SCENARIO PERSONALIZZATO':origin?'SORGENTE SISMICA':'SCENARIO STORICO')
  label('#subtitle',city?'Altezze stimate · Nessun calcolo urbano':walk?'Lungomare · Impulso '+(experiment.local?.parameters.amplitude??2.4).toLocaleString('it-IT')+' m':local?'Lombok · Mandalika':lab?'Giappone · Vasca 1∶400':custom?'Indonesia · '+magnitude():'Tsunami del 19 agosto 1977')
  $('#epicenter').innerHTML=city||origin?'<i data-lucide="mountain"></i> Vai a Lombok':'<i data-lucide="scan-line"></i><span>'+(custom?'Centro faglia':'Epicentro')+'</span><strong>'+magnitude()+'</strong>'
  if(walk)cycleView(vantage,false)
  else if(tracking){tracking=false;street?.outline(false)}
  if(local)$('#epicenter').innerHTML='<i data-lucide="footprints"></i> Esplora a piedi'
  label('#credits',city?'Edifici e quote indicativi':walk?'Kuta · Onda ipotetica · Uso didattico':local?'Kuta · Rilievo ×1,18':lab?'Monai · Altezza ×5 · Uso didattico':custom?'GeoClaw · Scenario ipotetico':'H77 · GeoClaw · Uso didattico')
  label('#attribution',city?'© OpenStreetMap contributors · ESA WorldCover':walk?'Blender · Poly Haven · MPFB':local?'© OpenStreetMap · Overture Maps · ESA':lab?'NOAA · CRIEPI':globe?'NASA Blue Marble · NOAA':'EOX · Copernicus · NOAA')
  updateLegend();makeLabels();timeline();paintIcons()
  size()
}

on('#epicenter',()=>{
  if(scene==='street'){inspector.close();structural.close();flight.to('street');cycleView((vantage+1)%3)}
  else void changeScene(scene==='source'||cityClose()?'island':scene==='bay'?'street':'source')
})
const points=new Map<number,{x:number;y:number}>()
const raycaster=new T.Raycaster()
let tap:{x:number,y:number,id:number}|undefined
function trace(e:PointerEvent){
  if(orbitView()||!earth||editor.isOpen()||document.pointerLockElement)return
  const rect=canvas.getBoundingClientRect(),uv=new T.Vector2(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height)
  if(flight.urban){
    if(waves.isIsland()&&!switching&&!flight.nearDistrict){
      raycaster.setFromCamera(uv,earth.camera)
      const point=islandPoint(raycaster.ray,earth)
      if(point&&point[0]>=115.72&&point[0]<=116.82&&point[1]>=-9.095&&point[1]<=-8.14){
        flight.focusIsland(...point,Math.min(3300,flight.range))
        if(seismic()){
          atSource=false;streetCity='';streetNumber=0;phaseCity=nearestStreet(...point)
          label('h1','Lombok');label('#megaOrigin span','Faglia');updatePhases()
        }
      }
    }
    return
  }
  if(flight.locating||coast.isActive()){
    raycaster.setFromCamera(uv,earth.camera)
    const point=mapPoint(raycaster.ray)
    if(!point)return
    if(flight.locating){
      const [x,y]=point
      if(x<114||x>121||y< -13||y> -7){notify('Scegli un punto nel rettangolo del modello.');return}
      editor.setPoint(x,y);cancelPoint()
    }else coast.pick(...point)
  }else if(scene==='street'&&street){
    raycaster.setFromCamera(uv,street.camera)
    if(structural.pick(raycaster.ray))inspector.close()
    else if(inspector.pick(raycaster.ray,street.flowAt))structural.close()
  }
}
canvas.oncontextmenu=e=>e.preventDefault()
canvas.addEventListener('pointerdown',e=>{
  freeCamera()
  if(orbitView()||document.pointerLockElement)return
  if(flight.locating)pinCursor=new T.Vector2(2*e.clientX/innerWidth-1,1-2*e.clientY/innerHeight)
  canvas.setPointerCapture(e.pointerId);points.set(e.pointerId,{x:e.clientX,y:e.clientY})
  tap=points.size===1&&e.button===0?{x:e.clientX,y:e.clientY,id:e.pointerId}:undefined
})
canvas.addEventListener('pointermove',e=>{
  if(document.pointerLockElement===canvas){
    if(flight.urban)flight.rotate(e.movementX,-e.movementY,false)
    else street?.drag(e.movementX,e.movementY)
    return
  }
  if(flight.locating)pinCursor=new T.Vector2(2*e.clientX/innerWidth-1,1-2*e.clientY/innerHeight)
  const a=points.get(e.pointerId)
  if(!a||orbitView())return
  if(tap&&Math.hypot(e.clientX-tap.x,e.clientY-tap.y)>5)tap=undefined
  const dx=e.clientX-a.x,dy=e.clientY-a.y
  if(points.size===2){
    const b=[...points.values()].find(x=>x!==a)!
    const d=Math.hypot(e.clientX-b.x,e.clientY-b.y)
    if(d>0)zoom(Math.pow(Math.hypot(a.x-b.x,a.y-b.y)/d,1.95))
  }else if(scene==='street'&&flight.range<10)street?.drag(dx,dy)
  else flight.rotate(dx,dy,e.shiftKey||e.button===2||e.buttons===2)
  a.x=e.clientX;a.y=e.clientY
})
canvas.onpointerup=e=>{
  if(tap?.id===e.pointerId&&Math.hypot(e.clientX-tap.x,e.clientY-tap.y)<6)trace(e)
  points.delete(e.pointerId);tap=undefined
}
canvas.onlostpointercapture=canvas.onpointercancel=e=>{points.delete(e.pointerId);tap=undefined}
canvas.addEventListener('wheel',e=>{if(orbitView())return;e.preventDefault();zoom(wheelZoomFactor(e,innerHeight))},{passive:false})
const pad=$('#pad'),stick=$('#pad b')
function movePad(e:PointerEvent){
  const r=pad.getBoundingClientRect()
  const x=e.clientX-r.left-r.width/2,y=e.clientY-r.top-r.height/2,f=Math.max(28,Math.hypot(x,y))
  if(flight.urban)stickMotion.set(x/f,-y/f)
  else street?.pad(x/f,y/f)
  stick.style.transform=`translate(${28*x/f}px,${28*y/f}px)`
}
pad.onpointerdown=e=>{pad.setPointerCapture(e.pointerId);movePad(e)}
pad.onpointermove=e=>{if(pad.hasPointerCapture(e.pointerId))movePad(e)}
pad.onlostpointercapture=()=>{stickMotion.set(0,0);street?.pad(0,0);stick.style.transform=''}
const keys=new Set<string>()
const glide=new T.Vector2(),stickMotion=new T.Vector2()
let walkingKeys=false
function clearKeys(){
  street?.stop();keys.clear();glide.set(0,0);stickMotion.set(0,0);stick.style.transform=''
}
function drive(dt:number){
  const walk=scene==='street'&&flight.range<10
  if(walkingKeys!==walk){
    walkingKeys=walk;street?.stop()
    if(!walk&&document.pointerLockElement)document.exitPointerLock()
    for(const key of keys)if(walk)street?.key(key,true)
  }
  if(!keys.size&&!glide.lengthSq()&&!stickMotion.lengthSq())return
  freeCamera()
  const key=(k:string)=>Number(keys.has(k))
  if(key('KeyE')!==key('KeyQ'))zoom(Math.exp(1.8*(key('KeyQ')-key('KeyE'))*dt))
  if(walk){glide.set(0,0);return}
  const x=stickMotion.x+key('KeyD')-key('KeyA')+key('ArrowRight')-key('ArrowLeft'),y=stickMotion.y+key('KeyW')-key('KeyS')+key('ArrowUp')-key('ArrowDown')
  const speed=(key('ShiftLeft')||key('ShiftRight')?1.15:.34)/Math.max(1,Math.hypot(x,y))
  const ease=1-Math.exp(-dt*10)
  glide.x+=(speed*x-glide.x)*ease
  glide.y+=(speed*y-glide.y)*ease
  if(glide.lengthSq()<1e-7)glide.set(0,0)
  const step=Math.max(flight.urban?4.65:0,Math.min(5e6,flight.range))*dt
  flight.travel(step*glide.x,step*glide.y)
}
window.addEventListener('blur',()=>{clearKeys();points.clear();tap=undefined})
document.onkeyup=e=>{keys.delete(e.code);street?.key(e.code,false)}
document.onkeydown=e=>{
  if(modal.open||e.altKey||e.metaKey||e.ctrlKey)return
  if(e.key==='Escape'){
    if(document.pointerLockElement===canvas){document.exitPointerLock();return}
    if(flight.locating)cancelPoint()
    else if(editor.isOpen())editor.close()
    else if(activeMenu){
      const source=activeMenu
      closeMenu()
      if(source==='#speed')$('#speed').focus()
      else controls.back()
    }
    else if(controls.escape())return
    else if(inspector.isOpen())inspector.close()
    else if(structural.isOpen())structural.close()
    else if(coast.isOpen())coast.close()
    else if(coast.isActive())toggleCoast(false)
    else if(flight.urban)leaveWave()
    else closeStation()
    return
  }
  if(editor.isOpen()||e.target instanceof HTMLSelectElement)return
  if(e.target instanceof HTMLInputElement&&!(e.target.type==='range'&&!e.key.startsWith('Arrow')&&e.key!=='Home'&&e.key!=='End'))return
  if(e.code==='KeyH'&&!e.repeat&&!flight.locating){controls.toggleUI();return}
  if(e.code==='KeyF'&&(scene==='street'&&flight.range<10||flight.onFoot)&&!e.repeat){
    if(document.pointerLockElement)document.exitPointerLock()
    else if(canvas.requestPointerLock){
      const denied=()=>notify('Trascina il mouse per voltarti.')
      try{
        void canvas.requestPointerLock()?.catch(denied)
        notify('Mouse attivo · Esc per uscire')
      }catch{denied()}
    }
    return
  }
  if(!orbitView()&&(/^(Key[WASDQE]|Shift(Left|Right))$/.test(e.code)||(scene==='street'||flight.onFoot)&&e.code.startsWith('Arrow'))){
    e.preventDefault();keys.add(e.code)
    if(scene==='street'&&flight.range<10)street?.key(e.code,true)
    return
  }
  if(e.code==='Space'&&(!(e.target instanceof HTMLButtonElement)||e.target.matches('#followWave,#play,#restart,#damage,#epicenter,.structure-replay'))){e.preventDefault();setPlay(!playing)}
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){setPlay(false);scrub(t+(e.key==='ArrowLeft'?-1:1)*(test==='monai'?.1:flight.urban?waves.isIsland()?20:5:45))}
  if(e.key==='+'||e.key==='=')zoom(.78)
  if(e.key==='-')zoom(1.28)
  if(e.key==='Home')reset()
}
function size(){
  renderer.setPixelRatio(Math.min(devicePixelRatio,scene==='street'?1.1:innerWidth<700?1.65:1.5))
  renderer.setSize(innerWidth,innerHeight,false)
  for(const o of [bay,tank])if(o){o.camera.aspect=innerWidth/innerHeight;o.camera.updateProjectionMatrix()}
  if(selected>=0)plot()
}
function renderWorld(dt:number){
  drive(dt)
  if(deferred&&flight.range>=106000){
    const proceed=deferred;deferred=undefined;proceed()
  }
  if(switching&&flight.range>=90000){const move=switching;switching=undefined;move()}
  const urban=flight.urban
  const usesBay=!flight.city&&(!urban||flight.urbanBay)
  if(usesBay&&flight.goal<62000&&!bayPromise)void getBay().catch(e=>missing('bay',e))
  if(!urban&&!flight.city&&flight.goal<3250&&!streetPromise)void getStreet().catch(e=>missing('street',e))
  if(waveMode==='joining'&&!flight.inTransit&&Math.abs(flight.range-flight.goal)<.2){
    const view=waveCamera(t,innerHeight>innerWidth)
    if(Math.hypot(flight.lon-view.lon,flight.lat-view.lat)<.000005)waveMode='tracking'
  }
  if(waveMode==='tracking')placeWaveCamera(t,true)
  flight.advance(dt,!!bay,!!street)
  const d=flight.range
  if(urban){
    document.body.classList.toggle('close-district',flight.nearDistrict)
    const caption=flight.onFoot?'Dall’alto':flight.nearDistrict?'A piedi':'In strada'
    const streetLabel=$('#urbanStreet span')
    if(streetLabel.textContent!==caption)streetLabel.textContent=caption
    show('#pad',flight.onFoot)
    if(!flight.onFoot&&document.pointerLockElement===canvas)document.exitPointerLock()
    if(!flight.onFoot&&stickMotion.lengthSq())stickMotion.set(0,0)
  }
  const waiting=!urban&&!street&&flight.goal<streetReach&&d<streetReach*1.12||!bay&&flight.goal<12500&&d<15000
  show('#preparing',usesBay&&waiting)
  const next:Destination=flight.city?(d>1800000?'globe':'island'):d<lower?'street':d<upper?'bay':flight.source?'source':d>1800000?'globe':'island'
  if(!urban&&(next!==scene||!!cityClose()!==document.body.classList.contains('urban'))){
    if(cityClose()){toggleCoast(false);setPlay(false)}
    adapt(next)
  }
  if(scene==='street'){
    const elevated=d>100
    if(elevated!==tracking){
      tracking=elevated;street?.outline(tracking)
    }
    $('#extent').setAttribute('aria-pressed',String(tracking))
    $('#extent').title=tracking?'Torna alla strada':'Inquadra la massima estensione raggiunta finora'
    show('#pad',!structural.isOpen()&&!inspector.isOpen()&&d<10)
    streetReadout()
  }
  const thumb=Math.log(far/flight.goal)/Math.log(far/flight.minimum)*1000
  slider.value=String(thumb)
  $('.rail').style.setProperty('--zoom',100*thumb/1000+'%')
  slider.setAttribute('aria-valuetext',d>1000?Math.round(d/1000)+' km':d.toFixed(1)+' m')
  const renderCity=(model:T.Scene,camera:T.Camera)=>{
    const cast=urban&&d<220&&model.userData.nearDistrict===true
    const previous=renderer.shadowMap.enabled
    renderer.shadowMap.enabled=cast
    if(cast)renderer.shadowMap.type=T.PCFSoftShadowMap
    try{renderer.render(model,camera)}finally{renderer.shadowMap.enabled=previous}
  }
  const large=()=>{
    flight.globe(earth,urban?offscreen.time:t,dt)
    if(urban){
      earth.fault.visible=earth.boundary.visible=false
      if(seismic()&&d>220000&&d<2500000){
        sourceOutline.update(earth,megaSource.longitude,megaSource.latitude,megaSource)
      }else sourceOutline.hide()
      if(!usesBay||d>12500||!bay)waves.update(flight,!!switching||usesBay&&!bay&&d<=12500)
    }
    if(flight.locating){
      earth.fault.visible=false
      previewSource()
    }
    cities.update()
    renderCity(earth.scene,earth.camera)
  }
  const middle=()=>{
    flight.district(bay!,dt,earth)
    if(urban)waves.update(flight,!!switching,bay)
    renderCity(bay!.scene,bay!.camera)
  }
  const close=()=>{
    renderer.shadowMap.enabled=true;renderer.toneMapping=T.ACESFilmicToneMapping
    flight.ground(street!,dt,scene==='street'?t:streetTime.time)
    renderer.render(street!.scene,street!.camera)
    if(scene==='street'){
      const model=street!.scene.userData.structures as StructuralModel
      if(model?.reports.length){
        structural.update(model,t,street!.camera)
        const count=model.onsets.filter(a=>a!==null&&a<=t).length
        const text=count+' / '+model.reports.length
        if($('#damage strong').textContent!==text)label('#damage strong',text)
      }
      inspector.update(street!.camera,t,street!.flowAt)
    }
    renderer.shadowMap.enabled=false;renderer.toneMapping=T.NoToneMapping
  }
  if(!usesBay||d>12500||!bay)large()
  else if(d>6100)composite(T.MathUtils.smoothstep(d,6100,12500),middle,large)
  else if(urban||d>=streetReach||!street)middle()
  else composite(1-T.MathUtils.smoothstep(d,350,streetReach),middle,close,street.camera,d)
  $('#needle').style.transform='rotate('+(-flight.yaw)+'deg)'
  show('#scale',d<1600000&&d>125&&!(scene==='street'&&innerWidth<870))
  if(d<1600000&&d>125){
    const unit=2*Math.tan(39*Math.PI/360)*d/innerHeight
    const nice=[5,10,20,50,100,200,500,1000,2000,5000,10000,20000,50000,100000,200000].find(n=>n>=unit*57)??200000
    const txt=nice<1000?nice+' m':nice/1000+' km'
    if($('#scale span').textContent!==txt)label('#scale span',txt)
    $('#scale div').style.width=(nice/unit)+'px'
  }
}
function frame(now:number){
  // A queued animation frame can predate boot or visibilitychange.
  // Do not rewind the clock, or count the overlap again on the next frame.
  const dt=clamp((now-lastTime)*.001,0,.15)
  lastTime=Math.max(now,lastTime)
  if(flight.urban){
    if(playing){
      const current=waves.clock.advance(dt,waves.ready()&&!switching&&!flight.inTransit&&waveMode!=='joining')
      if(current!==t){t=current;updateClock()}
      if(!waves.clock.playing||waves.failed())setPlay(false)
    }
  }else if(playing){scrub(t+dt*rate);if(t>=clockEnd)setPlay(false)}
  if(scene==='monai'&&tank){
    tank.update(dt,t);renderer.render(tank.scene,tank.camera)
    show('#scale',false);show('#preparing',false)
  }else renderWorld(dt)
  coast.update(earth,t,!flight.urban&&test==='h77'&&scene!=='bay'&&!cityClose()&&!flight.locating)
  show('#computing',!!job&&!editor.isOpen()||recalculating&&!structural.isOpen())
  drawLabels()
  requestAnimationFrame(frame)
}
async function boot(){
  paintIcons()
  renderer=new T.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance',alpha:false})
  renderer.setClearColor(0x030b16,1);composite=compositor(renderer);size()
  const initial=new URLSearchParams(location.search)
  ;({replay,experiment}=await loadExperiment(initial))
  if(experiment.fault){
    flight.epicenter=replay.meta.source.epicenter
    const [longitude,latitude]=flight.epicenter,f=experiment.fault
    editor.restore('ocean',{...f,latitude,longitude,dipDeg:f.requestedDipDeg,magnitude:f.momentMagnitude})
  }
  if(experiment.local)editor.restore('street',experiment.local.parameters)
  coast=createCoastalUI(replay,!experiment.ocean,inspectAt,notify)
  earth=await makeEarth(replay,e=>{console.error(e);notify('Rilievo locale non disponibile. Resta attiva la carta regionale.',8500)})
  cities=createIslandCities(earth)
  waves=createUrbanView(earth,notify,chooseArea)
  const city=citySites.find(c=>c.id===initial.get('city'))
  const v=initial.get('view')??''
  if(v==='urban'||v==='mega'){
    adapt('island')
    const distance=Number(initial.get('zoom'))
    const chosen=initial.get('city')??''
    let destination=v==='mega'?'mega':chosen||'lombok'
    let startRange=Number.isFinite(distance)&&distance>0?distance:undefined
    if(destination==='kuta'){
      try{await getBay()}catch(e){
        missing('bay',e)
        destination='lombok'
        startRange=undefined
        initial.delete('t')
        keepLocation(destination)
      }
    }
    chooseWave(destination,true,undefined,startRange)
    const lon=Number(initial.get('lon')),lat=Number(initial.get('lat'))
    if(waves.isIsland()&&lon>=115.72&&lon<=116.82&&lat>=-9.095&&lat<=-8.14){
      flight.focusIsland(lon,lat,startRange??1500,true)
      if(seismic()){phaseCity=nearestStreet(lon,lat);updatePhases()}
    }
    const streetId=Array.isArray(streetSpots[chosen])?chosen:destination==='mega'?'kuta':'ampenan'
    if(seismic()&&initial.get('wave')==='1')followWave(true)
    else if(seismic()&&initial.get('beach')==='1')showCoast(null,true)
    else if(seismic()&&initial.get('phase')==='debris')backwash(true)
    else if(seismic()&&initial.get('source')==='1')viewSource(true)
    else if(initial.has('streetview')||seismic()&&!initial.has('impact')&&Array.isArray(streetSpots[chosen])){
      const number=Math.max(0,Number(initial.get('streetview'))-1)
      approachStreet(streetId,number,true,startRange??48)
    }
    if(seismic()&&initial.has('phase')){
      const times=phases(),at=times[initial.get('phase') as keyof typeof times]
      if(typeof at==='number')scrub(at)
    }
    if(waveMode==='free'&&initial.has('impact')){
      observeImpact(Number(initial.get('impact'))-1,true)
      if(startRange)flight.range=flight.goal=clamp(startRange,flight.minimum,far)
    }
    if(waveMode==='free'&&(initial.has('yaw')||initial.has('tilt'))){
      const angle=(key:string)=>initial.has(key)?Number(initial.get(key)):null
      flight.orient(angle('yaw'),angle('tilt'),true)
    }
  }else if(city)goCity(city,true)
  else await changeScene(['globe','source','bay','monai','street'].includes(v)?v as typeof scene:'island',true)
  if(initial.has('t')&&Number.isFinite(Number(initial.get('t'))))scrub(Number(initial.get('t')))
  if(scene==='street'&&['1','2'].includes(initial.get('spot')??''))cycleView(Number(initial.get('spot')))
  if(!flight.urban&&initial.has('zoom')&&Number.isFinite(Number(initial.get('zoom')))){
    flight.set(Number(initial.get('zoom')))
    if(city||scene==='street'&&flight.goal<lower)flight.range=flight.goal
  }
  if(!flight.urban&&scene!=='street'&&scene!=='bay'&&initial.has('probe')){
    const k=traces.stations.findIndex(s=>s.id===initial.get('probe'));if(k>=0)station(k)
  }
  window.addEventListener('resize',()=>{closeMenu();size()})
  document.addEventListener('visibilitychange',()=>{if(document.hidden)setPlay(false);lastTime=performance.now()})
  frame(performance.now())
  $('#loading').classList.add('done')
  if(experiment.warning)notify(experiment.warning,7000)
  if(initial.get('play')==='1')setPlay(true)
  if(scene==='street'&&initial.get('impact')==='1'){
    const lot=Number(initial.get('lot'))
    if(initial.has('lot')&&Number.isInteger(lot)&&lot>=0&&lot<25)structural.openLot(lot)
    else structural.open()
  }
  if(!flight.urban&&scene==='island'&&initial.get('coast')==='1')toggleCoast(true)
}
boot().catch(e=>{
  console.error(e);label('#loading span','Impossibile aprire la scena. '+e.message)
  const b=document.createElement('button');b.textContent='Riprova';b.onclick=()=>location.reload();$('#loading').append(b)
})
