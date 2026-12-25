import * as T from 'three'
import {designs} from '../../structures/response'

// Filtered, tileable noise in object space. One shared map, including mipmaps
// so that the clay and woven awnings do not shimmer during a camera move.
function grain(){
  const data=new Uint8Array(256*256)
  let seed=31
  for(let i=0;i<data.length;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    data[i]=seed>>>24
  }
  const tex=new T.DataTexture(data,256,256,T.RedFormat)
  tex.wrapS=tex.wrapT=T.RepeatWrapping
  tex.generateMipmaps=true
  tex.minFilter=T.LinearMipMapLinearFilter
  tex.magFilter=T.LinearFilter
  tex.needsUpdate=true
  return tex
}
const grainMap=grain()

// Soft footprint on the tiled threshold. Extents from the actual chairs,
// crates, tables and boards. The contact term releases when inundated.
export function contactMap(items:Iterable<{bounds:T.Box3}>){
  const n=128,data=new Uint8Array(n*n)
  for(const {bounds:{min,max}} of items){
    if(min.y>.35)continue
    const cx=(min.x+max.x)*.5,cz=(min.z+max.z)*.5
    const sx=(max.x-min.x)*.5+.11,sz=(max.z-min.z)*.5+.10
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      const x=((i+.5)*10/n-5-cx)/sx,z=((j+.5)*6/n-4-cz)/sz
      const k=j*n+i
      data[k]=Math.max(data[k],Math.round(255*Math.max(0,1-.51*(x*x+z))**2))
    }
  }
  const texture=new T.DataTexture(data,n,n,T.RedFormat)
  texture.magFilter=texture.minFilter=T.LinearFilter
  texture.needsUpdate=true
  return texture
}

export function shade(material:T.MeshStandardMaterial,variant:number,contact:T.Texture,water:Float32Array){
  const structural=material.onBeforeCompile,key=material.customProgramCacheKey()
  const glass=material.name.startsWith('Glass'),floor=material.name.startsWith('stone')
  const {width,eave}=designs[variant]
  material.customProgramCacheKey=()=>key+'-district-finish-'+Number(glass)+Number(floor)
  material.onBeforeCompile=(program,renderer)=>{
    structural.call(material,program,renderer)
    program.uniforms.storeWater={value:water}
    program.uniforms.grainMap={value:grainMap}
    program.uniforms.shopShape={value:new T.Vector2(width,eave)}
    if(floor)program.uniforms.shopContact={value:contact}
    program.vertexShader=program.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float storeWater[${water.length}];
        varying float waterline;
        varying vec4 counter;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        counter=vec4((assetToLocal*vec4(position,1.)).xyz,1.-structuralSite.y);`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        waterline=storeWater[int(structuralSite.x)]-(instanceMatrix*vec4(transformed,1.)).y;`)
    program.fragmentShader=program.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float waterline;
        varying vec4 counter;
        uniform sampler2D grainMap;
        uniform vec2 shopShape;
        ${floor?'uniform sampler2D shopContact;':''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        vec3 p=counter.xyz;
        vec2 face=vec2(p.x+.83*p.z,p.y+.53*p.z);
        float wet=smoothstep(-.32,.04,waterline+.04*sin(p.x*8.+p.z*6.));
        float fine=texture2D(grainMap,face*.29).r-.5;
        float patchy=texture2D(grainMap,face*.011).r-.5;
        float streak=texture2D(grainMap,face*vec2(.095,.004)).r-.5;
        float roof=smoothstep(shopShape.y-.12,shopShape.y+.18,p.y);
        float moss=smoothstep(.10,.47,.66*patchy+.55*streak);
        float base=1.-smoothstep(.10,.79+.44*streak,p.y);
        diffuseColor.rgb*=1.+.23*fine+.12*patchy+.088*streak;
        diffuseColor.rgb*=mix(vec3(1.),vec3(.54,.59,.50),moss*(.18+.64*roof+.4*base));
        // Inside corners below eaves, porch edges, and door reveals.
        float edge=abs(abs(p.x)-shopShape.x*.5);
        float jamb=abs(abs(p.x)-shopShape.x*.39);
        float rim=abs(p.y-shopShape.y+.16);
        float interior=smoothstep(.05,1.95,-p.z)*(1.-smoothstep(2.78,3.08,p.y));
        float reveal=(1.-smoothstep(.10,.42,jamb))*(1.-smoothstep(.12,.65,abs(p.z+.52)));
        float shade=(1.-smoothstep(.04,.76,rim))*.39+
          reveal*.38*(1.-smoothstep(2.6,3.15,p.y))+
          (1.-smoothstep(.01,.43,edge))*.19+interior*.48;
        ${floor?`float shadow=texture2D(shopContact,(p.xz+vec2(5.,4.))/vec2(10.,6.)).r;
        shade+=shadow*.67*(1.-wet);`:''}
        diffuseColor.rgb*=(1.-.24*base)*(1.-min(.72,shade)*counter.w)*(1.-.39*wet);
        roughnessFactor=clamp(roughnessFactor*(1.+.14*fine-.58*wet),.075,1.);
        // Warm pendant pools and an amber fringe under the porch.
        vec3 lamp=vec3(abs(p.x)-shopShape.x*.26,p.y-2.36,p.z+1.52);
        float bounce=max(0.,1.-.116*dot(lamp,lamp));
        float strip=max(0.,1.-.8*abs(p.y-2.59)-.57*abs(p.z+.29));
        totalEmissiveRadiance+=diffuseColor.rgb*vec3(1.95,.82,.21)*
          (bounce*bounce+.39*strip*strip);
        totalEmissiveRadiance*=counter.w*(1.-wet);
        ${glass?`vec3 ray=normalize(vViewPosition);
        float grazing=pow(1.-clamp(dot(ray,normal),0.,1.),3.);
        vec3 ref=reflect(-ray,normal);
        float sky=smoothstep(-.37,.46,ref.y+.05*patchy);
        totalEmissiveRadiance+=mix(vec3(.016,.033,.041),vec3(.26,.42,.52),sky)*
          (.48+.61*grazing)*(1.-wet);
        roughnessFactor=.16;`:''}`)
  }
}
