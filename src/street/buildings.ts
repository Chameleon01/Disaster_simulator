import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createStoreDamage, splitShopGeometry, type StreetFlow } from './buildingDamage';
import {sites,block as BLOCK} from '../structures/response'
import {structureEffects} from '../structures/fracture'
import {addRubble} from '../structures/rubble'

const VARIANTS = ['warung', 'kopi', 'surf', 'pasar', 'rumah'] as const;
const SPACING=10.2, MIDDLE=(sites.length-1)/2
const shopPosition=(i:number)=>sites[i]

type Finish = 'stucco' | 'wood' | 'stone';

async function loadBuildingFinishes() {
  const loader = new THREE.TextureLoader();
  const finishes: Finish[] = ['stucco', 'wood', 'stone'];
  const pairs = finishes.map(async (finish) => {
    const base = `${import.meta.env.BASE_URL}street/mats/${finish}`;
    const [diffuse, normal, roughness] = await Promise.all([
      loader.loadAsync(`${import.meta.env.BASE_URL}street/buildings/${finish}-grain.jpg`),
      loader.loadAsync(`${base}-normal.jpg`),
      loader.loadAsync(`${base}-rough.jpg`),
    ]);
    diffuse.colorSpace = THREE.SRGBColorSpace;
    for (const map of [diffuse, normal, roughness]) {
      map.anisotropy = 8;
      map.wrapS = map.wrapT = THREE.RepeatWrapping;
      map.flipY = false;
    }
    return [finish, { diffuse, normal, roughness }] as const;
  });
  return Object.fromEntries(await Promise.all(pairs));
}

/** Place Blender storefronts along the seaward side of the street, each facing +Z. */
export async function addBuildings(scene: THREE.Scene) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const base = `${import.meta.env.BASE_URL}street/buildings/`;
  const [models, finishes] = await Promise.all([
    Promise.all(VARIANTS.map((name) => loader.loadAsync(`${base}${name}.glb`))),
    loadBuildingFinishes(),
  ]);

  const row = new THREE.Group();
  row.name = 'Kuta storefronts';
  const damage=createStoreDamage(row,sites)
  const structural=structureEffects()
  const rubble=await addRubble(row,sites)
  scene.userData.structures=structural.sim
  const glass=row.children.filter(o=>o.name==='Broken display glass')
  const windows=sites.map((site,id)=>site.variant===3?id:-1).filter(id=>id>=0)
  const originalGlass=glass.map(o=>o.position.y)
  const lightSite:number[]=[]
  models.forEach(({ scene: model }, variant) => {
    const locations = BLOCK.flatMap((sample, index) => sample === variant ? [index] : []);
    model.updateMatrixWorld(true);
    model.traverse((source) => {
      if (!(source instanceof THREE.Mesh) || Array.isArray(source.material)) return;
      const material = source.material as THREE.MeshStandardMaterial;
      const surface = (Object.keys(finishes) as Finish[]).find((name) => material.name.startsWith(name));
      if (surface) {
        const { diffuse, normal, roughness } = finishes[surface];
        material.map = diffuse;
        material.normalMap = normal;
        material.roughnessMap = roughness;
        material.normalScale.setScalar({ stucco: 0.24, wood: 0.34, stone: 0.59 }[surface]);
        material.roughness = 1;
        material.needsUpdate = true;
      }
      const matrix = new THREE.Matrix4();
      for (const { kind, geometry, pivot } of splitShopGeometry(source, variant)) {
        const instanced = new THREE.InstancedMesh(geometry, material, locations.length);
        instanced.name = VARIANTS[variant] + ' ' + kind + ' ' + material.name;
        locations.forEach((index, instance) => {
          const { x, z } = shopPosition(index);
          matrix.makeTranslation(x, 0, z);
          instanced.setMatrixAt(instance, matrix.multiply(source.matrixWorld));
        });
        instanced.castShadow = material.emissiveIntensity < 0.2 || material.emissive.getHex() === 0;
        instanced.receiveShadow = true;
        instanced.computeBoundingSphere();
        if (kind !== 'fixed') {
          instanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          instanced.frustumCulled = false;
          damage.fixtures.push({ mesh: instanced, kind, shops: locations, pivot, model: source.matrixWorld.clone() });
        }
        if (surface && kind === 'fixed') damage.stain(instanced, locations);
        if(kind==='fixed')structural.register(instanced,variant,locations,source.matrixWorld.clone())
        row.add(instanced);
      }
    });
  });
  const lamps = Array.from({ length: 6 }, (_, index) => {
    const light = new THREE.PointLight(index % 2 ? 0xffc785 : 0xffddaa, index % 2 ? 10 : 13, 4.35);
    row.add(light);
    return light;
  });
  let lastShop = -1;
  function updateLighting(x: number) {
    const closest = THREE.MathUtils.clamp(Math.round(x / SPACING + MIDDLE), 1, BLOCK.length - 2);
    if (closest === lastShop) return;
    lastShop = closest;
    lamps.forEach((light, i) => {
      lightSite[i]=closest+Math.floor(i / 2)-1
      const shop = shopPosition(lightSite[i]);
      light.position.set(shop.x + (i % 2 ? 2.02 : -2.03), 2.20, shop.z - 1.72);
    });
  }
  updateLighting(0);
  scene.add(row);
  // Keep the original facade animation when intact. Re-apply the same
  // transform on every seek, even when switching resistance at a fixed time.
  const pristine=damage.fixtures.map(f=>new Float32Array(f.mesh.instanceMatrix.array))
  const shift=new THREE.Matrix4(),temp=new THREE.Matrix4()
  let previous=-1,previousCase=-1
  function update(t:number,flowAt:StreetFlow){
    const sim=structural.sim
    if(previous===t&&previousCase===sim.resistance)return
    if(previous!==t){
      damage.damage(t,flowAt)
      damage.fixtures.forEach(({mesh},i)=>pristine[i].set(mesh.instanceMatrix.array))
    }
    structural.update(t,flowAt)
    rubble(t,sim.onsets)
    const fallen=(shop:number)=>Math.max(0,t-(sim.onsets[shop]??Infinity))
    damage.fixtures.forEach(({mesh,shops},i)=>{
      let changed=false
      shops.forEach((id,j)=>{
        const age=fallen(id)
        if(!age&&previousCase===sim.resistance&&previous!==t)return
        temp.fromArray(pristine[i],j*16)
        if(age>0){
          const {x,z}=sites[id]
          const f=THREE.MathUtils.smoothstep(age,.12,.95)
          shift.makeRotationX(-1.15*f).setPosition(0,0,0)
          temp.elements[12]-=x;temp.elements[14]-=z
          temp.premultiply(shift)
          temp.elements[12]+=x;temp.elements[14]+=z
          temp.elements[13]+=f*.25
        }
        mesh.setMatrixAt(j,temp);changed=true
      })
      if(changed)mesh.instanceMatrix.needsUpdate=true
    })
    glass.forEach((o,i)=>o.position.y=originalGlass[i]-1.45*THREE.MathUtils.smoothstep(fallen(windows[i]),.04,.72))
    lamps.forEach((o,i)=>o.visible=fallen(lightSite[i])===0)
    previous=t;previousCase=sim.resistance
  }
  return Object.assign(row,{updateLighting,damage:update})
}
