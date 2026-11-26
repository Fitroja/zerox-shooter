import * as THREE from 'three';
import {
  AABBCollider,
  NavWaypoint,
  ShootableLight,
  SpawnEntryPoint,
  SurfaceType,
  TimeOfDay,
  ZoneVolume,
} from '../types';
import { AsylumMaterialSet } from '../graphics/AsylumMaterials';
import { mergeStaticMeshesInGroup } from '../graphics/GeometryMerge';
import { Assets } from '../models/AssetLoader';
import { BreakableGlass, MapData } from './MapBuilder';

function scaleBoxUVs(geo: THREE.BoxGeometry, w: number, h: number, d: number, tile = 2.8): void {
  const uv = geo.attributes.uv;
  const norm = geo.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const u = uv.getX(i);
    const v = uv.getY(i);
    if (nx > 0.5) {
      uv.setXY(i, u * (d / tile), v * (h / tile));
    } else if (ny > 0.5) {
      uv.setXY(i, u * (w / tile), v * (d / tile));
    } else {
      uv.setXY(i, u * (w / tile), v * (h / tile));
    }
  }
  uv.needsUpdate = true;
}

function createDustSpriteTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
  g.addColorStop(0, 'rgba(220, 232, 238, 0.9)');
  g.addColorStop(0.5, 'rgba(180, 200, 210, 0.35)');
  g.addColorStop(1, 'rgba(180, 200, 210, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildCorridorMap(scene: THREE.Scene, asylum: AsylumMaterialSet): MapData {
  const mapGroup = new THREE.Group();
  scene.add(mapGroup);

  const colliders: AABBCollider[] = [];
  const zones: ZoneVolume[] = [];
  const shootableLights: ShootableLight[] = [];
  const breakableGlasses: BreakableGlass[] = [];
  const spawnPoints: SpawnEntryPoint[] = [];
  const shootableMeshes: THREE.Object3D[] = [];

  const CORR_H = 3.55;
  const DADO_H = 1.46;
  const TRIM_H = 0.07;

  // Cold moody industrial fog (crisp readability along 44m corridor while staying grim)
  const fog = new THREE.FogExp2(0x11171a, 0.019);
  scene.fog = fog;
  scene.background = new THREE.Color(0x0d1215);

  // Subtle ambient bounce + cold slate-blue shadow fill from frosted far windows & boarded slits
  const hemiLight = new THREE.HemisphereLight(0xa6bcc7, 0x454e45, 1.15);
  mapGroup.add(hemiLight);

  const addSolidBox = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    surface: SurfaceType = 'concrete',
    blocksSight = true,
    uvTile = 2.8,
    collide = true,
    castShadow = true
  ): THREE.Mesh => {
    const geo = new THREE.BoxGeometry(w, h, d);
    scaleBoxUVs(geo, w, h, d, uvTile);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.userData.surface = surface;
    mapGroup.add(mesh);
    shootableMeshes.push(mesh);
    if (collide) {
      colliders.push({
        min: new THREE.Vector3(x - w / 2, y - h / 2, z - d / 2),
        max: new THREE.Vector3(x + w / 2, y + h / 2, z + d / 2),
        surface,
        blocksSight,
      });
    }
    return mesh;
  };

  // Two-tone institutional hospital wall helper (green peeling dado lower + cracked white plaster upper)
  const addTwoToneWall = (
    x: number,
    z: number,
    w: number,
    d: number,
    hBottom = 0,
    hTop = CORR_H,
    blocksSight = true,
    exposeBrickUpper = false,
    castShadow = true
  ) => {
    const lowerTop = Math.min(hTop, DADO_H);
    if (hBottom < lowerTop) {
      const lh = lowerTop - hBottom;
      addSolidBox(x, hBottom + lh / 2, z, w, lh, d, asylum.lowerGreenWall, 'concrete', false, 2.4, false, castShadow);
    }
    if (hBottom < DADO_H + TRIM_H && hTop > DADO_H) {
      addSolidBox(
        x,
        DADO_H + TRIM_H * 0.5,
        z,
        w + 0.015,
        TRIM_H,
        d + 0.015,
        asylum.dadoTrim,
        'concrete',
        false,
        2.0,
        false,
        false
      );
    }
    const upperStart = Math.max(hBottom, DADO_H + TRIM_H);
    if (upperStart < hTop) {
      const uh = hTop - upperStart;
      addSolidBox(
        x,
        upperStart + uh / 2,
        z,
        w,
        uh,
        d,
        exposeBrickUpper ? asylum.brickPatch : asylum.upperPlasterWall,
        'concrete',
        false,
        2.4,
        false,
        castShadow
      );
    }
    // Single clean physics + sight/bullet collider covering full height
    colliders.push({
      min: new THREE.Vector3(x - w / 2, hBottom, z - d / 2),
      max: new THREE.Vector3(x + w / 2, hTop, z + d / 2),
      surface: 'concrete',
      blocksSight,
    });
  };

  // ==================== FLOOR & CEILING SLABS ====================
  // Main damp puddled corridor floor (X = -2.35..+2.35, Z = -26.2..+21.8)
  const corrFloorGeo = new THREE.BoxGeometry(4.7, 0.2, 48.0);
  const corrFloor = new THREE.Mesh(corrFloorGeo, asylum.wetConcreteFloor);
  corrFloor.position.set(0, -0.1, -2.2);
  corrFloor.receiveShadow = true;
  corrFloor.userData.surface = 'concrete';
  mapGroup.add(corrFloor);
  shootableMeshes.push(corrFloor);

  // Side Wing Concrete Floors (Left Ward X = -7.8..-2.25, Right Offices X = +2.25..+7.8)
  for (const sx of [-5.0, 5.0]) {
    const sf = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.2, 48.0), asylum.dryConcreteFloor);
    sf.position.set(sx, -0.1, -2.2);
    sf.receiveShadow = true;
    sf.userData.surface = 'concrete';
    mapGroup.add(sf);
    shootableMeshes.push(sf);
  }
  // Full ground collider
  colliders.push({
    min: new THREE.Vector3(-8.2, -0.5, -26.5),
    max: new THREE.Vector3(8.2, 0.0, 22.0),
    surface: 'concrete',
    blocksSight: true,
  });

  // Main ceiling slab & wing ceilings (overhead ceiling never needs to cast shadow onto floor)
  addSolidBox(0, CORR_H + 0.12, -2.2, 16.4, 0.24, 48.4, asylum.ceilingConcrete, 'concrete', true, 4.0, true, false);

  // ==================== EXTERIOR PERIMETER BULKHEADS ====================
  // South Entrance behind spawn (Z = +21.6)
  addTwoToneWall(0, 21.6, 16.0, 0.35, 0, CORR_H, true, false, false);
  // Left & Right Outer Walls with high boarded skylight slits
  addTwoToneWall(-7.6, -2.2, 0.32, 48.0, 0, CORR_H, true, false, false);
  addTwoToneWall(7.6, -2.2, 0.32, 48.0, 0, CORR_H, true, false, false);

  // North End Bulkhead (Z = -26.0) with iconic cold square frosted window dead ahead down corridor!
  addTwoToneWall(-4.2, -26.0, 6.8, 0.32, 0, CORR_H, true, false, false);
  addTwoToneWall(4.2, -26.0, 6.8, 0.32, 0, CORR_H, true, false, false);
  // Center end corridor wall surrounding the 1.2m x 1.2m frosted square transom at Y = 1.55..2.75
  addTwoToneWall(0, -26.0, 1.8, 0.32, 0, 1.55, true, false, false);
  addTwoToneWall(0, -26.0, 1.8, 0.32, 2.75, CORR_H, true, false, false);
  addTwoToneWall(-0.75, -26.0, 0.3, 0.32, 1.55, 2.75, true, false, false);
  addTwoToneWall(0.75, -26.0, 0.3, 0.32, 1.55, 2.75, true, false, false);

  // Far end pale square frosted window frame + crossbars + eerie overcast bounce
  addSolidBox(0, 2.15, -25.92, 1.2, 1.2, 0.04, asylum.frostedEndGlass, 'glass', true, 1.0, false);
  addSolidBox(0, 2.15, -25.88, 1.24, 0.045, 0.05, asylum.rustMetal, 'metal', false, 1.0, false);
  addSolidBox(0, 2.15, -25.88, 0.045, 1.24, 0.05, asylum.rustMetal, 'metal', false, 1.0, false);

  const farWindowBounce = new THREE.SpotLight(0xadc7d6, 5.2, 22, 0.62, 0.88, 1.35);
  farWindowBounce.position.set(0, 2.25, -25.4);
  const farTarget = new THREE.Object3D();
  farTarget.position.set(0, 0.15, -13.0);
  mapGroup.add(farWindowBounce);
  mapGroup.add(farTarget);
  farWindowBounce.target = farTarget;

  // ==================== LEFT CORRIDOR PARTITION (X = -2.1): PILLARS, METAL MULLION BAYS & DOORWAYS ====================
  const addLeftPillar = (z: number, exposeBrick = true) => {
    addTwoToneWall(-2.12, z, 0.56, 0.88, 0, CORR_H, true);
    if (exposeBrick) {
      // Exposed crumbling red brick face & concrete beam spall where plaster peeled away
      addSolidBox(-1.825, 2.15, z, 0.05, 0.92, 0.66, asylum.brickPatch, 'concrete', false, 1.3, false);
    }
    // Lower damaged concrete curb scuff plinth
    addSolidBox(-1.84, 0.07, z, 0.16, 0.14, 0.92, asylum.plasterDebris, 'concrete', false, 1.0, true);
  };

  const addLeftMullionBay = (zStart: number, zEnd: number) => {
    const zMid = (zStart + zEnd) * 0.5;
    const len = Math.abs(zEnd - zStart);
    // Low knee-curb + top transom wall
    addTwoToneWall(-2.12, zMid, 0.24, len, 0, 0.82, false);
    addTwoToneWall(-2.12, zMid, 0.24, len, 2.52, CORR_H, true);
    // Invisible waist-to-head collider keeping players on corridor side while bullets/sightlines pass through open iron bars
    colliders.push({
      min: new THREE.Vector3(-2.24, 0.82, Math.min(zStart, zEnd)),
      max: new THREE.Vector3(-2.0, 2.52, Math.max(zStart, zEnd)),
      surface: 'metal',
      blocksSight: false,
    });

    // Rusted iron perimeter sill, mid-rail, top transom & vertical mullions
    for (const barY of [0.85, 1.56, 2.48]) {
      addSolidBox(-2.1, barY, zMid, 0.07, 0.055, len, asylum.rustMetal, 'metal', false, 1.5, false);
    }
    const barCount = Math.max(2, Math.round(len / 1.15));
    for (let i = 1; i < barCount; i++) {
      const bz = Math.min(zStart, zEnd) + (len * i) / barCount;
      addSolidBox(-2.1, 1.66, bz, 0.05, 1.64, 0.05, asylum.rustMetal, 'metal', false, 1.0, false);
    }
  };

  const addWalkableDoorway = (x: number, zStart: number, zEnd: number, doorZ1: number, doorZ2: number, frameWood = true) => {
    const minZ = Math.min(zStart, zEnd);
    const maxZ = Math.max(zStart, zEnd);
    const dMin = Math.min(doorZ1, doorZ2);
    const dMax = Math.max(doorZ1, doorZ2);
    if (dMin > minZ + 0.05) {
      addTwoToneWall(x, (minZ + dMin) * 0.5, 0.26, dMin - minZ, 0, CORR_H, true);
    }
    if (maxZ > dMax + 0.05) {
      addTwoToneWall(x, (dMax + maxZ) * 0.5, 0.26, maxZ - dMax, 0, CORR_H, true);
    }
    // Doorway lintel above Y = 2.42m
    addTwoToneWall(x, (dMin + dMax) * 0.5, 0.26, dMax - dMin, 2.42, CORR_H, true);
    if (frameWood) {
      addSolidBox(x, 1.21, dMin + 0.04, 0.30, 2.42, 0.07, asylum.weatheredWood, 'wood', false, 1.0, false);
      addSolidBox(x, 1.21, dMax - 0.04, 0.30, 2.42, 0.07, asylum.weatheredWood, 'wood', false, 1.0, false);
      addSolidBox(x, 2.38, (dMin + dMax) * 0.5, 0.30, 0.08, dMax - dMin, asylum.weatheredWood, 'wood', false, 1.0, false);
    }
  };

  // Left Wall Sequence (Z = +21.6 down to -25.8)
  addTwoToneWall(-2.12, 18.85, 0.28, 5.5, 0, CORR_H, true); // Z = +21.6 .. +16.1
  addLeftPillar(15.65, true); // Foreground Hero Brick/Peeling Green Pillar
  addLeftMullionBay(15.2, 10.6); // Bay 1: Hero Left Mullion Ward Partition in starting frame!
  addLeftPillar(10.15, true);
  addWalkableDoorway(-2.12, 9.7, 5.9, 8.7, 6.9, true); // Open Ward Doorway #1
  addTwoToneWall(-2.12, 3.8, 0.28, 4.2, 0, CORR_H, true, false); // Z = +5.9 .. +1.7
  addLeftPillar(1.25, true);
  addLeftMullionBay(0.8, -3.6); // Bay 2: Mid Mullion Ward Partition
  addLeftPillar(-4.05, false);
  addWalkableDoorway(-2.12, -4.5, -8.3, -5.4, -7.2, true); // Open Ward Doorway #2
  addLeftPillar(-8.75, true);
  addLeftMullionBay(-9.2, -13.6); // Bay 3: Far-Mid Mullion Ward Partition
  addLeftPillar(-14.05, true);
  addWalkableDoorway(-2.12, -14.5, -18.5, -15.4, -17.2, false); // Open Ward Doorway #3
  addTwoToneWall(-2.12, -20.5, 0.28, 4.0, 0, CORR_H, true); // Z = -18.5 .. -22.5
  // Z = -22.5 .. -25.85 left OPEN as North Cross Corridor linking Left/Center/Right!

  // ==================== RIGHT CORRIDOR PARTITION (X = +2.1): PEELING TWO-TONE WALL & WOOD WINDOWS ====================
  let glassCounter = 1;
  const addRightWoodWindowBay = (zStart: number, zEnd: number, omitMiddlePane = false) => {
    const minZ = Math.min(zStart, zEnd);
    const maxZ = Math.max(zStart, zEnd);
    const zMid = (minZ + maxZ) * 0.5;
    const len = maxZ - minZ;

    const sillY = 1.04;
    const headY = 2.38;
    // Lower green dado sill wall + upper plaster header
    addTwoToneWall(2.12, zMid, 0.28, len, 0, sillY, true);
    addTwoToneWall(2.12, zMid, 0.28, len, headY, CORR_H, true);

    // Outer heavy weathered peeling brown wood frame jutting proudly from wall face (X = +1.93..+2.28)
    addSolidBox(2.1, sillY + 0.045, zMid, 0.34, 0.09, len + 0.06, asylum.weatheredWood, 'wood', false, 1.5, true);
    addSolidBox(2.1, headY - 0.045, zMid, 0.34, 0.09, len + 0.06, asylum.weatheredWood, 'wood', false, 1.5, false);
    addSolidBox(2.1, (sillY + headY) * 0.5, minZ + 0.055, 0.34, headY - sillY, 0.11, asylum.weatheredWood, 'wood', false, 1.2, false);
    addSolidBox(2.1, (sillY + headY) * 0.5, maxZ - 0.055, 0.34, headY - sillY, 0.11, asylum.weatheredWood, 'wood', false, 1.2, false);

    // 3x2 Interior horizontal & vertical wooden window muntins + breakable dirty glass panes
    const innerZ0 = minZ + 0.11;
    const innerZ1 = maxZ - 0.11;
    const innerLen = innerZ1 - innerZ0;
    const winMidY = (sillY + headY) * 0.5 + 0.05;
    addSolidBox(2.12, winMidY, zMid, 0.09, 0.045, innerLen, asylum.weatheredWood, 'wood', false, 1.2, false);

    const cols = 3;
    for (let c = 1; c < cols; c++) {
      const mz = innerZ0 + (innerLen * c) / cols;
      addSolidBox(2.12, (sillY + headY) * 0.5, mz, 0.09, headY - sillY - 0.14, 0.045, asylum.weatheredWood, 'wood', false, 1.2, false);
    }

    // Solid waist-to-head blocker on window opening unless glass broken? No: player cannot vault windows cleanly, so add collider up to headY with blocksSight = false
    colliders.push({
      min: new THREE.Vector3(1.98, sillY, minZ),
      max: new THREE.Vector3(2.26, headY, maxZ),
      surface: 'wood',
      blocksSight: false,
    });

    // Breakable dirty glass panes
    const rows: Array<[number, number]> = [
      [sillY + 0.09, winMidY - 0.02],
      [winMidY + 0.02, headY - 0.09],
    ];
    for (let c = 0; c < cols; c++) {
      const pZ0 = innerZ0 + (innerLen * c) / cols + 0.025;
      const pZ1 = innerZ0 + (innerLen * (c + 1)) / cols - 0.025;
      for (let r = 0; r < rows.length; r++) {
        if (omitMiddlePane && c === 1 && r === 0) continue; // Missing shattered bottom-center pane!
        const [py0, py1] = rows[r];
        const gid = `corr_glass_${glassCounter++}`;
        const gMesh = new THREE.Mesh(
          new THREE.BoxGeometry(0.02, py1 - py0, pZ1 - pZ0),
          asylum.dirtyGlass
        );
        gMesh.position.set(2.12, (py0 + py1) * 0.5, (pZ0 + pZ1) * 0.5);
        gMesh.userData.glassId = gid;
        gMesh.userData.surface = 'glass';
        mapGroup.add(gMesh);
        shootableMeshes.push(gMesh);

        const gCollider: AABBCollider = {
          min: new THREE.Vector3(2.08, py0, pZ0),
          max: new THREE.Vector3(2.16, py1, pZ1),
          surface: 'glass',
          blocksSight: false,
        };
        breakableGlasses.push({ id: gid, mesh: gMesh, collider: gCollider, broken: false });
      }
    }
  };

  // Right Wall Sequence (Z = +21.6 down to -25.8)
  addTwoToneWall(2.12, 19.0, 0.28, 5.2, 0, CORR_H, true); // Z = +21.6 .. +16.4
  addRightWoodWindowBay(16.4, 11.4, true); // Hero Right Foreground Peeling Wood Observation Window!
  addTwoToneWall(2.12, 10.2, 0.34, 2.4, 0, CORR_H, true); // Z = +11.4 .. +9.0
  addWalkableDoorway(2.12, 9.0, 5.8, 8.3, 6.5, true); // Open Quarantine Office Door #1
  addTwoToneWall(2.12, 4.0, 0.28, 3.6, 0, CORR_H, true, true); // Exposed brick header accent
  addRightWoodWindowBay(2.2, -2.0, false); // Window #2
  addWalkableDoorway(2.12, -2.0, -5.2, -2.7, -4.5, true); // Open Quarantine Office Door #2
  addTwoToneWall(2.12, -7.2, 0.34, 4.0, 0, CORR_H, true);
  addRightWoodWindowBay(-9.2, -13.6, true); // Window #3
  addWalkableDoorway(2.12, -13.6, -17.0, -14.4, -16.2, true); // Open Quarantine Office Door #3
  addTwoToneWall(2.12, -19.75, 0.28, 5.5, 0, CORR_H, true); // Z = -17.0 .. -22.5
  // Z = -22.5 .. -25.85 left OPEN as North Cross Corridor!

  // Internal cross-dividers inside Left Ward & Right Quarantine Offices (with open interior doorways)
  const addXDividerWithDoor = (zPos: number, xStart: number, xEnd: number, doorX0: number, doorX1: number) => {
    const xMin = Math.min(xStart, xEnd);
    const xMax = Math.max(xStart, xEnd);
    const dMin = Math.min(doorX0, doorX1);
    const dMax = Math.max(doorX0, doorX1);
    if (dMin > xMin + 0.05) addTwoToneWall((xMin + dMin) * 0.5, zPos, dMin - xMin, 0.24, 0, CORR_H, true);
    if (xMax > dMax + 0.05) addTwoToneWall((dMax + xMax) * 0.5, zPos, xMax - dMax, 0.24, 0, CORR_H, true);
    addTwoToneWall((dMin + dMax) * 0.5, zPos, dMax - dMin, 0.24, 2.42, CORR_H, true);
  };
  addXDividerWithDoor(4.6, -7.4, -2.2, -5.8, -4.0);
  addXDividerWithDoor(-9.0, -7.4, -2.2, -5.6, -3.8);
  addXDividerWithDoor(4.2, 2.2, 7.4, 4.0, 5.8);
  addXDividerWithDoor(-8.8, 2.2, 7.4, 4.2, 6.0);

  // ==================== OVERHEAD CEILING CONCRETE RIBS & DENSE INDUSTRIAL PIPE NETWORK ====================
  for (let z = 18.0; z >= -24.0; z -= 4.2) {
    addSolidBox(0, CORR_H - 0.14, z, 4.35, 0.28, 0.34, asylum.ceilingConcrete, 'concrete', false, 2.0, false, false);
  }

  // Continuous ceiling rusted iron pipes running down the full corridor length (-Z) + hanging brackets
  const pipeSpecs: Array<{ x: number; y: number; r: number }> = [
    { x: -1.15, y: 3.16, r: 0.048 },
    { x: -0.78, y: 3.24, r: 0.036 },
    { x: -0.45, y: 3.14, r: 0.058 },
    { x: -0.14, y: 3.28, r: 0.028 },
    { x: 0.35, y: 3.20, r: 0.044 },
    { x: 0.68, y: 3.15, r: 0.052 },
    { x: 1.05, y: 3.25, r: 0.032 },
  ];
  for (const ps of pipeSpecs) {
    const pMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(ps.r, ps.r, 46.5, 8),
      asylum.rustMetal
    );
    pMesh.rotation.x = Math.PI / 2;
    pMesh.position.set(ps.x, ps.y, -2.0);
    pMesh.castShadow = false;
    pMesh.receiveShadow = true;
    pMesh.userData.surface = 'metal';
    mapGroup.add(pMesh);
    shootableMeshes.push(pMesh);
  }

  // Cross-corridor ceiling conduit branches + Poly Haven modular industrial pipes clusters
  for (let z = 16.0; z >= -22.0; z -= 6.4) {
    const crossPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 4.2, 8), asylum.rustMetal);
    crossPipe.rotation.z = Math.PI / 2;
    crossPipe.position.set(0, 3.06, z);
    crossPipe.receiveShadow = true;
    crossPipe.userData.surface = 'metal';
    mapGroup.add(crossPipe);

    // Mount vertical wall pipe drops down pillars
    const dropPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 3.25, 8), asylum.rustMetal);
    dropPipe.position.set(-1.92, 1.62, z - 0.35);
    dropPipe.receiveShadow = true;
    dropPipe.userData.surface = 'metal';
    mapGroup.add(dropPipe);
  }

  // ==================== PLACE REAL POLY HAVEN CC0 GLTF PROPS ====================
  const placeProp = (
    id:
      | 'modular_industrial_pipes_01'
      | 'mounted_fluorescent_lights'
      | 'caged_hanging_light'
      | 'old_bed_frame'
      | 'wheelchair_01'
      | 'medical_box'
      | 'power_box_01',
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
    scale = 1,
    addCollider?: { w: number; h: number; d: number; surface: SurfaceType; blocksSight?: boolean }
  ): THREE.Object3D | null => {
    const obj = Assets.cloneAsylumProp(id);
    if (!obj) return null;
    obj.position.set(x, y, z);
    obj.rotation.set(rx, ry, rz);
    if (scale !== 1) obj.scale.setScalar(scale);
    mapGroup.add(obj);
    obj.traverse((c) => {
      if ((c as THREE.Mesh).isMesh) {
        c.castShadow = false;
        c.receiveShadow = true;
        c.userData.surface = addCollider?.surface ?? 'metal';
        shootableMeshes.push(c);
      }
    });
    if (addCollider) {
      colliders.push({
        min: new THREE.Vector3(x - addCollider.w / 2, y, z - addCollider.d / 2),
        max: new THREE.Vector3(x + addCollider.w / 2, y + addCollider.h, z + addCollider.d / 2),
        surface: addCollider.surface,
        blocksSight: addCollider.blocksSight ?? false,
      });
    }
    return obj;
  };

  let disposed = false;
  let propsMounted = false;

  const mountAsylumProps = () => {
    if (disposed || propsMounted) return;
    // Overhead Poly Haven pipe manifolds tucked cleanly along the upper concrete ceiling
    const firstPipe = placeProp('modular_industrial_pipes_01', -0.25, 3.28, 14.5, Math.PI / 2, 0, Math.PI / 2, 1.25);
    if (!firstPipe) return;
    propsMounted = true;

    for (const pz of [6.5, -1.5, -9.5, -17.5]) {
      placeProp('modular_industrial_pipes_01', -0.25, 3.28, pz, Math.PI / 2, 0, Math.PI / 2, 1.25);
    }

    // Dead / unlit fluorescent tube housings + caged industrial lights along ceiling
    for (const fz of [14.8, 7.2, -0.8, -8.8, -16.8, -23.5]) {
      placeProp('mounted_fluorescent_lights', 0.0, CORR_H - 0.02, fz, 0, Math.PI / 2, 0, 1.15);
    }
    placeProp('caged_hanging_light', -4.8, CORR_H, 12.8, 0, Math.PI / 2, 0, 1.0);
    placeProp('caged_hanging_light', 4.6, CORR_H, 13.8, 0, Math.PI / 2, 0, 1.0);

    // Left Ward Wing Hospital Beds, Wheelchairs & Medical Crates (clearly silhouetted behind metal mullions!)
    placeProp('old_bed_frame', -4.2, 0, 13.2, 0, Math.PI * 0.48, 0, 1.05, { w: 2.0, h: 1.0, d: 0.95, surface: 'metal' });
    placeProp('old_bed_frame', -5.6, 0, 10.9, 0, Math.PI * 0.54, 0, 1.05, { w: 2.0, h: 1.0, d: 0.95, surface: 'metal' });
    placeProp('wheelchair_01', -3.6, 0, 11.6, 0, 0.85, 0, 1.0, { w: 0.85, h: 1.05, d: 0.85, surface: 'metal' });
    placeProp('old_bed_frame', -4.6, 0, -1.4, 0, Math.PI * 0.52, 0, 1.05, { w: 2.0, h: 1.0, d: 0.95, surface: 'metal' });
    placeProp('wheelchair_01', -3.4, 0, -10.8, 0, -0.7, 0, 1.0, { w: 0.85, h: 1.05, d: 0.85, surface: 'metal' });
    placeProp('old_bed_frame', -5.4, 0, -11.4, 0, Math.PI * 0.45, 0, 1.05, { w: 2.0, h: 1.0, d: 0.95, surface: 'metal' });
    placeProp('medical_box', -3.1, 0, 13.9, 0, 0.35, 0, 1.15);
    placeProp('medical_box', 3.6, 0, 13.5, 0, -0.45, 0, 1.15);
    placeProp('power_box_01', 1.93, 1.52, 10.1, 0, -Math.PI / 2, 0, 1.15);
    placeProp('power_box_01', -1.93, 1.55, -19.8, 0, Math.PI / 2, 0, 1.15);
  };

  mountAsylumProps();
  if (!propsMounted) {
    Assets.preloadAsylumProps().then(() => {
      mountAsylumProps();
    });
  }

  // Single dim broken emergency corridor light (mid-deep Z = -16.8, shootable!)
  const beaconPos = new THREE.Vector3(0, CORR_H - 0.14, -16.8);
  const beaconLight = new THREE.PointLight(0xbfd8e6, 2.2, 11.5, 1.6);
  beaconLight.position.copy(beaconPos);
  mapGroup.add(beaconLight);

  const beaconMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.95, 0.04, 0.08),
    new THREE.MeshBasicMaterial({ color: 0xcbe3ee })
  );
  beaconMesh.position.set(0, CORR_H - 0.06, -16.8);
  beaconMesh.userData.lightId = 'corr_light_1';
  beaconMesh.userData.surface = 'glass';
  mapGroup.add(beaconMesh);
  shootableMeshes.push(beaconMesh);
  shootableLights.push({
    id: 'corr_light_1',
    light: beaconLight,
    emissiveMesh: beaconMesh,
    hitMesh: beaconMesh,
    baseIntensity: 2.2,
    alive: true,
    flickerSpeed: 14,
    flickerPhase: 0.4,
    brokenTimer: 0,
  });

  // Pooled moonlight / overcast rim slits entering outer windows of Side Wings (4 pooled PointLights cover 6 windows cleanly)
  const slitTargets = [
    { x: -6.6, y: 2.35, z: 13.2, color: 0x9ab4c6, intensity: 3.2, dist: 11.0 },
    { x: 6.6, y: 2.35, z: 13.2, color: 0x9eb8c8, intensity: 3.4, dist: 11.5 },
    { x: -6.6, y: 2.35, z: -1.2, color: 0x9ab4c6, intensity: 3.2, dist: 11.0 },
    { x: 6.6, y: 2.35, z: -1.2, color: 0x9eb8c8, intensity: 3.4, dist: 11.5 },
    { x: -6.6, y: 2.35, z: -11.4, color: 0x9ab4c6, intensity: 3.2, dist: 11.0 },
    { x: 6.6, y: 2.35, z: -11.4, color: 0x9eb8c8, intensity: 3.4, dist: 11.5 },
  ];
  const slitPool: THREE.PointLight[] = [];
  for (let i = 0; i < 4; i++) {
    const pl = new THREE.PointLight(slitTargets[i].color, slitTargets[i].intensity, slitTargets[i].dist, 1.45);
    pl.position.set(slitTargets[i].x, slitTargets[i].y, slitTargets[i].z);
    mapGroup.add(pl);
    slitPool.push(pl);
  }
  let lastSlitFocusZ = 17.2;

  // Subtle cool corridor indirect sky-scatter fill near entry bays so peeling walls/puddles silhouette clearly
  for (const cz of [14.0, 3.0, -9.0]) {
    const hallScatter = new THREE.PointLight(0xa6bcc8, 1.9, 14.0, 1.5);
    hallScatter.position.set(0.0, 2.85, cz);
    mapGroup.add(hallScatter);
  }

  // ==================== FLOOR CONCRETE RUBBLE, PEELING WOOD PLANKS & DEBRIS ====================
  // Matches crumbled plaster/concrete rubble scattered along lower left & right walls in photo
  const debrisList: Array<[number, number, number, number, number, number, number, THREE.Material, boolean]> = [
    [-1.72, 0.05, 14.9, 0.42, 0.1, 0.95, 0.14, asylum.plasterDebris, false],
    [-1.48, 0.035, 13.5, 0.28, 0.07, 0.34, 0.52, asylum.plasterDebris, false],
    [-1.65, 0.04, 11.4, 0.36, 0.08, 0.52, -0.25, asylum.brickPatch, false],
    [-1.25, 0.025, 12.1, 0.22, 0.05, 0.26, 0.85, asylum.plasterDebris, false],
    [1.72, 0.045, 15.1, 0.32, 0.09, 0.78, -0.1, asylum.weatheredWood, false],
    [1.62, 0.03, 12.6, 0.24, 0.06, 0.38, 0.42, asylum.plasterDebris, false],
    [-1.58, 0.04, 2.4, 0.45, 0.08, 0.65, -0.2, asylum.plasterDebris, false],
    [-1.35, 0.03, -6.2, 0.35, 0.06, 0.45, 0.7, asylum.brickPatch, false],
    [1.68, 0.05, -8.1, 0.38, 0.1, 0.84, 0.15, asylum.weatheredWood, false],
    [-1.48, 0.035, -18.2, 0.4, 0.07, 0.55, -0.4, asylum.plasterDebris, false],
  ];
  for (const [dx, dy, dz, dw, dh, dd, rotY, dMat, col] of debrisList) {
    const m = addSolidBox(dx, dy, dz, dw, dh, dd, dMat, 'concrete', false, 1.0, col, false);
    m.rotation.y = rotY;
  }

  // Quarantine office wooden tables/crates (sight & cover props inside Right Wing)
  addSolidBox(4.8, 0.42, 13.0, 1.1, 0.84, 1.9, asylum.weatheredWood, 'wood', false, 1.5, true);
  addSolidBox(5.2, 0.42, 0.2, 1.0, 0.84, 1.8, asylum.weatheredWood, 'wood', false, 1.5, true);
  addSolidBox(4.9, 0.42, -11.4, 1.1, 0.84, 1.7, asylum.weatheredWood, 'wood', false, 1.5, true);

  // Merge all static architectural boxes/pipes by material & surface into ~10 draw calls
  mergeStaticMeshesInGroup(mapGroup, {
    skip: (o) => Boolean(o.userData.glassId || o.userData.lightId),
    disposeReplaced: true,
  });
  shootableMeshes.length = 0;
  mapGroup.traverse((c) => {
    if ((c as THREE.Mesh).isMesh && c.userData.surface) {
      shootableMeshes.push(c);
    }
  });

  // ==================== AIRBORNE CORRIDOR DUST MOTES (ILLUMINATED BY FLASHLIGHT) ====================
  const dustCount = 220;
  const dustPos = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    dustPos[i * 3] = (Math.random() - 0.5) * 3.8;
    dustPos[i * 3 + 1] = 0.25 + Math.random() * 2.9;
    dustPos[i * 3 + 2] = -25.0 + Math.random() * 44.5;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustMat = new THREE.PointsMaterial({
    map: createDustSpriteTex(),
    color: 0x3b484d,
    size: 0.032,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  const dustParticles = new THREE.Points(dustGeo, dustMat);
  mapGroup.add(dustParticles);

  // ==================== ZONES (ALL INDOOR CORRIDOR ACOUSTICS) ====================
  zones.push(
    {
      name: 'WARD CORRIDOR // SOUTH',
      indoor: true,
      min: new THREE.Vector3(-2.4, -1, 4.0),
      max: new THREE.Vector3(2.4, 5, 22.5),
      ambientLightScale: 0.65,
    },
    {
      name: 'WARD CORRIDOR // CENTRAL',
      indoor: true,
      min: new THREE.Vector3(-2.4, -1, -14.0),
      max: new THREE.Vector3(2.4, 5, 4.0),
      ambientLightScale: 0.55,
    },
    {
      name: 'WARD CORRIDOR // NORTH',
      indoor: true,
      min: new THREE.Vector3(-8.5, -1, -26.5),
      max: new THREE.Vector3(8.5, 5, -14.0),
      ambientLightScale: 0.55,
    },
    {
      name: 'WEST PSYCHIATRIC WARD',
      indoor: true,
      min: new THREE.Vector3(-8.5, -1, -14.0),
      max: new THREE.Vector3(-2.4, 5, 22.5),
      ambientLightScale: 0.52,
    },
    {
      name: 'EAST QUARANTINE OFFICES',
      indoor: true,
      min: new THREE.Vector3(2.4, -1, -14.0),
      max: new THREE.Vector3(8.5, 5, 22.5),
      ambientLightScale: 0.54,
    }
  );

  // ==================== STEALTH NAVIGATION GRAPH ====================
  const rawWps: Array<{ id: number; x: number; y: number; z: number; neighbors: number[]; cover?: boolean }> = [
    // Main Corridor backbone (0-5)
    { id: 0, x: 0.0, y: 0, z: 14.5, neighbors: [1] },
    { id: 1, x: 0.0, y: 0, z: 7.6, neighbors: [0, 2, 6, 10] },
    { id: 2, x: 0.0, y: 0, z: -0.5, neighbors: [1, 3] },
    { id: 3, x: 0.0, y: 0, z: -5.8, neighbors: [2, 4, 7, 11] },
    { id: 4, x: 0.0, y: 0, z: -15.3, neighbors: [3, 5, 8, 12] },
    { id: 5, x: 0.0, y: 0, z: -24.0, neighbors: [4, 9, 13] },

    // Left Ward Wing (6-9)
    { id: 6, x: -4.8, y: 0, z: 7.8, neighbors: [1, 7], cover: true },
    { id: 7, x: -4.8, y: 0, z: -5.8, neighbors: [3, 6, 8], cover: true },
    { id: 8, x: -4.8, y: 0, z: -15.3, neighbors: [4, 7, 9], cover: true },
    { id: 9, x: -4.8, y: 0, z: -24.0, neighbors: [5, 8], cover: true },

    // Right Quarantine Wing (10-13)
    { id: 10, x: 4.8, y: 0, z: 7.6, neighbors: [1, 11], cover: true },
    { id: 11, x: 4.8, y: 0, z: -3.6, neighbors: [3, 10, 12], cover: true },
    { id: 12, x: 4.8, y: 0, z: -15.3, neighbors: [4, 11, 13], cover: true },
    { id: 13, x: 4.8, y: 0, z: -24.0, neighbors: [5, 12], cover: true },
  ];

  const waypoints: NavWaypoint[] = rawWps.map((w) => ({
    id: w.id,
    pos: new THREE.Vector3(w.x, w.y, w.z),
    neighbors: w.neighbors,
    isCover: w.cover,
    indoor: true,
  }));

  // Curated Stealth Sentry Positions: stationary lookouts & slow hallway walkers positioned well ahead of spawn
  // Three.js Soldier facing direction: yaw = 0 -> +Z (South/toward spawn), yaw = PI -> -Z (North/away down corridor)
  const stealthSpawns: Array<{ pos: THREE.Vector3; yaw: number; patrolMode: 'stationary' | 'slow_patrol' }> = [
    // 1. Standing sentry inside Right Wing (#1 office), facing EAST/NORTH away from entry so player peeks past wooden window unobserved
    { pos: new THREE.Vector3(4.9, 0, 9.2), yaw: Math.PI * 0.88, patrolMode: 'stationary' },
    // 2. Standing guard in Left Mid Ward behind concrete pillars looking northwest into ward
    { pos: new THREE.Vector3(-4.8, 0, 1.4), yaw: Math.PI * 1.15, patrolMode: 'stationary' },
    // 3. Slowly walking guard pacing away down deep center corridor (walks north -Z away from player)
    { pos: new THREE.Vector3(-0.35, 0, -6.5), yaw: Math.PI, patrolMode: 'slow_patrol' },
    // 4. Slow patrol inside Right Mid Quarantine wing
    { pos: new THREE.Vector3(4.8, 0, -4.2), yaw: Math.PI, patrolMode: 'slow_patrol' },
    // 5. Stationary sentry watching Left North Ward doorway
    { pos: new THREE.Vector3(-4.4, 0, -14.8), yaw: Math.PI * 0.72, patrolMode: 'stationary' },
    // 6. Stationary lookout at far North Cross Hall silhouetted against frosted end window
    { pos: new THREE.Vector3(0.4, 0, -23.8), yaw: Math.PI * 0.55, patrolMode: 'stationary' },
    // 7. Slow patrol in Far Left Ward
    { pos: new THREE.Vector3(-5.0, 0, -21.2), yaw: Math.PI, patrolMode: 'slow_patrol' },
    // 8. Slow patrol in Far Right Quarantine Wing
    { pos: new THREE.Vector3(4.9, 0, -15.4), yaw: Math.PI, patrolMode: 'slow_patrol' },
    // 9. Standing guard near Left North Mullion grill
    { pos: new THREE.Vector3(-4.0, 0, -10.2), yaw: Math.PI * 0.85, patrolMode: 'stationary' },
    // 10. Stationary sentry in North East corner
    { pos: new THREE.Vector3(5.6, 0, -23.6), yaw: Math.PI * 0.8, patrolMode: 'stationary' },
  ];

  // Breach reinforcement portals tucked in far wings
  spawnPoints.push(
    {
      id: 'corr_sp_nw',
      label: 'NORTH WEST WARD STAIRWELL',
      pos: new THREE.Vector3(-6.2, 0, -24.2),
      approachWaypointId: 9,
      soundPos: new THREE.Vector3(-5.0, 1.5, -24.0),
    },
    {
      id: 'corr_sp_ne',
      label: 'NORTH EAST QUARANTINE STAIRWELL',
      pos: new THREE.Vector3(6.2, 0, -24.2),
      approachWaypointId: 13,
      soundPos: new THREE.Vector3(5.0, 1.5, -24.0),
    }
  );

  const setTimeOfDay = (_tod: TimeOfDay) => {
    // Derelict corridor stays grim atmospheric interior regardless of exterior time toggle
    scene.fog = fog;
    scene.background = new THREE.Color(0x090d0f);
  };

  const slitOrder = [...slitTargets];
  const update = (time: number, dt: number, focusPos?: THREE.Vector3) => {
    if (focusPos && Math.abs(focusPos.z - lastSlitFocusZ) > 0.5) {
      lastSlitFocusZ = focusPos.z;
      slitOrder.sort((a, b) => Math.abs(a.z - lastSlitFocusZ) - Math.abs(b.z - lastSlitFocusZ));
      for (let i = 0; i < slitPool.length; i++) {
        const t = slitOrder[i];
        const pl = slitPool[i];
        pl.position.set(t.x, t.y, t.z);
        pl.color.setHex(t.color);
        pl.intensity = t.intensity;
        pl.distance = t.dist;
      }
    }

    // Subtle flickering of single dead-dim emergency tube light at Z = -16.8
    const sl = shootableLights[0];
    if (sl && sl.alive) {
      const f = Math.sin(time * 27.0) * Math.sin(time * 7.3 + 1.2);
      sl.light.intensity = f > 0.72 ? sl.baseIntensity * 0.42 : sl.baseIntensity * (0.9 + Math.sin(time * 2.1) * 0.08);
    }

    // Drift indoor dust motes lazily in flashlight cone
    const posAttr = dustGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < dustCount; i++) {
      let y = posAttr.getY(i) + Math.sin(time * 0.5 + i) * 0.06 * dt;
      const x = posAttr.getX(i) + Math.cos(time * 0.35 + i * 0.6) * 0.07 * dt;
      if (y > 3.35) y = 0.25;
      posAttr.setXY(i, x, y);
    }
    posAttr.needsUpdate = true;
  };

  return {
    colliders,
    ramps: [],
    zones,
    waypoints,
    spawnPoints,
    shootableLights,
    breakableGlasses,
    explosiveDrums: [],
    fireEmitters: [],
    shootableMeshes,
    dustParticles,
    beaconLight,
    beaconMesh,
    playerStart: { x: 0.35, z: 17.2, yaw: 0.03 },
    stealthSpawns,
    dispose: () => {
      disposed = true;
      scene.remove(mapGroup);
    },
    isExposedToRain: () => false,
    triggerLightningFlash: () => {},
    setTimeOfDay,
    update,
  };
}
