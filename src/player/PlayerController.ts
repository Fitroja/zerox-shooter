import * as THREE from 'three';
import { AABBCollider, PlayerHUDState, RampCollider, SurfaceType, TimeOfDay, ZoneVolume } from '../types';
import { SoundEngine } from '../audio/SoundEngine';

export class PlayerController {
  public camera: THREE.PerspectiveCamera;
  public pos = new THREE.Vector3(0, 0, 18.5);
  public vel = new THREE.Vector3();

  public yaw = 0; // looking -Z initially
  public pitch = 0;

  public health = 100;
  public armor = 100;
  public stamina = 100;
  public heartRate = 78;

  private crouching = false;
  private sprinting = false;
  private leanTarget = 0; // -1 left, 0 center, +1 right
  private leanCurrent = 0;
  private prevLeanTarget = 0;
  private prevSprinting = false;

  private standEyeHeight = 1.62; // Chest-helmet bodycam hybrid height
  private crouchEyeHeight = 1.05;
  private currentEyeHeight = 1.62;
  private radius = 0.38;

  // Realistic movement springs & bodycam weight
  private bobPhase = 0;
  private prevStepSin = 0;
  private stepJolt = 0;
  private stepSpringY = 0;
  private stepSpringVel = 0;
  private strafeRoll = 0;
  private gaitPitch = 0;
  private stepSide = 1;
  private turnRoll = 0;
  private hitShake = 0;
  private cameraRecoilPitch = 0;
  private cameraRecoilYaw = 0;
  private recoilRecoverPitch = 0;

  // Chest-mounted bodycam firing impulse & damped oscillation spring
  private fireJoltPitch = 0;
  private fireJoltYaw = 0;
  private fireJoltRoll = 0;
  private firePitchVel = 0;
  private fireYawVel = 0;
  private fireRollVel = 0;
  private firePosZ = 0;
  private firePosY = 0;
  private firePosX = 0;
  private firePosZVel = 0;
  private firePosYVel = 0;
  private firePosXVel = 0;
  private fireVibAmp = 0;
  private fireVibTime = 0;

  // Exposed telemetry for WeaponSystem / GameEngine
  public isGrounded = true;
  public flashlightOn = true;
  public flashlightHitDist = 18.0;

  // Zone & exposure adaptation
  public currentZoneName = 'COURTYARD // INSERTION';
  public currentIndoor = false;
  private targetExposure = 1.0;
  public currentExposure = 1.0;

  private sound: SoundEngine;
  private keys = new Set<string>();

  constructor(camera: THREE.PerspectiveCamera, sound: SoundEngine) {
    this.camera = camera;
    this.sound = sound;
  }

  public reset(spawn?: { x: number; z: number; yaw: number }): void {
    this.pos.set(spawn?.x ?? 0, 0, spawn?.z ?? 18.5);
    this.vel.set(0, 0, 0);
    this.yaw = spawn?.yaw ?? 0;
    this.pitch = 0.01;
    this.health = 100;
    this.armor = 100;
    this.stamina = 100;
    this.heartRate = 78;
    this.crouching = false;
    this.sprinting = false;
    this.leanTarget = 0;
    this.leanCurrent = 0;
    this.bobPhase = 0;
    this.hitShake = 0;
    this.cameraRecoilPitch = 0;
    this.cameraRecoilYaw = 0;
    this.recoilRecoverPitch = 0;
    this.fireJoltPitch = 0;
    this.fireJoltYaw = 0;
    this.fireJoltRoll = 0;
    this.firePitchVel = 0;
    this.fireYawVel = 0;
    this.fireRollVel = 0;
    this.firePosZ = 0;
    this.firePosY = 0;
    this.firePosX = 0;
    this.firePosZVel = 0;
    this.firePosYVel = 0;
    this.firePosXVel = 0;
    this.fireVibAmp = 0;
    this.fireVibTime = 0;
    this.keys.clear();
  }

