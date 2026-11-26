import * as THREE from 'three';
import {
  AABBCollider,
  FireMode,
  SurfaceType,
  WeaponHUDState,
  WeaponId,
} from '../types';
import { SoundEngine } from '../audio/SoundEngine';
import { createMuzzleFlashTexture, ParticleSystem } from '../effects/ParticleSystem';
import { PlayerController } from '../player/PlayerController';
import { Assets, PistolRigInstance, RifleRigInstance } from '../models/AssetLoader';

interface WeaponSpec {
  id: WeaponId;
  name: string;
  caliber: string;
  magSize: number;
  reserveMagsMax: number;
  rpm: number;
  damage: number;
  headshotMult: number;
  hipSpread: number;
  adsSpread: number;
  recoilPitch: number;
  recoilYaw: number;
  recoilKickZ: number;
  reloadDuration: number;
  suppressed: boolean;
  soundRadius: number;
  hipPos: THREE.Vector3;
  adsPos: THREE.Vector3;
  hipRot: THREE.Euler;
  adsRot: THREE.Euler;
}

const WEAPON_SPECS: Record<WeaponId, WeaponSpec> = {
  sidearm: {
    id: 'sidearm',
    name: 'GLOCK 17 GEN5',
    caliber: '9x19mm PARABELLUM',
    magSize: 17,
    reserveMagsMax: 5,
    rpm: 460,
    damage: 42,
    headshotMult: 2.8,
    hipSpread: 0.015,
    adsSpread: 0.0028,
    recoilPitch: 0.032,
    recoilYaw: 0.014,
    recoilKickZ: 0.042,
    reloadDuration: 2.05,
    suppressed: false,
    soundRadius: 28,
    hipPos: new THREE.Vector3(0.068, -0.170, -0.035),
    adsPos: new THREE.Vector3(-0.002, -0.135, -0.105),
    hipRot: new THREE.Euler(0.01, 0.025, 0.0),
    adsRot: new THREE.Euler(0.0, 0.0, 0.0),
  },
  mk18: {
    id: 'mk18',
    name: 'MK18 MOD-1 SUPPRESSED',
    caliber: '5.56x45mm NATO SUB-SONIC',
    magSize: 30,
    reserveMagsMax: 5,
    rpm: 740,
    damage: 52,
    headshotMult: 3.1,
    hipSpread: 0.013,
    adsSpread: 0.0018,
    recoilPitch: 0.019,
    recoilYaw: 0.009,
    recoilKickZ: 0.026,
    reloadDuration: 2.25,
    suppressed: true,
    soundRadius: 7.5,
    hipPos: new THREE.Vector3(0.20, -0.295, 0.015),
    adsPos: new THREE.Vector3(0.0, -0.1845, 0.145),
    hipRot: new THREE.Euler(0.012, 0.175, -0.04),
    adsRot: new THREE.Euler(0.0, 0.0, 0.0),
  },
  carbine: {
    id: 'carbine',
    name: 'AKM 7.62 TACTICAL',
    caliber: '7.62x39mm M43',
    magSize: 30,
    reserveMagsMax: 4,
    rpm: 600,
    damage: 46,
    headshotMult: 2.5,
    hipSpread: 0.022,
    adsSpread: 0.0032,
    recoilPitch: 0.028,
    recoilYaw: 0.016,
    recoilKickZ: 0.036,
    reloadDuration: 2.35,
    suppressed: false,
    soundRadius: 36,
    hipPos: new THREE.Vector3(0.195, -0.278, 0.015),
    adsPos: new THREE.Vector3(0.0, -0.1672, 0.165),
    hipRot: new THREE.Euler(0.014, 0.165, -0.035),
    adsRot: new THREE.Euler(0.0, 0.0, 0.0),
  },
};

export class WeaponSystem {
  public activeId: WeaponId = 'sidearm';

  public rootPivot = new THREE.Group();
  private swayGroup = new THREE.Group();
  private poseGroup = new THREE.Group();

  private pistolRig: PistolRigInstance | null = null;
  private mk18Rig: RifleRigInstance | null = null;
  private rifleRig: RifleRigInstance | null = null;
  private glbMounted = false;

  // Player tactical weapon light (unit-scale parented to poseGroup so SpotLight shadows behave crisply)
  public flashlight: THREE.SpotLight;
  private flashSpill: THREE.SpotLight;
  public flashlightTarget = new THREE.Object3D();
  private flashlightOn = true;
  // Close-range scatter light illuminating operator hands & firearm without throwing light into rooms
  private vmBounceLight: THREE.PointLight;

  // Muzzle flash components (forward SpotLight avoids casting unnatural backward orange light onto arms/hands)
  private muzzleLight: THREE.SpotLight;
  private muzzleLightTarget = new THREE.Object3D();
  private muzzleSprite: THREE.Mesh;
  private muzzleTimer = 0;
  private muzzleDuration = 0.068;
  private muzzlePeakIntensity = 0;
  private muzzleRoll = 0;

