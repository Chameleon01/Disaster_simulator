import * as T from 'three'
import runs from './coastalRuns.json'
import sites from './sites.json'

export const tileDegrees=.006
export type Site=typeof sites[number]
export function bounds(s:Site){
  return [s.west,s.south,s.west+s.cols*tileDegrees,s.south+s.rows*tileDegrees] as const
}

type Grid={x:Float32Array,y:Float32Array,coast?:{cells:Int32Array,q:number}}
function cell(axis:Float32Array,v:number){
  let a=0,b=axis.length-1
  while(b-a>1){
    const i=(a+b)>>1
    if(axis[i]<=v)a=i
    else b=i
  }
  return a
}

function dense(axis:Float32Array,lo:number,hi:number,level?:number){
  // Keep two cells of padding. Only the outside strip is stitched to the
  // surrounding regional grid. All city assets lie on regular triangles.
  const start=cell(axis,lo)-2,end=cell(axis,hi)+3
  const count=level??Math.round((axis[start+1]-axis[start])/.0003)
  const fine=new Float32Array((end-start)*count+1)
  for(let i=0;i<fine.length-1;i++){
    const j=start+Math.floor(i/count)
    fine[i]=axis[j]+(axis[j+1]-axis[j])*(i%count)/count
  }
  fine[fine.length-1]=axis[end]
  return {start,end,count,fine}
}

// The compact global mask contains the wet footprints of both regional
// fields and every main-island shoreline cell. Runs are north-first in the
// 1200 × 1040 SWE grid. See island/urban/terrain_check.ts for regeneration.
function coastalMesh(grid:Grid,patches:{u:{start:number,end:number},v:{start:number,end:number}}[],mobile:boolean) {
  const {x,y}=grid,w=x.length-1,q=mobile?4:3
  const cells=new Int32Array(w*(y.length-1))
  for(let r=0;r<runs.length;r+=2){
    for(let id=runs[r],end=id+runs[r+1];id<end;id++){
      const lon=115.72+(id%1200+.5)*(1.1/1200),lat=-8.14-(Math.floor(id/1200)+.5)*(.955/1040)
      if(lon<=x[1]||lat<=y[1]||lon>=x[w-1]||lat>=y[y.length-2])continue
      cells[cell(y,lat)*w+cell(x,lon)]=1
    }
  }
  // Leave a transition strip next to the established city windows.
  for(const {u,v} of patches)for(let j=v.start-1;j<=v.end;j++)cells.fill(0,j*w+u.start-1,j*w+u.end+1)
  const edges=[-w,1,w,-1]
  const active:number[]=[],transition:number[]=[]
  let extra=0,triangles=0
  for(let i=0;i<cells.length;i++)if(cells[i]){
    active.push(i)
    cells[i]=1+extra
    extra+=(q+1)*(q+1)
    triangles+=2*q*q
  }
  for(const i of active)for(let k=0;k<4;k++){
    const n=i+edges[k]
    if(cells[n]===0){transition.push(n);triangles+=4}
    if(cells[n]<=0){cells[n]-=1<<((k+2)%4);triangles+=q-1}
  }
  const sub=(a:Float32Array,i:number,j:number)=>Math.fround(a[i]+(a[i+1]-a[i])*j/q)
  // Each transition cell has a central hub. A shared side has exactly as
  // many edges as its neighbour; no T junctions, skirts or overlapping faces.
  function emit(pos:Float32Array,index:Uint32Array,start:number,k:number){
    let next=start
    for(const i of active){
      const col=i%w,row=Math.floor(i/w)
      for(let v=0;v<=q;v++)for(let u=0;u<=q;u++){
        const n=next++
        pos[n*3]=sub(x,col,u);pos[n*3+1]=sub(y,row,v)
        if(u&&v){
          index[k++]=n-q-2;index[k++]=n-q-1;index[k++]=n
          index[k++]=n-q-2;index[k++]=n;index[k++]=n-1
        }
      }
    }
    for(const i of transition){
      const col=i%w,row=Math.floor(i/w),hub=next++,sw=i+row
      pos[hub*3]=(x[col]+x[col+1])*.5;pos[hub*3+1]=(y[row]+y[row+1])*.5
      const corners=[sw,sw+1,sw+w+2,sw+w+1,sw]
      const offset=[q*(q+1),0,q,(q+1)*(q+1)-1],stride=[1,q+1,-1,-q-1]
      for(let e=0;e<4;e++){
        const adjacent=cells[i+edges[e]],count=adjacent>0?q:1
        let prev=corners[e]
        for(let j=1;j<=count;j++){
          const b=j===count?corners[e+1]:start+adjacent-1+offset[e]+stride[e]*j
          index[k++]=prev;index[k++]=b;index[k++]=hub
          prev=b
        }
      }
    }
    return k
  }
  return {cells,q,active,transition,extra:extra+transition.length,triangles,emit}
}

