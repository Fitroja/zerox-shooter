import * as THREE from 'three';
import { PBRMaterialSet } from '../graphics/ProceduralTextures';

export interface FingerJoint {
  base: THREE.Group;
  mid: THREE.Group;
  restBaseRot: THREE.Euler;
  restMidRot: THREE.Euler;
}

export interface HandRig {
  root: THREE.Group;
  wrist: THREE.Group;
  forearm: THREE.Group;
  palm: THREE.Group;
  heldMag: THREE.Group;
  fingers: {
    thumb: FingerJoint;
    index: FingerJoint;
    middle: FingerJoint;
    ring: FingerJoint;
    pinky: FingerJoint;
  };
  restPos: THREE.Vector3;
  restRot: THREE.Euler;
  restWristRot: THREE.Euler;
}

export interface WeaponModelParts {
  root: THREE.Group;
  magPivot: THREE.Group;
  boltMesh: THREE.Object3D;
  chargingHandle: THREE.Object3D;
  triggerMesh: THREE.Object3D;
  leftArm: HandRig;
  rightArm: HandRig;
  muzzlePoint: THREE.Object3D;
  ejectPoint: THREE.Object3D;
  muzzleFlash: THREE.Group;
  reticleMesh: THREE.Mesh;
  laserOrigin: THREE.Object3D;
  boltRestZ: number;
  chargingRestZ: number;
  magRestPos: THREE.Vector3;
}

function createExtrudedProfile(
  pts: Array<[number, number]>,
  depth: number,
  bevelThickness = 0.0022,
  bevelSize = 0.002,
  bevelSegments = 3
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i][0], pts[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevelThickness > 0,
    bevelThickness,
    bevelSize,
    bevelSegments,
    curveSegments: 10,
  });
  // Rotate so shape +X -> -Z (muzzle forward), +Y -> +Y (up), extrude depth -> X (width)
  geo.translate(0, 0, -depth / 2);
  geo.rotateY(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function createSlideSegment(length: number, widthBot = 0.0265, widthTop = 0.0215, height = 0.025): THREE.BufferGeometry {
  // Cross-section in XY extruded along Z -> bevel-topped CNC slide silhouette
  const hw = widthBot / 2;
  const tw = widthTop / 2;
  const bevelY = height * 0.68;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(hw, 0);
  shape.lineTo(hw, bevelY);
  shape.lineTo(tw, height);
  shape.lineTo(-tw, height);
  shape.lineTo(-hw, bevelY);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: length,
    bevelEnabled: true,
    bevelThickness: 0.0014,
    bevelSize: 0.0011,
    bevelSegments: 2,
  });
  geo.translate(0, 0, -length / 2);
  geo.computeVertexNormals();
  return geo;
}

function createStippleCanvasTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#181a1d';
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 3) {
    for (let x = 0; x < 128; x += 3) {
      const v = 18 + Math.floor(Math.random() * 24);
      ctx.fillStyle = `rgb(${v},${v},${v + 2})`;
      ctx.fillRect(x + (Math.random() > 0.5 ? 1 : 0), y, 2, 2);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

function createGloveWeaveTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#202220';
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 4) {
    for (let x = 0; x < 128; x += 4) {
      const shade = ((x + y) / 4) % 2 === 0 ? 38 : 26;
      ctx.fillStyle = `rgb(${shade},${shade + 2},${shade - 1})`;
      ctx.fillRect(x, y, 3, 3);
    }
  }
  // Subtle knuckle seam lines
  ctx.strokeStyle = 'rgba(12,12,12,0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 44);
  ctx.lineTo(128, 44);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createPistolSpareMag(): THREE.Group {
  const g = new THREE.Group();
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x24282e, roughness: 0.34, metalness: 0.85 });
  const padMat = new THREE.MeshStandardMaterial({ color: 0x16181b, roughness: 0.72, metalness: 0.12 });
  const brassMat = new THREE.MeshStandardMaterial({ color: 0xd4ad52, roughness: 0.22, metalness: 0.92 });
  const copperMat = new THREE.MeshStandardMaterial({ color: 0xb87038, roughness: 0.25, metalness: 0.9 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.0195, 0.108, 0.031), steelMat);
  body.rotation.x = 0.22;
  g.add(body);

  // Witness hole dots down side
  const holeMat = new THREE.MeshBasicMaterial({ color: 0x9b8242 });
  for (let i = -2; i <= 2; i++) {
    const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.0018, 0.0018, 0.0205, 6), holeMat);
    hole.rotation.z = Math.PI / 2;
    hole.position.set(0, i * 0.016, i * 0.0036);
    g.add(hole);
  }

  // Extended tactical polymer basepad
  const pad = new THREE.Mesh(new THREE.BoxGeometry(0.023, 0.017, 0.037), padMat);
  pad.position.set(0, -0.056, 0.014);
  pad.rotation.x = 0.22;
  g.add(pad);

  // Visible 9x19mm cartridge on top feed lip
  const casing = new THREE.Mesh(new THREE.CylinderGeometry(0.0046, 0.0048, 0.019, 10), brassMat);
  casing.rotation.x = Math.PI / 2;
  casing.position.set(0, 0.056, -0.011);
  g.add(casing);

  const bullet = new THREE.Mesh(new THREE.SphereGeometry(0.0045, 8, 8), copperMat);
  bullet.scale.set(1, 1, 1.55);
  bullet.position.set(0, 0.056, -0.022);
  g.add(bullet);

  return g;
}

