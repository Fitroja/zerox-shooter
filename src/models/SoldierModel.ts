import * as THREE from 'three';

export interface SoldierRig {
  group: THREE.Group;
  bodyPivot: THREE.Group;
  headGroup: THREE.Group;
  torsoGroup: THREE.Group;
  leftLegPivot: THREE.Group;
  leftShinPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  rightShinPivot: THREE.Group;
  armsPivot: THREE.Group;
  muzzleFlash: THREE.Group;
  flashlight: THREE.SpotLight | null;
  hitMeshes: THREE.Mesh[];
}

export interface SoldierSharedMaterials {
  jacket: THREE.MeshStandardMaterial;
  vest: THREE.MeshStandardMaterial;
  pants: THREE.MeshStandardMaterial;
  helmet: THREE.MeshStandardMaterial;
  mask: THREE.MeshStandardMaterial;
  goggles: THREE.MeshStandardMaterial;
  boots: THREE.MeshStandardMaterial;
  gunMetal: THREE.MeshStandardMaterial;
  gunWood: THREE.MeshStandardMaterial;
  pouch: THREE.MeshStandardMaterial;
}

export function createSoldierMaterials(): SoldierSharedMaterials {
  return {
    jacket: new THREE.MeshStandardMaterial({ color: 0x333934, roughness: 0.86, metalness: 0.04 }),
    vest: new THREE.MeshStandardMaterial({ color: 0x1e211d, roughness: 0.78, metalness: 0.08 }),
    pants: new THREE.MeshStandardMaterial({ color: 0x26292d, roughness: 0.88, metalness: 0.03 }),
    helmet: new THREE.MeshStandardMaterial({ color: 0x252822, roughness: 0.5, metalness: 0.32 }),
    mask: new THREE.MeshStandardMaterial({ color: 0x121314, roughness: 0.94 }),
    goggles: new THREE.MeshStandardMaterial({
      color: 0x161f22,
      emissive: 0x000000,
      emissiveIntensity: 0.0,
      roughness: 0.18,
      metalness: 0.5,
    }),
    boots: new THREE.MeshStandardMaterial({ color: 0x161514, roughness: 0.72, metalness: 0.1 }),
    gunMetal: new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.38, metalness: 0.82 }),
    gunWood: new THREE.MeshStandardMaterial({ color: 0x5c3c24, roughness: 0.7 }),
    pouch: new THREE.MeshStandardMaterial({ color: 0x3f3c2e, roughness: 0.82, metalness: 0.05 }),
  };
}

