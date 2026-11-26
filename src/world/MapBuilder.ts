import * as THREE from 'three';
import {
  AABBCollider,
  NavWaypoint,
  RampCollider,
  ShootableLight,
  TimeOfDay,
  SpawnEntryPoint,
  SurfaceType,
  ZoneVolume,
} from '../types';
import { PBRMaterialSet } from '../graphics/ProceduralTextures';
import { mergeStaticMeshesInGroup } from '../graphics/GeometryMerge';
import {
  buildArmoredCargoTruck,
  buildForklift,
  buildOilDrum,
  buildPalletRack,
  buildSlopedJerseyBarrier,
  createTwilightSkyDome,
  ExplosiveDrum,
  FireEmitter,
} from '../models/PropModels';

export interface BreakableGlass {
  id: string;
  mesh: THREE.Mesh;
  collider: AABBCollider;
  broken: boolean;
}

export interface MapData {
  colliders: AABBCollider[];
  ramps: RampCollider[];
  zones: ZoneVolume[];
  waypoints: NavWaypoint[];
  spawnPoints: SpawnEntryPoint[];
  shootableLights: ShootableLight[];
  breakableGlasses: BreakableGlass[];
  explosiveDrums: ExplosiveDrum[];
  fireEmitters: FireEmitter[];
  shootableMeshes: THREE.Object3D[];
  dustParticles: THREE.Points;
  beaconLight: THREE.PointLight;
  beaconMesh: THREE.Mesh;
  playerStart?: { x: number; z: number; yaw: number };
  stealthSpawns?: Array<{ pos: THREE.Vector3; yaw: number; patrolMode: 'stationary' | 'slow_patrol' }>;
  dispose?: () => void;
  isExposedToRain(x: number, z: number): boolean;
  triggerLightningFlash(intensity?: number): void;
  setTimeOfDay(tod: TimeOfDay): void;
  update(time: number, dt: number, focusPos?: THREE.Vector3): void;
}

export function isPositionExposedToRain(x: number, z: number): boolean {
  if (x >= -16.2 && x <= 16.2 && z >= -26.2 && z <= -13.8) return false;
  if (x >= -16.25 && x <= 16.25 && z >= -14.0 && z <= 6.0) {
    if (z >= -8.5 && z <= -0.5 && ((x >= -8.25 && x <= -1.75) || (x >= 1.75 && x <= 8.25))) {
      return true;
    }
    return false;
  }
  return true;
}

function createMistSpriteTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  g.addColorStop(0, 'rgba(215, 228, 240, 0.55)');
  g.addColorStop(0.42, 'rgba(195, 210, 224, 0.24)');
  g.addColorStop(1, 'rgba(180, 195, 210, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createSplashSpriteTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.strokeStyle = 'rgba(215, 230, 245, 0.72)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.ellipse(32, 36, 20, 9, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = 'rgba(235, 245, 255, 0.75)';
  ctx.fillRect(30, 18, 4, 14);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createSkylightShaftTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, 'rgba(205, 222, 240, 0.75)');
  g.addColorStop(0.65, 'rgba(185, 205, 226, 0.22)');
  g.addColorStop(1, 'rgba(170, 190, 212, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createDustSpriteTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
  g.addColorStop(0, 'rgba(230, 240, 250, 0.9)');
  g.addColorStop(0.5, 'rgba(200, 215, 230, 0.35)');
  g.addColorStop(1, 'rgba(200, 215, 230, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function scaleBoxUVs(geo: THREE.BoxGeometry, w: number, h: number, d: number): void {
  const uv = geo.attributes.uv;
  const norm = geo.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const u = uv.getX(i);
    const v = uv.getY(i);
    if (nx > 0.5) {
      uv.setXY(i, u * (d / 4), v * (h / 4));
    } else if (ny > 0.5) {
      uv.setXY(i, u * (w / 4), v * (d / 4));
    } else {
      uv.setXY(i, u * (w / 4), v * (h / 4));
    }
  }
  uv.needsUpdate = true;
}

export function buildTacticalMap(scene: THREE.Scene, mats: PBRMaterialSet): MapData {
  const colliders: AABBCollider[] = [];
  const ramps: RampCollider[] = [];
  const zones: ZoneVolume[] = [];
  const shootableLights: ShootableLight[] = [];
  const breakableGlasses: BreakableGlass[] = [];
  const explosiveDrums: ExplosiveDrum[] = [];
  const fireEmitters: FireEmitter[] = [];
  const shootableMeshes: THREE.Object3D[] = [];
  const spawnPoints: SpawnEntryPoint[] = [];

  const mapGroup = new THREE.Group();
  scene.add(mapGroup);

  // Helper to create solid box with collider & proportional world-scale UVs
  const addBox = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    surface: SurfaceType,
    blocksSight = true,
    castShadow = true,
    receiveShadow = true
  ): THREE.Mesh => {
    const geo = new THREE.BoxGeometry(w, h, d);
    if (surface === 'concrete') scaleBoxUVs(geo, w, h, d);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.userData.surface = surface;
    mapGroup.add(mesh);
    shootableMeshes.push(mesh);

    colliders.push({
      min: new THREE.Vector3(x - w / 2, y - h / 2, z - d / 2),
      max: new THREE.Vector3(x + w / 2, y + h / 2, z + d / 2),
      surface,
      blocksSight,
    });
    return mesh;
  };

  // Helper for visual-only box (no collider, e.g. ceilings, trim)
  const addVisualBox = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    surface: SurfaceType = 'concrete',
    castShadow = true
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.userData.surface = surface;
    mapGroup.add(mesh);
    shootableMeshes.push(mesh);
    return mesh;
  };

  // ==================== SKY, NIGHT BLACKOUT & DAYLIGHT ATMOSPHERE ====================
  const skyDome = createTwilightSkyDome(scene);
  const fog = new THREE.FogExp2(0x010204, 0.036);
  scene.fog = fog;

  // Daylight overcast + direct sun (disabled by default for Blackout Night mode)
  const daySunLight = new THREE.DirectionalLight(0xfff1dc, 0);
  daySunLight.position.set(24, 38, 18);
  daySunLight.castShadow = true;
  daySunLight.visible = false;
  daySunLight.shadow.mapSize.set(1024, 1024);
  daySunLight.shadow.camera.near = 2;
  daySunLight.shadow.camera.far = 96;
  daySunLight.shadow.camera.left = -28;
  daySunLight.shadow.camera.right = 28;
  daySunLight.shadow.camera.top = 28;
  daySunLight.shadow.camera.bottom = -28;
  daySunLight.shadow.bias = -0.00045;
  daySunLight.shadow.normalBias = 0.025;
  mapGroup.add(daySunLight);

  const dayHemiLight = new THREE.HemisphereLight(0xd2e2f2, 0x5d5348, 0);
  dayHemiLight.visible = false;
  mapGroup.add(dayHemiLight);

  const dayFillLight = new THREE.DirectionalLight(0xa8bdd4, 0);
  dayFillLight.position.set(-18, 22, -20);
  dayFillLight.visible = false;
  mapGroup.add(dayFillLight);

  const lightningLight = new THREE.DirectionalLight(0xbfd4ff, 0);
  lightningLight.position.set(-14, 42, 16);
  lightningLight.visible = false;
  mapGroup.add(lightningLight);
  let lightningLevel = 0;

  const triggerLightningFlash = (intensity = 1.0) => {
    lightningLevel = Math.max(lightningLevel, intensity);
  };

  // Mist, rain streaks & skylight volumetric beams initialized after dust geometry (updated in setTimeOfDay)
  let currentTod: TimeOfDay = 'night';
  let rainMatRef: THREE.LineBasicMaterial | null = null;
  let splashMatRef: THREE.PointsMaterial | null = null;
  let mistMatRef: THREE.PointsMaterial | null = null;
  const skylightBeams: THREE.Mesh[] = [];

  const setTimeOfDay = (tod: TimeOfDay) => {
    currentTod = tod;
    const isDay = tod === 'day';
    scene.fog = fog;
    scene.background = null;
    const skyMat = skyDome.material as THREE.ShaderMaterial;
    if (skyMat.uniforms?.uDaylight) {
      skyMat.uniforms.uDaylight.value = isDay ? 1.0 : 0.0;
    }
    fog.color.setHex(isDay ? 0x5b6773 : 0x030508);
    fog.density = isDay ? 0.022 : 0.048;

    daySunLight.intensity = isDay ? 2.65 : 0.0;
    daySunLight.visible = isDay;
    dayHemiLight.intensity = isDay ? 1.28 : 0.0;
    dayHemiLight.visible = isDay;
    dayFillLight.intensity = isDay ? 0.48 : 0.0;
    dayFillLight.visible = isDay;

    if (rainMatRef) {
      rainMatRef.color.setHex(isDay ? 0xc8d5e3 : 0x4b5868);
      rainMatRef.opacity = isDay ? 0.34 : 0.21;
    }
    if (splashMatRef) {
      splashMatRef.color.setHex(isDay ? 0xcfe0f0 : 0x566475);
      splashMatRef.opacity = isDay ? 0.42 : 0.24;
    }
    if (mistMatRef) {
      mistMatRef.color.setHex(isDay ? 0x7a8896 : 0x101822);
      mistMatRef.opacity = isDay ? 0.068 : 0.036;
    }
    for (const beam of skylightBeams) {
      beam.visible = isDay;
    }
  };

  // ==================== GROUND PLANES ====================
  // Outdoor Asphalt Ground
  const asphaltGeo = new THREE.PlaneGeometry(52, 56);
  const asphaltMesh = new THREE.Mesh(asphaltGeo, mats.asphalt);
  asphaltMesh.rotation.x = -Math.PI / 2;
  asphaltMesh.position.set(0, 0, -2);
  asphaltMesh.receiveShadow = true;
  asphaltMesh.userData.surface = 'asphalt';
  mapGroup.add(asphaltMesh);
  shootableMeshes.push(asphaltMesh);

  // Indoor Warehouse + Office Concrete Slab (slightly raised 0.02m)
  const indoorFloorMesh = new THREE.Mesh(new THREE.BoxGeometry(32.2, 0.04, 32.2), mats.concreteFloor);
  indoorFloorMesh.position.set(0, 0.02, -10);
  indoorFloorMesh.receiveShadow = true;
  indoorFloorMesh.userData.surface = 'concrete';
  mapGroup.add(indoorFloorMesh);
  shootableMeshes.push(indoorFloorMesh);

  // ==================== PERIMETER WALLS ====================
  // Outer compound walls (X = ±23, Z = 23, Z = -28)
  addBox(-23.5, 3.0, -2.5, 1.0, 6.0, 52, mats.brickWall, 'concrete');
  addBox(23.5, 3.0, -2.5, 1.0, 6.0, 52, mats.brickWall, 'concrete');
  addBox(0, 3.0, 23, 48, 6.0, 1.0, mats.brickWall, 'concrete');
  addBox(0, 3.0, -28, 48, 6.0, 1.0, mats.brickWall, 'concrete');

  // ==================== ZONE A: COURTYARD (OUTDOOR) ====================
  // Olive container left courtyard
  addBox(-11.5, 1.45, 13.5, 2.7, 2.9, 6.4, mats.containerOlive, 'metal');
  // Red container right courtyard
  addBox(11.5, 1.45, 12.5, 2.7, 2.9, 6.4, mats.containerRed, 'metal');
  // Stacked double container near far courtyard edge
  addBox(16.5, 1.45, 16.5, 2.7, 2.9, 6.0, mats.containerBlue, 'metal');

  // Armored Tactical Cargo Truck in left courtyard
  buildArmoredCargoTruck(mapGroup, -7.2, 16.5, 0.36, mats, colliders, shootableMeshes);

  // Sloped Concrete Jersey Barriers for entry cover
  buildSlopedJerseyBarrier(mapGroup, -5.5, 11.8, 0.08, 3.4, mats.concreteWall, colliders, shootableMeshes);
  buildSlopedJerseyBarrier(mapGroup, 4.8, 11.2, -0.1, 3.4, mats.concreteWall, colliders, shootableMeshes);
  buildSlopedJerseyBarrier(mapGroup, -1.2, 14.5, 0.0, 2.4, mats.concreteWall, colliders, shootableMeshes);

  // Cold unlit courtyard drums (no burning fires)
  buildOilDrum(mapGroup, 'fire_courtyard', -9.2, 11.2, 'rust', colliders, shootableMeshes, explosiveDrums, fireEmitters, scene);
  buildOilDrum(mapGroup, 'fire_east_alley', 17.8, 8.2, 'rust', colliders, shootableMeshes, explosiveDrums, fireEmitters, scene);
  buildOilDrum(mapGroup, 'drum_courtyard_1', 7.5, 14.8, 'rust', colliders, shootableMeshes, explosiveDrums, fireEmitters, scene);

  // Wooden ammo crates in courtyard
  addBox(-7.8, 0.65, 9.5, 1.3, 1.3, 1.3, mats.woodCrate, 'wood');
  addBox(8.2, 0.65, 15.8, 1.4, 1.3, 1.4, mats.woodCrate, 'wood');

  // Blackout unpowered street light poles (no electric lights!)
  const addStreetLightPole = (x: number, z: number) => {
    addBox(x, 3.0, z, 0.25, 6.0, 0.25, mats.steelBeam, 'metal', false);
    const deadBulb = new THREE.Mesh(
      new THREE.BoxGeometry(0.6, 0.16, 0.35),
      new THREE.MeshStandardMaterial({ color: 0x1a1e24, roughness: 0.3, metalness: 0.4 })
    );
    deadBulb.position.set(x, 5.9, z);
    mapGroup.add(deadBulb);
  };
  addStreetLightPole(-16.5, 18);
  addStreetLightPole(16.5, 18);

  // ==================== ZONE B: MAIN WAREHOUSE SHELL ====================
  // Warehouse South Wall (Z = 6) with 2 Loading Bays + 1 Center Doorway
  addBox(-13.25, 3.75, 6.0, 5.5, 7.5, 0.5, mats.concreteWall, 'concrete'); // [-16, -10.5]
  addBox(-7.5, 5.55, 6.0, 6.0, 3.9, 0.5, mats.concreteWall, 'concrete'); // West Bay Header (Y=3.6..7.5)
  addBox(-3.0, 3.75, 6.0, 3.0, 7.5, 0.5, mats.concreteWall, 'concrete'); // [-4.5, -1.5]
  addBox(-0.5, 5.05, 6.0, 2.0, 4.9, 0.5, mats.concreteWall, 'concrete'); // Center Door Header (Y=2.6..7.5)
  addBox(2.0, 3.75, 6.0, 3.0, 7.5, 0.5, mats.concreteWall, 'concrete'); // [0.5, 3.5]
  addBox(6.5, 5.55, 6.0, 6.0, 3.9, 0.5, mats.concreteWall, 'concrete'); // East Bay Header (Y=3.6..7.5)
  addBox(12.75, 3.75, 6.0, 6.5, 7.5, 0.5, mats.concreteWall, 'concrete'); // [9.5, 16]

  // Partial rolled-up shutter doors + hazard trim at bays
  addVisualBox(-7.5, 3.7, 6.0, 6.0, 0.25, 0.6, mats.hazardTrim, 'metal', false);
  addVisualBox(6.5, 3.7, 6.0, 6.0, 0.25, 0.6, mats.hazardTrim, 'metal', false);

  // Warehouse West Wall (X = -16, Z in [-14, 6]) with Side Door at Z in [-3.5, -1.0]
  addBox(-16.0, 3.75, 2.5, 0.5, 7.5, 7.0, mats.concreteWall, 'concrete'); // Z in [-1, 6]
  addBox(-16.0, 5.05, -2.25, 0.5, 4.9, 2.5, mats.concreteWall, 'concrete'); // Side door header Y=2.6..7.5
  addBox(-16.0, 3.75, -8.75, 0.5, 7.5, 10.5, mats.concreteWall, 'concrete'); // Z in [-14, -3.5]

  // Warehouse East Wall (X = 16, Z in [-14, 6]) with Side Door at Z in [-3.5, -1.0]
  addBox(16.0, 3.75, 2.5, 0.5, 7.5, 7.0, mats.concreteWall, 'concrete');
  addBox(16.0, 5.05, -2.25, 0.5, 4.9, 2.5, mats.concreteWall, 'concrete');
  addBox(16.0, 3.75, -8.75, 0.5, 7.5, 10.5, mats.concreteWall, 'concrete');

  // Warehouse Roof with 2 Skylight Openings
  // Roof strips around skylights:
  addVisualBox(0, 7.6, -11.25, 32.5, 0.3, 5.5, mats.steelBeam, 'metal'); // North roof strip Z[-14..-8.5]
  addVisualBox(0, 7.6, 2.75, 32.5, 0.3, 6.5, mats.steelBeam, 'metal'); // South roof strip Z[-0.5..6]
  addVisualBox(-12.25, 7.6, -4.5, 8.0, 0.3, 8.0, mats.steelBeam, 'metal'); // West roof strip
  addVisualBox(12.25, 7.6, -4.5, 8.0, 0.3, 8.0, mats.steelBeam, 'metal'); // East roof strip
  addVisualBox(0, 7.6, -4.5, 3.5, 0.3, 8.0, mats.steelBeam, 'metal'); // Center roof spine X[-1.75..1.75]
  // Skylights remain unlit dark roof openings during compound blackout

  // Interior Warehouse Steel Pillars (great lean cover!)
  for (const px of [-7.5, 7.5]) {
    for (const pz of [-1.5, -7.5]) {
      addBox(px, 3.75, pz, 0.65, 7.5, 0.65, mats.steelBeam, 'metal');
    }
  }

  // Interior Warehouse Cover (Blue Shipping Container + Crate Stacks)
  addBox(-11.8, 1.45, -6.2, 2.7, 2.9, 6.2, mats.containerBlue, 'metal');
  addBox(-11.8, 3.6, -6.2, 1.4, 1.4, 1.4, mats.woodCrate, 'wood'); // crate on container

  // Center Crate Cover Cluster
  addBox(-0.8, 0.75, -3.5, 1.5, 1.5, 1.5, mats.woodCrate, 'wood');
  addBox(0.75, 0.75, -3.2, 1.4, 1.5, 1.4, mats.woodCrate, 'wood');
  addBox(0.0, 2.05, -3.4, 1.1, 1.1, 1.1, mats.woodCrate, 'wood');

  addBox(4.2, 0.75, -6.8, 1.6, 1.5, 2.4, mats.woodCrate, 'wood');
  addBox(-4.2, 0.75, -8.5, 2.2, 1.5, 1.4, mats.woodCrate, 'wood');

  // Detailed Warehouse Forklift, Pallet Rack & Explosive Red Hazard Fuel Drums
  buildForklift(mapGroup, 10.2, 1.4, -0.55, mats, colliders, shootableMeshes);
  buildPalletRack(mapGroup, -12.6, 1.6, Math.PI / 2, mats, colliders, shootableMeshes);

  buildOilDrum(mapGroup, 'exp_wh_1', -3.2, -4.6, 'explosive', colliders, shootableMeshes, explosiveDrums, fireEmitters, scene);
  buildOilDrum(mapGroup, 'exp_wh_2', 5.6, -5.2, 'explosive', colliders, shootableMeshes, explosiveDrums, fireEmitters, scene);
  buildOilDrum(mapGroup, 'exp_wh_3', 1.4, -9.0, 'explosive', colliders, shootableMeshes, explosiveDrums, fireEmitters, scene);
  buildOilDrum(mapGroup, 'exp_alley_w', -18.0, -4.5, 'explosive', colliders, shootableMeshes, explosiveDrums, fireEmitters, scene);
  // Cold unlit drums inside the blackout warehouse (no fires)
  buildOilDrum(mapGroup, 'fire_warehouse_w', -8.8, -3.2, 'rust', colliders, shootableMeshes, explosiveDrums, fireEmitters, scene);
  buildOilDrum(mapGroup, 'fire_warehouse_n', 7.8, -9.2, 'rust', colliders, shootableMeshes, explosiveDrums, fireEmitters, scene);

  // ==================== MEZZANINE CATWALK & EAST RAMP ====================
  // Upper catwalk deck at Y = 3.2 (thickness 0.22 => top at Y = 3.31)
  // Spans X in [-15.5, 15.5], Z in [-13.7, -10.5]
  addBox(0, 3.2, -12.1, 31.0, 0.22, 3.2, mats.catwalkMetal, 'metal', false);
  // Support beams under catwalk
  for (const bx of [-12, -4, 4, 12]) {
    addBox(bx, 1.55, -10.7, 0.3, 3.1, 0.3, mats.steelBeam, 'metal');
  }
  // Low catwalk guard rail along Z = -10.6 (leaves gaps or half-height Y=3.3..4.15 so you can shoot over)
  addBox(-6.0, 3.72, -10.6, 16.0, 0.85, 0.14, mats.steelBeam, 'metal', false);
  addBox(8.0, 3.72, -10.6, 7.5, 0.85, 0.14, mats.steelBeam, 'metal', false);

  // East Metal Ramp going from Z = -1.5 (Y=0) up to Z = -10.5 (Y=3.2) at X in [12.8, 15.5]
  const rampLen = Math.hypot(9.0, 3.2);
  const rampPitch = Math.atan2(3.2, 9.0);
  const rampMesh = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.22, rampLen), mats.catwalkMetal);
  rampMesh.position.set(14.15, 1.6, -6.0);
  rampMesh.rotation.x = rampPitch;
  rampMesh.castShadow = true;
  rampMesh.receiveShadow = true;
  rampMesh.userData.surface = 'metal';
  mapGroup.add(rampMesh);
  shootableMeshes.push(rampMesh);

  ramps.push({
    minX: 12.7,
    maxX: 15.6,
    minZ: -10.6,
    maxZ: -1.4,
    yStart: 3.31, // at minZ (-10.6)
    yEnd: 0.02, // at maxZ (-1.4)
    axis: 'z',
    surface: 'metal',
  });

  // ==================== ZONE C: NORTH CQB SECURITY CORRIDORS & ROOMS ====================
  // Divider wall between Warehouse and Corridor at Z = -14
  // Doorways: West [-11.5, -9.5], Center [-1.8, 1.8], East [9.5, 11.5]
  addBox(-13.75, 2.2, -14.0, 4.5, 4.4, 0.45, mats.concreteWall, 'concrete'); // [-16, -11.5]
  addBox(-10.5, 3.5, -14.0, 2.0, 1.8, 0.45, mats.concreteWall, 'concrete'); // West door header Y=2.6..4.4
  addBox(-5.65, 2.2, -14.0, 7.7, 4.4, 0.45, mats.concreteWall, 'concrete'); // [-9.5, -1.8]
  addBox(0, 3.5, -14.0, 3.6, 1.8, 0.45, mats.concreteWall, 'concrete'); // Center door header
  addBox(5.65, 2.2, -14.0, 7.7, 4.4, 0.45, mats.concreteWall, 'concrete'); // [1.8, 9.5]
  addBox(10.5, 3.5, -14.0, 2.0, 1.8, 0.45, mats.concreteWall, 'concrete'); // East door header
  addBox(13.75, 2.2, -14.0, 4.5, 4.4, 0.45, mats.concreteWall, 'concrete'); // [11.5, 16]

  // Inner office partition wall at Z = -20
  // Doorways: West [-8.5, -6.5], Center [-1.2, 1.2], East [8.5, 10.5]
  // Shootable Glass Observation Window: X in [2.5, 6.2], Y in [1.1, 2.4]
  addBox(-12.25, 2.2, -20.0, 7.5, 4.4, 0.4, mats.concreteWall, 'concrete'); // [-16, -8.5]
  addBox(-7.5, 3.5, -20.0, 2.0, 1.8, 0.4, mats.concreteWall, 'concrete');
  addBox(-3.85, 2.2, -20.0, 5.3, 4.4, 0.4, mats.concreteWall, 'concrete'); // [-6.5, -1.2]
  addBox(0, 3.5, -20.0, 2.4, 1.8, 0.4, mats.concreteWall, 'concrete');
  addBox(1.85, 2.2, -20.0, 1.3, 4.4, 0.4, mats.concreteWall, 'concrete'); // [1.2, 2.5]
  // Window wall lower + upper frame at [2.5, 6.2]
  addBox(4.35, 0.55, -20.0, 3.7, 1.1, 0.4, mats.concreteWall, 'concrete');
  addBox(4.35, 3.4, -20.0, 3.7, 2.0, 0.4, mats.concreteWall, 'concrete');
  addBox(7.35, 2.2, -20.0, 2.3, 4.4, 0.4, mats.concreteWall, 'concrete'); // [6.2, 8.5]
  addBox(9.5, 3.5, -20.0, 2.0, 1.8, 0.4, mats.concreteWall, 'concrete');
  addBox(13.25, 2.2, -20.0, 5.5, 4.4, 0.4, mats.concreteWall, 'concrete'); // [10.5, 16]

  // Breakable Glass Pane inside Observation Window
  const glassMesh = new THREE.Mesh(new THREE.BoxGeometry(3.66, 1.28, 0.08), mats.glassWindow);
  glassMesh.position.set(4.35, 1.75, -20.0);
  glassMesh.userData.surface = 'glass';
  glassMesh.userData.glassId = 'obs_glass';
  mapGroup.add(glassMesh);
  shootableMeshes.push(glassMesh);
  const glassCollider: AABBCollider = {
    min: new THREE.Vector3(2.52, 1.11, -20.06),
    max: new THREE.Vector3(6.18, 2.39, -19.94),
    surface: 'glass',
    blocksSight: false,
    id: 'obs_glass',
  };
  colliders.push(glassCollider);
  breakableGlasses.push({ id: 'obs_glass', mesh: glassMesh, collider: glassCollider, broken: false });

  // Side walls & Back wall of Security Block (X = ±16, Z = -26) with North side exits
  addBox(-16.0, 2.2, -20.0, 0.45, 4.4, 12.0, mats.concreteWall, 'concrete');
  addBox(16.0, 2.2, -20.0, 0.45, 4.4, 12.0, mats.concreteWall, 'concrete');
  // North back wall Z = -26 with doorway at [-13.5, -11.5] and [11.5, 13.5]
  addBox(-14.75, 2.2, -26.0, 2.5, 4.4, 0.45, mats.concreteWall, 'concrete');
  addBox(-12.5, 3.5, -26.0, 2.0, 1.8, 0.45, mats.concreteWall, 'concrete');
  addBox(0, 2.2, -26.0, 23.0, 4.4, 0.45, mats.concreteWall, 'concrete'); // [-11.5, 11.5]
  addBox(12.5, 3.5, -26.0, 2.0, 1.8, 0.45, mats.concreteWall, 'concrete');
  addBox(14.75, 2.2, -26.0, 2.5, 4.4, 0.45, mats.concreteWall, 'concrete');

  // Roof over Security Block (Y = 4.45)
  addVisualBox(0, 4.45, -20.0, 32.4, 0.3, 12.4, mats.concreteWall, 'concrete');

  // Office / Corridor Cover Props (Desks / Server Racks)
  addBox(-4.2, 0.9, -17.0, 0.9, 1.8, 2.4, mats.steelBeam, 'metal'); // Server rack
  addBox(3.5, 0.5, -17.2, 2.2, 1.0, 1.1, mats.woodCrate, 'wood'); // Tactical table
  addBox(-4.5, 0.95, -23.0, 2.4, 1.9, 0.9, mats.steelBeam, 'metal'); // Security rack
  addBox(4.5, 0.65, -23.2, 1.8, 1.3, 1.2, mats.woodCrate, 'wood');

  // ==================== SIDE ALLEYS COVER ====================
  addBox(-19.5, 1.45, -7.0, 2.5, 2.9, 5.2, mats.containerRed, 'metal');
  addBox(19.5, 1.45, -8.0, 2.5, 2.9, 5.2, mats.containerOlive, 'metal');
  addBox(-19.2, 0.65, 2.0, 2.4, 1.3, 1.0, mats.concreteWall, 'concrete');
  addBox(19.2, 0.65, 2.0, 2.4, 1.3, 1.0, mats.concreteWall, 'concrete');

  // ==================== BLACKOUT UNPOWERED FLUORESCENT FIXTURES ====================
  // All overhead/room electric lights remain dead during power outage — ONLY player flashlight & fire cast light!
  const addDeadFluorescentFixture = (id: string, x: number, y: number, z: number) => {
    const housing = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.12, 0.34), mats.steelBeam);
    housing.position.set(x, y + 0.08, z);
    mapGroup.add(housing);

    const deadTubeMat = new THREE.MeshStandardMaterial({
      color: 0x262b30,
      roughness: 0.25,
      metalness: 0.2,
    });
    const tube = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.08, 0.24), deadTubeMat);
    tube.position.set(x, y, z);
    tube.userData.lightId = id;
    tube.userData.surface = 'glass';
    mapGroup.add(tube);
    shootableMeshes.push(tube);
  };

  addDeadFluorescentFixture('wh_west', -9.5, 7.2, -3.5);
  addDeadFluorescentFixture('wh_east', 9.5, 7.2, -3.5);
  addDeadFluorescentFixture('wh_north', 0, 7.2, -10.5);
  addDeadFluorescentFixture('corr_west', -9.0, 4.15, -17.0);
  addDeadFluorescentFixture('corr_east', 8.0, 4.15, -17.0);
  addDeadFluorescentFixture('sec_west', -9.0, 4.15, -23.0);

  // Single hanging warm industrial bulb inside the main warehouse (the ONLY room light in the entire map)
  const lampX = 0;
  const lampZ = -4.5;
  const lampY = 5.55;
  const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 2.15, 6), mats.steelBeam);
  cord.position.set(lampX, lampY + 1.08, lampZ);
  mapGroup.add(cord);

  const shade = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.24, 16, 1, true), mats.steelBeam);
  shade.position.set(lampX, lampY + 0.06, lampZ);
  mapGroup.add(shade);

  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xffeed0,
    emissive: 0xffb968,
    emissiveIntensity: 3.4,
    roughness: 0.2,
  });
  const bulbMesh = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), bulbMat);
  bulbMesh.position.set(lampX, lampY - 0.04, lampZ);
  bulbMesh.userData.lightId = 'wh_main_bulb';
  bulbMesh.userData.surface = 'glass';
  mapGroup.add(bulbMesh);
  shootableMeshes.push(bulbMesh);

  const warehouseLamp = new THREE.PointLight(0xffd7a1, 18, 25, 1.48);
  warehouseLamp.position.set(lampX, lampY - 0.18, lampZ);
  mapGroup.add(warehouseLamp);

  shootableLights.push({
    id: 'wh_main_bulb',
    light: warehouseLamp,
    emissiveMesh: bulbMesh,
    hitMesh: bulbMesh,
    baseIntensity: 18,
    flickerSpeed: 1.2,
    flickerPhase: 0.7,
    alive: true,
    brokenTimer: 0,
  });

  // Alias beaconMesh for MapData & keep beaconLight zeroed so emergency strobe stays off
  const beaconMesh = bulbMesh;
  const beaconLight = new THREE.PointLight(0x000000, 0, 0.1);
  beaconLight.visible = false;

  // ==================== REALISTIC PERIMETER SPAWN GATES & DOORS ====================
  const createSteelDoor = (id: string, label: string, pos: THREE.Vector3, wpId: number, rotY = 0) => {
    const doorMesh = new THREE.Mesh(new THREE.BoxGeometry(2.1, 2.6, 0.16), mats.containerRed);
    doorMesh.position.copy(pos).add(new THREE.Vector3(0, 1.3, 0));
    doorMesh.rotation.y = rotY;
    doorMesh.castShadow = true;
    doorMesh.receiveShadow = true;
    doorMesh.userData.noMerge = true;
    mapGroup.add(doorMesh);

    const closedPos = doorMesh.position.clone();
    const openPos = closedPos.clone().add(new THREE.Vector3(0, 2.35, 0)); // Roll-up breach shutter!

    spawnPoints.push({
      id,
      label,
      pos: pos.clone(),
      approachWaypointId: wpId,
      doorMesh,
      doorClosedPos: closedPos,
      doorOpenPos: openPos,
      soundPos: pos.clone().add(new THREE.Vector3(0, 1.5, 0)),
    });
  };

  createSteelDoor('SPAWN_NW_SECURITY', 'NW SECURITY DOOR', new THREE.Vector3(-12.5, 0, -26.2), 18);
  createSteelDoor('SPAWN_NE_SECURITY', 'NE LOADING GATE', new THREE.Vector3(12.5, 0, -26.2), 21);
  createSteelDoor('SPAWN_WEST_ALLEY', 'WEST PERIMETER BREACH', new THREE.Vector3(-20.0, 0, -22.0), 22, Math.PI / 2);
  createSteelDoor('SPAWN_EAST_ALLEY', 'EAST PERIMETER BREACH', new THREE.Vector3(20.0, 0, -22.0), 24, Math.PI / 2);

  // ==================== SOFT SKYLIGHT AIRBORNE DUST MOTES ====================
  const dustCount = 210;
  const dustPositions = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    dustPositions[i * 3] = (Math.random() - 0.5) * 24;
    dustPositions[i * 3 + 1] = 0.6 + Math.random() * 6.2;
    dustPositions[i * 3 + 2] = -12.5 + Math.random() * 17.5; // confined inside warehouse skylights!
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
  const dustMat = new THREE.PointsMaterial({
    map: createDustSpriteTexture(),
    color: 0x262c34,
    size: 0.035,
    transparent: true,
    opacity: 0.12,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  const dustParticles = new THREE.Points(dustGeo, dustMat);
  mapGroup.add(dustParticles);

  // ==================== REALISTIC STORMY RAIN STREAKS, SPLASHES & LAYERED MIST ====================
  const rainCount = 900;
  const rainRx = new Float32Array(rainCount);
  const rainRy = new Float32Array(rainCount);
  const rainRz = new Float32Array(rainCount);
  const rainSpeed = new Float32Array(rainCount);
  const rainPositions = new Float32Array(rainCount * 6);
  for (let i = 0; i < rainCount; i++) {
    rainRx[i] = (Math.random() - 0.5) * 32;
    rainRy[i] = Math.random() * 15;
    rainRz[i] = (Math.random() - 0.5) * 32;
    rainSpeed[i] = 16.5 + Math.random() * 5.0;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  const rainMat = new THREE.LineBasicMaterial({
    color: 0x4b5868,
    transparent: true,
    opacity: 0.21,
    depthWrite: false,
  });
  rainMatRef = rainMat;
  const rainMesh = new THREE.LineSegments(rainGeo, rainMat);
  rainMesh.frustumCulled = false;
  mapGroup.add(rainMesh);

  // Ground raindrop splash crowns outdoors & under skylights
  const splashCount = 90;
  const splashPositions = new Float32Array(splashCount * 3);
  const splashLife = new Float32Array(splashCount);
  for (let i = 0; i < splashCount; i++) {
    splashPositions[i * 3] = (Math.random() - 0.5) * 28;
    splashPositions[i * 3 + 1] = 0.05;
    splashPositions[i * 3 + 2] = 6 + Math.random() * 16;
    splashLife[i] = Math.random();
  }
  const splashGeo = new THREE.BufferGeometry();
  splashGeo.setAttribute('position', new THREE.BufferAttribute(splashPositions, 3));
  const splashMat = new THREE.PointsMaterial({
    map: createSplashSpriteTexture(),
    color: 0x566475,
    size: 0.22,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });
  splashMatRef = splashMat;
  const splashMesh = new THREE.Points(splashGeo, splashMat);
  splashMesh.frustumCulled = false;
  mapGroup.add(splashMesh);

  // Drifting low-lying ground mist / damp storm haze
  const mistCount = 36;
  const mistPositions = new Float32Array(mistCount * 3);
  const mistSpeed = new Float32Array(mistCount);
  for (let i = 0; i < mistCount; i++) {
    mistPositions[i * 3] = (Math.random() - 0.5) * 42;
    mistPositions[i * 3 + 1] = 0.85 + Math.random() * 1.65;
    mistPositions[i * 3 + 2] = -22 + Math.random() * 43;
    mistSpeed[i] = 0.75 + Math.random() * 0.9;
  }
  const mistGeo = new THREE.BufferGeometry();
  mistGeo.setAttribute('position', new THREE.BufferAttribute(mistPositions, 3));
  const mistMat = new THREE.PointsMaterial({
    map: createMistSpriteTexture(),
    color: 0x101822,
    size: 5.2,
    transparent: true,
    opacity: 0.036,
    depthWrite: false,
  });
  mistMatRef = mistMat;
  const mistMesh = new THREE.Points(mistGeo, mistMat);
  mistMesh.frustumCulled = false;
  mapGroup.add(mistMesh);

  // Subtle overcast skylight mist shafts inside warehouse (Daylight mode)
  const shaftMat = new THREE.MeshBasicMaterial({
    map: createSkylightShaftTexture(),
    color: 0xd4e2f0,
    transparent: true,
    opacity: 0.048,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  for (const sx of [-5.0, 5.0]) {
    const shaft = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 8.0), shaftMat);
    shaft.position.set(sx, 3.85, -4.5);
    shaft.rotation.z = -0.18;
    shaft.rotation.y = Math.PI * 0.12;
    shaft.visible = false;
    shaft.userData.noMerge = true;
    mapGroup.add(shaft);
    skylightBeams.push(shaft);
  }

  // Merge static architectural/cover boxes by material & surface to minimize draw calls
  mergeStaticMeshesInGroup(mapGroup, {
    skip: (o) =>
      Boolean(o.userData.glassId || o.userData.lightId || o.userData.explosiveDrumId || o.userData.noMerge),
    disposeReplaced: true,
  });
  shootableMeshes.length = 0;
  mapGroup.traverse((c) => {
    if ((c as THREE.Mesh).isMesh && c.userData.surface) {
      shootableMeshes.push(c);
    }
  });

  // ==================== ZONES FOR ACOUSTICS & HUD ====================
  zones.push(
    {
      name: 'COURTYARD // INSERTION',
      indoor: false,
      min: new THREE.Vector3(-23, -1, 6.2),
      max: new THREE.Vector3(23, 12, 23),
      ambientLightScale: 1.0,
    },
    {
      name: 'WEST ALLEY // PERIMETER',
      indoor: false,
      min: new THREE.Vector3(-23, -1, -27),
      max: new THREE.Vector3(-16.1, 12, 6.2),
      ambientLightScale: 0.9,
    },
    {
      name: 'EAST ALLEY // PERIMETER',
      indoor: false,
      min: new THREE.Vector3(16.1, -1, -27),
      max: new THREE.Vector3(23, 12, 6.2),
      ambientLightScale: 0.9,
    },
    {
      name: 'MAIN WAREHOUSE // LOADING BAY',
      indoor: true,
      min: new THREE.Vector3(-16.1, -1, -14),
      max: new THREE.Vector3(16.1, 8, 6.2),
      ambientLightScale: 0.72,
    },
    {
      name: 'NORTH SECURITY // CORRIDOR',
      indoor: true,
      min: new THREE.Vector3(-16.1, -1, -26.2),
      max: new THREE.Vector3(16.1, 5, -14),
      ambientLightScale: 0.52,
    }
  );

  // ==================== NAVIGATION WAYPOINT GRAPH ====================
  const rawWps: Array<{ id: number; x: number; y: number; z: number; neighbors: number[]; cover?: boolean; indoor?: boolean }> = [
    // Courtyard (0-4)
    { id: 0, x: -7.5, y: 0, z: 10.5, neighbors: [1, 5], cover: true },
    { id: 1, x: -0.5, y: 0, z: 9.2, neighbors: [0, 2, 6], cover: true },
    { id: 2, x: 6.5, y: 0, z: 9.5, neighbors: [1, 3, 7], cover: true },
    { id: 3, x: -12.0, y: 0, z: 8.5, neighbors: [0, 23] },
    { id: 4, x: 12.0, y: 0, z: 8.5, neighbors: [2, 25] },

    // Warehouse South Bay Entry (5-7)
    { id: 5, x: -7.5, y: 0, z: 4.0, neighbors: [0, 6, 8], indoor: true },
    { id: 6, x: -0.5, y: 0, z: 4.0, neighbors: [1, 5, 7, 9], indoor: true },
    { id: 7, x: 6.5, y: 0, z: 4.0, neighbors: [2, 6, 10], indoor: true },

    // Warehouse Floor (8-14)
    { id: 8, x: -7.5, y: 0, z: -2.0, neighbors: [5, 9, 11, 23], cover: true, indoor: true },
    { id: 9, x: 0.0, y: 0, z: -1.0, neighbors: [6, 8, 10, 12], cover: true, indoor: true },
    { id: 10, x: 7.5, y: 0, z: -2.0, neighbors: [7, 9, 13, 14, 25], cover: true, indoor: true },
    { id: 11, x: -10.5, y: 0, z: -11.5, neighbors: [8, 12, 15], cover: true, indoor: true },
    { id: 12, x: 0.0, y: 0, z: -9.5, neighbors: [9, 11, 13, 16], cover: true, indoor: true },
    { id: 13, x: 10.2, y: 0, z: -11.5, neighbors: [10, 12, 17], cover: true, indoor: true },

    // East Ramp -> Upper Catwalk (14, 26, 27)
    { id: 14, x: 14.1, y: 0.1, z: -1.2, neighbors: [10, 26], indoor: true },
    { id: 26, x: 14.1, y: 3.31, z: -11.8, neighbors: [14, 27], cover: true, indoor: true },
    { id: 27, x: -2.0, y: 3.31, z: -12.0, neighbors: [26], cover: true, indoor: true },

    // North Corridor Z = -17 (15-17)
    { id: 15, x: -10.5, y: 0, z: -17.0, neighbors: [11, 16, 18], cover: true, indoor: true },
    { id: 16, x: 0.0, y: 0, z: -17.0, neighbors: [12, 15, 17, 19], cover: true, indoor: true },
    { id: 17, x: 10.5, y: 0, z: -17.0, neighbors: [13, 16, 21], cover: true, indoor: true },

    // North Security Rooms Z = -23 (18-21)
    { id: 18, x: -12.2, y: 0, z: -23.0, neighbors: [15, 19], cover: true, indoor: true },
    { id: 19, x: -0.5, y: 0, z: -23.0, neighbors: [16, 18, 20], cover: true, indoor: true },
    { id: 20, x: 6.5, y: 0, z: -23.0, neighbors: [19, 21], cover: true, indoor: true },
    { id: 21, x: 12.2, y: 0, z: -23.0, neighbors: [17, 20], cover: true, indoor: true },

    // Side Alleys (22-25)
    { id: 22, x: -19.0, y: 0, z: -17.0, neighbors: [23] },
    { id: 23, x: -18.5, y: 0, z: -2.2, neighbors: [22, 8, 3] },
    { id: 24, x: 19.0, y: 0, z: -17.0, neighbors: [25] },
    { id: 25, x: 18.5, y: 0, z: -2.2, neighbors: [24, 10, 4] },
  ];

  const waypoints: NavWaypoint[] = rawWps.map((w) => ({
    id: w.id,
    pos: new THREE.Vector3(w.x, w.y, w.z),
    neighbors: w.neighbors,
    isCover: w.cover,
    indoor: w.indoor,
  }));

  const defaultFocus = new THREE.Vector3(0, 1.5, 10);
  const update = (time: number, dt: number, focusPos = defaultFocus) => {
    const skyMat = skyDome.material as THREE.ShaderMaterial;
    if (skyMat.uniforms?.uTime) skyMat.uniforms.uTime.value = time;

    // Decay storm lightning flash cleanly
    if (lightningLevel > 0.001) {
      lightningLevel = Math.max(0, lightningLevel - dt * 4.8);
      if (skyMat.uniforms?.uLightning) skyMat.uniforms.uLightning.value = lightningLevel;
      lightningLight.intensity = lightningLevel * (currentTod === 'day' ? 1.8 : 2.6);
      lightningLight.visible = lightningLevel > 0.02;
    } else {
      if (skyMat.uniforms?.uLightning) skyMat.uniforms.uLightning.value = 0;
      lightningLight.visible = false;
    }

    // Update 3D angled falling rain streaks wrapped seamlessly around camera (never falls through solid roof)
    const rainAttr = rainGeo.getAttribute('position') as THREE.BufferAttribute;
    const fx = focusPos.x;
    const fz = focusPos.z;
    const windShiftX = time * -1.45;
    const windShiftZ = time * 0.95;
    for (let i = 0; i < rainCount; i++) {
      let y = rainRy[i] - rainSpeed[i] * dt;
      if (y < 0.05) y += 15.0;
      rainRy[i] = y;

      let dx = ((rainRx[i] + windShiftX - fx) % 32 + 32) % 32;
      if (dx > 16) dx -= 32;
      const wx = fx + dx;

      let dz = ((rainRz[i] + windShiftZ - fz) % 32 + 32) % 32;
      if (dz > 16) dz -= 32;
      const wz = fz + dz;

      const vi = i * 2;
      if (isPositionExposedToRain(wx, wz)) {
        rainAttr.setXYZ(vi, wx, y, wz);
        rainAttr.setXYZ(vi + 1, wx + 0.075, y + 0.72, wz - 0.048);
      } else {
        rainAttr.setXYZ(vi, 0, -50, 0);
        rainAttr.setXYZ(vi + 1, 0, -50, 0);
      }
    }
    rainAttr.needsUpdate = true;

    // Pop ground splash ripples in exposed rainy areas near camera
    const splashAttr = splashGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < splashCount; i++) {
      splashLife[i] += dt * (2.6 + (i % 5) * 0.45);
      if (splashLife[i] >= 1.0) {
        splashLife[i] -= 1.0;
        const sx = fx + (Math.random() - 0.5) * 26;
        const sz = fz + (Math.random() - 0.5) * 26;
        splashAttr.setXYZ(i, sx, isPositionExposedToRain(sx, sz) ? 0.05 : -40, sz);
      }
    }
    splashAttr.needsUpdate = true;

    // Drift low-lying storm mist banks through compound yard and warehouse doorways
    const mistAttr = mistGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < mistCount; i++) {
      let mx = mistAttr.getX(i) + mistSpeed[i] * dt;
      if (mx > 21.5) mx = -21.5;
      mistAttr.setX(i, mx);
    }
    mistAttr.needsUpdate = true;

    // Slowly drift dust motes inside dark warehouse
    const posAttr = dustGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < dustCount; i++) {
      let y = posAttr.getY(i) + Math.sin(time * 0.6 + i) * 0.08 * dt;
      let x = posAttr.getX(i) + Math.cos(time * 0.4 + i * 0.7) * 0.12 * dt;
      if (y > 7) y = 0.6;
      posAttr.setXY(i, x, y);
    }
    posAttr.needsUpdate = true;
  };

  return {
    colliders,
    ramps,
    zones,
    waypoints,
    spawnPoints,
    shootableLights,
    breakableGlasses,
    explosiveDrums,
    fireEmitters,
    shootableMeshes,
    dustParticles,
    beaconLight,
    beaconMesh,
    playerStart: { x: 0, z: 18.5, yaw: 0 },
    dispose: () => {
      scene.remove(mapGroup);
      scene.remove(skyDome);
    },
    isExposedToRain: isPositionExposedToRain,
    triggerLightningFlash,
    setTimeOfDay,
    update,
  };
}
