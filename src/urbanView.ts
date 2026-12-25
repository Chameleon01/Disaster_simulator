import {waveDistrict,waveShore} from './waveCamera'
import './urbanView.css'
import {citySites} from './island'
import {createUrbanReplay} from './island/urban'
import {createIslandWave,islandDuration,islandStart} from './coast/island'
import {megaDuration,megaSource,megaStart} from './coast/mega'
import {UrbanClock} from './urbanClock'
import spots from './urbanSpots.json'
import type {Earth} from './earth'
import type {BayView} from './bay'
import type {Flight} from './flight'

export const localExperiments=[
  {id:'kuta',name:'Kuta',lon:116.2797,lat:-8.893},
  ...citySites.filter(c=>['ampenan','labuhan','tanjung','lembar'].includes(c.id))
]
export const siteFor=(id:string)=>localExperiments.find(c=>c.id===id)
export const impactSites:Record<string,Array<{lon:number,lat:number,t:number}>>=spots
export const impactStart=(time:number)=>Math.max(0,Math.floor(time)-5)
export const urbanRates=[.5,1,2,4,8,15,30,60,120]
const node=(id:string)=>document.getElementById(id)!
const fmt=new Intl.NumberFormat('it-IT',{maximumFractionDigits:1})
const num=(n:number,units='')=>n>=0&&Number.isFinite(n)?fmt.format(n)+units:'—'
const write=(id:string,text:string)=>{
  const el=node(id)
  if(el.textContent!==text)el.textContent=text
}