  public setKey(code: string, down: boolean): void {
    if (down) {
      this.keys.add(code);
      if (code === 'KeyC') {
        this.crouching = !this.crouching;
        this.sound.playGearRustle(0.55);
      }
    } else {
      this.keys.delete(code);
    }
  }

  public clearKeys(): void {
    this.keys.clear();
  }

  public applyMouseLook(dx: number, dy: number, sensitivity: number, adsScale: number, isAiming: boolean): { dYaw: number; dPitch: number } {
    const mult = sensitivity * 0.0018 * (isAiming ? adsScale : 1.0);
    const dYaw = -dx * mult;
    const dPitch = -dy * mult;

    this.yaw += dYaw;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dPitch, -1.42, 1.42);

    // Subtle bodycam turn roll bank & whip harness friction
    this.turnRoll = THREE.MathUtils.clamp(this.turnRoll - dYaw * 0.58, -0.06, 0.06);
    const turnMag = Math.hypot(dYaw, dPitch);
    if (turnMag > 0.055) {
      this.sound.playGearRustle(Math.min(0.85, 0.25 + turnMag * 3.0));
      if (Math.abs(dYaw) > 0.12) {
        this.sound.playCameraAutoFocus();
      }
    }
    return { dYaw, dPitch };
  }

  public applyRecoilKick(pitchKick: number, yawKick: number, camImpulse = 1.0): void {
    this.cameraRecoilPitch += pitchKick;
    this.cameraRecoilYaw += yawKick;
    this.recoilRecoverPitch += pitchKick * 0.45;

    // Realistic chest-rig bodycam firing impulse (angular snap, Z-roll kick & plate knockback)
    const rollSign = Math.random() > 0.5 ? 1 : -1;
    this.firePitchVel += (1.15 + Math.random() * 0.45) * camImpulse;
    this.fireYawVel += (Math.random() - 0.5) * 1.45 * camImpulse;
    this.fireRollVel += rollSign * (1.65 + Math.random() * 0.65) * camImpulse;
    this.firePosZVel += 0.52 * camImpulse;
    this.firePosYVel += (Math.random() - 0.35) * 0.30 * camImpulse;
    this.firePosXVel += (Math.random() - 0.5) * 0.26 * camImpulse;
    this.fireVibAmp = Math.min(1.45, this.fireVibAmp + 0.78 * camImpulse);
  }

  public addRecoil(pitchKick: number, yawKick: number, camImpulse = 1.0): void {
    this.applyRecoilKick(pitchKick, yawKick, camImpulse);
  }

  public get velocity(): THREE.Vector3 {
    return this.vel;
  }

  public isIndoor(): boolean {
    return this.currentIndoor;
  }

  public takeDamage(amount: number): { armorHit: boolean; killed: boolean } {
    let armorHit = false;
    let dmg = amount;
    if (this.armor > 0) {
      armorHit = true;
      const absorbed = Math.min(this.armor, dmg * 0.62);
      this.armor = Math.max(0, this.armor - absorbed);
      dmg -= absorbed * 0.78;
    }

    this.health = Math.max(0, this.health - dmg);
    this.heartRate = Math.min(188, this.heartRate + 24);
    this.hitShake = Math.min(1.0, this.hitShake + 0.65);
    this.cameraRecoilPitch += (Math.random() - 0.3) * 0.06;
    this.cameraRecoilYaw += (Math.random() - 0.5) * 0.08;
    this.fireRollVel += (Math.random() > 0.5 ? 1 : -1) * 1.9;
    this.fireVibAmp = Math.min(1.45, this.fireVibAmp + 0.9);
    this.sound.playPlayerHit(armorHit);
    this.sound.playChestMountBump(armorHit ? 1.0 : 0.78);
    this.sound.playGearRustle(0.95);

    return { armorHit, killed: this.health <= 0 };
  }

  public addAdrenaline(amount: number): void {
    this.heartRate = Math.min(182, this.heartRate + amount);
  }

  public isSprinting(): boolean {
    return this.sprinting;
  }

  public isCrouching(): boolean {
    return this.crouching || this.keys.has('ControlLeft') || this.keys.has('ControlRight');
  }

  public getFloorSurface(ramps: RampCollider[]): SurfaceType {
    for (const r of ramps) {
      if (this.pos.x >= r.minX && this.pos.x <= r.maxX && this.pos.z >= r.minZ && this.pos.z <= r.maxZ) {
        return r.surface;
      }
    }
    if (this.pos.y > 2.5) return 'metal'; // Upper catwalk
    if (this.currentIndoor) return 'concrete';
    return 'asphalt';
  }

  public update(
    dt: number,
    colliders: AABBCollider[],
    ramps: RampCollider[],
    zones: ZoneVolume[],
    isAiming: boolean,
    flashlightOn = true,
    flashlightHitDist = 15.0,
    timeOfDay: TimeOfDay = 'night'
  ): { bobPhase: number; speedRatio: number; leanAmount: number; hitPulse: number } {
    // Lean inputs + subtle vest gear rustle sound
    const leanL = this.keys.has('KeyQ') ? -1 : 0;
    const leanR = this.keys.has('KeyE') ? 1 : 0;
    this.leanTarget = leanL + leanR;
    if (this.leanTarget !== this.prevLeanTarget) {
      this.prevLeanTarget = this.leanTarget;
      this.sound.playGearRustle(0.45);
    }

    const crouchHeld = this.isCrouching();

    // Movement input vector
    let moveF = 0;
    let moveR = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveF += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveF -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveR += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveR -= 1;

    const moving = moveF !== 0 || moveR !== 0;
    const wantSprint = (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) && moveF > 0 && !crouchHeld && !isAiming && this.stamina > 8;
    this.sprinting = wantSprint && moving;
    if (this.sprinting !== this.prevSprinting) {
      this.prevSprinting = this.sprinting;
      this.sound.playGearRustle(this.sprinting ? 0.85 : 0.4);
    }

    if (this.sprinting) {
      this.stamina = Math.max(0, this.stamina - 22 * dt);
      this.heartRate = Math.min(168, this.heartRate + 18 * dt);
    } else {
      this.stamina = Math.min(100, this.stamina + (moving ? 9 : 18) * dt);
      this.heartRate = THREE.MathUtils.lerp(this.heartRate, 80, dt * 0.25);
    }

    // Realistic asymmetrical operator movement speeds (forward faster, strafe & backpedal measured)
    const walkBase = crouchHeld ? 2.05 : this.sprinting ? 5.95 : isAiming ? 2.45 : 3.9;
    const strafeMult = moveF === 0 ? 0.84 : 0.92;
    const backMult = moveF < 0 ? 0.74 : 1.0;
    const baseSpeed = walkBase * strafeMult * backMult;

    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    const wishDir = new THREE.Vector3();
    wishDir.addScaledVector(forward, moveF);
    wishDir.addScaledVector(right, moveR);
    if (wishDir.lengthSq() > 0) wishDir.normalize();

    // Heavy tactical inertia & foot-plant friction
    const accel = moving ? (crouchHeld ? 9.5 : 10.8) : 8.8;
    const targetVx = wishDir.x * baseSpeed;
    const targetVz = wishDir.z * baseSpeed;
    this.vel.x = THREE.MathUtils.lerp(this.vel.x, targetVx, Math.min(1, accel * dt));
    this.vel.z = THREE.MathUtils.lerp(this.vel.z, targetVz, Math.min(1, accel * dt));

    // Apply horizontal motion + AABB sliding collision
    this.pos.x += this.vel.x * dt;
    this.resolveHorizontalCollisions(colliders, true);
    this.pos.z += this.vel.z * dt;
    this.resolveHorizontalCollisions(colliders, false);

    // Clamp to outer playable compound
    this.pos.x = THREE.MathUtils.clamp(this.pos.x, -22.4, 22.4);
    this.pos.z = THREE.MathUtils.clamp(this.pos.z, -27.2, 22.2);

    // Vertical height (Ground + Ramps + Catwalk + Gravity)
    const groundY = this.computeSupportHeight(colliders, ramps);
    if (this.pos.y > groundY + 0.04) {
      this.isGrounded = false;
      this.vel.y -= 18.0 * dt;
      this.pos.y += this.vel.y * dt;
      if (this.pos.y <= groundY) {
        this.pos.y = groundY;
        this.isGrounded = true;
        if (this.vel.y < -3.0) {
          this.stepJolt = 0.085;
          this.stepSpringVel -= 0.65;
          this.sound.playFootstep(this.getFloorSurface(ramps), true, false);
          this.sound.playChestMountBump(0.8);
        }
        this.vel.y = 0;
      }
    } else {
      this.isGrounded = true;
      this.pos.y = THREE.MathUtils.lerp(this.pos.y, groundY, Math.min(1, dt * 18));
      this.vel.y = 0;
    }

    // Eye height smooth crouch interpolation with gear weight
    const targetEye = crouchHeld ? this.crouchEyeHeight : this.standEyeHeight;
    this.currentEyeHeight = THREE.MathUtils.lerp(this.currentEyeHeight, targetEye, Math.min(1, dt * 8.5));

    // Lean collision probe (prevent leaning through walls)
    let allowedLean = this.leanTarget;
    if (Math.abs(this.leanTarget) > 0.01) {
      const leanVec = right.clone().multiplyScalar(this.leanTarget * 0.48);
      const probe = this.pos.clone().add(leanVec);
      for (const b of colliders) {
        if (
          probe.x > b.min.x - 0.16 &&
          probe.x < b.max.x + 0.16 &&
          probe.z > b.min.z - 0.16 &&
          probe.z < b.max.z + 0.16 &&
          this.pos.y + this.currentEyeHeight > b.min.y &&
          this.pos.y + 0.4 < b.max.y
        ) {
          allowedLean *= 0.25;
          break;
        }
      }
    }
    this.leanCurrent = THREE.MathUtils.lerp(this.leanCurrent, allowedLean, Math.min(1, dt * 11));

    // Realistic human heel-strike spring & gait oscillation
    const horizSpeed = Math.hypot(this.vel.x, this.vel.z);
    const speedRatio = THREE.MathUtils.clamp(horizSpeed / 4.0, 0, 1.5);
    if (horizSpeed > 0.35 && this.isGrounded) {
      const stepFreq = this.sprinting ? 10.6 : crouchHeld ? 5.2 : 7.8;
      this.bobPhase += stepFreq * dt;
      const curSin = Math.sin(this.bobPhase);
      if (this.prevStepSin >= 0 && curSin < 0) {
        this.stepSide = -this.stepSide;
        this.stepJolt = this.sprinting ? 0.036 : crouchHeld ? 0.008 : 0.02;
        this.stepSpringVel -= this.sprinting ? 0.42 : crouchHeld ? 0.1 : 0.24;
        this.gaitPitch = this.sprinting ? -0.022 : -0.009;
        this.sound.playFootstep(this.getFloorSurface(ramps), this.sprinting, crouchHeld);
      }
      this.prevStepSin = curSin;
    } else {
      this.prevStepSin = 0;
    }
    this.stepJolt = Math.max(0, this.stepJolt - dt * 0.22);

    // Second-order damped spring for chest-mounted bodycam vertical weight & stride settle
    const springForce = -115 * this.stepSpringY - 14.5 * this.stepSpringVel;
    this.stepSpringVel += springForce * dt;
    this.stepSpringY = THREE.MathUtils.clamp(this.stepSpringY + this.stepSpringVel * dt, -0.08, 0.05);

    // Subtle shoulder bank on lateral strafe & stride cadence
    const targetStrafeRoll = moveR * (isAiming ? -0.01 : -0.022);
    this.strafeRoll = THREE.MathUtils.lerp(this.strafeRoll, targetStrafeRoll, Math.min(1, dt * 7.5));
    this.gaitPitch = THREE.MathUtils.lerp(this.gaitPitch, moveF > 0 && this.sprinting ? -0.016 : 0, Math.min(1, dt * 9));

    // Decay turnRoll, recoil, hitShake
    this.turnRoll *= Math.exp(-9 * dt);
    this.hitShake = Math.max(0, this.hitShake - dt * 2.4);

    // Second-order damped chest-rig firing oscillation & high-frequency muzzle blast shake
    const fStiff = 285;
    const fDamp = 16.5;
    this.firePitchVel += (-fStiff * this.fireJoltPitch - fDamp * this.firePitchVel) * dt;
    this.fireYawVel += (-fStiff * this.fireJoltYaw - fDamp * this.fireYawVel) * dt;
    this.fireRollVel += (-fStiff * this.fireJoltRoll - fDamp * 0.9 * this.fireRollVel) * dt;
    this.fireJoltPitch = THREE.MathUtils.clamp(this.fireJoltPitch + this.firePitchVel * dt, -0.09, 0.14);
    this.fireJoltYaw = THREE.MathUtils.clamp(this.fireJoltYaw + this.fireYawVel * dt, -0.09, 0.09);
    this.fireJoltRoll = THREE.MathUtils.clamp(this.fireJoltRoll + this.fireRollVel * dt, -0.12, 0.12);

    const pStiff = 320;
    const pDamp = 19.5;
    this.firePosZVel += (-pStiff * this.firePosZ - pDamp * this.firePosZVel) * dt;
    this.firePosYVel += (-pStiff * this.firePosY - pDamp * this.firePosYVel) * dt;
    this.firePosXVel += (-pStiff * this.firePosX - pDamp * this.firePosXVel) * dt;
    this.firePosZ = THREE.MathUtils.clamp(this.firePosZ + this.firePosZVel * dt, -0.04, 0.065);
    this.firePosY = THREE.MathUtils.clamp(this.firePosY + this.firePosYVel * dt, -0.03, 0.035);
    this.firePosX = THREE.MathUtils.clamp(this.firePosX + this.firePosXVel * dt, -0.03, 0.03);

    this.fireVibTime += dt;
    this.fireVibAmp *= Math.exp(-15.0 * dt);

    // Camera recoil apply & partial natural recovery
    if (this.cameraRecoilPitch > 0.0001) {
      const step = this.cameraRecoilPitch * Math.min(1, dt * 24);
      this.pitch = THREE.MathUtils.clamp(this.pitch + step, -1.42, 1.42);
      this.cameraRecoilPitch -= step;
    }
    if (Math.abs(this.cameraRecoilYaw) > 0.0001) {
      const stepY = this.cameraRecoilYaw * Math.min(1, dt * 24);
      this.yaw += stepY;
      this.cameraRecoilYaw -= stepY;
    }
    if (this.recoilRecoverPitch > 0.0001) {
      const rec = this.recoilRecoverPitch * Math.min(1, dt * 5.5);
      this.pitch = THREE.MathUtils.clamp(this.pitch - rec, -1.42, 1.42);
      this.recoilRecoverPitch -= rec;
    }

    // Check Zone Volume for Indoor Acoustics & Dynamic Exposure Adaptation
    let matchedZone: ZoneVolume | null = null;
    for (const z of zones) {
      if (
        this.pos.x >= z.min.x &&
        this.pos.x <= z.max.x &&
        this.pos.y >= z.min.y &&
        this.pos.y <= z.max.y &&
        this.pos.z >= z.min.z &&
        this.pos.z <= z.max.z
      ) {
        matchedZone = z;
        break;
      }
    }
    if (matchedZone) {
      this.currentZoneName = matchedZone.name;
      if (matchedZone.indoor !== this.currentIndoor) {
        this.currentIndoor = matchedZone.indoor;
        this.sound.setEnvironment(this.currentIndoor);
        this.sound.playCameraAutoFocus();
        this.sound.playGearRustle(0.35);
      }
    }

    // Authentic CMOS auto-exposure metering in pitch-dark compound:
    //  - Flashlight aimed close to wall (<3m) flares briefly then stops down aperture (~0.82)
    //  - Flashlight aimed down long dark room cranks ISO gently (~1.16)
    //  - Flashlight OFF in blackout ramps CMOS ISO high (~1.38) with gritty grain!
    if (timeOfDay === 'day') {
      if (this.currentIndoor) {
        this.targetExposure = flashlightOn ? 1.16 : 1.28;
      } else {
        this.targetExposure = flashlightOn ? 1.02 : 1.08;
      }
    } else if (!flashlightOn) {
      this.targetExposure = 1.38;
    } else if (flashlightHitDist < 2.8) {
      this.targetExposure = THREE.MathUtils.lerp(0.84, 1.0, flashlightHitDist / 2.8);
    } else {
      this.targetExposure = THREE.MathUtils.lerp(1.0, 1.18, Math.min(1, (flashlightHitDist - 2.8) / 18));
    }
    this.currentExposure = THREE.MathUtils.lerp(this.currentExposure, this.targetExposure, Math.min(1, dt * 2.8));

    // Compose Final Realistic Chest-Helmet Bodycam Transform
    const adsSteadiness = isAiming ? 0.42 : 1.0;
    const bobVert = (Math.abs(Math.sin(this.bobPhase)) * 0.032 * Math.min(1, speedRatio) - this.stepJolt) * adsSteadiness + this.stepSpringY * adsSteadiness;
    const bobLat = Math.cos(this.bobPhase * 0.5) * 0.024 * Math.min(1, speedRatio) * adsSteadiness;
    const breathAmp = (0.004 + THREE.MathUtils.clamp((this.heartRate - 80) / 90, 0, 1) * 0.009) * (isAiming ? 0.55 : 1.0);
    const breathY = Math.sin(performance.now() * 0.0028) * breathAmp;

    const shakeX = (Math.random() - 0.5) * 0.035 * this.hitShake;
    const shakeY = (Math.random() - 0.5) * 0.035 * this.hitShake;
    const vibPitch = (Math.sin(this.fireVibTime * 112) * 0.011 + (Math.random() - 0.5) * 0.008) * this.fireVibAmp;
    const vibYaw = (Math.cos(this.fireVibTime * 138) * 0.01 + (Math.random() - 0.5) * 0.008) * this.fireVibAmp;
    const vibRoll = (Math.sin(this.fireVibTime * 96 + 1.1) * 0.018 + (Math.random() - 0.5) * 0.011) * this.fireVibAmp;

    this.camera.position
      .copy(this.pos)
      .add(new THREE.Vector3(0, this.currentEyeHeight + bobVert + breathY + this.firePosY, 0))
      .addScaledVector(right, this.leanCurrent * 0.42 + bobLat + this.firePosX)
      .addScaledVector(forward, -this.firePosZ);

    const rollTotal =
      this.leanCurrent * -0.16 +
      this.turnRoll +
      this.strafeRoll +
      Math.sin(this.bobPhase * 0.5) * 0.015 * Math.min(1, speedRatio) * adsSteadiness +
      shakeX * 1.4 +
      this.fireJoltRoll +
      vibRoll;

    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = this.yaw + shakeX * 0.5 + this.fireJoltYaw + vibYaw;
    this.camera.rotation.x = this.pitch + this.gaitPitch * adsSteadiness - this.stepJolt * 0.35 + shakeY * 0.5 + this.fireJoltPitch + vibPitch;
    this.camera.rotation.z = rollTotal;

    // Update Web Audio 3D Listener orientation
    const camFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const camUp = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    this.sound.updateListener(this.camera.position, camFwd, camUp);

    return {
      bobPhase: this.bobPhase,
      speedRatio,
      leanAmount: this.leanCurrent,
      hitPulse: this.hitShake,
    };
  }

  private computeSupportHeight(colliders: AABBCollider[], ramps: RampCollider[]): number {
    let support = 0.0;

    // Check ramps first
    for (const r of ramps) {
      if (this.pos.x >= r.minX && this.pos.x <= r.maxX && this.pos.z >= r.minZ && this.pos.z <= r.maxZ) {
        const t = r.axis === 'z' ? (this.pos.z - r.minZ) / (r.maxZ - r.minZ) : (this.pos.x - r.minX) / (r.maxX - r.minX);
        const h = THREE.MathUtils.lerp(r.yStart, r.yEnd, THREE.MathUtils.clamp(t, 0, 1));
        if (this.pos.y + 0.65 >= h) {
          support = Math.max(support, h);
        }
      }
    }

    // Check walkable decks / crates if player feet are near or above top
    for (const b of colliders) {
      if (
        this.pos.x >= b.min.x - 0.15 &&
        this.pos.x <= b.max.x + 0.15 &&
        this.pos.z >= b.min.z - 0.15 &&
        this.pos.z <= b.max.z + 0.15
      ) {
        if (this.pos.y + 0.45 >= b.max.y && b.max.y <= 3.6) {
          support = Math.max(support, b.max.y);
        }
      }
    }

    return support;
  }

  private resolveHorizontalCollisions(colliders: AABBCollider[], isXAxis: boolean): void {
    const playerBottom = this.pos.y + 0.35; // allow stepping up small lips/ramps
    const playerTop = this.pos.y + 1.75;

    for (const b of colliders) {
      if (playerTop <= b.min.y || playerBottom >= b.max.y) continue;

      const minX = b.min.x - this.radius;
      const maxX = b.max.x + this.radius;
      const minZ = b.min.z - this.radius;
      const maxZ = b.max.z + this.radius;

      if (this.pos.x > minX && this.pos.x < maxX && this.pos.z > minZ && this.pos.z < maxZ) {
        if (isXAxis) {
          const dLeft = Math.abs(this.pos.x - minX);
          const dRight = Math.abs(maxX - this.pos.x);
          this.pos.x = dLeft < dRight ? minX : maxX;
          this.vel.x = 0;
        } else {
          const dFront = Math.abs(this.pos.z - minZ);
          const dBack = Math.abs(maxZ - this.pos.z);
          this.pos.z = dFront < dBack ? minZ : maxZ;
          this.vel.z = 0;
        }
      }
    }
  }

  public getHUDState(
    nvgOn = false,
    stealthStatus: PlayerHUDState['stealthStatus'] = 'HIDDEN'
  ): PlayerHUDState {
    // Convert Three.js yaw (0 = North -Z, -PI/2 = East +X) to compass degrees (0 = N, 90 = E, 180 = S, 270 = W)
    const rawDeg = ((-this.yaw * 180) / Math.PI) % 360;
    const bearingDeg = Math.round((rawDeg + 360) % 360);
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const bearingDir = dirs[Math.round(bearingDeg / 45) % 8];

    const stance: PlayerHUDState['stance'] = this.sprinting
      ? 'SPRINT'
      : this.isCrouching()
      ? 'CROUCH'
      : 'STAND';

    const lean: PlayerHUDState['lean'] = this.leanCurrent < -0.25 ? 'L' : this.leanCurrent > 0.25 ? 'R' : 'CTR';

    return {
      health: Math.ceil(this.health),
      armor: Math.ceil(this.armor),
      stamina: Math.round(this.stamina),
      heartRate: Math.round(this.heartRate),
      stance,
      lean,
      bearingDeg,
      bearingDir,
      zoneName: this.currentZoneName,
      indoor: this.currentIndoor,
      nvgOn,
      stealthStatus,
    };
  }
}
