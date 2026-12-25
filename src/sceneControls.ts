import {waveStart, waveEnd} from './waveCamera'

type WaveAction='follow'|'resume'|'release'|'replay'
const actions:Record<WaveAction,[string,string]>={
  follow:['Segui onda','Segui l’onda a Kuta nello scenario ipotetico Mw 9,3'],
  resume:['Riprendi volo','Continua il volo verso le case'],
  release:['Volo libero','Sgancia la camera e continua la simulazione'],
  replay:['Rivedi onda','Ripeti il volo dal minuto 11:14'],
}

export function waveAction(tracking:boolean, playing:boolean, t:number):WaveAction{
  if(!tracking||t<waveStart)return 'follow'
  if(t>=waveEnd)return 'replay'
  if(playing)return 'release'
  return t===waveStart?'follow':'resume'
}

// The map and explorer are transient. Measurements stay open while the
// player is used so the same point can be compared at different times.
export function sceneControls(closeMenu:()=>void){
  const byId=(id:string)=>document.getElementById(id)!
  const explorer=byId('explorer'),camera=byId('cameraPanel'),readout=byId('readout')
  const explore=byId('explore'),tools=byId('cameraTools'),readings=byId('readings')
  const follow=byId('followWave')
  const menu=byId('popover')
  const panels=[[explore,explorer],[tools,camera],[readings,readout]] as const
  function visible(trigger:HTMLElement,panel:HTMLElement,yes:boolean){
    trigger.setAttribute('aria-expanded',String(yes))
    panel.hidden=!yes
  }
  function collapse(focus=false){
    for(const [trigger,panel] of panels){
      if(panel===readout||panel.hidden)continue
      visible(trigger,panel,false)
      if(focus)trigger.focus({preventScroll:true})
      return true
    }
    return false
  }
  function open(trigger:HTMLElement,panel:HTMLElement){
    closeMenu()
    collapse()
    panel.scrollTop=0
    visible(trigger,panel,true)
    if(trigger.matches(':focus-visible'))panel.querySelector<HTMLElement>('button:not([hidden]):not([disabled]):not([hidden] *)')?.focus({preventScroll:true})
  }
  for(const [trigger,panel] of panels){
    trigger.onclick=()=>{
      if(!panel.hidden)visible(trigger,panel,false)
      else open(trigger,panel)
    }
  }
  // Collapse before handling the selected command, including nested menus.
  explorer.addEventListener('click',e=>{
    if((e.target as Element).closest('button'))collapse(true)
  },true)
  document.addEventListener('pointerdown',e=>{
    if([explorer,explore,camera,tools].some(el=>el.contains(e.target as Node)))return
    collapse()
  })
  document.addEventListener('focusin',e=>{
    if([explorer,explore,camera,tools].some(el=>el.contains(e.target as Node)))return
    collapse()
    if(!menu.hidden&&!menu.contains(e.target as Node)&&!byId('speed').contains(e.target as Node))closeMenu()
  })
  function cinema(on:boolean){
    collapse()
    closeMenu()
    document.body.classList.toggle('cinema',on)
    const restore=byId('restoreUI')
    restore.hidden=!on
    if(on)byId('world').focus()
    else explore.focus({preventScroll:true})
  }
  byId('cinema').onclick=()=>cinema(true)
  byId('restoreUI').onclick=()=>cinema(false)
  let last:WaveAction='follow'
  return {
    collapse,
    toggleUI:()=>cinema(!document.body.classList.contains('cinema')),
    back:()=>open(explore,explorer),
    escape(){
      if(document.body.classList.contains('cinema')){cinema(false);return true}
      if(collapse(true))return true
      if(!readout.hidden){visible(readings,readout,false);return true}
      return false
    },
    enableMetrics(active:boolean){
      readings.hidden=!active
      if(!active)visible(readings,readout,false)
    },
    wave(action:WaveAction){
      if(action===last)return
      last=action
      follow.dataset.action=action
      follow.querySelector('span')!.textContent=actions[action][0]
      follow.title=actions[action][1]
    }
  }
}
