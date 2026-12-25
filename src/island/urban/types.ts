export type UrbanGrid={
  id:string,nx:number,ny:number,dx:number,dy:number,
  bounds:[number,number,number,number],dt:number,frames:number
}
export type UrbanStatus={
  detailLoading?:boolean,returned?:number,afloatSea?:number,stranded?:number,afloatLand?:number,
  ready:boolean,failed:boolean,collapsed:number,total:number,peakDepth:number,truncatedAtS?:number|null,dx:number,amplitude:number
}