  // Ammunition & Fire State
  private ammo: Record<WeaponId, number> = { sidearm: 17, mk18: 30, carbine: 30 };
  private reserveMags: Record<WeaponId, number> = { sidearm: 5, mk18: 5, carbine: 4 };
  private fireMode: Record<WeaponId, FireMode> = { sidearm: 'SEMI', mk18: 'SEMI', carbine: 'AUTO' };
  private fireCooldown = 0;

  // Tactical Throwables
  private flashbangs = 2;
  private smokeGrenades = 2;
  private grenadeThrowCooldown = 0;

  // Reload / Inspect / Equip States
  private reloading = false;
  private reloadTimer = 0;
  private reloadStage = '';
  private reloadSoundsFired = new Set<string>();
  private inspecting = false;
  private inspectTimer = 0;
  private switchDip = 0;

  // Motion & Recoil Spring States
  private adsFactor = 0;
  private gunKickPos = new THREE.Vector3();
  private gunKickRot = new THREE.Vector3();
  private swayPos = new THREE.Vector2();
  private prevLook = new THREE.Vector2();
  private lookInit = false;
  private moveBobPhase = 0;

  private pistolActiveClip: 'idle' | 'shoot' | 'reload' | 'reloadEmpty' | 'inspect' = 'idle';
  private pistolClipTimer = 0;
  private rifleActiveClip: 'idle' | 'shoot' | 'reload' = 'idle';
  private rifleClipTimer = 0;

  private raycaster = new THREE.Raycaster();
  private tmpFlashOrigin = new THREE.Vector3();
  private tmpFlashAim = new THREE.Vector3();
  private tmpFlashDir = new THREE.Vector3();
  private tmpTargetPos = new THREE.Vector3();
  private tmpTargetRot = new THREE.Euler();
  private tmpVecZero = new THREE.Vector3();
  private tmpHitBox = new THREE.Box3();
  private tmpHitPt = new THREE.Vector3();