export function createUrbanView(earth:Earth,notify:(txt:string)=>void,select:(site:string)=>void){
  let regional:ReturnType<typeof createIslandWave>|undefined
  let fieldId='' 
  const local=createUrbanReplay(earth,notify)
  const clock=new UrbanClock()
  const pins=localExperiments.map(site=>{
    const pin=document.createElement('button')
    pin.textContent=site.name.split(' · ')[0]
    pin.title='Apri la simulazione locale di '+site.name
    pin.onclick=()=>select(site.id)
    node('urbanPins').append(pin)
    return {site,pin}
  })
  let ready=false,failed=false,showArea=false,wasActive=false
  const mega=()=>clock.site==='mega'
  const isIsland=()=>clock.site==='lombok'||mega()
  function choose(id:string,instant?:number){
    const site=siteFor(id)
    if(!site&&id!=='mega')id='lombok'
    const seismic=id==='mega'
    for(const {pin,site:place} of pins)pin.title=(seismic?'Sorvola ':'Apri la simulazione locale di ')+place.name
    const end=site?480:seismic?megaDuration:islandDuration
    if(!site&&fieldId!==id){
      regional?.dispose()
      fieldId=id
      regional=createIslandWave(earth,notify,seismic?'mega':'island')
    }
    const firstImpact=impactSites[id]?.[0]
    const start=site?(firstImpact?impactStart(firstImpact.t):260):seismic?megaStart:islandStart
    clock.select(site?.id??(seismic?'mega':'lombok'),end,start,site?4:seismic?30:15,
      instant===undefined?undefined:Math.max(0,Math.min(end,instant)))
    ready=failed=false
    wasActive=false
    showArea=false
    node('urbanTools').hidden=false
    node('urbanMetrics').hidden=false
    node('urbanPins').hidden=true
    node('urbanData').hidden=true
    node('urbanRefocus').hidden=true
    write('urbanMessage','Caricamento del campo…')
    write('mode',seismic?'MW 9,3 · IPOTESI SISMICA':site?'ONDA LOCALE · IPOTESI':'ONDA SULL’ISOLA · IPOTESI')
    write('subtitle',seismic?'Faglia a sud di Kuta · Griglia di circa 100 m':site?'Esperimento urbano · 8 min':'Intera isola · Griglia di circa 100 m')
    write('metricWaterName',site?'Impulso al bordo':'Terra allagata')
    write('metricDepthName',site?'Picco su 8 min':'Acqua a terra · max')
    write('metricLoadName',site?'Cedimenti ipotetici':'Edifici oltre soglia')
    write('credits',seismic?'Mw 9,3 · Scenario ipotetico':site?'Simulazione locale · Uso didattico':'Onda ipotetica · Uso didattico')
    write('attribution','© OpenStreetMap contributors · Copernicus')
    node('urbanSites').querySelector('span')!.textContent=seismic?'Luoghi':site?'Cambia area':'Onde locali'
    return site
  }
  function close(){
    regional?.update(null)
    local.update(null,clock.time)
    ready=failed=wasActive=false
    clock.toggle(false)
    for(const id of ['urbanTools','urbanMetrics','urbanPins'])node(id).hidden=true
  }
  // A city replay has its own forcing and clock. Keep the globe neutral when
  // flying between two different domains, including the bay crossfade.
  function update(flight:Flight,transition:boolean,bay?:BayView){
    const island=isIsland()
    const inRange=island||flight.range<=7000
    const active=inRange&&!transition
    const wide=active&&island
    regional?.update(wide?clock.time:null)
    local.update(active?clock.site:null,clock.time,bay)
    const state=local.status()
    failed=active&&(wide?regional!.failed():state.failed)
    ready=active&&!failed&&!state.detailLoading&&(wide?regional!.ready():state.ready)
    const status=transition?'In volo…':!inRange?'Oltre 7 km · Avvicinati per riprendere':failed?'Dati non disponibili':state.detailLoading?'Caricamento del quartiere…':!ready?'Caricamento del campo…':''
    write('urbanMessage',status)
    node('urbanRefocus').hidden=inRange||transition
    node('urbanData').hidden=!ready
    if(ready){
      const stats=wide?regional!.stats(clock.time):null
      write('metricWater',wide?num(stats?.wetAreaKm2??-1,' km²'):num(state.amplitude,' m'))
      write('metricDepth',num(wide?stats?.maxDepthM??-1:state.peakDepth,' m'))
      const returned=state.returned??-1
      node('returnedGroup').hidden=!mega()||returned<=0
      if(mega()&&returned>0)write('returnedValue',num(returned))
      const hasCount=state.collapsed>=0&&state.total>0
      node('metricLoadGroup').hidden=!hasCount
      if(hasCount)write('metricLoad',num(state.collapsed)+' / '+num(state.total))
      if(!island&&state.dx>0){
        const clipped=state.truncatedAtS!=null&&clock.time>=state.truncatedAtS
        write('subtitle',num(state.dx,' m per cella')+(clipped?' · Acqua al bordo':' · 8 min'))
      }
    }
    if(mega()&&ready){
      const following=!!earth.scene.userData.waveDistrict
      // Both readings come from the same solver frame. Keep the two probes fixed
      // when the camera moves, so their meaning does not change at the shoreline.
      const coast=following?regional?.surfaceAt(waveShore.lon,waveShore.lat):null
      const houses=following?regional?.surfaceAt(waveDistrict.lon,waveDistrict.lat):null
      const probes=coast?.native&&coast.marine&&houses?.native&&!houses.marine
      const level=coast&&coast.depthM>=.05?
        'Mare '+(coast.etaM>=.05?'+':'')+fmt.format(Math.abs(coast.etaM)<.05?0:coast.etaM)+' m':'Fondale emerso'
      const subtitle=clock.time>=clock.end?'Fine delle 2 ore · Deflusso ancora in corso':
        probes?level+' · Cella a terra '+num(houses.depthM,' m'):
        flight.range<5000?'Onda sismica · Griglia di circa 100 m':'Faglia a sud di Kuta · Griglia di circa 100 m'
      write('subtitle',subtitle)
    }
    const visible=wide&&flight.range>=33500&&flight.range<285000
    if(visible!==showArea||!wasActive)node('urbanPins').hidden=!visible
    wasActive=active;showArea=visible
    if(visible){
      const used:{x:number,y:number}[]=[]
      for(const {site,pin} of pins){
        const {x,y,visible:front}=earth.project(site.lon,site.lat,.1)
        pin.hidden=!front||x<54||x>innerWidth-85||y<84||y>innerHeight-170||
          (x<(mega()?342:235)&&y<(innerWidth<670?(mega()?270:215):(mega()?375:315)))||
          used.some(p=>Math.abs(p.x-x)<88&&Math.abs(p.y-y)<35)
        if(!pin.hidden){
          used.push({x,y})
          pin.style.left=x+'px';pin.style.top=y+'px'
        }
      }
    }
  }
  function menu(){
    const button=(id:string,name:string,caption:string,icon:string)=>
      '<button data-urban-site="'+id+'" class="'+(clock.site===id?'chosen':'')+'"><i data-lucide="'+icon+'"></i><div>'+name+(caption?'<small>'+caption+'</small>':'')+'</div>'+(clock.site===id?'<span class="check">✓</span>':'')+'</button>'
    const towns=localExperiments.map(c=>button(c.id,c.name,c.id==='kuta'?'Baia e centro abitato':'','building-2')).join('')
    const seismic=button('mega','Terremoto · Mw 9,3','Sorgente al largo di Kuta','waves')
    if(mega())return button('mega','Panoramica','Torna sopra Lombok','earth')+
      '<h3>Segui la stessa onda</h3>'+button('shops','Kuta · Via dei negozi','Impatto · 39 m','building-2')+
      button('beach','Kuta dalla spiaggia','Verso le case · 52 m','waves')+towns+
      '<h3>Altri esperimenti</h3>'+button('lombok','Onda sull’isola','Impulsi dai quattro lati','waves')
    return seismic+button('lombok','Intera isola','40 minuti · Carico per cella','earth')+
      '<h3>Esperimenti locali · 8 minuti</h3>'+
      towns+
      '<p>Ogni area ha una propria onda di prova. Il tempo riprende dall’ultima visita.</p>'
  }
  function info(){
    const clip=local.status().truncatedAtS
    const source=megaSource
    const details=`<p>Il terremoto ipotetico di magnitudo Mw 9,3 ha il centro del piano di faglia circa 72 km a sud di Kuta. Il piano misura ${source.lengthKm} × ${source.widthKm} km e il bordo superiore è a ${source.topDepthKm} km di profondità. Inclinazione ${source.dipDeg}°, direzione ${source.strikeDeg}°, angolo di scorrimento ${source.rakeDeg}°. Lo scorrimento medio è ${num(source.slipM,' m')}.</p>
    <p>La durata è ${megaDuration/60} minuti. I tempi riguardano un raggio di 5 km intorno alla località. «Ritiro» indica il minimo in mare prima dell’arrivo, almeno 5 cm sotto il riferimento. «Arrivo» richiede almeno 5 cm a terra in due fotogrammi consecutivi. «Riflusso» richiede una corrente media verso mare oltre 0,5 mm/s e una superficie allagata scesa al 70% del picco o meno. Il picco deve coprire almeno dieci celle. A Kuta il primo fotogramma mostra già la deformazione iniziale. Un abbassamento iniziale o un riflusso compaiono solo se il modello li mostra. Il calcolo termina a due ore, durante il deflusso. Rimangono aree allagate. «Segui onda» accompagna il fronte verso il lido a est di Kuta. Puoi fermare il tempo o riavvolgere. Muovi la camera per tornare al volo libero. «Mare» indica la quota della superficie rispetto allo zero del modello nella cella marina presso la riva. «Cella a terra» indica la profondità sulla terra nella cella dei negozi. Le due letture restano fisse nello spazio durante il volo e interpolano i dati ogni 20 s. «Vedi impatto» inquadra le botteghe di Kuta. «Altro impatto» passa alla costa sud e ad Ampenan. «Segui detriti» inquadra il rientro di frammenti lungo la costa sud. Il conteggio cumulativo indica quanti frammenti simulati sono tornati almeno una volta in mare.</p>`
    return `<h2>${mega()?'Terremoto al largo di Kuta':'Onda sull’isola'}</h2>
      <p class="caution">Prova ipotetica. Non usare per valutare il rischio, prevedere danni o pianificare evacuazioni.</p>
      ${isIsland()?`${mega()?details:'<p>Quattro impulsi ideali entrano dai bordi oceanici. La simulazione dura 40 minuti.</p>'}
      <p>Il calcolo su Lombok usa celle di circa 100 m e fotogrammi ogni 20 s. Il colore ambra indica un innalzamento in mare, l’azzurro un abbassamento. Le curve sono distanziate di 2 m. La terra allagata appare turchese.</p>
      <p>L’area allagata comprende la terra emersa di Lombok con almeno 5 cm d’acqua nel fotogramma indicato. Il massimo è la profondità nello stesso istante. L’indicatore sugli edifici conta il superamento di 25 kN/m di spinta della corrente nella cella. Non determina la resistenza del singolo edificio.</p>
      <p>Tocca la carta per avvicinarti. Puoi sorvolare l’isola fino a ${mega()?'1,7 m':'150 m'} di distanza. ${mega()?'Da vicino il mare può abbassarsi e scoprire il fondale. La vista d’insieme distingue i rialzi e gli abbassamenti con i colori.':'Sotto i 5 km la superficie 3D mostra l’allagamento a terra e i rialzi in mare. Per vedere anche gli abbassamenti allontanati oltre i 5 km.'} Lo zoom lascia invariato il passo del calcolo. <a href="/coast/${mega()?'mega/manifest':'island/validation'}.json" target="_blank">${mega()?'Dati dello scenario':'Confronto fra griglie'}</a></p>`:
      `<p>La simulazione locale di ${siteFor(clock.site)?.name} dura 8 minuti. L’impulso è imposto al bordo del modello. Il picco indica la massima profondità su terra nell’intera simulazione. La rappresentazione grafica satura a 25,5 m.</p>
      ${clip!=null?`<p class="caution">Dopo ${num(clip)} s l’acqua tocca il limite terrestre del calcolo. L’estensione può essere troncata e i bordi possono influenzare i risultati successivi.</p>`:''}
      <p>Il contatore indica i cedimenti ipotetici fino all’istante mostrato. La forza della corrente viene filtrata su una scala di 0,75 s. Al superamento di 25 kN/m inizia il cedimento. Dopo 2,5 s rimane il 22% della resistenza al flusso dovuta alle facciate. La scabrezza del suolo resta invariata. La soglia è illustrativa e non tiene conto della resistenza reale dei singoli edifici.</p>
      <p>«Vedi impatto» inquadra un gruppo di edifici cinque secondi prima del cedimento. «Altro impatto» alterna tre inquadrature. Puoi avvicinarti fino a 1,7 m. Oltre 7 km la riproduzione si sospende e riprende al rientro. Con «Cambia area» puoi passare a un’altra prova o a tutta l’isola.</p>`}
      <p>«In strada» ti porta tra gli edifici. Con «A piedi» scendi all’altezza degli occhi. Usa WASD per spostarti, Maiusc per accelerare e F per guardarti intorno. La camera si alza sull’acqua. I passanti e i danni visivi sono ricostruzioni illustrative.</p>
      ${mega()?'<p>Le prove locali da 8 minuti e il lungomare sintetico hanno onde autonome. La propagazione di questo caso sismico resta visibile sulla stessa griglia anche quando ti avvicini alle città.</p>':'<p>Le cinque finestre urbane e l’isola sono esperimenti separati. Le onde non derivano dalla ricostruzione del 1977 o dalla faglia dell’editor. I negozi sintetici di Kuta si esplorano separatamente dal menu Luoghi.</p>'}`
  }
  return {clock,choose,update,menu,close,info,isIsland,mega,ready:()=>ready,failed:()=>failed}
}