function createRifleSpareMag(mats: PBRMaterialSet): THREE.Group {
  const g = new THREE.Group();
  const polymer = new THREE.MeshStandardMaterial({ color: 0x3b352c, roughness: 0.72, metalness: 0.08 });
  const magPts: Array<[number, number]> = [
    [-0.028, 0.072],
    [0.028, 0.072],
    [0.022, -0.008],
    [0.007, -0.078],
    [-0.048, -0.072],
    [-0.034, -0.008],
  ];
  const body = new THREE.Mesh(createExtrudedProfile(magPts, 0.023, 0.002, 0.002, 2), polymer);
  g.add(body);

  for (const xOff of [-0.005, 0.005]) {
    const brass = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.0044, 0.036, 8), mats.brassCasing);
    brass.rotation.x = Math.PI / 2;
    brass.position.set(xOff, 0.074, -0.004);
    g.add(brass);
    const tip = new THREE.Mesh(
      new THREE.ConeGeometry(0.004, 0.014, 8),
      new THREE.MeshStandardMaterial({ color: 0xb87333, metalness: 0.9, roughness: 0.25 })
    );
    tip.rotation.x = -Math.PI / 2;
    tip.position.set(xOff, 0.074, -0.028);
    g.add(tip);
  }
  return g;
}

/**
 * Builds an anatomical multi-jointed 3D tactical hand + sleeve forearm.
 * Coordinate origin is at the WRIST CENTER:
 *  - `-Z` extends forward across the dorsal back of the hand into the fingers
 *  - `+Z` extends back along the forearm toward the operator's elbow/shoulder
 */
