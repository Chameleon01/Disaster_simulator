import * as T from 'three'

export type FurnitureKind='chair'|'table'|'menu'|'crate'|'board'
export type FurniturePart={id:string,kind:FurnitureKind,geometry:T.BufferGeometry}

// Dimensions from street/buildings/generate.py. The export groups triangles by
// material, not by object. Convert Blender (x,y,z) to metres (x,z,-y) after
// decoding Meshopt's quantized positions through each source node's matrix.
const widths=[9.1,9.5,8.7,8.55,9.45]
const menuX=[.38,.38,.34,-.41,.39],menuZ=[.315,.315,.741,1.24,1.05]
const boardHeight=[1.53,1.78,2.02,1.74,1.98]
// The two rear legs of a menu can intersect leaves or the adjacent fruit
// stand. Use the authored chalk, frame and board finishes to resolve this.
const menuPalette=[0x383e35,0xa27a53,0xd8c69d].flatMap(hex=>
  [.62,.90,.84,.81,.92,1].map(f=>new T.Color(hex).multiplyScalar(f)))

function classify(variant:number,finish:string,source:T.BufferGeometry){
  const w=widths[variant],mx=menuX[variant]*w,mz=menuZ[variant]
  const cafe=[[-.27*w,.63],[.27*w,.63],[-.25*w,-1.33],[.25*w,-1.65]]
  const painted=finish.startsWith('Pigmented'),matte=finish.startsWith('Mineral')
  const tint=new T.Color(),colors=source.getAttribute('color')
  const boards=Array.from({length:10},(_,i)=>{
    const inside=i>=6,j=inside?i-6:i
    return {
      x:inside?.09*w+j*.48:-.34*w+i*.59,
      z:inside?-1.61-.33*(j%2):.72-.28*(j%2),
      base:inside?.22:.17,h:boardHeight[(inside?j+2:i)%5],
    }
  })
  return ({x,y,z}:T.Vector3,vertex:number)=>{
    if(painted&&variant===2){
      // Follow the lean of each surfboard. Its tip can cross the adjacent
      // board's bounding box, but the rails have alternating depth offsets.
      let best=Infinity,slot=0
      for(let i=0;i<boards.length;i++){
        const b=boards[i],f=(y-b.base)/b.h
        const dx=x-b.x-(f-.4)*.34,dz=z-b.z+.22*f-.018
        const cost=dx*dx+3*dz*dz
        if(cost<best){slot=i;best=cost}
      }
      return 'board-'+slot
    }
    if(y<.12||y>1.21)return
    if(matte&&Math.abs(x-mx)<.315&&z>mz-.43&&z<mz+.05&&colors){
      tint.fromBufferAttribute(colors,vertex)
      if(menuPalette.some(c=>Math.abs(c.r-tint.r)+Math.abs(c.g-tint.g)+Math.abs(c.b-tint.b)<.004))return 'menu-0'
    }
    if(variant<=1){
      for(let i=0;i<cafe.length;i++){
        const [cx,cz]=cafe[i],dx=Math.abs(x-cx),dz=z-cz
        if(dx<.572&&Math.abs(dz)<.347&&(Math.abs(dz)<.31||y>.85)&&y>=.19&&(!matte||y>.92))return 'table-'+i
        if(!matte&&dx<.22&&Math.abs(Math.abs(dz)-.54)<.202)return 'chair-'+(i*2+Number(dz>0))
      }
    }
    if(variant===3){
      const right=x>0,u=x-(right?.23:-.26)*w,v=z-(right?.36:.44)
      const slot=Math.round(u/.71)
      if(Math.abs(slot)<=1&&Math.abs(u-slot*.71)<.338&&Math.abs(v)<.42)
        return 'crate-'+(slot+1+(right?3:0))
    }
  }
}

// Keep the source vertex format, including raw normalized integers and UVs.
// Each released item owns just its own vertices for transport across patches.
function compact(source:T.BufferGeometry,indices:number[]){
  const geometry=new T.BufferGeometry(),map=new Map<number,number>()
  const index=indices.map(i=>{
    if(!map.has(i))map.set(i,map.size)
    return map.get(i)!
  })
  for(const [key,a] of Object.entries(source.attributes)){
    const width=a.itemSize,offset='offset' in a?a.offset:0
    const stride='data' in a?a.data.stride:width
    const ArrayType=a.array.constructor as new(length:number)=>T.TypedArray
    const data=new ArrayType(map.size*width)
    for(const [old,next] of map){
      const start=old*stride+offset
      for(let j=0;j<width;j++)data[next*width+j]=a.array[start+j]
    }
    geometry.setAttribute(key,new T.BufferAttribute(data,width,a.normalized))
  }
  geometry.setIndex(index)
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}

export function splitFurniture(node:T.Mesh,variant:number):{fixed:T.BufferGeometry,loose:FurniturePart[]}{
  const source=node.geometry,index=source.index
  const material=Array.isArray(node.material)?'':node.material.name
  const unchanged={fixed:source,loose:[]}
  if(!index||!widths[variant]||!/^(Mineral|wood|Pigmented)/.test(material))return unchanged
  if(material.startsWith('wood')&&variant!==3&&variant>1)return unchanged
  const pick=classify(variant,material,source)
  const parts=new Map<string,number[]>(),keep:number[]=[]
  const positions=source.getAttribute('position')
  const p=new T.Vector3(),center=new T.Vector3()
  for(let i=0;i<index.count;i+=3){
    const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2)
    center.fromBufferAttribute(positions,a).add(p.fromBufferAttribute(positions,b))
      .add(p.fromBufferAttribute(positions,c)).multiplyScalar(1/3).applyMatrix4(node.matrixWorld)
    const id=pick(center,a)
    if(!id){keep.push(a,b,c);continue}
    if(!parts.has(id))parts.set(id,[])
    parts.get(id)!.push(a,b,c)
  }
  if(!parts.size)return unchanged
  const fixed=new T.BufferGeometry()
  for(const [name,attribute] of Object.entries(source.attributes))fixed.setAttribute(name,attribute)
  fixed.setIndex(keep)
  const loose=Array.from(parts,([id,indices])=>({
    id,kind:id.split('-')[0] as FurnitureKind,geometry:compact(source,indices),
  }))
  return {fixed,loose}
}
