import * as THREE from 'three';
import { mergeStaticMeshesInGroup } from '../graphics/GeometryMerge';

export interface MK18ModelParts {
  gunGroup: THREE.Group;
  magGroup: THREE.Group;
  muzzleLocalPos: THREE.Vector3;
  flashlightLocalPos: THREE.Vector3;
  flashlightAimLocalPos: THREE.Vector3;
  opticCenterY: number;
}

function createAnodizedMetalMaps(): { normalMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  const size = 128;

  const nCanvas = document.createElement('canvas');
  nCanvas.width = size;
  nCanvas.height = size;
  const nCtx = nCanvas.getContext('2d')!;
  nCtx.fillStyle = 'rgb(128,128,255)';
  nCtx.fillRect(0, 0, size, size);

  const rCanvas = document.createElement('canvas');
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext('2d')!;
  rCtx.fillStyle = 'rgb(96,96,96)';
  rCtx.fillRect(0, 0, size, size);

  // Subtle horizontal CNC brushed aluminum + stippled wear grain
  for (let i = 0; i < 650; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const len = 6 + Math.random() * 24;
    const v = 118 + Math.floor(Math.random() * 22);
    nCtx.fillStyle = `rgb(${v},${124 + Math.floor(Math.random() * 9)},255)`;
    nCtx.fillRect(x, y, len, 1);

    const rv = 72 + Math.floor(Math.random() * 58);
    rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
    rCtx.fillRect(x, y, len, 1);
  }

  const normalMap = new THREE.CanvasTexture(nCanvas);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.repeat.set(3, 3);

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(3, 3);

  return { normalMap, roughnessMap };
}

function createHoloReticleTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2;

  // Soft outer holographic bloom halo
  ctx.strokeStyle = 'rgba(255, 64, 42, 0.38)';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(cx, cy, 52, 0, Math.PI * 2);
  ctx.stroke();

  // Sharp 68-MOA EOTech ring
  ctx.strokeStyle = 'rgba(255, 86, 60, 0.98)';
  ctx.lineWidth = 6.5;
  ctx.beginPath();
  ctx.arc(cx, cy, 52, 0, Math.PI * 2);
  ctx.stroke();

  // 4 cardinal stadia ticks projecting cleanly inside/outside ring
  ctx.lineWidth = 6.5;
  const ticks: [number, number, number, number][] = [
    [cx, cy - 68, cx, cy - 38],
    [cx, cy + 68, cx, cy + 38],
    [cx - 68, cy, cx - 38, cy],
    [cx + 68, cy, cx + 38, cy],
  ];
  for (const [x1, y1, x2, y2] of ticks) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  // Hot 1-MOA center aiming dot
  const grad = ctx.createRadialGradient(cx, cy, 1, cx, cy, 11);
  grad.addColorStop(0, 'rgba(255, 240, 230, 1)');
  grad.addColorStop(0.42, 'rgba(255, 76, 48, 0.98)');
  grad.addColorStop(1, 'rgba(255, 45, 25, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, 11, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds an ultra-detailed suppressed MK18 MOD-1 / M4A1 SOPMOD II tactical rifle
 * with EOTech EXPS3 Holographic Sight, Quad-Rail Handguard & Scout Flashlight.
 * Coordinate system in real world meters: +X Right, +Y Up, -Z Downrange Barrel.
 * Receiver grip & magwell are centered cleanly on FpsRig's animated hands & bones.
 */
export function buildTacticalMK18Parts(): MK18ModelParts {
  const gunGroup = new THREE.Group();
  gunGroup.name = 'MK18_SOPMOD_Chassis';

  const { normalMap, roughnessMap } = createAnodizedMetalMaps();

  const matReceiver = new THREE.MeshStandardMaterial({
    color: 0x353b42,
    metalness: 0.44,
    roughness: 0.36,
    normalMap,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughnessMap,
  });

  const matDarkRail = new THREE.MeshStandardMaterial({
    color: 0x2b3038,
    metalness: 0.46,
    roughness: 0.40,
    normalMap,
    normalScale: new THREE.Vector2(0.42, 0.42),
    roughnessMap,
  });

  const matBarrelSteel = new THREE.MeshStandardMaterial({
    color: 0x484f58,
    metalness: 0.52,
    roughness: 0.30,
    normalMap,
    normalScale: new THREE.Vector2(0.22, 0.22),
  });

  const matPolymer = new THREE.MeshStandardMaterial({
    color: 0x24282d,
    metalness: 0.08,
    roughness: 0.72,
  });

  const matSuppressor = new THREE.MeshStandardMaterial({
    color: 0x383e45,
    metalness: 0.42,
    roughness: 0.44,
    normalMap,
    normalScale: new THREE.Vector2(0.38, 0.38),
    roughnessMap,
  });

  const addBox = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    rx = 0,
    ry = 0,
    rz = 0
  ): THREE.Mesh => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    parent.add(m);
    return m;
  };

  // ==================== 1. UPPER & LOWER FORGED AR-15 RECEIVER ====================
  // Sleek chamfered forged AR-15 receiver around Z = [-0.075 .. +0.10]
  addBox(gunGroup, 0.032, 0.030, 0.178, 0, 0.027, 0.012, matReceiver); // Upper receiver core
  addBox(gunGroup, 0.027, 0.010, 0.176, -0.0085, 0.036, 0.012, matReceiver, 0, 0, 0.48); // Upper left bevel
  addBox(gunGroup, 0.027, 0.010, 0.176, 0.0085, 0.036, 0.012, matReceiver, 0, 0, -0.48); // Upper right bevel
  addBox(gunGroup, 0.037, 0.013, 0.172, 0, 0.023, 0.012, matReceiver); // Side reinforcement bosses
  addBox(gunGroup, 0.032, 0.024, 0.150, 0, 0.003, 0.016, matReceiver); // Lower receiver spine
  addBox(gunGroup, 0.034, 0.048, 0.074, 0, -0.022, -0.036, matReceiver); // Flared PMAG magwell housing

  // Ejection port recess + dust cover + brass deflector + forward assist (Right side +X)
  addBox(gunGroup, 0.005, 0.016, 0.068, 0.0175, 0.026, -0.004, matDarkRail);
  addBox(gunGroup, 0.010, 0.017, 0.022, 0.0195, 0.026, 0.042, matReceiver, 0, -0.35, 0); // Brass deflector wedge
  const fwdAssist = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.007, 0.032, 10), matBarrelSteel);
  fwdAssist.rotation.set(Math.PI / 2, 0, -0.25);
  fwdAssist.position.set(0.0195, 0.019, 0.068);
  gunGroup.add(fwdAssist);

  // Ambi fire selector & magazine release paddles
  addBox(gunGroup, 0.041, 0.008, 0.020, 0, -0.001, 0.046, matBarrelSteel);
  // Low-profile T-Handle charging handle latch at rear upper
  addBox(gunGroup, 0.026, 0.008, 0.018, 0, 0.037, 0.102, matBarrelSteel);
  addBox(gunGroup, 0.010, 0.007, 0.022, -0.011, 0.037, 0.106, matBarrelSteel);

  // Pistol grip & trigger guard aligned right on FpsRig's right hand & Trigger bone
  addBox(gunGroup, 0.029, 0.095, 0.038, 0, -0.056, 0.072, matPolymer, -0.34, 0, 0);
  addBox(gunGroup, 0.031, 0.018, 0.040, 0, -0.098, 0.088, matPolymer, -0.34, 0, 0);
  addBox(gunGroup, 0.014, 0.005, 0.056, 0, -0.036, 0.036, matReceiver); // Trigger guard bar
  addBox(gunGroup, 0.005, 0.022, 0.007, 0, -0.024, 0.046, matBarrelSteel, 0.22, 0, 0); // Curved trigger

  // Compact collapsed buffer tube & slim contoured PDW/SOPMOD buttstock tucked cleanly to shoulder
  const bufTube = new THREE.Mesh(new THREE.CylinderGeometry(0.0135, 0.0135, 0.145, 16), matReceiver);
  bufTube.rotation.x = Math.PI / 2;
  bufTube.position.set(0, 0.018, 0.172);
  gunGroup.add(bufTube);
  addBox(gunGroup, 0.036, 0.014, 0.015, 0, 0.018, 0.106, matBarrelSteel); // Castle nut collar
  addBox(gunGroup, 0.028, 0.034, 0.115, 0, 0.010, 0.185, matPolymer); // Slim dark cheek tube body
  addBox(gunGroup, 0.026, 0.068, 0.022, 0, -0.014, 0.236, matPolymer); // Compact rubberized buttpad
  addBox(gunGroup, 0.018, 0.012, 0.095, 0, -0.028, 0.182, matDarkRail, 0.18, 0, 0); // Angled strut brace

  // ==================== 2. MIL-SPEC 1913 TOP RAIL & DD QUAD-RAIL FOREND ====================
  const railZStart = 0.090;
  const railZEnd = -0.358;
  const railLen = railZStart - railZEnd;
  const railMidZ = (railZStart + railZEnd) * 0.5;
  addBox(gunGroup, 0.019, 0.005, railLen, 0, 0.0445, railMidZ, matDarkRail);
  // Fine realistic Picatinny 1913 cross slots (sleek low teeth without chunky block stairs)
  for (let z = railZStart - 0.006; z >= railZEnd + 0.006; z -= 0.0105) {
    addBox(gunGroup, 0.020, 0.0020, 0.0050, 0, 0.0472, z, matDarkRail);
  }

  // Floating MK18 RIS II Quad-Rail shroud (-0.075 .. -0.355)
  const hgZMid = -0.215;
  const hgLen = 0.282;
  addBox(gunGroup, 0.045, 0.013, 0.026, 0, 0.020, -0.078, matBarrelSteel); // Barrel nut collar
  addBox(gunGroup, 0.038, 0.009, hgLen, 0, 0.038, hgZMid, matDarkRail); // Top bridge
  addBox(gunGroup, 0.036, 0.009, hgLen, 0, -0.003, hgZMid, matDarkRail); // Bottom bridge
  addBox(gunGroup, 0.0065, 0.025, hgLen, -0.019, 0.018, hgZMid, matDarkRail); // Left wall
  addBox(gunGroup, 0.0065, 0.025, hgLen, 0.019, 0.018, hgZMid, matDarkRail); // Right wall

  // Side rail fine lugs & Ergo rail covers
  for (let z = -0.092; z >= -0.342; z -= 0.013) {
    addBox(gunGroup, 0.0032, 0.012, 0.006, -0.023, 0.018, z, matDarkRail);
    addBox(gunGroup, 0.0032, 0.012, 0.006, 0.023, 0.018, z, matDarkRail);
    addBox(gunGroup, 0.014, 0.0032, 0.006, 0, -0.0085, z, matDarkRail);
  }
  addBox(gunGroup, 0.005, 0.017, 0.145, -0.0245, 0.018, -0.21, matPolymer); // Left rubber rail cover for grip

  // Heavy Parkerized Steel Barrel & Low-Profile Gas Block inside vented shroud
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0095, 0.0105, 0.34, 16), matBarrelSteel);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.018, -0.255);
  gunGroup.add(barrel);
  addBox(gunGroup, 0.018, 0.022, 0.032, 0, 0.021, -0.295, matBarrelSteel); // Gas block

  // ==================== 3. HERO HOLOGRAPHIC SIGHT (EOTech EXPS3 - BEVELED ARCH HOOD) ====================
  // Mounted forward over upper rail Z = -0.048 for natural eye relief & clear peripheral vision
  const opticGroup = new THREE.Group();
  opticGroup.position.set(0, 0.048, -0.048);
  gunGroup.add(opticGroup);

  // QD Clamp Base & Lock Lever
  addBox(opticGroup, 0.030, 0.009, 0.066, 0, 0.004, 0.0, matDarkRail);
  addBox(opticGroup, 0.006, 0.008, 0.026, -0.0175, 0.005, 0.012, matBarrelSteel); // QD throw lever
  // Rounded forward CR123 battery compartment housing underneath hood overhang
  const batHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.038, 16), matDarkRail);
  batHousing.rotation.x = Math.PI / 2;
  batHousing.position.set(0, 0.014, -0.034);
  opticGroup.add(batHousing);
  addBox(opticGroup, 0.032, 0.016, 0.042, 0, 0.012, -0.034, matDarkRail);
  const batCap = new THREE.Mesh(new THREE.CylinderGeometry(0.0105, 0.0105, 0.010, 14), matBarrelSteel);
  batCap.rotation.z = Math.PI / 2;
  batCap.position.set(0.018, 0.014, -0.036);
  opticGroup.add(batCap);

  // Smooth curved & beveled EOTech EXPS3 protective aluminum arch shroud
  const hoodOuter = new THREE.Shape();
  hoodOuter.moveTo(-0.0205, 0.010);
  hoodOuter.lineTo(-0.0205, 0.035);
  hoodOuter.quadraticCurveTo(-0.0205, 0.045, -0.009, 0.045);
  hoodOuter.lineTo(0.009, 0.045);
  hoodOuter.quadraticCurveTo(0.0205, 0.045, 0.0205, 0.035);
  hoodOuter.lineTo(0.0205, 0.010);
  hoodOuter.closePath();

  const hoodHole = new THREE.Path();
  hoodHole.moveTo(-0.0152, 0.0165);
  hoodHole.lineTo(-0.0152, 0.0335);
  hoodHole.quadraticCurveTo(-0.0152, 0.0398, -0.008, 0.0398);
  hoodHole.lineTo(0.008, 0.0398);
  hoodHole.quadraticCurveTo(0.0152, 0.0398, 0.0152, 0.0335);
  hoodHole.lineTo(0.0152, 0.0165);
  hoodHole.closePath();
  hoodOuter.holes.push(hoodHole);

  const hoodGeo = new THREE.ExtrudeGeometry(hoodOuter, {
    depth: 0.040,
    bevelEnabled: true,
    bevelThickness: 0.0018,
    bevelSize: 0.0014,
    bevelSegments: 3,
    curveSegments: 10,
  });
  hoodGeo.translate(0, 0, -0.016);
  const hoodMesh = new THREE.Mesh(hoodGeo, matReceiver);
  opticGroup.add(hoodMesh);

  const opticLocalY = 0.0285;
  // Side brightness controls & knurled windage dials (+X)
  addBox(opticGroup, 0.004, 0.010, 0.018, -0.0225, opticLocalY - 0.005, 0.006, matPolymer);
  const wDial = new THREE.Mesh(new THREE.CylinderGeometry(0.0048, 0.0048, 0.0065, 12), matBarrelSteel);
  wDial.rotation.z = Math.PI / 2;
  wDial.position.set(0.023, opticLocalY - 0.002, 0.004);
  opticGroup.add(wDial);

  // Subtle smoked anti-reflective optic glass lens
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x5c8090,
    metalness: 0.08,
    roughness: 0.05,
    transparent: true,
    opacity: 0.14,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const opticGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.029, 0.022), glassMat);
  opticGlass.position.set(0, opticLocalY, -0.002);
  opticGlass.renderOrder = 3;
  opticGroup.add(opticGlass);

  // Crisp glowing holographic EOTech reticle (no mipmap collapse, HDR bright red, always draws over optic glass)
  const reticleTex = createHoloReticleTexture();
  const reticleMat = new THREE.MeshBasicMaterial({
    map: reticleTex,
    color: new THREE.Color(2.2, 0.42, 0.28),
    transparent: true,
    opacity: 1.0,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const reticlePlane = new THREE.Mesh(new THREE.PlaneGeometry(0.021, 0.021), reticleMat);
  reticlePlane.position.set(0, opticLocalY, -0.006);
  reticlePlane.renderOrder = 4;
  opticGroup.add(reticlePlane);

  // ==================== 4. FRONT FLIP-UP BUIS SIGHT POST (FOLDED LOW) ====================
  addBox(gunGroup, 0.021, 0.007, 0.026, 0, 0.050, -0.340, matDarkRail);
  addBox(gunGroup, 0.0035, 0.008, 0.008, -0.007, 0.0545, -0.342, matDarkRail);
  addBox(gunGroup, 0.0035, 0.008, 0.008, 0.007, 0.0545, -0.342, matDarkRail);

  // ==================== 5. THREADED TACTICAL SUPPRESSOR (SILENCER) ====================
  const suppLock = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.022, 18), matBarrelSteel);
  suppLock.rotation.x = Math.PI / 2;
  suppLock.position.set(0, 0.018, -0.422);
  gunGroup.add(suppLock);

  const suppBody = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.020, 0.165, 22), matSuppressor);
  suppBody.rotation.x = Math.PI / 2;
  suppBody.position.set(0, 0.018, -0.512);
  gunGroup.add(suppBody);

  // Suppressor welded baffle ribs + dark bore tip
  for (const bz of [-0.445, -0.495, -0.545, -0.588]) {
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.0208, 0.0208, 0.006, 22), matDarkRail);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, 0.018, bz);
    gunGroup.add(ring);
  }
  const boreHole = new THREE.Mesh(
    new THREE.CircleGeometry(0.007, 14),
    new THREE.MeshBasicMaterial({ color: 0x050607 })
  );
  boreHole.rotation.y = Math.PI;
  boreHole.position.set(0, 0.018, -0.5955);
  gunGroup.add(boreHole);

  // ==================== 6. SUREFIRE M600 TACTICAL RAIL FLASHLIGHT ====================
  addBox(gunGroup, 0.012, 0.014, 0.036, 0.024, 0.016, -0.295, matDarkRail); // Scout mount bracket
  const lightBody = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.115, 16), matDarkRail);
  lightBody.rotation.x = Math.PI / 2;
  lightBody.position.set(0.030, 0.015, -0.312);
  gunGroup.add(lightBody);

  const lightBezel = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.0125, 0.028, 16), matBarrelSteel);
  lightBezel.rotation.x = Math.PI / 2;
  lightBezel.position.set(0.030, 0.015, -0.378);
  gunGroup.add(lightBezel);

  // Dark coated SureFire lens (non-emissive so bloom never flares near left thumb)
  const lightLens = new THREE.Mesh(
    new THREE.CircleGeometry(0.011, 16),
    new THREE.MeshStandardMaterial({ color: 0x202428, metalness: 0.72, roughness: 0.14 })
  );
  lightLens.rotation.y = Math.PI;
  lightLens.position.set(0.030, 0.015, -0.3926);
  gunGroup.add(lightLens);

  // ==================== 7. WINDOWED 30RD PMAG (MOUNTED TO MAGAZINE BONE) ====================
  const magGroup = new THREE.Group();
  magGroup.name = 'MK18_PMAG30';
  addBox(magGroup, 0.025, 0.090, 0.056, 0, -0.052, -0.038, matPolymer, -0.05, 0, 0);
  addBox(magGroup, 0.026, 0.085, 0.056, 0, -0.132, -0.048, matPolymer, -0.17, 0, 0);
  addBox(magGroup, 0.028, 0.012, 0.060, 0, -0.176, -0.057, matDarkRail, -0.17, 0, 0); // Baseplate
  // Ribbed polymer PMAG grooves
  for (const ry of [-0.085, -0.112, -0.140]) {
    addBox(magGroup, 0.0275, 0.007, 0.052, 0, ry, -0.044 + (ry + 0.085) * 0.14, matDarkRail, -0.15, 0, 0);
  }

  mergeStaticMeshesInGroup(gunGroup, { disposeReplaced: true });
  mergeStaticMeshesInGroup(magGroup, { disposeReplaced: true });

  return {
    gunGroup,
    magGroup,
    muzzleLocalPos: new THREE.Vector3(0, 0.018, -0.61),
    // Position SpotLight apex clear in front of suppressor tip so zero close-proximity HDR bloom hits rail/hands
    flashlightLocalPos: new THREE.Vector3(0.038, 0.014, -0.635),
    flashlightAimLocalPos: new THREE.Vector3(0.008, -0.22, -10.0),
    opticCenterY: 0.0765,
  };
}
