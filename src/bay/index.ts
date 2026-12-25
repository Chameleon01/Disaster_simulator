import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { addContext, addSea, addSky, addTerrain, terrainHeight } from './geography';
import { addBuildings, addRoads } from './structures';
import type { BayFeatures, HeightAt, Plant } from './types';

export const BAY_NOTICE = 'Costa a livello fisso. Altezze mancanti, tetti, facciate e vegetazione illustrativi.';
export const BAY_CREDITS = '© OpenStreetMap contributors · Overture Maps · Copernicus DEM · ESA WorldCover';
export const BAY_MANIFEST = `${import.meta.env.BASE_URL}bay/manifest.json`;

export interface BayView {
  scene: THREE.Scene;
  features: BayFeatures;
  onLand: (x:number,north:number)=>boolean;
  heightAt: HeightAt;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  update(dt: number): void;
  dispose(): void;
}

function requireAsset(url: string) {
  return fetch(url).then((response) => {
    if (!response.ok) throw new Error(`File locale di Kuta non disponibile (${response.status}): ${url}`);
    return response;
  });
}

function addVegetation(
  scene: THREE.Scene,
  plants: Plant[],
  library: THREE.Group,
  heightAt: HeightAt,
) {
  const specimens = new Map<number, THREE.BufferGeometry>();
  library.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    if (object.name.includes('Coconut')) specimens.set(0, object.geometry);
    if (object.name.includes('canopy')) specimens.set(1, object.geometry);
    if (object.name.includes('silhouette')) specimens.set(2, object.geometry);
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach((material) => material.dispose());
  });
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    side: THREE.DoubleSide,
  });
  // Keep the distant treeline, but never draw old canopies through the new
  // street palms. Test the trunk once in the vertex shader for the whole tree.
  const district = { value: new THREE.Vector3() };
  material.onBeforeCompile = (program) => {
    program.uniforms.district = district;
    program.vertexShader = 'uniform vec3 district;\n' + program.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
       if(distance(instanceMatrix[3].xz,district.xy)<district.z)gl_Position=vec4(2.,2.,2.,1.);`,
    );
  };
  material.onBeforeRender = () => {
    const center = scene.userData.districtCenter;
    if (center) district.value.set(center.x,center.z,162);
    else district.value.set(0,0,0);
  };
  const transform = new THREE.Object3D();
  const tint = new THREE.Color();
  const meshes: THREE.InstancedMesh[] = [];
  const plantDetail = ([x, north, species]: Plant) => {
    const inTown = x > -1500 && x < 1400 && north > 70 && north < 1600;
    return species === 1 && !inTown && specimens.has(2) ? 2 : species;
  };
  for (const [species, geometry] of specimens) {
    const instances = plants.filter((plant) => plantDetail(plant) === species);
    const mesh = new THREE.InstancedMesh(geometry, material, instances.length);
    mesh.name = species === 0 ? 'Blender coconut palms' : 'Blender tropical canopy';
    instances.forEach(([x, north, , scale, mapped], i) => {
      const variation = (Math.sin(x * 31.23 + north * 95.71) + 1) * 0.5;
      transform.position.set(x, heightAt(x, north) - 0.08, -north);
      transform.rotation.set(0, variation * Math.PI * 2, 0);
      transform.scale.set(scale, scale * (mapped ? 1.1 : 1), scale);
      transform.updateMatrix();
      mesh.setMatrixAt(i, transform.matrix);
      tint.setRGB(0.85 + 0.19 * variation, 0.87 + 0.18 * variation, 0.8 + 0.22 * variation);
      mesh.setColorAt(i, tint);
    });
    mesh.computeBoundingSphere();
    scene.add(mesh);
    meshes.push(mesh);
  }
  return () => {
    meshes.forEach((mesh) => mesh.dispose());
    specimens.forEach((geometry) => geometry.dispose());
    material.dispose();
  };
}

export async function createBay(renderer: THREE.WebGLRenderer): Promise<BayView> {
  const path = `${import.meta.env.BASE_URL}bay/`;
  const textures = new THREE.TextureLoader();
  const [features, buffer, ground, coast, vegetation, contextBuffer, contextGround] = await Promise.all([
    requireAsset(`${path}features.json`).then((response) => response.json() as Promise<BayFeatures>),
    requireAsset(`${path}relief.f32`).then((response) => response.arrayBuffer()),
    textures.loadAsync(`${path}ground.jpg`),
    textures.loadAsync(`${path}shore.png`),
    new GLTFLoader().loadAsync(`${path}vegetation.glb`),
    requireAsset(`${path}context.f32`).then((response) => response.arrayBuffer()),
    textures.loadAsync(`${path}context.jpg`),
  ]);

  const relief = new Float32Array(buffer);
  const heightAt = terrainHeight(features, relief);
  ground.colorSpace = THREE.SRGBColorSpace;
  ground.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);
  contextGround.colorSpace = THREE.SRGBColorSpace;
  contextGround.anisotropy = ground.anisotropy;
  coast.minFilter = THREE.LinearFilter;
  coast.generateMipmaps = false;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#182c36');
  scene.fog = new THREE.Fog('#9db7bc', 2400, 16000);

  const illumination = new THREE.HemisphereLight(0xe3f2fc, 0x817459, 1.45);
  const sun = new THREE.DirectionalLight(0xffedc9, 2.52);
  sun.position.set(-3400, 3350, 2150);
  const reflected = new THREE.DirectionalLight(0xabe1ec, 0.23);
  reflected.position.set(2500, 1100, -1500);
  scene.add(illumination, sun, reflected);

  const [west, south, east, north] = features.extent;
  // Match the north-first shore atlas used to construct the simulation bed.
  const mask = document.createElement('canvas');
  mask.width=coast.image.width;mask.height=coast.image.height;
  const context=mask.getContext('2d')!;
  context.drawImage(coast.image,0,0);
  const green=context.getImageData(0,0,mask.width,mask.height).data;
  const onLand=(x:number,n:number)=>{
    const i=Math.floor(mask.width*(x-west)/(east-west));
    const j=Math.floor(mask.height*(north-n)/(north-south));
    return i>=0&&j>=0&&i<mask.width&&j<mask.height&&green[4*(j*mask.width+i)+1]===0;
  };
  const sky = addSky(scene);
  const disposeTerrain = addTerrain(scene, features, relief, ground);
  const disposeContext = addContext(scene, features, new Float32Array(contextBuffer), ground, contextGround);
  const sea = addSea(scene, features, coast, scene.fog);
  const disposeRoads = addRoads(scene, features.roads, features.water, heightAt);
  const disposeBuildings = addBuildings(scene, features.buildings, heightAt);
  const disposeVegetation = addVegetation(scene, features.plants, vegetation.scene, heightAt);

  const camera = new THREE.PerspectiveCamera(40, 1, 2.0, 38000);
  camera.position.set(1160, 970, 1250);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(-530, 37, -765);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.zoomToCursor = true;
  controls.zoomSpeed = 0.92;
  controls.rotateSpeed = 0.65;
  controls.panSpeed = 0.86;
  controls.minDistance = 12;
  controls.maxDistance = 10400;
  controls.minPolarAngle = 0.03;
  controls.maxPolarAngle = Math.PI * 0.483;
  controls.update();
  controls.saveState();
  sky.move(camera);

  return {
    scene,
    features,
    onLand,
    heightAt,
    camera,
    controls,
    update(dt) {
      controls.update(dt);
      controls.target.x = THREE.MathUtils.clamp(controls.target.x, west, east);
      controls.target.z = THREE.MathUtils.clamp(controls.target.z, -north, -south);
      const withinTerrain = camera.position.x > west && camera.position.x < east
        && camera.position.z > -north && camera.position.z < -south;
      const floor = withinTerrain ? heightAt(camera.position.x, -camera.position.z) + 3.5 : 1.6;
      camera.position.y = Math.max(camera.position.y, floor, 1.6);
      sky.move(camera);
      sea.update(dt);
    },
    dispose() {
      controls.dispose();
      sky.dispose();
      sea.dispose();
      disposeTerrain();
      disposeContext();
      disposeBuildings();
      disposeRoads();
      disposeVegetation();
      ground.dispose();
      contextGround.dispose();
      coast.dispose();
      scene.clear();
    },
  };
}
