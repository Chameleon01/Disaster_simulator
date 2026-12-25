import * as T from 'three'
import {designs} from '../../structures/response'

// Original Blender fronts already have rolled courses and opening shutters.
// Finish the exposed side elevations and triangular ends inside the overhang.
// All parts use the original shop frame and go through the same fracture pass.
export function joinery(variant:number,boxes:T.Box3[]){
  const {width,eave}=designs[variant]
  const trim=[0x28504f,0x543122,0x513820,0x21534f,0x284859][variant]
  const tile=[0xac4b2c,0x8d412d,0xac8250,0x934839,0x894331][variant]
  const cube=new T.BoxGeometry()
  const xyz:number[]=[],rgb:number[]=[],idx:number[]=[],part:number[]=[]
  const tint=new T.Color()
  const point=new T.Vector3()
  let panel=0
  function vertex(x:number,y:number,z:number){
    xyz.push(x,y,z);rgb.push(tint.r,tint.g,tint.b)
    part.push(panel)
    boxes[panel].expandByPoint(point.set(x,y,z))
  }
  function box(x:number,y:number,z:number,w:number,h:number,d:number,color:number,angle=0){
    const start=xyz.length/3,c=Math.cos(angle),s=Math.sin(angle)
    tint.set(color)
    const pos=cube.attributes.position
    for(let i=0;i<pos.count;i++){
      const u=pos.getX(i)*w,v=pos.getY(i)*h
      vertex(x+u*c-v*s,y+u*s+v*c,z+pos.getZ(i)*d)
    }
    const indices=cube.index!.array
    for(let i=0;i<indices.length;i++)idx.push(start+indices[i])
  }
  for(const side of [-1,1]){
    // Use the authored side panel for the complete projecting hood too.
    // A generic triangle classifier would attach its outer lip to the
    // balcony, inflating the latter's collision bounds across the building.
    panel=side<0?13:14
    const x=(n:number)=>side*(width*.5+n)
    for(const y of eave>5?[1.76,4.67]:[1.76])for(const z of [-2.15,-5.18]){
      // Deep reveals, glazed transom, open slats, drip hood, projecting sill.
      box(x(.038),y,z,.05,1.52,1.56,0x30281f)
      box(x(.07),y+.50,z,.024,.37,1.34,0x739ba2)
      for(const sign of [-1,1])box(x(.10),y,z+sign*.73,.13,1.54,.10,trim)
      box(x(.10),y+.29,z,.13,.085,1.5,trim)
      box(x(.10),y,z,.12,1.49,.065,trim)
      for(let i=0;i<7;i++)box(x(.105),y-.65+i*.136,z,.055,.115,1.36,i%3?trim:0x825938,side*.61)
      box(x(.115),y-.78,z,.23,.087,1.69,0xd2b592)
      box(x(.175),y+.78,z,.37,.12,1.8,trim,-side*.17)
    }
    box(x(.09),eave-.36,-3.86,.14,.13,6.35,trim)
    // Embossed ridges down the end hips. Each half stays on its own plate.
    const rise=variant===2?2.45:1.76
    for(let i=-17;i<=17;i++){
      panel=1+Number(side>0)+2*Number(i<0)
      const z=i*.228,f=1-(Math.abs(z)+.11)/4.095
      tint.set(tile).multiplyScalar(.84+.13*Math.sin(i*13.7))
      const start=xyz.length/3
      for(const p of [0,f])for(const k of [-1,0,1]){
        vertex(x(.47-.945*p+(k===0?.052:.009)),eave+.084+rise*p,z+k*.108-3.605)
      }
      for(let j=0;j<2;j++){
        const a=start+j
        if(side>0)idx.push(a,a+3,a+1,a+1,a+3,a+4)
        else idx.push(a,a+1,a+3,a+1,a+4,a+3)
      }
    }
  }
  cube.dispose()
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
  geometry.setAttribute('color',new T.Float32BufferAttribute(rgb,3))
  geometry.setAttribute('rigidPart',new T.Uint8BufferAttribute(part,1))
  geometry.setIndex(idx)
  geometry.computeVertexNormals()
  const material=new T.MeshStandardMaterial({vertexColors:true,roughness:.78})
  material.name='Infissi e coppi laterali'
  return {geometry,material,local:new T.Matrix4()}
}