  constructor(
    private camera: THREE.PerspectiveCamera,
    private scene: THREE.Scene,
    private sound: SoundEngine,
    private particles: ParticleSystem
  ) {
    this.camera.add(this.rootPivot);
    this.rootPivot.add(this.swayGroup);
    this.swayGroup.add(this.poseGroup);

    // Tactical white-warm weapon-mounted flashlight placed in scene space & synced every frame ahead of the suppressor tip
    this.flashlight = new THREE.SpotLight(0xfff5e4, 54, 46, 0.56, 0.82, 1.18);
    this.flashlight.castShadow = true;
    this.flashlight.visible = false;
    this.flashlight.shadow.mapSize.set(512, 512);
    this.flashlight.shadow.bias = -0.0005;
    this.flashlight.shadow.camera.near = 0.12;
    this.flashlight.shadow.camera.far = 42;
    this.flashlight.position.set(0.05, 1.48, 18.0);
    this.flashlightTarget.position.set(0.05, 1.45, 2.0);
    this.scene.add(this.flashlight);
    this.scene.add(this.flashlightTarget);
    this.flashlight.target = this.flashlightTarget;

    // Secondary soft atmospheric spill cone (kept forward of rail/suppressor so zero close-up bloom occurs)
    this.flashSpill = new THREE.SpotLight(0xd9e8ee, 14.5, 18, 0.96, 0.98, 1.38);
    this.flashSpill.castShadow = false;
    this.flashSpill.visible = false;
    this.flashSpill.target = this.flashlightTarget;
    this.scene.add(this.flashSpill);

    // Subtle contour fill for anodized EOTech hood, suppressor & tactical gloves without flooding global shader lights
    this.vmBounceLight = new THREE.PointLight(0xffeeda, 1.05, 1.4, 0.65);
    this.vmBounceLight.castShadow = false;
    this.vmBounceLight.visible = false;
    this.vmBounceLight.position.set(-0.08, 0.22, -0.14);
    this.rootPivot.add(this.vmBounceLight);

    // Brief forward-cone muzzle flash SpotLight + crisp single-quad radial flash ahead of barrel crown
    this.muzzleLight = new THREE.SpotLight(0xffa642, 0, 15, 1.05, 0.92, 1.55);
    this.muzzleLight.castShadow = false;
    this.muzzleLight.visible = false;
    this.scene.add(this.muzzleLight);
    this.scene.add(this.muzzleLightTarget);
    this.muzzleLight.target = this.muzzleLightTarget;

    const flashMat = new THREE.MeshBasicMaterial({
      map: createMuzzleFlashTexture(),
      color: 0xffbe68,
      transparent: true,
      opacity: 0.86,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const flashGeo = new THREE.PlaneGeometry(0.13, 0.13);
    this.muzzleSprite = new THREE.Mesh(flashGeo, flashMat);
    this.muzzleSprite.renderOrder = 6;
    this.muzzleSprite.visible = false;
    this.scene.add(this.muzzleSprite);

    this.ensureViewmodelsMounted();
  }

  public ensureViewmodelsMounted(): void {
    if (this.glbMounted || !Assets.isReady()) return;

    this.pistolRig = Assets.createPistolRig();
    this.mk18Rig = Assets.createMK18Rig();
    this.rifleRig = Assets.createRifleRig();

    if (this.pistolRig) {
      this.poseGroup.add(this.pistolRig.root);
    }
    if (this.mk18Rig) {
      this.poseGroup.add(this.mk18Rig.root);
    }
    if (this.rifleRig) {
      this.poseGroup.add(this.rifleRig.root);
    }

    this.glbMounted = Boolean(this.pistolRig || this.mk18Rig || this.rifleRig);
    this.syncVisibility();
  }

  private getActiveRifleRig(): RifleRigInstance | null {
    if (this.activeId === 'mk18') return this.mk18Rig;
    if (this.activeId === 'carbine') return this.rifleRig;
    return null;
  }

  private syncVisibility(): void {
    if (this.pistolRig) {
      this.pistolRig.root.visible = this.activeId === 'sidearm';
    }
    if (this.mk18Rig) {
      this.mk18Rig.root.visible = this.activeId === 'mk18';
    }
    if (this.rifleRig) {
      this.rifleRig.root.visible = this.activeId === 'carbine';
    }
  }

  public get weaponRig(): THREE.Group {
    return this.rootPivot;
  }

  public setEquippedVisible(visible: boolean): void {
    this.rootPivot.visible = visible;
    this.syncFlashlightVisuals();
  }

  private syncFlashlightVisuals(): void {
    const active = this.flashlightOn && this.rootPivot.visible;
    this.flashlight.visible = active;
    this.flashSpill.visible = active;
    this.vmBounceLight.visible = this.rootPivot.visible;
    this.vmBounceLight.intensity = this.flashlightOn ? 1.05 : 0.26;
    this.muzzleLight.visible = this.rootPivot.visible;
  }

  public setShadowMapSize(size: number): void {
    if (this.flashlight.shadow.mapSize.x === size && this.flashlight.shadow.mapSize.y === size) return;
    this.flashlight.shadow.mapSize.set(size, size);
    if (this.flashlight.shadow.map) {
      this.flashlight.shadow.map.dispose();
      this.flashlight.shadow.map = null;
    }
  }

  public canThrowFlashbang(): boolean {
    return this.flashbangs > 0 && this.grenadeThrowCooldown <= 0;
  }

  public consumeFlashbang(): void {
    this.flashbangs = Math.max(0, this.flashbangs - 1);
    this.grenadeThrowCooldown = 0.65;
  }

  public canThrowSmoke(): boolean {
    return this.smokeGrenades > 0 && this.grenadeThrowCooldown <= 0;
  }

  public consumeSmoke(): void {
    this.smokeGrenades = Math.max(0, this.smokeGrenades - 1);
    this.grenadeThrowCooldown = 0.65;
  }

  public refillResupply(): void {
    this.reserveMags.sidearm = Math.min(WEAPON_SPECS.sidearm.reserveMagsMax, this.reserveMags.sidearm + 2);
    this.reserveMags.mk18 = Math.min(WEAPON_SPECS.mk18.reserveMagsMax, this.reserveMags.mk18 + 2);
    this.reserveMags.carbine = Math.min(WEAPON_SPECS.carbine.reserveMagsMax, this.reserveMags.carbine + 2);
    this.flashbangs = Math.min(3, this.flashbangs + 1);
    this.smokeGrenades = Math.min(3, this.smokeGrenades + 1);
  }

  public addLookImpulse(_dYaw: number, _dPitch: number): void {
    // Sway already tracks PlayerController yaw/pitch deltas cleanly
  }

  public releaseTrigger(): void {
    // Edge-trigger tracked in GameEngine
  }

  public setShadowsEnabled(enabled: boolean): void {
    this.flashlight.castShadow = enabled;
  }

  public isFlashlightOn(): boolean {
    return this.flashlightOn;
  }

  public setFlashlightEnabled(enabled: boolean): void {
    this.flashlightOn = enabled;
    this.syncFlashlightVisuals();
  }

  public getAdsFactor(): number {
    return this.adsFactor;
  }

  public getActiveSpec(): WeaponSpec {
    return WEAPON_SPECS[this.activeId];
  }

  public toggleFlashlight(): void {
    this.flashlightOn = !this.flashlightOn;
    this.syncFlashlightVisuals();
    this.sound.playReloadSound('flashlight');
  }

  // Optics/lasers intentionally disabled ("dont add aim on gun")
  public toggleLaser(): void {
    // No laser optic mounted
  }

  public toggleFireMode(): void {
    if (this.activeId === 'sidearm') {
      this.fireMode.sidearm = 'SEMI';
      this.sound.playReloadSound('fire_mode');
      return;
    }
    this.fireMode[this.activeId] = this.fireMode[this.activeId] === 'AUTO' ? 'SEMI' : 'AUTO';
    this.sound.playReloadSound('fire_mode');
  }

  public switchWeapon(id: WeaponId): void {
    if (this.activeId === id) return;
    this.cancelReload();
    this.inspecting = false;
    this.muzzleTimer = 0;
    this.muzzleLight.intensity = 0;
    this.muzzleSprite.visible = false;
    this.activeId = id;
    this.switchDip = 1.0;
    this.syncVisibility();
    const rig = this.getActiveRifleRig();
    if (rig) this.playRifleAction('idle', 0.04, 1.0);
    this.sound.playGearRustle(0.65);
    this.sound.playReloadSound('weapon_switch');
  }

  public canFire(): boolean {
    return !this.reloading && this.fireCooldown <= 0 && this.ammo[this.activeId] > 0;
  }

  public startReload(): void {
    if (this.reloading) return;
    const spec = this.getActiveSpec();
    if (this.ammo[this.activeId] >= spec.magSize || this.reserveMags[this.activeId] <= 0) {
      this.sound.playReloadSound('dry_fire');
      return;
    }

    const wasEmpty = this.ammo[this.activeId] === 0;
    this.reloading = true;
    this.inspecting = false;
    this.reloadTimer = spec.reloadDuration;
    this.reloadStage = 'MAG OUT';
    this.reloadSoundsFired.clear();

    const activeRifle = this.getActiveRifleRig();
    if (this.activeId === 'sidearm' && this.pistolRig) {
      const clipName = wasEmpty ? 'reloadEmpty' : 'reload';
      this.playPistolAction(clipName, 0.08, 1.08);
      this.pistolClipTimer = spec.reloadDuration;
      this.sound.playReloadSound('mag_out');
      this.reloadSoundsFired.add('mag_out');
    } else if (activeRifle) {
      this.playRifleAction('reload', 0.08, 1.08);
      this.rifleClipTimer = spec.reloadDuration;
      this.sound.playReloadSound('mag_out');
      this.reloadSoundsFired.add('mag_out');
    }
  }

  private cancelReload(): void {
    if (!this.reloading) return;
    this.reloading = false;
    this.reloadTimer = 0;
    this.reloadStage = '';
    if (this.pistolRig) this.playPistolAction('idle', 0.12, 0.15);
    if (this.getActiveRifleRig()) this.playRifleAction('idle', 0.12, 1.0);
  }

  public startInspect(): void {
    if (this.reloading || this.inspecting) return;
    this.inspecting = true;
    this.sound.playGearRustle(0.45);
    if (this.activeId === 'sidearm' && this.pistolRig) {
      this.inspectTimer = 2.05;
      this.playPistolAction('inspect', 0.12, 1.05);
      this.pistolClipTimer = 2.05;
      this.sound.playPistolSlide('pull');
    } else {
      this.inspectTimer = 1.6;
    }
  }

  private playPistolAction(
    name: 'idle' | 'shoot' | 'reload' | 'reloadEmpty' | 'inspect',
    fade = 0.08,
    timeScale = 1.0
  ): void {
    if (!this.pistolRig) return;
    const prev = this.pistolRig.actions[this.pistolActiveClip];
    const next = this.pistolRig.actions[name];
    if (name === 'idle' && prev === next) return;
    if (prev && prev !== next) {
      prev.fadeOut(fade);
    }
    next.reset();
    next.timeScale = timeScale;
    next.fadeIn(fade);
    next.play();
    this.pistolActiveClip = name;
  }

  private playRifleAction(name: 'idle' | 'shoot' | 'reload', fade = 0.06, timeScale = 1.0): void {
    const rig = this.getActiveRifleRig() ?? this.rifleRig ?? this.mk18Rig;
    if (!rig) return;
    const prev = rig.actions[this.rifleActiveClip];
    const next = rig.actions[name];
    if (prev && prev !== next) {
      prev.fadeOut(fade);
    }
    next.reset();
    next.timeScale = timeScale;
    next.fadeIn(fade);
    next.play();
    this.rifleActiveClip = name;
  }

  public tryFire(
    triggerDown: boolean,
    triggerJustPressed: boolean,
    player: PlayerController,
    floorSurface: SurfaceType = 'concrete',
    onShot: (origin: THREE.Vector3, dir: THREE.Vector3, spec: WeaponSpec) => void
  ): void {
    if (this.reloading) return;
    if (this.fireCooldown > 0) return;

    const mode = this.fireMode[this.activeId];
    const wantsFire = mode === 'AUTO' ? triggerDown : triggerJustPressed;
    if (!wantsFire) return;

    if (this.ammo[this.activeId] <= 0) {
      if (triggerJustPressed) {
        this.sound.playReloadSound('dry_fire');
      }
      return;
    }

    const spec = this.getActiveSpec();
    this.ammo[this.activeId]--;
    this.fireCooldown = 60 / spec.rpm;
    this.inspecting = false;

    // Trigger real GLB shoot animation + mechanical slide SFX
    const activeRifle = this.getActiveRifleRig();
    if (this.activeId === 'sidearm' && this.pistolRig) {
      this.playPistolAction('shoot', 0.02, 1.55);
      this.pistolClipTimer = 0.28;
    } else if (activeRifle) {
      this.playRifleAction('shoot', 0.02, 1.15);
      this.rifleClipTimer = 0.16;
    }

    // Muzzle flash world placement (forward cone strictly ahead of barrel tip; suppressed MK18 emits only minimal glint)
    const barrelFwd = this.getBarrelForwardDirection();
    const muzzleWorld = this.getMuzzleWorldPosition();
    this.muzzleDuration = spec.suppressed ? 0.025 : 0.068;
    this.muzzleTimer = this.muzzleDuration;
    this.muzzlePeakIntensity = spec.suppressed ? 0.35 : this.activeId === 'sidearm' ? 7.5 : 11.5;
    this.muzzleLight.intensity = this.muzzlePeakIntensity;
    this.muzzleRoll = Math.random() * Math.PI;
    if (!spec.suppressed) {
      const baseScale = this.activeId === 'sidearm' ? 0.56 + Math.random() * 0.16 : 0.98 + Math.random() * 0.24;
      const sc = baseScale * (1 - this.adsFactor * 0.22);
      this.muzzleSprite.scale.setScalar(sc);
      (this.muzzleSprite.material as THREE.MeshBasicMaterial).opacity = 0.88;
      this.muzzleSprite.visible = true;
    } else {
      this.muzzleSprite.visible = false;
    }
    this.syncMuzzleEffectsTransform(muzzleWorld, barrelFwd);

    // Physical ejected brass casing & hot barrel smoke
    const camQuat = this.camera.getWorldQuaternion(new THREE.Quaternion());
    const rightDir = new THREE.Vector3(1, 0, 0).applyQuaternion(camQuat);
    const upDir = new THREE.Vector3(0, 1, 0).applyQuaternion(camQuat);
    const camFwd = this.camera.getWorldDirection(new THREE.Vector3());
    const ejectPos = muzzleWorld
      .clone()
      .addScaledVector(rightDir, 0.025)
      .addScaledVector(barrelFwd, this.activeId === 'sidearm' ? -0.14 : -0.48);
    this.particles.spawnShellCasing(ejectPos, rightDir, upDir, camFwd, floorSurface);
    this.particles.spawnMuzzleSmoke(muzzleWorld.clone().addScaledVector(barrelFwd, 0.04), barrelFwd);

    // Sound + adrenaline recoil impulse
    const indoor = player.isIndoor();
    this.sound.playGunshot(spec.suppressed ? 'suppressed' : this.activeId === 'sidearm' ? 'sidearm' : 'carbine', muzzleWorld, indoor);

    const recoilPitch = spec.recoilPitch * (1 - this.adsFactor * 0.28);
    const recoilYaw = (Math.random() - 0.5) * spec.recoilYaw * 2;
    const camImpulse = (spec.suppressed ? 0.68 : this.activeId === 'carbine' ? 1.12 : 0.82) * (1 - this.adsFactor * 0.16);
    player.addRecoil(recoilPitch, recoilYaw, camImpulse);

    this.gunKickPos.z += spec.recoilKickZ;
    this.gunKickPos.y += spec.suppressed ? 0.005 : 0.008;
    this.gunKickRot.x += this.activeId === 'sidearm' ? 0.13 : spec.suppressed ? 0.042 : 0.065;
    this.gunKickRot.z += (Math.random() - 0.5) * 0.05;

    // Accurate raycast along barrel + subtle hip/ADS dispersion (NO screen crosshair needed)
    const origin = this.camera.getWorldPosition(new THREE.Vector3());
    const dir = this.camera.getWorldDirection(new THREE.Vector3());
    const spread = THREE.MathUtils.lerp(spec.hipSpread, spec.adsSpread, this.adsFactor);
    if (player.velocity.length() > 1.8) {
      // slight moving dispersion on hipfire
      const mult = 1 + (1 - this.adsFactor) * 0.85;
      dir.x += (Math.random() - 0.5) * spread * mult;
      dir.y += (Math.random() - 0.5) * spread * mult;
      dir.z += (Math.random() - 0.5) * spread * mult;
    } else {
      dir.x += (Math.random() - 0.5) * spread;
      dir.y += (Math.random() - 0.5) * spread;
      dir.z += (Math.random() - 0.5) * spread;
    }
    dir.normalize();

    onShot(origin, dir, spec);
  }

  public getMuzzleWorldPosition(): THREE.Vector3 {
    const out = new THREE.Vector3();
    if (this.activeId === 'sidearm' && this.pistolRig) {
      this.pistolRig.muzzleAnchor.getWorldPosition(out);
      return out;
    }
    const activeRifle = this.getActiveRifleRig();
    if (activeRifle) {
      activeRifle.muzzleAnchor.getWorldPosition(out);
      return out;
    }
    this.camera.getWorldPosition(out);
    out.addScaledVector(this.camera.getWorldDirection(new THREE.Vector3()), 0.45);
    return out;
  }

  private getBarrelForwardDirection(): THREE.Vector3 {
    const activeRig = this.activeId === 'sidearm' ? this.pistolRig : this.getActiveRifleRig();
    if (activeRig) {
      activeRig.flashlightMount.getWorldPosition(this.tmpFlashOrigin);
      activeRig.flashlightAim.getWorldPosition(this.tmpFlashAim);
      const dir = this.tmpFlashDir.copy(this.tmpFlashAim).sub(this.tmpFlashOrigin);
      if (dir.lengthSq() > 1e-6) {
        return dir.normalize().clone();
      }
    }
    return this.camera.getWorldDirection(new THREE.Vector3());
  }

  private syncMuzzleEffectsTransform(muzzleWorld: THREE.Vector3, barrelFwd: THREE.Vector3): void {
    this.muzzleLight.position.copy(muzzleWorld).addScaledVector(barrelFwd, 0.04);
    this.muzzleLightTarget.position.copy(muzzleWorld).addScaledVector(barrelFwd, 8.0);
    this.muzzleLightTarget.updateMatrixWorld(true);
    if (this.muzzleSprite.visible) {
      const fwdOffset = this.activeId === 'sidearm' ? 0.045 : 0.055;
      this.muzzleSprite.position.copy(muzzleWorld).addScaledVector(barrelFwd, fwdOffset);
      this.muzzleSprite.lookAt(this.camera.getWorldPosition(new THREE.Vector3()));
      this.muzzleSprite.rotateZ(this.muzzleRoll);
    }
  }

  public throwFlashbang(onExplode: (pos: THREE.Vector3) => void): void {
    if (this.flashbangs <= 0 || this.grenadeThrowCooldown > 0) return;
    this.flashbangs--;
    this.grenadeThrowCooldown = 0.65;
    this.sound.playGearRustle(0.75);

    const origin = this.camera.getWorldPosition(new THREE.Vector3());
    const dir = this.camera.getWorldDirection(new THREE.Vector3());
    origin.addScaledVector(dir, 0.55);

    this.particles.throwFlashbang(origin, dir, (explodePos) => {
      onExplode(explodePos);
    });
  }

  public throwSmoke(onDetonate?: (pos: THREE.Vector3) => void): void {
    if (this.smokeGrenades <= 0 || this.grenadeThrowCooldown > 0) return;
    this.smokeGrenades--;
    this.grenadeThrowCooldown = 0.65;
    this.sound.playGearRustle(0.75);

    const origin = this.camera.getWorldPosition(new THREE.Vector3());
    const dir = this.camera.getWorldDirection(new THREE.Vector3());
    origin.addScaledVector(dir, 0.55);

    this.particles.throwSmokeGrenade(origin, dir, (popPos) => {
      onDetonate?.(popPos);
    });
  }

  public update(
    dt: number,
    player: PlayerController,
    adsHeld: boolean,
    colliders: AABBCollider[]
  ): void {
    this.ensureViewmodelsMounted();

    if (this.fireCooldown > 0) this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    if (this.grenadeThrowCooldown > 0) this.grenadeThrowCooldown = Math.max(0, this.grenadeThrowCooldown - dt);

    // Muzzle flash smooth tail decay
    if (this.muzzleTimer > 0) {
      this.muzzleTimer -= dt;
      if (this.muzzleTimer <= 0) {
        this.muzzleTimer = 0;
        this.muzzleLight.intensity = 0;
        this.muzzleSprite.visible = false;
      } else {
        const frac = Math.max(0, this.muzzleTimer / this.muzzleDuration);
        this.muzzleLight.intensity = this.muzzlePeakIntensity * frac;
        (this.muzzleSprite.material as THREE.MeshBasicMaterial).opacity = 0.88 * Math.min(1, frac * 1.45);
      }
    }

    // Reload choreography + synced mechanical SFX
    if (this.reloading) {
      this.reloadTimer -= dt;
      const elapsed = this.getActiveSpec().reloadDuration - this.reloadTimer;
      const prog = elapsed / this.getActiveSpec().reloadDuration;

      if (prog > 0.25 && !this.reloadSoundsFired.has('mag_drop')) {
        this.reloadSoundsFired.add('mag_drop');
        this.reloadStage = 'INSERT MAG';
        const dropOrigin = this.camera.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, -0.35, 0));
        const camQuat = this.camera.getWorldQuaternion(new THREE.Quaternion());
        const camFwd = this.camera.getWorldDirection(new THREE.Vector3());
        const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(camQuat);
        this.particles.spawnDroppedMagazine(dropOrigin, camFwd, camRight, this.activeId !== 'sidearm');
      }
      if (prog > 0.56 && !this.reloadSoundsFired.has('mag_in')) {
        this.reloadSoundsFired.add('mag_in');
        this.reloadStage = this.activeId === 'sidearm' ? 'RACK SLIDE' : 'BOLT RELEASE';
        this.sound.playReloadSound('mag_in');
        if (this.activeId === 'sidearm') this.sound.playPistolSlide('pull');
      }
      if (prog > 0.8 && !this.reloadSoundsFired.has('bolt')) {
        this.reloadSoundsFired.add('bolt');
        this.sound.playReloadSound('bolt_release');
        if (this.activeId === 'sidearm') this.sound.playPistolSlide('release');
      }

      if (this.reloadTimer <= 0) {
        const spec = this.getActiveSpec();
        this.ammo[this.activeId] = spec.magSize;
        this.reserveMags[this.activeId]--;
        this.reloading = false;
        this.reloadStage = '';
        if (this.pistolRig) this.playPistolAction('idle', 0.14, 0.15);
        if (this.getActiveRifleRig()) this.playRifleAction('idle', 0.14, 1.0);
      }
    }

    // Inspect countdown
    if (this.inspecting) {
      this.inspectTimer -= dt;
      if (this.inspectTimer <= 0) {
        this.inspecting = false;
        if (this.pistolRig) this.playPistolAction('idle', 0.16, 0.15);
      }
    }

    // Advance ONLY the currently equipped GLB AnimationMixer & smoothly return shoot clips back to idle
    if (this.activeId === 'sidearm' && this.pistolRig) {
      this.pistolRig.mixer.update(dt);
      if (this.pistolActiveClip === 'shoot') {
        this.pistolClipTimer -= dt;
        if (this.pistolClipTimer <= 0) {
          this.playPistolAction('idle', 0.12, 0.15);
        }
      }
      // Realistic empty slide lockback when out of rounds!
      if (this.pistolRig.slideNode && !this.reloading) {
        if (this.ammo.sidearm === 0) {
          this.pistolRig.slideNode.position.z = this.pistolRig.slideRestZ - 4.8;
        }
      }
    } else {
      const activeRifle = this.getActiveRifleRig();
      if (activeRifle) {
        activeRifle.mixer.update(dt);
        if (this.rifleActiveClip === 'shoot') {
          this.rifleClipTimer -= dt;
          if (this.rifleClipTimer <= 0) {
            this.playRifleAction('idle', 0.09, 1.0);
          }
        }
      }
    }

    // ADS blending & fast crisp weapon-switch settling
    this.switchDip = Math.max(0, this.switchDip - dt * (adsHeld ? 7.5 : 5.2));
    const canAds = adsHeld && !this.reloading && !player.isSprinting() && this.switchDip < 0.25;
    this.adsFactor = THREE.MathUtils.lerp(this.adsFactor, canAds ? 1 : 0, Math.min(1, dt * 13));

    // Pose interpolation between hip / ADS / sprint low-ready
    const spec = this.getActiveSpec();
    const targetPos = this.tmpTargetPos.lerpVectors(spec.hipPos, spec.adsPos, this.adsFactor);
    const targetRot = this.tmpTargetRot.set(
      THREE.MathUtils.lerp(spec.hipRot.x, spec.adsRot.x, this.adsFactor),
      THREE.MathUtils.lerp(spec.hipRot.y, spec.adsRot.y, this.adsFactor),
      THREE.MathUtils.lerp(spec.hipRot.z, spec.adsRot.z, this.adsFactor)
    );

    if (player.isSprinting() && !this.reloading) {
      targetPos.x += 0.04;
      targetPos.y -= 0.065;
      targetRot.x -= 0.26;
      targetRot.y += 0.36;
    }

    if (this.switchDip > 0) {
      const dipCurve = Math.sin(this.switchDip * Math.PI);
      targetPos.y -= dipCurve * 0.11;
      targetRot.x -= dipCurve * 0.18;
    }

    // Weapon inertia sway from mouse rotation delta
    if (!this.lookInit) {
      this.prevLook.set(player.yaw, player.pitch);
      this.lookInit = true;
    }
    const dyaw = player.yaw - this.prevLook.x;
    const dpitch = player.pitch - this.prevLook.y;
    this.prevLook.set(player.yaw, player.pitch);

    const swayScale = 1 - this.adsFactor * 0.65;
    this.swayPos.x = THREE.MathUtils.lerp(
      this.swayPos.x,
      THREE.MathUtils.clamp(-dyaw * 0.9 * swayScale, -0.025, 0.025),
      Math.min(1, dt * 12)
    );
    this.swayPos.y = THREE.MathUtils.lerp(
      this.swayPos.y,
      THREE.MathUtils.clamp(dpitch * 0.9 * swayScale, -0.025, 0.025),
      Math.min(1, dt * 12)
    );

    // Locomotion figure-eight bodycam hand weight & sprint swing
    const horizSpeed = Math.hypot(player.velocity.x, player.velocity.z);
    if (horizSpeed > 0.25 && player.isGrounded) {
      this.moveBobPhase += horizSpeed * (player.isSprinting() ? 2.45 : 2.15) * dt;
    } else {
      this.moveBobPhase += dt * 1.45; // subtle pulse idle
    }
    const moveAmp = THREE.MathUtils.clamp(horizSpeed / 4.8, 0, 1) * (1 - this.adsFactor * 0.72);
    const breathAmp = 0.0014 * (1 + (player.heartRate - 76) / 60) * (1 - this.adsFactor * 0.45);
    const bobX = Math.cos(this.moveBobPhase) * 0.0085 * moveAmp + Math.cos(performance.now() * 0.0018) * breathAmp;
    const bobY =
      Math.abs(Math.sin(this.moveBobPhase)) * -0.0095 * moveAmp + Math.sin(performance.now() * 0.0026) * breathAmp;

    // Recoil spring decay
    this.gunKickPos.lerp(this.tmpVecZero, Math.min(1, dt * 15));
    this.gunKickRot.lerp(this.tmpVecZero, Math.min(1, dt * 14));

    this.swayGroup.position.set(this.swayPos.x + bobX, this.swayPos.y + bobY, 0);
    this.swayGroup.rotation.set(this.swayPos.y * 0.6, this.swayPos.x * 0.85, -this.swayPos.x * 0.9);

    this.poseGroup.position.copy(targetPos).add(this.gunKickPos);
    this.poseGroup.rotation.set(
      targetRot.x + this.gunKickRot.x,
      targetRot.y + this.gunKickRot.y,
      targetRot.z + this.gunKickRot.z
    );

    // Sync tactical weapon flashlight directly to active gun muzzle/rail tip & barrel forward axis
    this.camera.updateMatrixWorld(true);
    this.rootPivot.updateMatrixWorld(true);

    const activeRig = this.activeId === 'sidearm' ? this.pistolRig : this.getActiveRifleRig();
    if (this.muzzleTimer > 0) {
      this.syncMuzzleEffectsTransform(this.getMuzzleWorldPosition(), this.getBarrelForwardDirection());
    }
    const lightVisible = this.flashlightOn && this.rootPivot.visible;
    this.flashlight.visible = lightVisible;
    this.flashSpill.visible = lightVisible;

    let flashHitDist = 18;
    if (activeRig) {
      activeRig.flashlightMount.getWorldPosition(this.tmpFlashOrigin);
      activeRig.flashlightAim.getWorldPosition(this.tmpFlashAim);
      this.tmpFlashDir.copy(this.tmpFlashAim).sub(this.tmpFlashOrigin).normalize();

      this.flashlight.position.copy(this.tmpFlashOrigin);
      this.flashSpill.position.copy(this.tmpFlashOrigin);
      this.flashlightTarget.position.copy(this.tmpFlashOrigin).addScaledVector(this.tmpFlashDir, 16);
      this.flashlightTarget.updateMatrixWorld(true);

      // Sync flashlight hit distance for auto-exposure on PlayerController
      if (lightVisible) {
        this.raycaster.set(this.tmpFlashOrigin, this.tmpFlashDir);
        for (const c of colliders) {
          this.tmpHitBox.set(c.min, c.max);
          if (this.raycaster.ray.intersectBox(this.tmpHitBox, this.tmpHitPt)) {
            const d = this.tmpFlashOrigin.distanceTo(this.tmpHitPt);
            if (d < flashHitDist) flashHitDist = d;
          }
        }
      }
    }
    player.flashlightOn = this.flashlightOn;
    player.flashlightHitDist = flashHitDist;
  }