export function buildSculptedSoldier(
  id: number,
  mats: SoldierSharedMaterials,
  hasFlashlight: boolean
): SoldierRig {
  const group = new THREE.Group();
  const bodyPivot = new THREE.Group();
  group.add(bodyPivot);

  const hitMeshes: THREE.Mesh[] = [];
  const reg = (mesh: THREE.Mesh, hitbox: 'head' | 'torso' | 'limb') => {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.enemyId = id;
    mesh.userData.hitbox = hitbox;
    hitMeshes.push(mesh);
  };

  // ==================== LEGS (ARTICULATED THIGH + KNEE + SHIN + BOOT) ====================
  const makeLeg = (xSign: number): { hip: THREE.Group; knee: THREE.Group } => {
    const hip = new THREE.Group();
    hip.position.set(xSign * 0.125, 0.9, 0);
    bodyPivot.add(hip);

    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.088, 0.28, 6, 10), mats.pants);
    thigh.position.set(0, -0.21, 0);
    hip.add(thigh);
    reg(thigh, 'limb');

    // Drop-leg tactical holster / thigh pouch
    if (xSign > 0) {
      const holster = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, 0.1), mats.vest);
      holster.position.set(0.085, -0.2, 0.01);
      hip.add(holster);
    }

    const knee = new THREE.Group();
    knee.position.set(0, -0.43, 0);
    hip.add(knee);

    // Hard-shell tactical knee pad
    const kneePad = new THREE.Mesh(new THREE.SphereGeometry(0.068, 10, 8), mats.helmet);
    kneePad.scale.set(0.95, 1.15, 0.75);
    kneePad.position.set(0, 0, 0.045);
    knee.add(kneePad);

    const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.27, 6, 10), mats.pants);
    shin.position.set(0, -0.2, 0);
    knee.add(shin);
    reg(shin, 'limb');

    // Combat Boot (Ankle cuff + Boot foot)
    const bootUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.075, 0.13, 10), mats.boots);
    bootUpper.position.set(0, -0.37, 0);
    knee.add(bootUpper);

    const bootSole = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.075, 0.24), mats.boots);
    bootSole.position.set(0, -0.43, 0.045);
    knee.add(bootSole);

    return { hip, knee };
  };

  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);

  // ==================== TORSO, PELVIS & PLATE CARRIER ====================
  const torsoGroup = new THREE.Group();
  torsoGroup.position.set(0, 0.92, 0);
  bodyPivot.add(torsoGroup);

  const pelvis = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.16, 0.18, 12), mats.pants);
  pelvis.scale.set(1.15, 1, 0.8);
  pelvis.position.set(0, 0.04, 0);
  torsoGroup.add(pelvis);
  reg(pelvis, 'torso');

  // Battle belt with dump pouch & IFAK
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.185, 0.185, 0.065, 14), mats.vest);
  belt.scale.set(1.16, 1, 0.82);
  belt.position.set(0, 0.08, 0);
  torsoGroup.add(belt);

  // Upper chest/ribcage
  const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.185, 0.26, 8, 12), mats.jacket);
  chest.scale.set(1.18, 1, 0.78);
  chest.position.set(0, 0.34, 0);
  torsoGroup.add(chest);
  reg(chest, 'torso');

  // Crye JPC Plate Carrier Front & Back Plates + Shoulder Straps
  const frontPlate = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.065), mats.vest);
  frontPlate.position.set(0, 0.36, 0.135);
  torsoGroup.add(frontPlate);
  reg(frontPlate, 'torso');

  const backPlate = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.36, 0.075), mats.vest);
  backPlate.position.set(0, 0.36, -0.13);
  torsoGroup.add(backPlate);
  reg(backPlate, 'torso');

  // 3 Front AK Magazine Pouches + Admin Pouch
  for (let p = -1; p <= 1; p++) {
    const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.145, 0.052), mats.pouch);
    pouch.position.set(p * 0.092, 0.27, 0.175);
    torsoGroup.add(pouch);
  }
  const adminPouch = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.09, 0.038), mats.pouch);
  adminPouch.position.set(0, 0.42, 0.175);
  torsoGroup.add(adminPouch);

  // Shoulder straps & PRC-152 Radio + Whip Antenna
  for (const s of [-1, 1]) {
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.045, 0.28), mats.vest);
    strap.position.set(s * 0.125, 0.56, 0);
    torsoGroup.add(strap);
  }

  const radio = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.14, 0.045), mats.gunMetal);
  radio.position.set(-0.18, 0.41, 0.11);
  torsoGroup.add(radio);

  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.006, 0.34, 6), mats.gunMetal);
  antenna.position.set(-0.18, 0.62, 0.1);
  antenna.rotation.z = 0.08;
  torsoGroup.add(antenna);

  // Rear Hydration Assault Pack
  const pack = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.32, 0.11), mats.pouch);
  pack.position.set(0, 0.36, -0.2);
  torsoGroup.add(pack);

  // ==================== HEAD, BALACLAVA, FAST HELMET & PVS-31 NVG ====================
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.68, 0.01);
  torsoGroup.add(headGroup);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.08, 0.1, 10), mats.mask);
  neck.position.set(0, -0.05, 0);
  headGroup.add(neck);

  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.115, 14, 12), mats.mask);
  skull.scale.set(0.92, 1.12, 1.02);
  skull.position.set(0, 0.06, 0);
  headGroup.add(skull);
  reg(skull, 'head');

  // FAST High-Cut Ballistic Helmet Shell
  const helmetShell = new THREE.Mesh(
    new THREE.SphereGeometry(0.132, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
    mats.helmet
  );
  helmetShell.position.set(0, 0.078, -0.005);
  helmetShell.rotation.x = -0.14;
  headGroup.add(helmetShell);
  reg(helmetShell, 'head');

  // Comms Ear Cups (Peltor style) + Helmet Side Rails
  for (const s of [-1, 1]) {
    const earCup = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.036, 12), mats.vest);
    earCup.rotation.z = Math.PI / 2;
    earCup.position.set(s * 0.125, 0.045, -0.01);
    headGroup.add(earCup);
  }

  // NVG Shroud + Dual-Tube PVS-31 Night Vision Goggles
  const nvgMount = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.05, 0.03), mats.gunMetal);
  nvgMount.position.set(0, 0.125, 0.13);
  headGroup.add(nvgMount);

  const nvgBridge = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.02, 0.025), mats.gunMetal);
  nvgBridge.position.set(0, 0.09, 0.165);
  headGroup.add(nvgBridge);

  for (const s of [-1, 1]) {
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.023, 0.088, 10), mats.gunMetal);
    tube.rotation.x = Math.PI / 2;
    tube.position.set(s * 0.036, 0.075, 0.165);
    headGroup.add(tube);

    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.017, 10), mats.goggles);
    lens.position.set(s * 0.036, 0.075, 0.21);
    headGroup.add(lens);
  }

  // ==================== ARMS & SCULPTED AK-105 TACTICAL CARBINE ====================
  const armsPivot = new THREE.Group();
  armsPivot.position.set(0, 0.47, 0.03);
  torsoGroup.add(armsPivot);

  // Right Shoulder + Upper Arm + Forearm
  const rShoulder = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), mats.jacket);
  rShoulder.position.set(0.24, 0.0, 0);
  armsPivot.add(rShoulder);

  const rUpperArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.062, 0.22, 6, 10), mats.jacket);
  rUpperArm.position.set(0.25, -0.1, 0.08);
  rUpperArm.rotation.x = 0.72;
  armsPivot.add(rUpperArm);
  reg(rUpperArm, 'limb');

  const rForearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.22, 6, 10), mats.jacket);
  rForearm.position.set(0.17, -0.14, 0.26);
  rForearm.rotation.set(1.45, 0, -0.45);
  armsPivot.add(rForearm);

  // Left Shoulder + Upper Arm + Forearm reaching forward onto handguard
  const lShoulder = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), mats.jacket);
  lShoulder.position.set(-0.24, 0.0, 0);
  armsPivot.add(lShoulder);

  const lUpperArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.062, 0.22, 6, 10), mats.jacket);
  lUpperArm.position.set(-0.23, -0.1, 0.12);
  lUpperArm.rotation.set(0.95, 0, -0.25);
  armsPivot.add(lUpperArm);
  reg(lUpperArm, 'limb');

  const lForearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.24, 6, 10), mats.jacket);
  lForearm.position.set(-0.08, -0.12, 0.36);
  lForearm.rotation.set(1.52, 0, 0.62);
  armsPivot.add(lForearm);

  // Sculpted AK-105 Carbine (+Z forward)
  const akGroup = new THREE.Group();
  akGroup.position.set(0.06, -0.1, 0.34);
  armsPivot.add(akGroup);

  const akReceiver = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.075, 0.28), mats.gunMetal);
  akGroup.add(akReceiver);

  const akDustCover = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.022, 0.26, 8, 1, false, 0, Math.PI), mats.gunMetal);
  akDustCover.rotation.z = Math.PI / 2;
  akDustCover.rotation.y = Math.PI / 2;
  akDustCover.position.set(0, 0.036, -0.01);
  akGroup.add(akDustCover);

  const akHandguard = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.055, 0.2), mats.gunWood);
  akHandguard.position.set(0, 0.01, 0.24);
  akGroup.add(akHandguard);

  const akStock = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.085, 0.23), mats.vest);
  akStock.position.set(0, -0.01, -0.25);
  akGroup.add(akStock);

  const akGrip = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.095, 0.04), mats.vest);
  akGrip.position.set(0, -0.075, -0.09);
  akGrip.rotation.x = -0.3;
  akGroup.add(akGrip);

  const akBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.012, 0.26, 10), mats.gunMetal);
  akBarrel.rotation.x = Math.PI / 2;
  akBarrel.position.set(0, 0.012, 0.44);
  akGroup.add(akBarrel);

  const akBrake = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.015, 0.065, 10), mats.gunMetal);
  akBrake.rotation.x = Math.PI / 2;
  akBrake.position.set(0, 0.012, 0.58);
  akGroup.add(akBrake);

  // Curved Bakelite AK Mag (two angled segments)
  const akMagTop = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.1, 0.062), mats.gunWood);
  akMagTop.position.set(0, -0.07, 0.06);
  akMagTop.rotation.x = -0.18;
  akGroup.add(akMagTop);

  const akMagBot = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.1, 0.06), mats.gunWood);
  akMagBot.position.set(0, -0.15, 0.09);
  akMagBot.rotation.x = -0.45;
  akGroup.add(akMagBot);

  // Muzzle Flash
  const muzzleFlash = new THREE.Group();
  const flashMat = new THREE.MeshBasicMaterial({
    color: 0xffcf6e,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  for (let i = 0; i < 3; i++) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.08), flashMat);
    p.rotation.z = (i * Math.PI) / 3;
    muzzleFlash.add(p);
  }
  muzzleFlash.position.set(0, 0.012, 0.63);
  muzzleFlash.visible = false;
  akGroup.add(muzzleFlash);

  // Blackout compound: no ambient/enemy spot beams so only player's tactical flashlight & fires light the dark
  const flashlight: THREE.SpotLight | null = null;
  void hasFlashlight;

  return {
    group,
    bodyPivot,
    headGroup,
    torsoGroup,
    leftLegPivot: leftLeg.hip,
    leftShinPivot: leftLeg.knee,
    rightLegPivot: rightLeg.hip,
    rightShinPivot: rightLeg.knee,
    armsPivot,
    muzzleFlash,
    flashlight,
    hitMeshes,
  };
}
