import * as THREE from 'three';

export interface AsylumMaterialSet {
  lowerGreenWall: THREE.MeshStandardMaterial;
  upperPlasterWall: THREE.MeshStandardMaterial;
  dadoTrim: THREE.MeshStandardMaterial;
  brickPatch: THREE.MeshStandardMaterial;
  wetConcreteFloor: THREE.MeshPhysicalMaterial;
  dryConcreteFloor: THREE.MeshStandardMaterial;
  ceilingConcrete: THREE.MeshStandardMaterial;
  rustMetal: THREE.MeshStandardMaterial;
  weatheredWood: THREE.MeshStandardMaterial;
  dirtyGlass: THREE.MeshPhysicalMaterial;
  frostedEndGlass: THREE.MeshStandardMaterial;
  plasterDebris: THREE.MeshStandardMaterial;
  dispose: () => void;
}

function createPuddleClearcoatMask(size = 512): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, size, size);

  // Deterministic pseudo-random organic puddle blotches concentrated toward corridor center & drains
  let seed = 481516;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let i = 0; i < 42; i++) {
    const cx = size * (0.14 + rnd() * 0.72);
    const cy = size * rnd();
    const rx = size * (0.04 + rnd() * 0.14);
    const ry = size * (0.05 + rnd() * 0.18);
    const ang = rnd() * Math.PI;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    const g = ctx.createRadialGradient(0, 0, Math.min(rx, ry) * 0.15, 0, 0, Math.max(rx, ry));
    g.addColorStop(0, 'rgba(255,255,255,0.96)');
    g.addColorStop(0.55, 'rgba(235,235,235,0.85)');
    g.addColorStop(0.84, 'rgba(130,130,130,0.45)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.scale(1, ry / rx);
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 3);
  return tex;
}

export function createAsylumMaterials(): AsylumMaterialSet {
  const loader = new THREE.TextureLoader();
  const loadedTextures: THREE.Texture[] = [];

  const loadTex = (url: string, isColor: boolean, repeatX = 1, repeatY = 1): THREE.Texture => {
    const tex = loader.load(url);
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = 2;
    loadedTextures.push(tex);
    return tex;
  };

  const loadSet = (folder: string, rx = 1, ry = 1) => ({
    map: loadTex(`/asylum/textures/${folder}/diff.jpg`, true, rx, ry),
    normalMap: loadTex(`/asylum/textures/${folder}/nor_gl.jpg`, false, rx, ry),
    roughnessMap: loadTex(`/asylum/textures/${folder}/rough.jpg`, false, rx, ry),
  });

  const lowerTex = loadSet('peeling_painted_wall', 2, 1);
  const upperTex = loadSet('concrete_wall_001', 2, 1);
  const brickTex = loadSet('red_brick_plaster_patch_02', 1.5, 1.5);
  const floorDamagedTex = loadSet('damaged_concrete_floor_02', 2, 8);
  const floorWornTex = loadSet('concrete_floor_worn_001', 2, 6);
  const ceilingTex = loadSet('concrete_floor_worn_001', 2, 8);
  const rustTex = loadSet('rusty_metal_02', 2, 2);
  const woodTex = loadSet('wood_peeling_paint_weathered', 2, 2);

  const puddleMask = createPuddleClearcoatMask(512);
  loadedTextures.push(puddleMask);

  const lowerGreenWall = new THREE.MeshStandardMaterial({
    map: lowerTex.map,
    normalMap: lowerTex.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: lowerTex.roughnessMap,
    color: new THREE.Color(0x8aa882),
    roughness: 0.88,
    metalness: 0.04,
  });

  const upperPlasterWall = new THREE.MeshStandardMaterial({
    map: upperTex.map,
    normalMap: upperTex.normalMap,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughnessMap: upperTex.roughnessMap,
    color: new THREE.Color(0xd2d6ce),
    roughness: 0.92,
    metalness: 0.02,
  });

  const dadoTrim = new THREE.MeshStandardMaterial({
    map: upperTex.map,
    normalMap: upperTex.normalMap,
    color: new THREE.Color(0x4c5748),
    roughness: 0.90,
    metalness: 0.05,
  });

  const brickPatch = new THREE.MeshStandardMaterial({
    map: brickTex.map,
    normalMap: brickTex.normalMap,
    normalScale: new THREE.Vector2(1.3, 1.3),
    roughnessMap: brickTex.roughnessMap,
    color: new THREE.Color(0xb0a59c),
    roughness: 0.94,
    metalness: 0.02,
  });

  const wetConcreteFloor = new THREE.MeshPhysicalMaterial({
    map: floorDamagedTex.map,
    normalMap: floorDamagedTex.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: floorDamagedTex.roughnessMap,
    color: new THREE.Color(0xa6aca8),
    roughness: 0.72,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatMap: puddleMask,
    clearcoatNormalMap: floorDamagedTex.normalMap,
    clearcoatNormalScale: new THREE.Vector2(0.22, 0.22),
    clearcoatRoughness: 0.16,
    reflectivity: 0.90,
  });

  const dryConcreteFloor = new THREE.MeshStandardMaterial({
    map: floorWornTex.map,
    normalMap: floorWornTex.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: floorWornTex.roughnessMap,
    color: new THREE.Color(0x9a9f98),
    roughness: 0.9,
    metalness: 0.03,
  });

  const ceilingConcrete = new THREE.MeshStandardMaterial({
    map: ceilingTex.map,
    normalMap: ceilingTex.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: ceilingTex.roughnessMap,
    color: new THREE.Color(0x858b86),
    roughness: 0.94,
    metalness: 0.04,
  });

  const rustMetal = new THREE.MeshStandardMaterial({
    map: rustTex.map,
    normalMap: rustTex.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: rustTex.roughnessMap,
    color: new THREE.Color(0xada197),
    roughness: 0.72,
    metalness: 0.54,
  });

  const weatheredWood = new THREE.MeshStandardMaterial({
    map: woodTex.map,
    normalMap: woodTex.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: woodTex.roughnessMap,
    color: new THREE.Color(0x9c7e65),
    roughness: 0.84,
    metalness: 0.04,
  });

  const dirtyGlass = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0x475c60),
    roughness: 0.30,
    metalness: 0.04,
    reflectivity: 0.90,
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
  });

  const frostedEndGlass = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xc7d7e0),
    emissive: new THREE.Color(0x9eb8c7),
    emissiveIntensity: 1.45,
    roughness: 0.55,
    metalness: 0.05,
  });

  const plasterDebris = new THREE.MeshStandardMaterial({
    map: upperTex.map,
    normalMap: upperTex.normalMap,
    color: new THREE.Color(0x8e8f88),
    roughness: 0.96,
    metalness: 0.02,
  });

  const materials: THREE.Material[] = [
    lowerGreenWall,
    upperPlasterWall,
    dadoTrim,
    brickPatch,
    wetConcreteFloor,
    dryConcreteFloor,
    ceilingConcrete,
    rustMetal,
    weatheredWood,
    dirtyGlass,
    frostedEndGlass,
    plasterDebris,
  ];

  return {
    lowerGreenWall,
    upperPlasterWall,
    dadoTrim,
    brickPatch,
    wetConcreteFloor,
    dryConcreteFloor,
    ceilingConcrete,
    rustMetal,
    weatheredWood,
    dirtyGlass,
    frostedEndGlass,
    plasterDebris,
    dispose: () => {
      for (const t of loadedTextures) t.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