export function refineTerrain(geo:T.BufferGeometry,xAxis:number[],yAxis:number[],refined=true){
  const regional:Grid={x:new Float32Array(xAxis),y:new Float32Array(yAxis)}
  const mobile=xAxis[cell(regional.x,116)+1]-xAxis[cell(regional.x,116)]>.002
  const windows=sites.map(bounds)
  if(refined) windows.push([116.264,-8.922,116.342,-8.874],[116.487,-8.907,116.523,-8.871])
  const patches=windows.map(([w,b,e,n],i)=>{
    const level=i<sites.length?undefined:mobile?6:5
    const u=dense(regional.x,w,e,level),v=dense(regional.y,b,n,level)
    return {u,v,x:u.fine,y:v.fine}
  })
  const coast=refined?coastalMesh(regional,patches,mobile):undefined
  if(coast)regional.coast={cells:coast.cells,q:coast.q}
  const original=geo.getAttribute('position'),indices=geo.index!
  const extra=patches.reduce((n,p)=>n+p.x.length*p.y.length,0)
  const pos=new Float32Array((original.count+extra+(coast?.extra??0))*3),idx=new Uint32Array(indices.count+extra*6+(coast?.triangles??0)*3)
  pos.set(original.array)
  // Copy unmodified runs in the original index buffer, skipping replaced cells.
  let next=original.count,k=0
  const spans=patches.flatMap(({u,v})=>Array.from({length:v.end-v.start},(_,j)=>{
    const start=((v.start+j)*(regional.x.length-1)+u.start)*6
    return {start,end:start+(u.end-u.start)*6}
  }))
  if(coast){
    for(const list of [coast.active,coast.transition])for(const i of list)spans.push({start:i*6,end:i*6+6})
  }
  spans.sort((a,b)=>a.start-b.start)
  let previous=0
  for(const {start,end} of [...spans,{start:indices.count,end:indices.count}]){
    if(start<previous)throw Error('Finestre del terreno sovrapposte')
    idx.set(indices.array.subarray(previous,start),k)
    k+=start-previous
    previous=end
  }
  for(const {x,y,u,v} of patches){
    for(let j=0;j<y.length;j++)for(let i=0;i<x.length;i++){
      const a=next++
      // New vertices along each outside edge collapse onto the matching
      // existing edge vertices, avoiding cracks at changes of resolution.
      pos[3*a]=x[j===0||j===y.length-1?Math.round(i/u.count)*u.count:i]
      pos[3*a+1]=y[i===0||i===x.length-1?Math.round(j/v.count)*v.count:j]
      if(!i||!j)continue
      idx[k++]=a-x.length-1;idx[k++]=a-x.length;idx[k++]=a
      idx[k++]=a-x.length-1;idx[k++]=a;idx[k++]=a-1
    }
  }
  if(coast)k=coast.emit(pos,idx,next,k)
  geo.setAttribute('position',new T.BufferAttribute(pos,3))
  geo.setIndex(new T.BufferAttribute(idx.subarray(0,k),1))
  return [...patches,regional]
}