  public reset(defaultWeapon: WeaponId = 'sidearm'): void {
    this.ammo = { sidearm: 17, mk18: 30, carbine: 30 };
    this.reserveMags = { sidearm: 5, mk18: 5, carbine: 4 };
    this.fireMode = { sidearm: 'SEMI', mk18: 'SEMI', carbine: 'AUTO' };
    this.flashbangs = 2;
    this.smokeGrenades = 2;
    this.activeId = defaultWeapon;
    this.reloading = false;
    this.reloadTimer = 0;
    this.reloadStage = '';
    this.inspecting = false;
    this.adsFactor = 0;
    this.flashlightOn = true;
    this.syncFlashlightVisuals();
    this.muzzleTimer = 0;
    this.muzzleLight.intensity = 0;
    this.muzzleSprite.visible = false;
    this.gunKickPos.set(0, 0, 0);
    this.gunKickRot.set(0, 0, 0);
    this.ensureViewmodelsMounted();
    this.syncVisibility();
    if (this.pistolRig) this.playPistolAction('idle', 0.02, 0.15);
    if (this.mk18Rig) {
      this.mk18Rig.actions.shoot.stop();
      this.mk18Rig.actions.reload.stop();
      this.mk18Rig.actions.idle.reset().play();
    }
    if (this.rifleRig) {
      this.rifleRig.actions.shoot.stop();
      this.rifleRig.actions.reload.stop();
      this.rifleRig.actions.idle.reset().play();
    }
    this.rifleActiveClip = 'idle';
  }

  public getHUDState(): WeaponHUDState {
    const spec = this.getActiveSpec();
    return {
      id: this.activeId,
      name: spec.name,
      caliber: spec.caliber,
      ammoInMag: this.ammo[this.activeId],
      magSize: spec.magSize,
      reserveMags: this.reserveMags[this.activeId],
      fireMode: this.fireMode[this.activeId],
      reloading: this.reloading,
      reloadStage: this.reloadStage,
      flashlightOn: this.flashlightOn,
      boltLocked: this.ammo[this.activeId] === 0 && !this.reloading,
      flashbangs: this.flashbangs,
      smokeGrenades: this.smokeGrenades,
    };
  }
}

export type SurfaceHit = SurfaceType;