function createArticulatedHandRig(
  isRight: boolean,
  sleeveMat: THREE.Material,
  spareMag: THREE.Group,
  restPos: THREE.Vector3,
  restRot: THREE.Euler,
  restWristRot: THREE.Euler
): HandRig {
  const side = isRight ? 1 : -1;
  const gloveTex = createGloveWeaveTexture();
  const gloveBackMat = new THREE.MeshStandardMaterial({
    color: 0x2a2d29,
    map: gloveTex,
    roughness: 0.78,
    metalness: 0.08,
  });
  const suedePalmMat = new THREE.MeshStandardMaterial({
    color: 0x1e1d1b,
    roughness: 0.88,
    metalness: 0.04,
  });
  const carbonMat = new THREE.MeshStandardMaterial({
    color: 0x121316,
    roughness: 0.36,
    metalness: 0.42,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: 0x7a5c49,
    roughness: 0.72,
    metalness: 0.02,
  });

  const root = new THREE.Group();
  root.position.copy(restPos);
  root.rotation.copy(restRot);

  // ==================== FOREARM + ROLLED SLEEVE CUFF ====================
  const forearm = new THREE.Group();
  root.add(forearm);

  const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.041, 0.26, 8, 14), sleeveMat);
  sleeve.rotation.x = Math.PI / 2;
  sleeve.scale.set(0.95, 1.0, 0.84);
  sleeve.position.set(side * 0.004, -0.008, 0.175);
  forearm.add(sleeve);

  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.043, 0.045, 0.036, 14), sleeveMat);
  cuff.rotation.x = Math.PI / 2;
  cuff.scale.set(0.95, 1.0, 0.85);
  cuff.position.set(side * 0.002, -0.003, 0.05);
  forearm.add(cuff);

  // Exposed lower wrist tendon bridge + Velcro glove wrist closure
  const skinWrist = new THREE.Mesh(new THREE.CapsuleGeometry(0.028, 0.038, 6, 12), skinMat);
  skinWrist.rotation.x = Math.PI / 2;
  skinWrist.scale.set(1.06, 1.0, 0.72);
  skinWrist.position.set(0, -0.001, 0.015);
  forearm.add(skinWrist);

  // Tactical GPS Watch on left wrist (subtly dim olive OLED face — emits no room light)
  if (!isRight) {
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.0045, 6, 16), carbonMat);
    strap.scale.set(1.05, 0.78, 1.2);
    strap.position.set(0, 0, 0.022);
    forearm.add(strap);

    const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.016, 0.008, 12), carbonMat);
    bezel.position.set(0.004, 0.025, 0.022);
    forearm.add(bezel);

    const lcd = new THREE.Mesh(
      new THREE.CircleGeometry(0.011, 12),
      new THREE.MeshBasicMaterial({ color: 0x1c4a38 })
    );
    lcd.rotation.x = -Math.PI / 2;
    lcd.position.set(0.004, 0.0295, 0.022);
    forearm.add(lcd);
  }

  // ==================== ARTICULATED WRIST & SCULPTED ORGANIC PALM ====================
  const wrist = new THREE.Group();
  wrist.rotation.copy(restWristRot);
  root.add(wrist);

  const gloveCuff = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.031, 0.032, 12), gloveBackMat);
  gloveCuff.rotation.x = Math.PI / 2;
  gloveCuff.scale.set(1.08, 1.0, 0.72);
  gloveCuff.position.set(0, 0.0, -0.006);
  wrist.add(gloveCuff);

  const palm = new THREE.Group();
  wrist.add(palm);

  // Sculpted organic rounded palm profile (NO blocky BoxGeometry!)
  const palmShape = new THREE.Shape();
  palmShape.moveTo(-0.028, 0.0);
  palmShape.quadraticCurveTo(-0.034, -0.035, -0.032, -0.072);
  palmShape.quadraticCurveTo(0.0, -0.082, 0.032, -0.072);
  palmShape.quadraticCurveTo(0.035, -0.034, 0.029, 0.0);
  palmShape.closePath();

  const palmGeo = new THREE.ExtrudeGeometry(palmShape, {
    depth: 0.016,
    bevelEnabled: true,
    bevelThickness: 0.009,
    bevelSize: 0.008,
    bevelSegments: 4,
    curveSegments: 12,
  });
  palmGeo.translate(0, 0, -0.008);
  palmGeo.rotateX(Math.PI / 2); // -Y becomes -Z forward, +Z becomes +Y up
  palmGeo.computeVertexNormals();

  const palmMesh = new THREE.Mesh(palmGeo, gloveBackMat);
  palmMesh.position.set(0, 0.0, -0.008);
  palm.add(palmMesh);

  // Soft anatomical thenar thumb muscle pad inside inner palm
  const thenar = new THREE.Mesh(new THREE.SphereGeometry(0.018, 10, 8), suedePalmMat);
  thenar.scale.set(0.85, 0.72, 1.45);
  thenar.position.set(-side * 0.016, -0.008, -0.038);
  palm.add(thenar);

  // Molded Mechanix TPR / Carbon Knuckle Armor Strip across MCP bridge
  const knuckleGuard = new THREE.Mesh(new THREE.CapsuleGeometry(0.009, 0.048, 5, 10), carbonMat);
  knuckleGuard.rotation.z = Math.PI / 2;
  knuckleGuard.scale.set(1.0, 1.0, 0.75);
  knuckleGuard.position.set(0, 0.012, -0.074);
  palm.add(knuckleGuard);

  // Spare magazine mount inside left palm (hidden until reload draw)
  const heldMag = spareMag;
  heldMag.visible = false;
  heldMag.position.set(side * 0.004, -0.032, -0.056);
  heldMag.rotation.set(0.35, 0, 0);
  palm.add(heldMag);

  // ==================== 5 INDIVIDUALLY ARTICULATED FINGERS ====================
  const buildFinger = (
    x: number,
    y: number,
    z: number,
    radius: number,
    len1: number,
    len2: number,
    restBase: THREE.Euler,
    restMid: THREE.Euler,
    isThumb = false
  ): FingerJoint => {
    const base = new THREE.Group();
    base.position.set(x, y, z);
    base.rotation.copy(restBase);
    palm.add(base);

    const p1 = new THREE.Mesh(new THREE.CapsuleGeometry(radius, len1, 5, 8), isThumb ? gloveBackMat : suedePalmMat);
    p1.rotation.x = Math.PI / 2;
    p1.position.set(0, 0, -(len1 * 0.5 + radius * 0.4));
    base.add(p1);

    // Knuckle crease pad
    const mid = new THREE.Group();
    mid.position.set(0, 0, -(len1 + radius * 0.6));
    mid.rotation.copy(restMid);
    base.add(mid);

    const p2 = new THREE.Mesh(new THREE.CapsuleGeometry(radius * 0.88, len2, 5, 8), suedePalmMat);
    p2.rotation.x = Math.PI / 2;
    p2.position.set(0, 0, -(len2 * 0.5 + radius * 0.3));
    mid.add(p2);

    return {
      base,
      mid,
      restBaseRot: restBase.clone(),
      restMidRot: restMid.clone(),
    };
  };

  // NOTE: Finger local rotation around X negative curls DOWN toward inner palm (-Y), rotation around Y curves inward!
  // On Right Hand (isRight=true, looking -Z): thumb is on the INNER left (-X) side; index on inner-top (-X), pinky on outer (+X).
  // Wait: Palm viewed from BEHIND (camera perspective looking -Z along arm):
  //  - Right hand thumb is on the LEFT (-X) side of the right hand!
  //  - Right hand index is at LEFT (-X, -0.022), middle (-0.008), ring (+0.007), pinky (+0.022).
  //  - Left hand thumb is on the RIGHT (+X) side of the left hand!
  const tDir = isRight ? -1 : 1; // Inner (thumb) X direction
  const thumb = buildFinger(
    tDir * 0.028,
    -0.002,
    -0.036,
    0.0082,
    0.024,
    0.022,
    new THREE.Euler(0.08, -tDir * 0.32, 0),
    new THREE.Euler(-0.18, 0, 0),
    true
  );

  // Trigger discipline / wrap finger resting pose
  const index = buildFinger(
    tDir * 0.022,
    0.003,
    -0.082,
    0.0072,
    0.026,
    0.022,
    new THREE.Euler(-0.16, tDir * 0.08, 0),
    new THREE.Euler(-0.32, 0, 0)
  );
  const middle = buildFinger(
    tDir * 0.007,
    0.003,
    -0.085,
    0.0074,
    0.029,
    0.024,
    new THREE.Euler(-0.85, tDir * 0.05, 0),
    new THREE.Euler(-1.15, 0, 0)
  );
  const ring = buildFinger(
    -tDir * 0.009,
    0.002,
    -0.083,
    0.0068,
    0.026,
    0.022,
    new THREE.Euler(-0.92, tDir * 0.04, 0),
    new THREE.Euler(-1.18, 0, 0)
  );
  const pinky = buildFinger(
    -tDir * 0.023,
    -0.001,
    -0.078,
    0.006,
    0.021,
    0.017,
    new THREE.Euler(-0.95, 0, 0),
    new THREE.Euler(-1.15, 0, 0)
  );

  return {
    root,
    wrist,
    forearm,
    palm,
    heldMag,
    fingers: { thumb, index, middle, ring, pinky },
    restPos: restPos.clone(),
    restRot: restRot.clone(),
    restWristRot: restWristRot.clone(),
  };
}