export function triangleHeight(sw:number,se:number,nw:number,ne:number,u:number,v:number){
  return sw+(ne-sw)*Math.min(u,v)+(u>v?(se-sw)*(u-v):(nw-sw)*(v-u))
}

// Follow the actual displaced triangles, not a second, differently sampled
// DEM. DataTexture is flipped on upload. Rows in CPU memory start at north.
export function surfaceSampler(grids:Grid[],texture:T.DataTexture,area:T.Vector4){
  const {width,height,data}=texture.image
  const west=Math.fround(area.x),north=Math.fround(area.w)
  const dx=width/(Math.fround(area.z)-west),dy=height/(north-Math.fround(area.y))
  function node(lon:number,lat:number){
    const x=T.MathUtils.clamp((lon-west)*dx-.5,0,width-1)
    const y=T.MathUtils.clamp((north-lat)*dy-.5,0,height-1)
    const i=Math.min(width-2,Math.floor(x)),j=Math.min(height-2,Math.floor(y)),a=j*width+i
    const h=(k:number)=>T.DataUtils.fromHalfFloat(data[k])
    return Math.max(0,T.MathUtils.lerp(T.MathUtils.lerp(h(a),h(a+1),x-i),
      T.MathUtils.lerp(h(a+width),h(a+width+1),x-i),y-j))
  }
  return function ground(lon:number,lat:number){
    if(!(lon>=area.x&&lon<=area.z&&lat>=area.y&&lat<=area.w))return 0
    for(const {x,y,coast} of grids){
      if(lon<x[0]||lon>x[x.length-1]||lat<y[0]||lat>y[y.length-1])continue
      const i=cell(x,lon),j=cell(y,lat)
      const u=(lon-x[i])/(x[i+1]-x[i]),v=(lat-y[j])/(y[j+1]-y[j])
      const code=coast?.cells[j*(x.length-1)+i]??0
      if(code&&coast){
        const {q}=coast
        const xx=(a:number)=>Math.fround(x[i]+(x[i+1]-x[i])*a/q)
        const yy=(a:number)=>Math.fround(y[j]+(y[j+1]-y[j])*a/q)
        if(code>0){
          const a=Math.min(q-1,Math.floor(u*q)),b=Math.min(q-1,Math.floor(v*q))
          const west=xx(a),east=xx(a+1),south=yy(b),north=yy(b+1)
          return triangleHeight(node(west,south),node(east,south),node(west,north),node(east,north),
            (lon-west)/(east-west),(lat-south)/(north-south))
        }
        const mx=xx(q*.5),my=yy(q*.5)
        const du=(lon-mx)/(lon<mx?mx-x[i]:x[i+1]-mx),dv=(lat-my)/(lat<my?my-y[j]:y[j+1]-my)
        const horizontal=Math.abs(dv)>Math.abs(du),edge=horizontal?(dv<0?0:2):(du<0?3:1)
        const weight=Math.max(Math.abs(du),Math.abs(dv))
        if(weight<1e-9)return node(mx,my)
        const n=(-code&(1<<edge))?q:1
        const s=horizontal?mx+(lon-mx)/weight:my+(lat-my)/weight
        const span=horizontal?x:y,b=horizontal?i:j
        const a=T.MathUtils.clamp(Math.floor((s-span[b])*n/(span[b+1]-span[b])),0,n-1)
        const point=horizontal?xx:yy
        const lo=point(a*q/n),hi=point((a+1)*q/n)
        const at=(v:number)=>horizontal?node(v,y[j+Number(dv>0)]):node(x[i+Number(du>0)],v)
        return T.MathUtils.lerp(node(mx,my),T.MathUtils.lerp(at(lo),at(hi),(s-lo)/(hi-lo)),weight)
      }
      return triangleHeight(node(x[i],y[j]),node(x[i+1],y[j]),
        node(x[i],y[j+1]),node(x[i+1],y[j+1]),u,v)
    }
    return 0
  }
}
