import * as THREE from 'three';
import { GLTFLoader, GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { buildTacticalMK18Parts } from './TacticalMK18Builder';
import { mergeStaticMeshesInGroup } from '../graphics/GeometryMerge';

export interface PistolRigInstance {
  root: THREE.Group;
  modelScene: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  actions: {
    idle: THREE.AnimationAction;
    shoot: THREE.AnimationAction;
    reload: THREE.AnimationAction;
    reloadEmpty: THREE.AnimationAction;
    inspect: THREE.AnimationAction;
  };
  muzzleAnchor: THREE.Object3D;
  flashlightMount: THREE.Object3D;
  flashlightAim: THREE.Object3D;
  slideNode: THREE.Object3D | null;
  triggerNode: THREE.Object3D | null;
  slideRestZ: number;
}

export interface RifleRigInstance {
  root: THREE.Group;
  modelScene: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  actions: {
    idle: THREE.AnimationAction;
    shoot: THREE.AnimationAction;
    reload: THREE.AnimationAction;
  };
  muzzleAnchor: THREE.Object3D;
  flashlightMount: THREE.Object3D;
  flashlightAim: THREE.Object3D;
}

export interface SoldierRigInstance {
  group: THREE.Group;
  modelRoot: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  actions: {
    idle: THREE.AnimationAction;
    walk: THREE.AnimationAction;
    run: THREE.AnimationAction;
  };
  headBone: THREE.Object3D | null;
  faceAnchor: THREE.Object3D;
  spineBone: THREE.Object3D | null;
  rightArmBone: THREE.Object3D | null;
  rightForeArmBone: THREE.Object3D | null;
  rightHandBone: THREE.Object3D | null;
  leftArmBone: THREE.Object3D | null;
  leftForeArmBone: THREE.Object3D | null;
  muzzleAnchor: THREE.Object3D;
  flashlightOrigin: THREE.Object3D;
  flashlightTarget: THREE.Object3D;
  flashlightLens: THREE.Mesh;
  hitMeshes: { mesh: THREE.Object3D; zone: 'head' | 'torso' | 'limb' }[];
}

const ARM_BONE_FILTER = new Set([
  'mixamorigRightShoulder',
  'mixamorigRightArm',
  'mixamorigRightForeArm',
  'mixamorigRightHand',
  'mixamorigLeftShoulder',
  'mixamorigLeftArm',
  'mixamorigLeftForeArm',
  'mixamorigLeftHand',
  'mixamorig:RightShoulder',
  'mixamorig:RightArm',
  'mixamorig:RightForeArm',
  'mixamorig:RightHand',
  'mixamorig:LeftShoulder',
  'mixamorig:LeftArm',
  'mixamorig:LeftForeArm',
  'mixamorig:LeftHand',
]);

export const ASYLUM_PROP_IDS = [
  'modular_industrial_pipes_01',
  'mounted_fluorescent_lights',
  'caged_hanging_light',
  'old_bed_frame',
  'wheelchair_01',
  'medical_box',
  'power_box_01',
] as const;

export type AsylumPropId = (typeof ASYLUM_PROP_IDS)[number];

class AssetLibrary {
  private loader = new GLTFLoader();
  private loadPromise: Promise<void> | null = null;
  private asylumPropsPromise: Promise<void> | null = null;
  private loaded = false;

  private pistolGltf: GLTF | null = null;
  private rifleGltf: GLTF | null = null;
  private soldierGltf: GLTF | null = null;
  private asylumProps = new Map<string, GLTF>();

  private akmRigidTemplate: THREE.Group | null = null;

  private sharedHitMat = new THREE.MeshBasicMaterial({ visible: false });
  private sharedHeadHitGeo = new THREE.SphereGeometry(0.16, 8, 8);
  private sharedTorsoHitGeo = new THREE.BoxGeometry(0.46, 0.62, 0.34);
  private sharedLegsHitGeo = new THREE.BoxGeometry(0.48, 0.88, 0.36);
  private sharedFlashLensGeo = new THREE.CircleGeometry(0.02, 10);
  private sharedFlashLensMat = new THREE.MeshBasicMaterial({ color: 0xfffae6 });

  public preloadAll(): Promise<void> {
    if (this.loadPromise) return this.loadPromise;
    this.loadPromise = Promise.all([
      this.loadGltf('/models/leo_gun.glb').then((g) => {
        this.pistolGltf = g;
      }),
      this.loadGltf('/models/FpsRig.glb').then((g) => {
        this.rifleGltf = g;
        this.akmRigidTemplate = this.extractRigidAKM(g);
      }),
      this.loadGltf('/models/Soldier.glb').then((g) => {
        this.soldierGltf = g;
      }),
      this.preloadAsylumProps(),
    ])
      .then(() => {
        this.loaded = true;
      })
      .catch((err) => {
        console.error('GLB preload failed:', err);
      });
    return this.loadPromise;
  }

  public preloadAsylumProps(): Promise<void> {
    if (this.asylumPropsPromise) return this.asylumPropsPromise;
    this.asylumPropsPromise = Promise.allSettled(
      ASYLUM_PROP_IDS.map((id) =>
        this.loadGltf(`/asylum/models/${id}/${id}.gltf`).then((g) => {
          this.tuneDarkSceneMaterials(g.scene, false, 0.92);
          mergeStaticMeshesInGroup(g.scene, { disposeReplaced: true });
          this.asylumProps.set(id, g);
        })
      )
    ).then(() => undefined);
    return this.asylumPropsPromise;
  }

  public cloneAsylumProp(id: AsylumPropId): THREE.Object3D | null {
    const gltf = this.asylumProps.get(id);
    if (!gltf) return null;
    return gltf.scene.clone(true);
  }

  public isReady(): boolean {
    return this.loaded;
  }

  private loadGltf(url: string): Promise<GLTF> {
    return new Promise((resolve, reject) => {
      this.loader.load(url, resolve, undefined, reject);
    });
  }

  private tuneDarkSceneMaterials(obj: THREE.Object3D, isViewmodel: boolean, enemyDarken = 1.0): void {
    obj.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        mesh.frustumCulled = !isViewmodel;
        mesh.castShadow = !isViewmodel;
        mesh.receiveShadow = true;

        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!m) continue;
          const std = m as THREE.MeshStandardMaterial;
          if (std.isMeshStandardMaterial && !std.userData._darkTuned) {
            std.userData._darkTuned = true;
            // Without an env cubemap in pitch-black darkness, high metalness goes pure black;
            // cap metalness slightly so flashlight & fire specular highlights read sharply.
            if (std.metalness > 0.78) std.metalness = 0.72;
            std.roughness = THREE.MathUtils.clamp(std.roughness, 0.24, 0.88);
            if (enemyDarken < 0.99) {
              std.color.multiplyScalar(enemyDarken);
            }
            std.needsUpdate = true;
          }
        }
      }
    });
  }

  private buildRigidAKMParts(
    gltf: GLTF,
    isViewmodel: boolean
  ): { gunGroup: THREE.Group; magGroup: THREE.Group } {
    const gunGroup = new THREE.Group();
    const magGroup = new THREE.Group();
    gunGroup.name = 'AKM_Body_Chassis';
    magGroup.name = 'AKM_Bakelite_Mag';

    // Convert FpsRig AKM_model axes into camera-meter coordinates (+X right, +Y up, -Z forward, det = +1)
    const akmToCamBasis = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 1, 0)
    );
    const akmToCamQuat = new THREE.Quaternion().setFromRotationMatrix(akmToCamBasis);
    gunGroup.quaternion.copy(akmToCamQuat);
    magGroup.quaternion.copy(akmToCamQuat);

    const meshNodes: THREE.Mesh[] = [];
    const seen = new Set<THREE.Object3D>();
    gltf.scene.traverse((obj) => {
      if (obj.name.includes('AKM_model')) {
        if ((obj as THREE.Mesh).isMesh && !seen.has(obj)) {
          seen.add(obj);
          meshNodes.push(obj as THREE.Mesh);
        }
        obj.traverse((child) => {
          if ((child as THREE.Mesh).isMesh && !seen.has(child)) {
            seen.add(child);
            meshNodes.push(child as THREE.Mesh);
          }
        });
      }
    });

    const cloneViewMaterial = (srcMat: THREE.Material): THREE.Material => {
      if (!isViewmodel) return srcMat;
      const mat = srcMat.clone();
      const std = mat as THREE.MeshStandardMaterial;
      if (std.isMeshStandardMaterial) {
        const mn = (std.name || '').toLowerCase();
        if (mn.includes('wood')) {
          std.color.multiplyScalar(0.46);
          std.roughness = 0.72;
          std.metalness = 0.06;
        } else if (mn.includes('bakelite')) {
          std.color.multiplyScalar(0.58);
          std.roughness = 0.62;
        } else {
          if (std.metalness > 0.78) std.metalness = 0.68;
          std.roughness = THREE.MathUtils.clamp(std.roughness, 0.28, 0.88);
          std.color.multiplyScalar(0.68);
        }
        std.needsUpdate = true;
      }
      return mat;
    };

    for (const src of meshNodes) {
      const mat = isViewmodel
        ? Array.isArray(src.material)
          ? src.material.map(cloneViewMaterial)
          : cloneViewMaterial(src.material)
        : src.material;

      const staticMesh = new THREE.Mesh(src.geometry, mat);
      // Original AKM_model node scale ratios are [53.7, 37.6, 62.9]; convert to world meters (~0.87m length)
      staticMesh.scale.set(2.05, 1.44, 2.4);
      staticMesh.frustumCulled = !isViewmodel;
      staticMesh.castShadow = !isViewmodel;
      staticMesh.receiveShadow = true;

      const matName = Array.isArray(src.material)
        ? (src.material[0]?.name ?? '').toLowerCase()
        : (src.material?.name ?? '').toLowerCase();
      const isMagPart =
        matName.includes('bakelitemag') ||
        matName.includes('darkplastic') ||
        matName.includes('bullet');

      (isMagPart ? magGroup : gunGroup).add(staticMesh);
    }

    return { gunGroup, magGroup };
  }

  private extractRigidAKM(gltf: GLTF): THREE.Group {
    const template = new THREE.Group();
    const { gunGroup, magGroup } = this.buildRigidAKMParts(gltf, false);
    // Keep unrotated local children behavior expected by createSoldierInstance's hand-mount basis
    for (const parent of [gunGroup, magGroup]) {
      while (parent.children.length > 0) {
        template.add(parent.children[0]);
      }
    }
    return template;
  }

  public createPistolRig(): PistolRigInstance | null {
    if (!this.pistolGltf) return null;

    const root = new THREE.Group();
    const cloned = SkeletonUtils.clone(this.pistolGltf.scene);
    this.tuneDarkSceneMaterials(cloned, true, 0.94);

    // Sketchfab_model inside leo_gun.glb already embeds +90 deg X rotation and meter scaling; keep root transform unrotated.
    cloned.rotation.set(0, 0, 0);
    cloned.scale.setScalar(1.15);
    root.add(cloned);

    const mixer = new THREE.AnimationMixer(cloned);
    const sceneClip =
      THREE.AnimationClip.findByName(this.pistolGltf.animations, 'Scene') ?? this.pistolGltf.animations[0];

    // Lock idle onto the dead-level settled resting pose (frames 264..265) with subtle slow breathing oscillation (zero snap/jump)
    const idleClip = THREE.AnimationUtils.subclip(sceneClip, 'pistol_idle', 264, 265, 30);
    const shootClip = THREE.AnimationUtils.subclip(sceneClip, 'pistol_shoot', 1, 13, 30);
    const reloadClip = THREE.AnimationUtils.subclip(sceneClip, 'pistol_reload', 14, 82, 30);
    const reloadEmptyClip = THREE.AnimationUtils.subclip(sceneClip, 'pistol_reload_empty', 94, 159, 30);
    const inspectClip = THREE.AnimationUtils.subclip(sceneClip, 'pistol_inspect', 175, 240, 30);

    const idle = mixer.clipAction(idleClip);
    const shoot = mixer.clipAction(shootClip);
    const reload = mixer.clipAction(reloadClip);
    const reloadEmpty = mixer.clipAction(reloadEmptyClip);
    const inspect = mixer.clipAction(inspectClip);

    idle.setLoop(THREE.LoopPingPong, Infinity);
    idle.timeScale = 0.15;
    idle.play();

    for (const act of [shoot, reload, reloadEmpty, inspect]) {
      act.setLoop(THREE.LoopOnce, 1);
      act.clampWhenFinished = false;
    }

    // Evaluate initial idle pose cleanly
    mixer.update(0.05);

    const gunBase = cloned.getObjectByName('g17_base');
    const slideNode = cloned.getObjectByName('g17_slide') ?? null;
    const triggerNode = cloned.getObjectByName('g17_trigger') ?? null;

    // Attach muzzle anchor directly ahead of g17_base barrel crown (+Z local in g17_base, tracks recoil/anim)
    const muzzleAnchor = new THREE.Object3D();
    if (gunBase) {
      muzzleAnchor.position.set(0.0, 6.2, 18.2);
      gunBase.add(muzzleAnchor);
    } else {
      muzzleAnchor.position.set(0.0, 0.117, -0.4);
      root.add(muzzleAnchor);
    }

    // Prevent viewmodel hands/weapon from casting self-shadows from muzzle-tip SpotLight across the floor
    cloned.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = false;
      }
    });

    // Mount weapon flashlight cleanly ahead of the underbarrel Picatinny muzzle bezel on g17_base
    const flashlightMount = new THREE.Object3D();
    const flashlightAim = new THREE.Object3D();

    if (gunBase) {
      flashlightMount.position.set(0, 2.5, 20.5);
      gunBase.add(flashlightMount);
      // Level underbarrel rail beam direction straight forward (-Z in camera view space)
      flashlightAim.position.set(0, 2.2, 500);
      gunBase.add(flashlightAim);
    } else {
      flashlightMount.position.set(0.0, 0.078, -0.43);
      root.add(flashlightMount);
      flashlightAim.position.set(0.0, 0.078, -5.0);
      root.add(flashlightAim);
    }

    return {
      root,
      modelScene: cloned,
      mixer,
      actions: { idle, shoot, reload, reloadEmpty, inspect },
      muzzleAnchor,
      flashlightMount,
      flashlightAim,
      slideNode,
      triggerNode,
      slideRestZ: slideNode ? slideNode.position.z : 3.872,
    };
  }

  private solveLeftArmHandguardIK(
    root: THREE.Group,
    cloned: THREE.Object3D,
    targetWristRoot: THREE.Vector3
  ): {
    jointBone: THREE.Object3D | null;
    leftShoulder: THREE.Object3D | null;
    rightShoulder: THREE.Object3D | null;
    rightIndex: THREE.Object3D | null;
  } {
    const jointBone = cloned.getObjectByName('Joint_01') ?? null;
    const leftShoulder = cloned.getObjectByName('L_arm_02') ?? null;
    const leftElbow = cloned.getObjectByName('L_elbow_03') ?? null;
    const leftWrist = cloned.getObjectByName('L_wrist_04') ?? null;
    const leftThumb = cloned.getObjectByName('L_thumb1_05') ?? null;
    const rightShoulder = cloned.getObjectByName('R_arm_026') ?? null;
    const rightIndex = cloned.getObjectByName('R_point1_033') ?? null;

    if (!jointBone || !leftShoulder || !leftElbow || !leftWrist) {
      return { jointBone, leftShoulder, rightShoulder, rightIndex };
    }

    root.updateMatrixWorld(true);

    // Shift L_arm_02 down-left so the forearm & thumb stay clearly below optic/iron sightlines
    const invJointWorld = new THREE.Matrix4().copy(jointBone.matrixWorld).invert();
    const desiredShoulderRoot = new THREE.Vector3(-0.21, -0.1, 0.16);
    leftShoulder.position.copy(desiredShoulderRoot.clone().applyMatrix4(invJointWorld));
    root.updateMatrixWorld(true);

    const origWristWorldQuat = new THREE.Quaternion();
    leftWrist.getWorldQuaternion(origWristWorldQuat);

    const S = new THREE.Vector3();
    const E = new THREE.Vector3();
    const W = new THREE.Vector3();
    leftShoulder.getWorldPosition(S);
    leftElbow.getWorldPosition(E);
    leftWrist.getWorldPosition(W);

    const l1 = S.distanceTo(E);
    const l2 = E.distanceTo(W);
    const dVec = targetWristRoot.clone().sub(S);
    const dist = THREE.MathUtils.clamp(dVec.length(), Math.abs(l1 - l2) + 0.005, l1 + l2 - 0.01);
    const uSW = dVec.normalize();

    const cosA = THREE.MathUtils.clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

    const poleWorld = new THREE.Vector3(-0.28, -0.26, -0.16);
    const bendDir = poleWorld.sub(S);
    bendDir.addScaledVector(uSW, -bendDir.dot(uSW)).normalize();

    const ENew = S.clone().addScaledVector(uSW, l1 * cosA).addScaledVector(bendDir, l1 * sinA);
    const WNew = S.clone().addScaledVector(uSW, dist);

    // Rotate upper arm toward solved elbow
    const qJointWorld = new THREE.Quaternion();
    jointBone.getWorldQuaternion(qJointWorld);
    const qShoulderOld = new THREE.Quaternion();
    leftShoulder.getWorldQuaternion(qShoulderOld);
    const qShoulderDelta = new THREE.Quaternion().setFromUnitVectors(
      E.clone().sub(S).normalize(),
      ENew.clone().sub(S).normalize()
    );
    const qShoulderNew = qShoulderDelta.multiply(qShoulderOld);
    leftShoulder.quaternion.copy(qJointWorld.clone().invert().multiply(qShoulderNew));
    root.updateMatrixWorld(true);

    // Rotate forearm toward target wrist
    const ENow = new THREE.Vector3();
    const WNow = new THREE.Vector3();
    leftElbow.getWorldPosition(ENow);
    leftWrist.getWorldPosition(WNow);
    const qShoulderCur = new THREE.Quaternion();
    leftShoulder.getWorldQuaternion(qShoulderCur);
    const qElbowOld = new THREE.Quaternion();
    leftElbow.getWorldQuaternion(qElbowOld);
    const qElbowDelta = new THREE.Quaternion().setFromUnitVectors(
      WNow.clone().sub(ENow).normalize(),
      WNew.clone().sub(ENow).normalize()
    );
    const qElbowNew = qElbowDelta.multiply(qElbowOld);
    leftElbow.quaternion.copy(qShoulderCur.clone().invert().multiply(qElbowNew));
    root.updateMatrixWorld(true);

    // Orient wrist into ergonomic handguard support grip without blocking sights
    const qElbowCur = new THREE.Quaternion();
    leftElbow.getWorldQuaternion(qElbowCur);
    const wristAdj = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(
        THREE.MathUtils.degToRad(-14),
        THREE.MathUtils.degToRad(-6),
        THREE.MathUtils.degToRad(-12),
        'YZX'
      )
    );
    const targetWristWorld = wristAdj.multiply(origWristWorldQuat);
    leftWrist.quaternion.copy(qElbowCur.clone().invert().multiply(targetWristWorld));
    root.updateMatrixWorld(true);

    // Rest left thumb cleanly along the upper-left rail wall below sight axis
    if (leftThumb && leftThumb.parent) {
      const qParentWorld = new THREE.Quaternion();
      leftThumb.parent.getWorldQuaternion(qParentWorld);
      const qThumbCur = new THREE.Quaternion();
      leftThumb.getWorldQuaternion(qThumbCur);
      const thumbAdj = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(THREE.MathUtils.degToRad(-14), 0, THREE.MathUtils.degToRad(22), 'XZY')
      );
      const qThumbTarget = thumbAdj.multiply(qThumbCur);
      leftThumb.quaternion.copy(qParentWorld.clone().invert().multiply(qThumbTarget));
      root.updateMatrixWorld(true);
    }

    return { jointBone, leftShoulder, rightShoulder, rightIndex };
  }

  private buildRifleAnimationClips(
    root: THREE.Group,
    gunMount: THREE.Group,
    magMount: THREE.Group,
    bones: {
      leftShoulder: THREE.Object3D | null;
      rightShoulder: THREE.Object3D | null;
      rightIndex: THREE.Object3D | null;
    },
    reloadDuration: number
  ): {
    idleClip: THREE.AnimationClip;
    shootClip: THREE.AnimationClip;
    reloadClip: THREE.AnimationClip;
  } {
    root.updateMatrixWorld(true);

    const gunRestPos = gunMount.position.clone();
    const gunRestQuat = gunMount.quaternion.clone();
    const magRestPos = magMount.position.clone();
    const magRestQuat = magMount.quaternion.clone();

    const makeWorldQuatHelper = (obj: THREE.Object3D | null) => {
      if (!obj || !obj.parent) return null;
      const baseWorldQ = new THREE.Quaternion();
      const invParentWorldQ = new THREE.Quaternion();
      obj.getWorldQuaternion(baseWorldQ);
      obj.parent.getWorldQuaternion(invParentWorldQ);
      invParentWorldQ.invert();
      return (rx: number, ry: number, rz: number): THREE.Quaternion => {
        const delta = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ'));
        const nextWorld = delta.multiply(baseWorldQ);
        return invParentWorldQ.clone().multiply(nextWorld);
      };
    };

    const lShoulderQ = makeWorldQuatHelper(bones.leftShoulder);
    const rShoulderQ = makeWorldQuatHelper(bones.rightShoulder);
    const rIndexQ = makeWorldQuatHelper(bones.rightIndex);

    const pushQuatTrack = (
      tracks: THREE.KeyframeTrack[],
      name: string,
      times: number[],
      quats: THREE.Quaternion[]
    ) => {
      const flat: number[] = [];
      for (const q of quats) flat.push(q.x, q.y, q.z, q.w);
      tracks.push(new THREE.QuaternionKeyframeTrack(name, times, flat));
    };

    const pushVecTrack = (
      tracks: THREE.KeyframeTrack[],
      name: string,
      times: number[],
      vecs: THREE.Vector3[]
    ) => {
      const flat: number[] = [];
      for (const v of vecs) flat.push(v.x, v.y, v.z);
      tracks.push(new THREE.VectorKeyframeTrack(name, times, flat));
    };

    // 1. Subtle breathing idle clip (exact closure at t=0 and t=2.4 for zero loop hitch)
    const idleTimes = [0, 0.6, 1.2, 1.8, 2.4];
    const idleGunPos: THREE.Vector3[] = [];
    const idleGunQ: THREE.Quaternion[] = [];
    const idleMagPos: THREE.Vector3[] = [];
    const idleMagQ: THREE.Quaternion[] = [];
    const idleLQ: THREE.Quaternion[] = [];
    const idleRQ: THREE.Quaternion[] = [];

    for (const t of idleTimes) {
      const s = Math.sin((t / 2.4) * Math.PI * 2);
      const offsetPos = new THREE.Vector3(s * 0.0004, s * 0.001, Math.abs(s) * 0.0005);
      const dQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(s * 0.0025, s * 0.0015, -s * 0.002));
      idleGunPos.push(gunRestPos.clone().add(offsetPos));
      idleMagPos.push(magRestPos.clone().add(offsetPos));
      idleGunQ.push(gunRestQuat.clone().multiply(dQ));
      idleMagQ.push(magRestQuat.clone().multiply(dQ));
      if (lShoulderQ) idleLQ.push(lShoulderQ(s * 0.004, 0, s * 0.002));
      if (rShoulderQ) idleRQ.push(rShoulderQ(s * 0.004, 0, -s * 0.002));
    }

    const idleTracks: THREE.KeyframeTrack[] = [];
    pushVecTrack(idleTracks, `${gunMount.name}.position`, idleTimes, idleGunPos);
    pushQuatTrack(idleTracks, `${gunMount.name}.quaternion`, idleTimes, idleGunQ);
    pushVecTrack(idleTracks, `${magMount.name}.position`, idleTimes, idleMagPos);
    pushQuatTrack(idleTracks, `${magMount.name}.quaternion`, idleTimes, idleMagQ);
    if (bones.leftShoulder) pushQuatTrack(idleTracks, `${bones.leftShoulder.name}.quaternion`, idleTimes, idleLQ);
    if (bones.rightShoulder) pushQuatTrack(idleTracks, `${bones.rightShoulder.name}.quaternion`, idleTimes, idleRQ);

    // 2. Crisp mechanical recoil + trigger pull shoot clip
    const shootTimes = [0, 0.032, 0.088, 0.2];
    const shootGunPos = [
      gunRestPos.clone(),
      gunRestPos.clone().add(new THREE.Vector3(0.001, 0.003, 0.014)),
      gunRestPos.clone().add(new THREE.Vector3(0.0004, 0.0012, 0.005)),
      gunRestPos.clone(),
    ];
    const qRecoilPeak = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.022, -0.004, -0.008));
    const qRecoilHalf = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.008, -0.001, -0.003));
    const shootGunQ = [
      gunRestQuat.clone(),
      gunRestQuat.clone().multiply(qRecoilPeak),
      gunRestQuat.clone().multiply(qRecoilHalf),
      gunRestQuat.clone(),
    ];
    const shootTracks: THREE.KeyframeTrack[] = [];
    pushVecTrack(shootTracks, `${gunMount.name}.position`, shootTimes, shootGunPos);
    pushQuatTrack(shootTracks, `${gunMount.name}.quaternion`, shootTimes, shootGunQ);
    pushVecTrack(shootTracks, `${magMount.name}.position`, shootTimes, shootGunPos);
    pushQuatTrack(shootTracks, `${magMount.name}.quaternion`, shootTimes, shootGunQ);
    if (bones.leftShoulder && lShoulderQ) {
      pushQuatTrack(shootTracks, `${bones.leftShoulder.name}.quaternion`, shootTimes, [
        lShoulderQ(0, 0, 0),
        lShoulderQ(0.018, 0, -0.006),
        lShoulderQ(0.007, 0, -0.002),
        lShoulderQ(0, 0, 0),
      ]);
    }
    if (bones.rightShoulder && rShoulderQ) {
      pushQuatTrack(shootTracks, `${bones.rightShoulder.name}.quaternion`, shootTimes, [
        rShoulderQ(0, 0, 0),
        rShoulderQ(0.02, 0, -0.008),
        rShoulderQ(0.008, 0, -0.003),
        rShoulderQ(0, 0, 0),
      ]);
    }
    if (bones.rightIndex && rIndexQ) {
      pushQuatTrack(shootTracks, `${bones.rightIndex.name}.quaternion`, shootTimes, [
        rIndexQ(0, 0, 0),
        rIndexQ(-0.18, 0, 0),
        rIndexQ(-0.06, 0, 0),
        rIndexQ(0, 0, 0),
      ]);
    }

    // 3. Tactical reload clip: cant rifle, drop & insert mag, return support hand cleanly
    const d = reloadDuration;
    const reloadTimes = [0, 0.14 * d, 0.28 * d, 0.44 * d, 0.62 * d, 0.74 * d, 0.87 * d, d];
    const cantA = new THREE.Euler(0.14, 0.26, -0.26);
    const cantB = new THREE.Euler(0.18, 0.3, -0.32);
    const cantSlap = new THREE.Euler(0.07, 0.12, -0.1);
    const gunPosOffs = [
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(-0.012, 0.01, 0.008),
      new THREE.Vector3(-0.018, 0.016, 0.012),
      new THREE.Vector3(-0.02, 0.014, 0.012),
      new THREE.Vector3(-0.016, 0.014, 0.01),
      new THREE.Vector3(-0.01, 0.022, 0.008),
      new THREE.Vector3(-0.005, 0.004, 0.005),
      new THREE.Vector3(0, 0, 0),
    ];
    const gunEuls = [
      new THREE.Euler(0, 0, 0),
      cantA,
      cantB,
      cantB,
      cantA,
      new THREE.Euler(0.16, 0.2, -0.18),
      cantSlap,
      new THREE.Euler(0, 0, 0),
    ];
    const reloadGunPos: THREE.Vector3[] = [];
    const reloadGunQ: THREE.Quaternion[] = [];
    const reloadMagPos: THREE.Vector3[] = [];
    const reloadMagQ: THREE.Quaternion[] = [];

    for (let i = 0; i < reloadTimes.length; i++) {
      const gp = gunRestPos.clone().add(gunPosOffs[i]);
      const gq = gunRestQuat.clone().multiply(new THREE.Quaternion().setFromEuler(gunEuls[i]));
      reloadGunPos.push(gp);
      reloadGunQ.push(gq);

      // Detach magazine downward out of magwell during mid-reload [0.28d .. 0.62d]
      const mp = gp.clone();
      if (i === 3 || i === 4) {
        mp.y -= 0.22;
        mp.x -= 0.03;
      } else if (i === 2) {
        mp.y -= 0.08;
      }
      reloadMagPos.push(mp);
      reloadMagQ.push(gq.clone());
    }

    const reloadTracks: THREE.KeyframeTrack[] = [];
    pushVecTrack(reloadTracks, `${gunMount.name}.position`, reloadTimes, reloadGunPos);
    pushQuatTrack(reloadTracks, `${gunMount.name}.quaternion`, reloadTimes, reloadGunQ);
    pushVecTrack(reloadTracks, `${magMount.name}.position`, reloadTimes, reloadMagPos);
    pushQuatTrack(reloadTracks, `${magMount.name}.quaternion`, reloadTimes, reloadMagQ);

    if (bones.leftShoulder && lShoulderQ) {
      pushQuatTrack(reloadTracks, `${bones.leftShoulder.name}.quaternion`, reloadTimes, [
        lShoulderQ(0, 0, 0),
        lShoulderQ(-0.18, 0.14, 0.06),
        lShoulderQ(-0.46, 0.28, 0.12),
        lShoulderQ(-0.56, 0.34, 0.14),
        lShoulderQ(-0.38, 0.24, 0.08),
        lShoulderQ(-0.08, 0.08, 0.04),
        lShoulderQ(0.03, -0.04, -0.02),
        lShoulderQ(0, 0, 0),
      ]);
    }
    if (bones.rightShoulder && rShoulderQ) {
      pushQuatTrack(reloadTracks, `${bones.rightShoulder.name}.quaternion`, reloadTimes, [
        rShoulderQ(0, 0, 0),
        rShoulderQ(0.06, 0.05, -0.06),
        rShoulderQ(0.1, 0.08, -0.1),
        rShoulderQ(0.1, 0.08, -0.1),
        rShoulderQ(0.07, 0.06, -0.07),
        rShoulderQ(0.08, 0.04, -0.05),
        rShoulderQ(0.03, 0.02, -0.02),
        rShoulderQ(0, 0, 0),
      ]);
    }

    return {
      idleClip: new THREE.AnimationClip('rifle_idle', 2.4, idleTracks),
      shootClip: new THREE.AnimationClip('rifle_shoot', 0.2, shootTracks),
      reloadClip: new THREE.AnimationClip('rifle_reload', reloadDuration, reloadTracks),
    };
  }

  private createLeoArmedRifleRig(opts: {
    gunGroup: THREE.Group;
    magGroup: THREE.Group;
    mountPos: THREE.Vector3;
    mountRot: THREE.Euler;
    muzzleLocalPos: THREE.Vector3;
    flashlightLocalPos: THREE.Vector3;
    flashlightAimLocalPos: THREE.Vector3;
    wristTargetRoot: THREE.Vector3;
    reloadDuration: number;
  }): RifleRigInstance | null {
    if (!this.pistolGltf) return null;

    const root = new THREE.Group();
    const rigOffset = new THREE.Group();
    root.add(rigOffset);

    const cloned = SkeletonUtils.clone(this.pistolGltf.scene);
    this.tuneDarkSceneMaterials(cloned, true, 0.94);

    // Strip Glock 17 geometry so only the detailed tactical arms, gloves, and sleeves remain
    cloned.traverse((obj) => {
      if (obj.name.startsWith('g17_')) {
        obj.visible = false;
      }
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.frustumCulled = false;
        mesh.castShadow = false;
        mesh.receiveShadow = true;
      }
    });

    cloned.rotation.set(0, 0, 0);
    cloned.scale.setScalar(1.15);
    rigOffset.add(cloned);

    // Sample the exact settled pistol_idle frame (t = 264.5 / 30) once before locking IK onto bones
    const sceneClip =
      THREE.AnimationClip.findByName(this.pistolGltf.animations, 'Scene') ?? this.pistolGltf.animations[0];
    const restPoseClip = THREE.AnimationUtils.subclip(sceneClip, 'leo_base_rest', 264, 265, 30);
    const tempMixer = new THREE.AnimationMixer(cloned);
    const tempAction = tempMixer.clipAction(restPoseClip);
    tempAction.play();
    tempMixer.update(0.5 / 30);
    tempMixer.stopAllAction();
    tempMixer.uncacheRoot(cloned);

    const bones = this.solveLeftArmHandguardIK(root, cloned, opts.wristTargetRoot);

    const disableCastShadows = (grp: THREE.Group) => {
      grp.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.frustumCulled = false;
          o.castShadow = false;
          o.receiveShadow = true;
        }
      });
    };
    disableCastShadows(opts.gunGroup);
    disableCastShadows(opts.magGroup);

    const gunMount = new THREE.Group();
    gunMount.name = 'rifle_gun_mount';
    gunMount.position.copy(opts.mountPos);
    gunMount.rotation.copy(opts.mountRot);
    gunMount.add(opts.gunGroup);
    rigOffset.add(gunMount);

    const magMount = new THREE.Group();
    magMount.name = 'rifle_mag_mount';
    magMount.position.copy(opts.mountPos);
    magMount.rotation.copy(opts.mountRot);
    magMount.add(opts.magGroup);
    rigOffset.add(magMount);

    const muzzleAnchor = new THREE.Object3D();
    muzzleAnchor.position.copy(opts.muzzleLocalPos);
    gunMount.add(muzzleAnchor);

    const flashlightMount = new THREE.Object3D();
    flashlightMount.position.copy(opts.flashlightLocalPos);
    gunMount.add(flashlightMount);

    const flashlightAim = new THREE.Object3D();
    flashlightAim.position.copy(opts.flashlightAimLocalPos);
    gunMount.add(flashlightAim);

    const mixer = new THREE.AnimationMixer(root);
    const { idleClip, shootClip, reloadClip } = this.buildRifleAnimationClips(
      root,
      gunMount,
      magMount,
      bones,
      opts.reloadDuration
    );

    // Shift the solved rifle+hands unit forward to proper carbine eye relief (-17cm) after IK & clip baking
    rigOffset.position.set(0, 0, -0.17);

    const idle = mixer.clipAction(idleClip);
    idle.setLoop(THREE.LoopRepeat, Infinity);
    idle.play();

    const shoot = mixer.clipAction(shootClip);
    shoot.setLoop(THREE.LoopOnce, 1);

    const reload = mixer.clipAction(reloadClip);
    reload.setLoop(THREE.LoopOnce, 1);

    mixer.update(0.01);

    return {
      root,
      modelScene: cloned,
      mixer,
      actions: { idle, shoot, reload },
      muzzleAnchor,
      flashlightMount,
      flashlightAim,
    };
  }

  public createRifleRig(): RifleRigInstance | null {
    if (!this.rifleGltf) return null;

    const { gunGroup, magGroup } = this.buildRigidAKMParts(this.rifleGltf, true);
    return this.createLeoArmedRifleRig({
      gunGroup,
      magGroup,
      mountPos: new THREE.Vector3(0.0, 0.114, -0.305),
      // Pitch AKM slightly nose-down (-0.024 rad) so rear notch and front sight post level cleanly
      mountRot: new THREE.Euler(-0.024, 0.0, 0.0),
      muzzleLocalPos: new THREE.Vector3(0.0, 0.004, -0.575),
      flashlightLocalPos: new THREE.Vector3(0.024, 0.008, -0.59),
      flashlightAimLocalPos: new THREE.Vector3(0.024, 0.004, -5.0),
      wristTargetRoot: new THREE.Vector3(-0.046, 0.072, -0.415),
      reloadDuration: 2.35,
    });
  }

  public createMK18Rig(): RifleRigInstance | null {
    const mk18 = buildTacticalMK18Parts();
    return this.createLeoArmedRifleRig({
      gunGroup: mk18.gunGroup,
      magGroup: mk18.magGroup,
      mountPos: new THREE.Vector3(0.0, 0.108, -0.312),
      mountRot: new THREE.Euler(0.0, 0.0, 0.0),
      muzzleLocalPos: mk18.muzzleLocalPos,
      flashlightLocalPos: mk18.flashlightLocalPos,
      flashlightAimLocalPos: mk18.flashlightAimLocalPos,
      wristTargetRoot: new THREE.Vector3(-0.046, 0.076, -0.412),
      reloadDuration: 2.25,
    });
  }

  public createSoldierInstance(): SoldierRigInstance | null {
    if (!this.soldierGltf) return null;

    const group = new THREE.Group();
    const cloned = SkeletonUtils.clone(this.soldierGltf.scene);
    cloned.scale.setScalar(0.96);
    this.tuneDarkSceneMaterials(cloned, false, 0.88);
    group.add(cloned);

    // Strip upper-arm tracks so we pose the enemy's shoulders/arms to hold their AKM rifle tactically
    const filterClip = (src: THREE.AnimationClip, name: string): THREE.AnimationClip => {
      const c = src.clone();
      c.name = name;
      c.tracks = c.tracks.filter((track) => {
        const nodeName = track.name.split('.')[0];
        return !ARM_BONE_FILTER.has(nodeName);
      });
      return c;
    };

    const mixer = new THREE.AnimationMixer(cloned);
    const srcIdle = THREE.AnimationClip.findByName(this.soldierGltf.animations, 'Idle') ?? this.soldierGltf.animations[0];
    const srcWalk = THREE.AnimationClip.findByName(this.soldierGltf.animations, 'Walk') ?? srcIdle;
    const srcRun = THREE.AnimationClip.findByName(this.soldierGltf.animations, 'Run') ?? srcWalk;

    const idle = mixer.clipAction(filterClip(srcIdle, 'soldier_idle'));
    const walk = mixer.clipAction(filterClip(srcWalk, 'soldier_walk'));
    const run = mixer.clipAction(filterClip(srcRun, 'soldier_run'));

    idle.play();
    walk.play();
    run.play();
    idle.setEffectiveWeight(1);
    walk.setEffectiveWeight(0);
    run.setEffectiveWeight(0);
    mixer.update(0.02);

    const headBone = cloned.getObjectByName('mixamorig:Head') ?? cloned.getObjectByName('mixamorigHead') ?? null;
    const spineBone = cloned.getObjectByName('mixamorig:Spine2') ?? cloned.getObjectByName('mixamorigSpine2') ?? null;
    const rightArmBone = cloned.getObjectByName('mixamorig:RightArm') ?? cloned.getObjectByName('mixamorigRightArm') ?? null;
    const rightForeArmBone =
      cloned.getObjectByName('mixamorig:RightForeArm') ?? cloned.getObjectByName('mixamorigRightForeArm') ?? null;
    const rightHandBone = cloned.getObjectByName('mixamorig:RightHand') ?? cloned.getObjectByName('mixamorigRightHand') ?? null;
    const leftArmBone = cloned.getObjectByName('mixamorig:LeftArm') ?? cloned.getObjectByName('mixamorigLeftArm') ?? null;
    const leftForeArmBone =
      cloned.getObjectByName('mixamorig:LeftForeArm') ?? cloned.getObjectByName('mixamorigLeftForeArm') ?? null;

    // Weapon mount attached to Spine2 so it follows combat torso lean & breathing.
    // Note: Mixamo Hips/Spine2 local +Z points backward (-Z world) and +X points left (-X world).
    const weaponHolder = new THREE.Group();
    if (spineBone) {
      // mixamorig bones have parent 0.01 scale; counter-scale by 100
      weaponHolder.scale.setScalar(100);
      weaponHolder.position.set(-10, -2, -30); // right chest (+X world), front (+Z world)
      weaponHolder.rotation.set(0, Math.PI, 0); // +Z local now points straight ahead (+Z world)
      spineBone.add(weaponHolder);
    } else {
      weaponHolder.position.set(0.10, 1.32, 0.28);
      group.add(weaponHolder);
    }

    if (this.akmRigidTemplate) {
      const akm = this.akmRigidTemplate.clone();
      // In AKM_model bind pose, thin barrel extends -X; Ry(pi/2) aims barrel toward +Z (soldier facing forward)
      akm.rotation.set(0, Math.PI / 2, 0);
      akm.position.set(0, 0.02, 0.08);
      weaponHolder.add(akm);
    }

    const muzzleAnchor = new THREE.Object3D();
    muzzleAnchor.position.set(0, 0.025, 0.655);
    weaponHolder.add(muzzleAnchor);

    // Enemy tactical weapon flashlight anchors mounted to level soldier root (actual SpotLights are pooled in EnemySystem)
    const flashlightOrigin = new THREE.Object3D();
    flashlightOrigin.position.set(0.16, 1.35, 0.54);
    const flashlightTarget = new THREE.Object3D();
    flashlightTarget.position.set(0.0, 0.92, 10.5);
    group.add(flashlightOrigin);
    group.add(flashlightTarget);

    // Tiny 2cm rail diode lens so player can spot enemy muzzle light direction directly in dark rooms
    const flashlightLens = new THREE.Mesh(this.sharedFlashLensGeo, this.sharedFlashLensMat);
    flashlightLens.position.set(0.03, 0.02, 0.45);
    weaponHolder.add(flashlightLens);

    // Invisible capsule/box hitboxes parented cleanly so raycaster hits head/torso/limbs accurately every frame
    const headHit = new THREE.Mesh(this.sharedHeadHitGeo, this.sharedHitMat);
    headHit.name = 'hitbox_head';
    const faceAnchor = new THREE.Object3D();
    faceAnchor.name = 'face_censor_anchor';
    if (headBone) {
      headHit.scale.setScalar(100);
      headHit.position.set(0, 10, -2);
      headBone.add(headHit);
      faceAnchor.position.set(0, 12.0, -2.5);
      headBone.add(faceAnchor);
    } else {
      headHit.position.set(0, 1.64, 0.04);
      group.add(headHit);
      faceAnchor.position.set(0, 1.53, 0.04);
      group.add(faceAnchor);
    }

    const torsoHit = new THREE.Mesh(this.sharedTorsoHitGeo, this.sharedHitMat);
    torsoHit.name = 'hitbox_torso';
    torsoHit.position.set(0, 1.24, 0.02);
    group.add(torsoHit);

    const legsHit = new THREE.Mesh(this.sharedLegsHitGeo, this.sharedHitMat);
    legsHit.name = 'hitbox_limb';
    legsHit.position.set(0, 0.48, 0.02);
    group.add(legsHit);

    const hitMeshes: { mesh: THREE.Object3D; zone: 'head' | 'torso' | 'limb' }[] = [
      { mesh: headHit, zone: 'head' },
      { mesh: torsoHit, zone: 'torso' },
      { mesh: legsHit, zone: 'limb' },
    ];

    return {
      group,
      modelRoot: cloned,
      mixer,
      actions: { idle, walk, run },
      headBone,
      faceAnchor,
      spineBone,
      rightArmBone,
      rightForeArmBone,
      rightHandBone,
      leftArmBone,
      leftForeArmBone,
      muzzleAnchor,
      flashlightOrigin,
      flashlightTarget,
      flashlightLens,
      hitMeshes,
    };
  }
}

export const Assets = new AssetLibrary();