function createMuzzleFlashGroup(): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({
    color: 0xffd27d,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  for (let i = 0; i < 4; i++) {
    const card = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.068), mat);
    card.rotation.z = (i * Math.PI) / 4;
    g.add(card);
  }
  const spike = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.2, 8), mat);
  spike.rotation.x = -Math.PI / 2;
  spike.position.z = -0.1;
  g.add(spike);

  const core = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  g.add(core);
  g.visible = false;
  return g;
}

/**
 * High-Detail Tactical 9x19mm Duty Pistol (P320 X-Carry / Staccato Hybrid):
 *  - Matte DLC Chamfered Steel Slide with real recessed ejection port
 *  - Fluted Copper-Bronze Match Threaded Barrel + Stainless Guide Rod
 *  - Textured Stippled Polymer Frame with Beavertail, Magwell & Picatinny Rail
 *  - Trijicon RMR Optic with Sapphire Window + 3-Dot Green Tritium Night Sights
 *  - SureFire X300U-B Weapon Light
 *  - Anatomical Thumbs-Forward Gloved Hands
 */
export function buildDetailedSidearm(mats: PBRMaterialSet): WeaponModelParts {
  const root = new THREE.Group();

  const stippleTex = createStippleCanvasTexture();
  const dlcSlideMat = new THREE.MeshStandardMaterial({ color: 0x1b1e23, roughness: 0.3, metalness: 0.88 });
  const anodizedGrayMat = new THREE.MeshStandardMaterial({ color: 0x2c3037, roughness: 0.36, metalness: 0.78 });
  const polyGripMat = new THREE.MeshStandardMaterial({
    color: 0x16181c,
    map: stippleTex,
    roughness: 0.88,
    metalness: 0.06,
  });
  const polymerTrimMat = new THREE.MeshStandardMaterial({ color: 0x131518, roughness: 0.76, metalness: 0.1 });
  const bronzeBarrelMat = new THREE.MeshStandardMaterial({ color: 0xa67a3e, roughness: 0.24, metalness: 0.92 });
  const chromeSteelMat = new THREE.MeshStandardMaterial({ color: 0xb2bac2, roughness: 0.18, metalness: 0.95 });

  // ==================== 1. SCULPTED STIPPLED POLYMER FRAME & GRIP MODULE ====================
  // Curved ergonomic beavertail, deep trigger undercut, flared magwell, 20-deg grip rake
  const gripPts: Array<[number, number]> = [
    [-0.072, 0.023],  // beavertail tip
    [-0.056, 0.024],  // frame tang top
    [0.104, 0.024],   // dust cover nose top
    [0.104, 0.002],   // dust cover nose bottom
    [0.04, 0.002],    // trigger guard front root
    [0.036, -0.036],  // trigger guard front corner
    [-0.015, -0.036], // trigger guard undercut
    [-0.025, -0.024], // high tang grip front
    [-0.044, -0.098], // front strap base
    [-0.048, -0.106], // front flared magwell lip
    [-0.09, -0.101],  // rear flared magwell lip
    [-0.084, -0.091], // backstrap heel
    [-0.065, -0.014], // palm swell arch
    [-0.082, 0.014],  // beavertail underside
  ];
  const frameMesh = new THREE.Mesh(createExtrudedProfile(gripPts, 0.022, 0.0038, 0.0034, 4), polyGripMat);
  root.add(frameMesh);

  // Molded Flared Tactical Magwell Collar
  const magwellMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.031, 0.012, 0.052),
    anodizedGrayMat
  );
  magwellMesh.position.set(0, -0.098, 0.068);
  root.add(magwellMesh);

  // Under-Rail Picatinny Dust Cover Slots
  for (let z = -0.055; z >= -0.095; z -= 0.012) {
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.021, 0.004, 0.005), polymerTrimMat);
    slot.position.set(0, -0.001, z);
    root.add(slot);
  }

  // Hollowed Trigger Well Detail + Curved Match Trigger
  const triggerMesh = new THREE.Mesh(new THREE.BoxGeometry(0.0045, 0.021, 0.0065), chromeSteelMat);
  triggerMesh.position.set(0, -0.012, -0.008);
  triggerMesh.rotation.x = 0.28;
  root.add(triggerMesh);

  // Ambidextrous Slide Stop, Takedown Lever & Magazine Release Button
  for (const s of [-1, 1]) {
    const slideStop = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.006, 0.024), anodizedGrayMat);
    slideStop.position.set(s * 0.0145, 0.023, 0.022);
    root.add(slideStop);
  }
  const takedownLever = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.008, 0.014), anodizedGrayMat);
  takedownLever.position.set(-0.015, 0.018, -0.028);
  root.add(takedownLever);
  const magRelease = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.006, 10), anodizedGrayMat);
  magRelease.rotation.z = Math.PI / 2;
  magRelease.position.set(-0.014, -0.014, 0.036);
  root.add(magRelease);

  // ==================== 2. FIXED BARREL & STAINLESS RECOIL SPRING GUIDE ROD ====================
  // Hooded Bronze Match Chamber (exposed in ejection port cutout when slide cycles!)
  const chamberHood = new THREE.Mesh(new THREE.BoxGeometry(0.0155, 0.014, 0.044), bronzeBarrelMat);
  chamberHood.position.set(0, 0.042, 0.0);
  root.add(chamberHood);

  // Threaded Bronze Match Barrel + Fluted Crown + Thread Protector
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0072, 0.0075, 0.145, 16), bronzeBarrelMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.04, -0.052);
  root.add(barrel);

  const threadCap = new THREE.Mesh(new THREE.CylinderGeometry(0.0086, 0.0086, 0.016, 16), anodizedGrayMat);
  threadCap.rotation.x = Math.PI / 2;
  threadCap.position.set(0, 0.04, -0.118);
  root.add(threadCap);

  // Bore hollow dark circle at muzzle tip
  const muzzleBore = new THREE.Mesh(new THREE.CircleGeometry(0.0046, 12), new THREE.MeshBasicMaterial({ color: 0x050506 }));
  muzzleBore.rotation.y = Math.PI;
  muzzleBore.position.set(0, 0.04, -0.1265);
  root.add(muzzleBore);

  // Full-length Brushed Stainless Recoil Guide Rod (dramatically visible under barrel when slide locks back!)
  const guideRod = new THREE.Mesh(new THREE.CylinderGeometry(0.0042, 0.0042, 0.088, 12), chromeSteelMat);
  guideRod.rotation.x = Math.PI / 2;
  guideRod.position.set(0, 0.029, -0.06);
  root.add(guideRod);

  // ==================== 3. RECIPROCATING CNC BEVELED SLIDE + EJECTION PORT + RMR + NIGHT SIGHTS ====================
  const boltRestZ = 0.0;
  const slideGroup = new THREE.Group();
  slideGroup.position.set(0, 0.025, boltRestZ);
  root.add(slideGroup);

  // Front Slide Nose (Z: -0.108 to -0.022)
  const slideFront = new THREE.Mesh(createSlideSegment(0.086), dlcSlideMat);
  slideFront.position.set(0, 0, -0.065);
  slideGroup.add(slideFront);

  // Left Wall Bridge beside Ejection Port (Z: -0.022 to +0.020)
  const portBridge = new THREE.Mesh(new THREE.BoxGeometry(0.0055, 0.024, 0.044), dlcSlideMat);
  portBridge.position.set(-0.011, 0.012, -0.001);
  slideGroup.add(portBridge);

  // Rear Slide Section (Z: +0.020 to +0.082)
  const slideRear = new THREE.Mesh(createSlideSegment(0.064), dlcSlideMat);
  slideRear.position.set(0, 0, 0.05);
  slideGroup.add(slideRear);

  // Machined Steel Striker Backplate at rear of slide (what you stare right at in 1st person!)
  const backplate = new THREE.Mesh(new THREE.BoxGeometry(0.021, 0.021, 0.004), anodizedGrayMat);
  backplate.position.set(0, 0.012, 0.0825);
  slideGroup.add(backplate);
  for (const hy of [-0.005, 0.0, 0.005]) {
    const ser = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.0018, 0.005), polymerTrimMat);
    ser.position.set(0, 0.012 + hy, 0.0835);
    slideGroup.add(ser);
  }

  // Angled Forward & Rear Slide Serration Grooves
  for (let z = 0.052; z <= 0.078; z += 0.006) {
    const groove = new THREE.Mesh(new THREE.BoxGeometry(0.0285, 0.017, 0.0022), polymerTrimMat);
    groove.position.set(0, 0.011, z);
    groove.rotation.x = -0.18;
    slideGroup.add(groove);
  }
  for (let z = -0.092; z <= -0.066; z += 0.0065) {
    const groove = new THREE.Mesh(new THREE.BoxGeometry(0.0285, 0.017, 0.0022), polymerTrimMat);
    groove.position.set(0, 0.011, z);
    groove.rotation.x = -0.18;
    slideGroup.add(groove);
  }

  // Suppressor-Height Blackout Iron Sights + Glowing Green Tritium 3-Dot Night Sights!
  const tritiumMat = new THREE.MeshBasicMaterial({ color: 0x4dff7e });
  const frontBlade = new THREE.Mesh(new THREE.BoxGeometry(0.0034, 0.0095, 0.011), dlcSlideMat);
  frontBlade.position.set(0, 0.0305, -0.098);
  slideGroup.add(frontBlade);
  const frontTritium = new THREE.Mesh(new THREE.SphereGeometry(0.0014, 8, 8), tritiumMat);
  frontTritium.position.set(0, 0.0332, -0.092);
  slideGroup.add(frontTritium);

  // Rear Dovetail U-Notch Sight
  for (const s of [-1, 1]) {
    const rPost = new THREE.Mesh(new THREE.BoxGeometry(0.0065, 0.0095, 0.011), dlcSlideMat);
    rPost.position.set(s * 0.0062, 0.0305, 0.072);
    slideGroup.add(rPost);
    const rTrit = new THREE.Mesh(new THREE.SphereGeometry(0.0013, 8, 8), tritiumMat);
    rTrit.position.set(s * 0.0058, 0.0332, 0.0778);
    slideGroup.add(rTrit);
  }

  // Trijicon RMR Machined Optic Housing + Curved Lens Hood + Coated Sapphire Glass + Crisp Dot
  const rmrBase = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.0065, 0.044), dlcSlideMat);
  rmrBase.position.set(0, 0.028, 0.041);
  slideGroup.add(rmrBase);

  // Arching CNC RMR Hood (smooth extruded cowl instead of flat wings!)
  const archPts = new THREE.Shape();
  archPts.moveTo(-0.0135, 0);
  archPts.lineTo(-0.0135, 0.012);
  archPts.quadraticCurveTo(-0.012, 0.022, 0, 0.022);
  archPts.quadraticCurveTo(0.012, 0.022, 0.0135, 0.012);
  archPts.lineTo(0.0135, 0);
  archPts.lineTo(0.01, 0);
  archPts.lineTo(0.01, 0.011);
  archPts.quadraticCurveTo(0.0085, 0.0185, 0, 0.0185);
  archPts.quadraticCurveTo(-0.0085, 0.0185, -0.01, 0.011);
  archPts.lineTo(-0.01, 0);
  archPts.closePath();
  const hoodGeo = new THREE.ExtrudeGeometry(archPts, {
    depth: 0.026,
    bevelEnabled: true,
    bevelThickness: 0.001,
    bevelSize: 0.0008,
    bevelSegments: 2,
    curveSegments: 10,
  });
  hoodGeo.translate(0, 0, -0.013);
  const rmrHood = new THREE.Mesh(hoodGeo, dlcSlideMat);
  rmrHood.position.set(0, 0.031, 0.037);
  slideGroup.add(rmrHood);

  const rmrLens = new THREE.Mesh(
    new THREE.PlaneGeometry(0.019, 0.016),
    new THREE.MeshBasicMaterial({
      color: 0x5ca4c4,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  rmrLens.position.set(0, 0.041, 0.032);
  slideGroup.add(rmrLens);

  const reticleMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(0.013, 0.013),
    new THREE.MeshBasicMaterial({
      map: mats.holoReticleMap,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  reticleMesh.position.set(0, 0.0415, 0.033);
  slideGroup.add(reticleMesh);

  // ==================== 4. SUREFIRE X300U-B WEAPON LIGHT ====================
  const x300Group = new THREE.Group();
  x300Group.position.set(0, -0.013, -0.068);
  root.add(x300Group);

  const railClamp = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.012, 0.048), dlcSlideMat);
  railClamp.position.set(0, 0.007, 0.005);
  x300Group.add(railClamp);

  // Dual side battery cylinders + main bezel
  for (const bx of [-0.0065, 0.0065]) {
    const bat = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0085, 0.056, 12), dlcSlideMat);
    bat.rotation.x = Math.PI / 2;
    bat.position.set(bx, -0.002, 0.006);
    x300Group.add(bat);
  }
  const head = new THREE.Mesh(new THREE.CylinderGeometry(0.0135, 0.012, 0.034, 16), anodizedGrayMat);
  head.rotation.x = Math.PI / 2;
  head.position.set(0, -0.001, -0.035);
  x300Group.add(head);

  const reflector = new THREE.Mesh(
    new THREE.CircleGeometry(0.011, 14),
    new THREE.MeshBasicMaterial({ color: 0xeaf4ff })
  );
  reflector.rotation.y = Math.PI;
  reflector.position.set(0, -0.001, -0.0525);
  x300Group.add(reflector);

  // Rocker paddle switch beside trigger guard
  const paddle = new THREE.Mesh(new THREE.BoxGeometry(0.027, 0.01, 0.007), polymerTrimMat);
  paddle.position.set(0, -0.002, 0.037);
  x300Group.add(paddle);

  const laserOrigin = new THREE.Object3D();
  laserOrigin.position.set(0, -0.014, -0.12);
  root.add(laserOrigin);

  // ==================== 5. 17+2 TACTICAL MAGAZINE (MAGPIVOT) ====================
  const magRestPos = new THREE.Vector3(0, -0.048, 0.052);
  const magPivot = new THREE.Group();
  magPivot.position.copy(magRestPos);

  const magInner = createPistolSpareMag();
  magPivot.add(magInner);
  root.add(magPivot);

  // ==================== 6. ANATOMICAL 3D GLOVED HANDS (THUMBS-FORWARD GRIP) ====================
  // Right shooting hand: wrist sits just behind & slightly right of lower backstrap, thumb on frame
  const rightArm = createArticulatedHandRig(
    true,
    mats.tacticalFabric,
    createPistolSpareMag(),
    new THREE.Vector3(0.028, -0.048, 0.118),
    new THREE.Euler(0.28, -0.22, 0.16),
    new THREE.Euler(-0.08, -0.06, 0.04)
  );
  // Adjust right index finger ready above/along trigger guard, thumb forward along frame
  rightArm.fingers.thumb.base.rotation.set(-0.06, 0.24, 0.18);
  rightArm.fingers.thumb.restBaseRot.copy(rightArm.fingers.thumb.base.rotation);
  rightArm.fingers.index.base.rotation.set(-0.22, -0.06, 0.08);
  rightArm.fingers.index.mid.rotation.set(-0.62, 0, 0);
  rightArm.fingers.index.restBaseRot.copy(rightArm.fingers.index.base.rotation);
  rightArm.fingers.index.restMidRot.copy(rightArm.fingers.index.mid.rotation);
  root.add(rightArm.root);

  // Left support hand: wraps snugly over right knuckles with thumb forward along dust cover rail!
  const leftArm = createArticulatedHandRig(
    false,
    mats.tacticalFabric,
    createPistolSpareMag(),
    new THREE.Vector3(-0.028, -0.05, 0.088),
    new THREE.Euler(0.32, 0.42, -0.58),
    new THREE.Euler(-0.12, 0.08, -0.08)
  );
  // Left thumb points forward along frame dust cover (classic thumbs-forward tactical pistol grip!)
  leftArm.fingers.thumb.base.rotation.set(0.18, -0.26, -0.15);
  leftArm.fingers.thumb.restBaseRot.copy(leftArm.fingers.thumb.base.rotation);
  root.add(leftArm.root);

  const muzzlePoint = new THREE.Object3D();
  muzzlePoint.position.set(0, 0.04, -0.13);
  root.add(muzzlePoint);

  const ejectPoint = new THREE.Object3D();
  ejectPoint.position.set(0.015, 0.046, 0.0);
  root.add(ejectPoint);

  const muzzleFlash = createMuzzleFlashGroup();
  muzzleFlash.scale.setScalar(0.62);
  muzzleFlash.position.copy(muzzlePoint.position);
  root.add(muzzleFlash);

  const chargingHandle = new THREE.Object3D();

  return {
    root,
    magPivot,
    boltMesh: slideGroup,
    chargingHandle,
    triggerMesh,
    leftArm,
    rightArm,
    muzzlePoint,
    ejectPoint,
    muzzleFlash,
    reticleMesh,
    laserOrigin,
    boltRestZ,
    chargingRestZ: 0,
    magRestPos,
  };
}

