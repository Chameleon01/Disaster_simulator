export type RollerSample={
  x:number,y:number,z:number,nx:number,nz:number,
  strength:number,speed:number,span:number,seed:number
  /** Optional surface elevation above the display terrain, in metres. */
  clearance?:number
}

export type Source={
  x:number,y:number,z:number,nx:number,nz:number,
  width:number,strength:number,speed:number,seed:number,land:boolean
}

export type RollerLayer={
  update(sources:readonly Source[],t:number):void
  dispose():void
}