/**
 * MK18 CQBR Rifle upgraded with the same anatomical 3D HandRigs & zero cheat fill lights!
 */
export function buildDetailedCarbine(mats: PBRMaterialSet): WeaponModelParts {
  const root = new THREE.Group();

  const stippleTex = createStippleCanvasTexture();
  const receiverSteel = new THREE.MeshStandardMaterial({ color: 0x1c1f24, roughness: 0.34, metalness: 0.84 });
  const anodizedTan = new THREE.MeshStandardMaterial({ color: 0x6b5d47, roughness: 0.52, metalness: 0.32 });
  const darkPolymer = new THREE.MeshStandardMaterial({ color: 0x17191c, map: stippleTex, roughness: 0.82, metalness: 0.08 });
  const chromeSteel = new THREE.MeshStandardMaterial({ color: 0x9aa3ab, roughness: 0.2, metalness: 0.94 });

  // 1. Sculpted AR-15 Lower & Upper Receiver
  const lowerPts: Array<[number, number]> = [
    [-0.125, -0.005],
    [0.105, -0.005],
    [0.108, -0.052],
    [0.038, -0.056],
    [0.025, -0.044],
    [-0.035, -0.044],
    [-0.058, -0.03],
    [-0.115, -0.022],
  ];
  const lowerMesh = new THREE.Mesh(createExtrudedProfile(lowerPts, 0.034, 0.0025, 0.002), receiverSteel);
  lowerMesh.position.set(0, 0.015, 0);
  root.add(lowerMesh);

  const triggerMesh = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.022, 0.008), chromeSteel);
  triggerMesh.position.set(0, -0.016, 0.008);
  triggerMesh.rotation.x = 0.25;
  root.add(triggerMesh);

  const upperPts: Array<[number, number]> = [
    [-0.125, 0.0],
    [0.105, 0.0],
    [0.105, 0.044],
    [-0.118, 0.044],
    [-0.132, 0.032],
  ];
  const upperMesh = new THREE.Mesh(createExtrudedProfile(upperPts, 0.036, 0.002, 0.002), receiverSteel);
  upperMesh.position.set(0, 0.012, 0);
  root.add(upperMesh);

  const deflector = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.012, 0.024, 6), receiverSteel);
  deflector.rotation.z = Math.PI / 2;
  deflector.position.set(0.022, 0.032, 0.035);
  root.add(deflector);

  const forwardAssist = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.008, 0.028, 8), receiverSteel);
  forwardAssist.rotation.x = Math.PI / 2.2;
  forwardAssist.position.set(0.022, 0.022, 0.068);
  root.add(forwardAssist);

  // 2. DD RIS-II Handguard + Top Picatinny Rail
  const handguard = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.26, 8), anodizedTan);
  handguard.rotation.x = Math.PI / 2;
  handguard.rotation.y = Math.PI / 8;
  handguard.position.set(0, 0.03, -0.235);
  root.add(handguard);

  const railSpine = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.008, 0.475), receiverSteel);
  railSpine.position.set(0, 0.058, -0.13);
  root.add(railSpine);

  for (let z = 0.09; z >= -0.355; z -= 0.016) {
    const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.004, 0.008), receiverSteel);
    tooth.position.set(0, 0.064, z);
    root.add(tooth);
  }

  // 3. Heavy Barrel + SureFire RC2 Suppressor
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0105, 0.012, 0.21, 14), receiverSteel);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.031, -0.41);
  root.add(barrel);

  const supProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.02, 0.0),
    new THREE.Vector2(0.021, 0.02),
    new THREE.Vector2(0.0185, 0.024),
    new THREE.Vector2(0.0185, 0.145),
    new THREE.Vector2(0.02, 0.15),
    new THREE.Vector2(0.02, 0.165),
    new THREE.Vector2(0.011, 0.168),
    new THREE.Vector2(0.008, 0.162),
  ];
  const supGeo = new THREE.LatheGeometry(supProfile, 18);
  supGeo.rotateX(-Math.PI / 2);
  const suppressor = new THREE.Mesh(supGeo, anodizedTan);
  suppressor.position.set(0, 0.031, -0.48);
  root.add(suppressor);

  // 4. Grips & Stock
  const gripPts: Array<[number, number]> = [
    [-0.018, 0.0],
    [0.024, 0.0],
    [0.01, -0.095],
    [-0.034, -0.1],
  ];
  const grip = new THREE.Mesh(createExtrudedProfile(gripPts, 0.028, 0.003, 0.003), darkPolymer);
  grip.position.set(0, -0.012, 0.088);
  root.add(grip);

  const afgPts: Array<[number, number]> = [
    [-0.024, 0.0],
    [0.026, 0.0],
    [0.018, -0.072],
    [-0.006, -0.076],
  ];
  const foregrip = new THREE.Mesh(createExtrudedProfile(afgPts, 0.026, 0.003, 0.002), darkPolymer);
  foregrip.position.set(0, 0.005, -0.255);
  root.add(foregrip);

  const bufferTube = new THREE.Mesh(new THREE.CylinderGeometry(0.0175, 0.0175, 0.19, 14), receiverSteel);
  bufferTube.rotation.x = Math.PI / 2;
  bufferTube.position.set(0, 0.032, 0.21);
  root.add(bufferTube);

  const stockPts: Array<[number, number]> = [
    [-0.145, 0.02],
    [0.01, 0.02],
    [0.01, -0.02],
    [-0.05, -0.052],
    [-0.145, -0.095],
  ];
  const stockMesh = new THREE.Mesh(createExtrudedProfile(stockPts, 0.044, 0.004, 0.003), anodizedTan);
  stockMesh.position.set(0, 0.024, 0.16);
  root.add(stockMesh);

  // 5. Reciprocating Chrome Bolt & Charging Handle
  const boltRestZ = -0.02;
  const boltMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.078, 12), chromeSteel);
  boltMesh.rotation.x = Math.PI / 2;
  boltMesh.position.set(0.011, 0.031, boltRestZ);
  root.add(boltMesh);

  const chargingRestZ = 0.125;
  const chargingHandle = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.012, 0.024), receiverSteel);
  chargingHandle.position.set(0, 0.05, chargingRestZ);
  root.add(chargingHandle);

  // 6. EOTech EXPS3 Holographic Optic
  const opticMount = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.015, 0.076), anodizedTan);
  opticMount.position.set(0, 0.071, -0.018);
  root.add(opticMount);
  const hoodLeft = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.048, 0.06), anodizedTan);
  hoodLeft.position.set(-0.02, 0.098, -0.022);
  root.add(hoodLeft);
  const hoodRight = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.048, 0.06), anodizedTan);
  hoodRight.position.set(0.02, 0.098, -0.022);
  root.add(hoodRight);
  const hoodTop = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.006, 0.06), anodizedTan);
  hoodTop.position.set(0, 0.122, -0.022);
  root.add(hoodTop);

  const reticleMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(0.022, 0.022),
    new THREE.MeshBasicMaterial({
      map: mats.holoReticleMap,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  reticleMesh.position.set(0, 0.093, -0.024);
  root.add(reticleMesh);

  // 7. PEQ-15 & SureFire M600 Flashlight + Cable
  const peqBody = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.021, 0.078), anodizedTan);
  peqBody.position.set(0.006, 0.075, -0.305);
  root.add(peqBody);
  const laserOrigin = new THREE.Object3D();
  laserOrigin.position.set(0.022, 0.076, -0.354);
  root.add(laserOrigin);

  const flashProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.012, 0.0),
    new THREE.Vector2(0.012, 0.075),
    new THREE.Vector2(0.016, 0.082),
    new THREE.Vector2(0.016, 0.115),
    new THREE.Vector2(0.013, 0.115),
  ];
  const flashGeo = new THREE.LatheGeometry(flashProfile, 14);
  flashGeo.rotateX(-Math.PI / 2);
  const flashBody = new THREE.Mesh(flashGeo, darkPolymer);
  flashBody.position.set(0.034, 0.026, -0.27);
  root.add(flashBody);

  const flashLens = new THREE.Mesh(
    new THREE.CircleGeometry(0.0125, 12),
    new THREE.MeshBasicMaterial({ color: 0xe6f2ff })
  );
  flashLens.rotation.y = Math.PI;
  flashLens.position.set(0.034, 0.026, -0.386);
  root.add(flashLens);

  // 8. Curved PMAG
  const magRestPos = new THREE.Vector3(0, -0.092, -0.062);
  const magPivot = new THREE.Group();
  magPivot.position.copy(magRestPos);
  magPivot.add(createRifleSpareMag(mats));
  root.add(magPivot);

  // 9. Anatomical 3D Hands (Trigger grip + C-clamp on handguard)
  const rightArm = createArticulatedHandRig(
    true,
    mats.tacticalFabric,
    createRifleSpareMag(mats),
    new THREE.Vector3(0.028, -0.048, 0.148),
    new THREE.Euler(0.28, -0.22, 0.16),
    new THREE.Euler(-0.08, -0.06, 0.04)
  );
  root.add(rightArm.root);

  const leftArm = createArticulatedHandRig(
    false,
    mats.tacticalFabric,
    createRifleSpareMag(mats),
    new THREE.Vector3(-0.028, -0.008, -0.178),
    new THREE.Euler(0.05, 0.42, -0.92),
    new THREE.Euler(-0.06, 0.12, -0.06)
  );
  // C-clamp left thumb resting over top rail behind PEQ
  leftArm.fingers.thumb.base.rotation.set(0.14, -0.12, -0.22);
  leftArm.fingers.thumb.restBaseRot.copy(leftArm.fingers.thumb.base.rotation);
  root.add(leftArm.root);

  const muzzlePoint = new THREE.Object3D();
  muzzlePoint.position.set(0, 0.031, -0.66);
  root.add(muzzlePoint);

  const ejectPoint = new THREE.Object3D();
  ejectPoint.position.set(0.028, 0.032, -0.015);
  root.add(ejectPoint);

  const muzzleFlash = createMuzzleFlashGroup();
  muzzleFlash.position.copy(muzzlePoint.position);
  root.add(muzzleFlash);

  return {
    root,
    magPivot,
    boltMesh,
    chargingHandle,
    triggerMesh,
    leftArm,
    rightArm,
    muzzlePoint,
    ejectPoint,
    muzzleFlash,
    reticleMesh,
    laserOrigin,
    boltRestZ,
    chargingRestZ,
    magRestPos,
  };
}
