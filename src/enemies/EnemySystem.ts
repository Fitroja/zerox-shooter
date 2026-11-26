import * as THREE from 'three';
import { AABBCollider, NavWaypoint, RampCollider, SpawnEntryPoint } from '../types';
import { SoundEngine } from '../audio/SoundEngine';
import { createMuzzleFlashTexture, ParticleSystem } from '../effects/ParticleSystem';
import { buildSculptedSoldier, createSoldierMaterials, SoldierRig, SoldierSharedMaterials } from '../models/SoldierModel';
import { Assets, SoldierRigInstance } from '../models/AssetLoader';

export type EnemyState = 'patrol' | 'investigate' | 'combat' | 'reload' | 'stunned' | 'dead';

export interface StealthContext {
  playerFlashlightOn: boolean;
  playerCrouching: boolean;
  playerSprinting: boolean;
  playerSpeed: number;
  firePositions: THREE.Vector3[];
  daylight?: boolean;
}

interface TracerBolt {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
}

export interface EnemyUnit {
  id: number;
  group: THREE.Group;
  hitMeshes: THREE.Object3D[];

  // Real GLB Soldier rig (when Assets.isReady())
  glbRig: SoldierRigInstance | null;
  // Procedural fallback rig
  procRig: SoldierRig | null;

  muzzleFlash: THREE.Group;
  hasFlashlight: boolean;
  flashlightIntensity: number;
  flashlightDistance: number;
  flashlightAngle: number;
  flashlightLens: THREE.Mesh | null;
  faceAnchor?: THREE.Object3D;
  pos: THREE.Vector3;
  yaw: number;
  scanOffset: number;
  hp: number;
  maxHp: number;
  state: EnemyState;

  // Navigation
  path: NavWaypoint[];
  pathIndex: number;
  patrolTimer: number;
  patrolMode: 'stationary' | 'slow_patrol' | 'standard';
  lastKnownPlayerPos: THREE.Vector3 | null;
  investigateTimer: number;

  // Combat
  reactionTimer: number;
  burstRemaining: number;
  fireCooldown: number;
  reloadTimer: number;
  magAmmo: number;
  stunTimer: number;
  flinchTimer: number;
  stepPhase: number;
  prevStepSin: number;

  // Death animation
  deathVel: THREE.Vector3;
  deathRotVel: THREE.Vector3;
  deathTimer: number;
  muzzleFlashTimer: number;
}

export class EnemySystem {
  private scene: THREE.Scene;
  private sound: SoundEngine;
  private particles: ParticleSystem;

  private enemies: EnemyUnit[] = [];
  private corpses: EnemyUnit[] = [];
  private tracers: TracerBolt[] = [];
  private nextId = 1;

  private doorTimers = new Map<string, number>();
  private pendingTimeouts: number[] = [];
  private daylightMode = false;

  private soldierMats: SoldierSharedMaterials = createSoldierMaterials();
  private matTracer = new THREE.MeshBasicMaterial({ color: 0xffc66d });
  private sharedTracerGeo = new THREE.BoxGeometry(0.024, 0.024, 0.9);
  private sharedMuzzleFlashGeo = new THREE.PlaneGeometry(0.28, 0.28);
  private sharedMuzzleFlashMat: THREE.MeshBasicMaterial;
  private enemySpotPool: Array<{ light: THREE.SpotLight; target: THREE.Object3D }> = [];

  private tmpCensorPos = new THREE.Vector3();
  private tmpCensorProj = new THREE.Vector3();
  private tmpCensorCamFwd = new THREE.Vector3();
  private tmpCensorToFace = new THREE.Vector3();
  private tmpFlashWorld = new THREE.Vector3();
  private tmpFlashTargetWorld = new THREE.Vector3();
  private tmpRay = new THREE.Ray();
  private tmpRayBox = new THREE.Box3();
  private tmpRayHit = new THREE.Vector3();
  private tmpLosDir = new THREE.Vector3();
  private tmpEyePos = new THREE.Vector3();
  private tmpToPlayer = new THREE.Vector3();
  private tmpDiff = new THREE.Vector3();

  constructor(scene: THREE.Scene, sound: SoundEngine, particles: ParticleSystem) {
    this.scene = scene;
    this.sound = sound;
    this.particles = particles;

    this.sharedMuzzleFlashMat = new THREE.MeshBasicMaterial({
      map: createMuzzleFlashTexture(),
      color: 0xffd185,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    for (let i = 0; i < 3; i++) {
      const light = new THREE.SpotLight(0xfff1d6, 0, 26, 0.34, 0.65, 1.38);
      light.castShadow = false;
      const target = new THREE.Object3D();
      this.scene.add(light);
      this.scene.add(target);
      light.target = target;
      this.enemySpotPool.push({ light, target });
    }
  }

  public setDaylight(isDay: boolean): void {
    this.daylightMode = isDay;
    for (const slot of this.enemySpotPool) {
      slot.light.visible = !isDay;
      if (isDay) slot.light.intensity = 0;
    }
    for (const e of this.enemies) {
      if (e.state === 'dead') continue;
      const useLight = !isDay && e.hasFlashlight;
      if (e.flashlightLens) {
        e.flashlightLens.visible = useLight;
      }
    }
  }

  public clearAll(): void {
    for (const tid of this.pendingTimeouts) {
      window.clearTimeout(tid);
    }
    this.pendingTimeouts = [];
    for (const e of this.enemies) {
      this.scene.remove(e.group);
    }
    for (const c of this.corpses) {
      this.scene.remove(c.group);
    }
    for (const t of this.tracers) {
      this.scene.remove(t.mesh);
    }
    for (const slot of this.enemySpotPool) {
      slot.light.intensity = 0;
    }
    this.enemies = [];
    this.corpses = [];
    this.tracers = [];
    this.doorTimers.clear();
  }

  public getAliveCount(): number {
    return this.enemies.length;
  }

  public getAllHitMeshes(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    for (const e of this.enemies) {
      out.push(...e.hitMeshes);
    }
    return out;
  }

  public spawnInitialGarrison(
    count: number,
    waypoints: NavWaypoint[],
    stealthSpawns?: Array<{ pos: THREE.Vector3; yaw: number; patrolMode: 'stationary' | 'slow_patrol' }>
  ): void {
    if (stealthSpawns && stealthSpawns.length > 0) {
      const n = Math.min(count, stealthSpawns.length);
      for (let i = 0; i < n; i++) {
        const sp = stealthSpawns[i];
        const unit = this.createEnemy(sp.pos.clone(), sp.yaw, true);
        unit.state = 'patrol';
        unit.patrolMode = sp.patrolMode;
        unit.patrolTimer = 3.0 + Math.random() * 3.5;
        unit.flashlightIntensity = 15;
        unit.flashlightDistance = 20;
        unit.flashlightAngle = 0.28;
        this.enemies.push(unit);
      }
      return;
    }

    const validWps = waypoints.filter((w) => w.id >= 11);
    const chosen: NavWaypoint[] = [];
    for (let i = 0; i < count; i++) {
      const wp = validWps[(i * 3 + Math.floor(Math.random() * 2)) % validWps.length];
      chosen.push(wp);
    }

    for (let i = 0; i < chosen.length; i++) {
      const wp = chosen[i];
      const offset = new THREE.Vector3((Math.random() - 0.5) * 1.4, 0, (Math.random() - 0.5) * 1.4);
      const pos = wp.pos.clone().add(offset);
      // Every patrolling sentry carries a tactical flashlight ("enemys have flash light")
      const unit = this.createEnemy(pos, Math.random() * Math.PI * 2, true);
      unit.state = 'patrol';
      this.enemies.push(unit);
    }
  }

  public spawnBreachSquad(
    count: number,
    playerPos: THREE.Vector3,
    spawnPoints: SpawnEntryPoint[],
    waypoints: NavWaypoint[],
    colliders: AABBCollider[],
    onRadioMessage: (msg: string) => void
  ): void {
    const candidates = spawnPoints
      .map((sp) => {
        const dist = sp.pos.distanceTo(playerPos);
        const hidden = !this.hasLineOfSight(
          playerPos.clone().add(new THREE.Vector3(0, 1.55, 0)),
          sp.soundPos,
          colliders
        );
        return { sp, dist, hidden, score: (hidden ? 100 : 0) + dist };
      })
      .sort((a, b) => b.score - a.score);

    const primary = candidates[0].sp;
    const secondary = candidates[Math.min(1, candidates.length - 1)].sp;

    this.triggerDoorBreach(primary);
    onRadioMessage(`[INTEL]: HOSTILE PATROL BREACHING ${primary.label} — MAINTAIN STEALTH!`);

    if (count >= 4 && secondary.id !== primary.id) {
      this.pendingTimeouts.push(window.setTimeout(() => this.triggerDoorBreach(secondary), 900));
    }

    for (let i = 0; i < count; i++) {
      const sp = i >= 3 ? secondary : primary;
      const delayMs = i * 700;
      const tid = window.setTimeout(() => {
        const spawnPos = sp.pos
          .clone()
          .add(new THREE.Vector3((Math.random() - 0.5) * 0.7, 0, (Math.random() - 0.5) * 0.7));
        const unit = this.createEnemy(spawnPos, 0, true);
        const entryWp = waypoints.find((w) => w.id === sp.approachWaypointId);
        if (entryWp) {
          // Reinforcements search from their sector inward rather than knowing exact silent player spot
          const searchTarget = waypoints[Math.floor(Math.random() * waypoints.length)] ?? entryWp;
          unit.path = this.findPath(entryWp, searchTarget, waypoints);
          unit.pathIndex = 0;
          unit.state = 'patrol';
        }
        this.enemies.push(unit);
      }, delayMs);
      this.pendingTimeouts.push(tid);
    }
  }

  private triggerDoorBreach(sp: SpawnEntryPoint): void {
    this.doorTimers.set(sp.id, 4.5);
    this.sound.playDoorBreach(sp.soundPos);
  }

  private buildMuzzleFlashGroup(): THREE.Group {
    const g = new THREE.Group();
    const f1 = new THREE.Mesh(this.sharedMuzzleFlashGeo, this.sharedMuzzleFlashMat);
    const f2 = new THREE.Mesh(this.sharedMuzzleFlashGeo, this.sharedMuzzleFlashMat);
    f2.rotation.y = Math.PI / 2;
    g.add(f1, f2);
    g.visible = false;
    return g;
  }

  private tagHitMeshes(meshes: THREE.Object3D[], id: number): void {
    for (const m of meshes) {
      m.userData.enemyId = id;
      if (m.name.includes('head')) m.userData.hitbox = 'head';
      else if (m.name.includes('torso')) m.userData.hitbox = 'torso';
      else m.userData.hitbox = 'limb';
    }
  }

  private createEnemy(pos: THREE.Vector3, yaw: number, hasFlashlight: boolean): EnemyUnit {
    const id = this.nextId++;
    const glbRig = Assets.createSoldierInstance();

    if (glbRig) {
      glbRig.group.position.copy(pos);
      glbRig.group.rotation.y = yaw;
      this.scene.add(glbRig.group);

      const muzzleFlash = this.buildMuzzleFlashGroup();
      glbRig.muzzleAnchor.add(muzzleFlash);

      const hitObjs = glbRig.hitMeshes.map((h) => h.mesh);
      this.tagHitMeshes(hitObjs, id);

      const activeLight = hasFlashlight && !this.daylightMode;
      glbRig.flashlightLens.visible = activeLight;

      return {
        id,
        group: glbRig.group,
        hitMeshes: hitObjs,
        glbRig,
        procRig: null,
        muzzleFlash,
        hasFlashlight,
        flashlightIntensity: 18,
        flashlightDistance: 26,
        flashlightAngle: 0.34,
        flashlightLens: glbRig.flashlightLens,
        faceAnchor: glbRig.faceAnchor,
        pos: pos.clone(),
        yaw,
        scanOffset: Math.random() * Math.PI * 2,
        hp: 100,
        maxHp: 100,
        state: 'patrol',
        path: [],
        pathIndex: 0,
        patrolTimer: Math.random() * 2,
        patrolMode: 'standard',
        lastKnownPlayerPos: null,
        investigateTimer: 0,
        reactionTimer: 0.48,
        burstRemaining: 0,
        fireCooldown: 0,
        reloadTimer: 0,
        magAmmo: 24,
        stunTimer: 0,
        flinchTimer: 0,
        stepPhase: Math.random() * Math.PI * 2,
        prevStepSin: 0,
        deathVel: new THREE.Vector3(),
        deathRotVel: new THREE.Vector3(),
        deathTimer: 0,
        muzzleFlashTimer: 0,
      };
    }

    // Procedural fallback if GLB hasn't finished
    const procRig = buildSculptedSoldier(id, this.soldierMats, hasFlashlight);
    if (this.daylightMode && procRig.flashlight) {
      procRig.flashlight.intensity = 0;
      procRig.flashlight.visible = false;
    }
    const faceAnchor = new THREE.Object3D();
    faceAnchor.position.set(0, 1.56, 0.04);
    procRig.group.add(faceAnchor);
    procRig.group.position.copy(pos);
    procRig.group.rotation.y = yaw;
    this.scene.add(procRig.group);

    return {
      id,
      group: procRig.group,
      hitMeshes: procRig.hitMeshes,
      glbRig: null,
      procRig,
      muzzleFlash: procRig.muzzleFlash,
      hasFlashlight,
      flashlightIntensity: 18,
      flashlightDistance: 26,
      flashlightAngle: 0.34,
      flashlightLens: null,
      faceAnchor,
      pos: pos.clone(),
      yaw,
      scanOffset: Math.random() * Math.PI * 2,
      hp: 100,
      maxHp: 100,
      state: 'patrol',
      path: [],
      pathIndex: 0,
      patrolTimer: Math.random() * 2,
      patrolMode: 'standard',
      lastKnownPlayerPos: null,
      investigateTimer: 0,
      reactionTimer: 0.48,
      burstRemaining: 0,
      fireCooldown: 0,
      reloadTimer: 0,
      magAmmo: 24,
      stunTimer: 0,
      flinchTimer: 0,
      stepPhase: Math.random() * Math.PI * 2,
      prevStepSin: 0,
      deathVel: new THREE.Vector3(),
      deathRotVel: new THREE.Vector3(),
      deathTimer: 0,
      muzzleFlashTimer: 0,
    };
  }

  public applyExplosionDamage(origin: THREE.Vector3, radius: number, maxDamage: number): number {
    let kills = 0;
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      const dist = e.pos.distanceTo(origin);
      if (dist <= radius) {
        const dmg = maxDamage * (1 - (dist / radius) * 0.65);
        const dir = e.pos.clone().sub(origin).normalize();
        const res = this.applyHit(e.id, 'torso', dmg, 1.0, e.pos.clone().add(new THREE.Vector3(0, 1.1, 0)), dir);
        if (res.killed) kills++;
      }
    }
    return kills;
  }

  public alertNearbyBySound(origin: THREE.Vector3, radius: number, waypoints: NavWaypoint[]): void {
    if (radius <= 0.1) return;
    for (const e of this.enemies) {
      if (e.state === 'dead' || e.state === 'stunned') continue;
      const dist = e.pos.distanceTo(origin);
      if (dist <= radius) {
        e.lastKnownPlayerPos = origin.clone();
        e.investigateTimer = 10.5;
        if (e.state === 'patrol') {
          e.state = 'investigate';
          const startWp = this.findNearestWaypoint(e.pos, waypoints);
          const endWp = this.findNearestWaypoint(origin, waypoints);
          e.path = this.findPath(startWp, endWp, waypoints);
          e.pathIndex = 0;
          if (Math.random() < 0.5) {
            this.sound.playRadioChirp('enemy', e.pos.clone().add(new THREE.Vector3(0, 1.5, 0)));
          }
        }
      }
    }
  }

  public applyFlashbang(pos: THREE.Vector3, colliders: AABBCollider[]): void {
    for (const e of this.enemies) {
      if (e.state === 'dead') continue;
      const eye = e.pos.clone().add(new THREE.Vector3(0, 1.5, 0));
      const dist = eye.distanceTo(pos);
      if (dist < 11.5 && (dist < 4.5 || this.hasLineOfSight(eye, pos, colliders))) {
        e.state = 'stunned';
        e.stunTimer = 4.0 * THREE.MathUtils.clamp(1.1 - dist / 14, 0.45, 1.0);
        e.burstRemaining = 0;
      }
    }
  }

  public applyHit(
    enemyId: number,
    hitbox: 'head' | 'torso' | 'limb',
    baseDamage: number,
    headshotMult: number,
    hitPoint: THREE.Vector3,
    shotDir: THREE.Vector3
  ): { killed: boolean; headshot: boolean } {
    const idx = this.enemies.findIndex((e) => e.id === enemyId);
    if (idx === -1) return { killed: false, headshot: false };
    const e = this.enemies[idx];

    const headshot = hitbox === 'head';
    const mult = headshot ? headshotMult : hitbox === 'limb' ? 0.65 : 1.0;
    const dmg = baseDamage * mult;
    e.hp -= dmg;
    e.flinchTimer = 0.22;

    if (e.hp > 0) {
      e.lastKnownPlayerPos = hitPoint.clone().addScaledVector(shotDir, -6);
      if (e.state === 'patrol' || e.state === 'investigate') {
        e.state = 'combat';
        e.reactionTimer = 0.16;
      }
      this.particles.spawnBulletImpact(hitPoint, shotDir.clone().negate(), headshot || hitbox === 'torso' ? 'armor' : 'flesh');
      this.sound.playImpact(hitPoint, hitbox === 'torso' ? 'armor' : 'flesh');
      return { killed: false, headshot };
    }

    // Killed
    e.state = 'dead';
    e.muzzleFlash.visible = false;
    e.hasFlashlight = false;
    if (e.flashlightLens) e.flashlightLens.visible = false;

    this.particles.spawnBulletImpact(hitPoint, shotDir.clone().negate(), 'flesh');
    this.sound.playEnemyDeathThud(e.pos.clone(), headshot);

    const localHitDir = shotDir.clone();
    localHitDir.y = 0;
    if (localHitDir.lengthSq() > 0.001) localHitDir.normalize();
    e.deathVel.copy(localHitDir.multiplyScalar(headshot ? 2.6 : 1.6));
    e.deathRotVel.set(
      (Math.random() > 0.35 ? -1 : 1) * (4.2 + Math.random() * 1.8),
      (Math.random() - 0.5) * 2.5,
      (Math.random() - 0.5) * 2.4
    );
    e.deathTimer = 0;

    this.enemies.splice(idx, 1);
    this.corpses.push(e);
    if (this.corpses.length > 14) {
      const old = this.corpses.shift()!;
      this.scene.remove(old.group);
    }

    return { killed: true, headshot };
  }

  public getStealthStatus(
    playerPos: THREE.Vector3,
    ctx: StealthContext
  ): 'HIDDEN' | 'LIT' | 'ALERT' | 'COMBAT' {
    let anyCombat = false;
    let anyAlert = false;
    let inEnemyCone = false;

    for (const e of this.enemies) {
      if (e.state === 'combat') anyCombat = true;
      else if (e.state === 'investigate') anyAlert = true;

      if (e.hasFlashlight && !this.daylightMode) {
        this.tmpToPlayer.copy(playerPos).sub(e.pos);
        const d = this.tmpToPlayer.length();
        const beamYaw = e.yaw + (e.state === 'patrol' ? Math.sin(e.scanOffset) * 0.42 : 0);
        if (d < 21 && this.isInForwardCone(beamYaw, this.tmpToPlayer, 0.80)) {
          inEnemyCone = true;
        }
      }
    }

    if (anyCombat) return 'COMBAT';
    if (anyAlert) return 'ALERT';

    const nearFire = ctx.firePositions.some((fp) => fp.distanceToSquared(playerPos) < 4.6 * 4.6);
    if (ctx.playerFlashlightOn || nearFire || inEnemyCone) return 'LIT';
    return 'HIDDEN';
  }

  private evaluateStealthSight(
    e: EnemyUnit,
    eyePos: THREE.Vector3,
    playerPos: THREE.Vector3,
    playerEyePos: THREE.Vector3,
    colliders: AABBCollider[],
    stealth: StealthContext
  ): boolean {
    const toPlayer = this.tmpToPlayer.copy(playerEyePos).sub(eyePos);
    const dist = toPlayer.length();
    if (dist > 34) return false;
    if (!this.hasLineOfSight(eyePos, playerEyePos, colliders)) return false;

    const beamYaw = e.yaw + (e.state === 'patrol' ? Math.sin(e.scanOffset) * 0.42 : 0);
    const inFlashlightCone = e.hasFlashlight && !this.daylightMode && this.isInForwardCone(beamYaw, toPlayer, 0.80);
    const inWideForward = this.isInForwardCone(beamYaw, toPlayer, 0.25);

    // 1. Inside an enemy's sweeping flashlight beam = spotted!
    if (inFlashlightCone) {
      const coneRange = stealth.playerCrouching ? 16.5 : 22.5;
      if (dist < coneRange) return true;
    }

    // 2. If enemy is already actively fighting/searching up close, sharper focus
    if (e.state === 'combat' && dist < 24 && this.isInForwardCone(e.yaw, toPlayer, 0.0)) {
      return true;
    }

    // 3. Player's tactical flashlight is ON -> spotted in wide forward view cone or very close proximity
    if (stealth.playerFlashlightOn) {
      if ((inWideForward && dist < 21) || dist < 5.2) return true;
    }

    // 4. Player silhouetted by burning fire barrels
    const nearFire = stealth.firePositions.some((fp) => fp.distanceToSquared(playerPos) < 4.8 * 4.8);
    if (nearFire && inWideForward && dist < 19) return true;

    // 5. Daylight open visual detection (overcast daylight gives enemies forward sight lines without instant spawn lock)
    if (stealth.daylight) {
      const dayRange = stealth.playerCrouching ? 13.0 : 21.5;
      if ((inWideForward && dist < dayRange) || (dist < 5.0 && !stealth.playerCrouching)) return true;
    }

    // 6. Pitch-black shadow stealth: crouching in darkness makes player invisible beyond arm's reach!
    const darkSpotDist = stealth.playerCrouching ? 2.2 : 3.6;
    if (dist < darkSpotDist) return true;

    return false;
  }

  private poseGlbSoldier(e: EnemyUnit, dt: number, nowSec: number, moveSpeed: number): void {
    const rig = e.glbRig;
    if (!rig) return;

    rig.mixer.update(dt);

    // Smoothly blend Idle / Walk / Run lower-body locomotion weights
    const targetIdle = moveSpeed < 0.25 ? 1 : 0;
    const targetWalk = moveSpeed >= 0.25 && moveSpeed < 2.5 ? 1 : 0;
    const targetRun = moveSpeed >= 2.5 ? 1 : 0;

    rig.actions.idle.setEffectiveWeight(THREE.MathUtils.lerp(rig.actions.idle.getEffectiveWeight(), targetIdle, dt * 8));
    rig.actions.walk.setEffectiveWeight(THREE.MathUtils.lerp(rig.actions.walk.getEffectiveWeight(), targetWalk, dt * 8));
    rig.actions.run.setEffectiveWeight(THREE.MathUtils.lerp(rig.actions.run.getEffectiveWeight(), targetRun, dt * 8));

    // Pose upper arms cleanly into tactical AKM grip (combat aim vs low-ready patrol vs stun)
    const isAiming = e.state === 'combat' || e.state === 'investigate';
    if (e.state === 'stunned' && rig.rightArmBone && rig.leftArmBone) {
      rig.rightArmBone.rotation.set(-0.9, 0.2, 0.8);
      rig.leftArmBone.rotation.set(-0.9, -0.2, -0.8);
    } else if (rig.rightArmBone && rig.rightForeArmBone && rig.leftArmBone && rig.leftForeArmBone) {
      const raTgt = isAiming ? [-1.12, 0.28, 0.0] : [-1.36, 0.52, 0.98];
      const rfaTgt = isAiming ? [-1.6, 0.0, 0.4] : [-1.58, 0.0, -0.35];
      const laTgt = isAiming ? [1.12, 1.12, 1.12] : [1.12, 0.86, 1.12];

      const k = Math.min(1, dt * 10);
      rig.rightArmBone.rotation.x = THREE.MathUtils.lerp(rig.rightArmBone.rotation.x, raTgt[0], k);
      rig.rightArmBone.rotation.y = THREE.MathUtils.lerp(rig.rightArmBone.rotation.y, raTgt[1], k);
      rig.rightArmBone.rotation.z = THREE.MathUtils.lerp(rig.rightArmBone.rotation.z, raTgt[2], k);

      rig.rightForeArmBone.rotation.x = THREE.MathUtils.lerp(rig.rightForeArmBone.rotation.x, rfaTgt[0], k);
      rig.rightForeArmBone.rotation.z = THREE.MathUtils.lerp(rig.rightForeArmBone.rotation.z, rfaTgt[2], k);

      rig.leftArmBone.rotation.x = THREE.MathUtils.lerp(rig.leftArmBone.rotation.x, laTgt[0], k);
      rig.leftArmBone.rotation.y = THREE.MathUtils.lerp(rig.leftArmBone.rotation.y, laTgt[1], k);
      rig.leftArmBone.rotation.z = THREE.MathUtils.lerp(rig.leftArmBone.rotation.z, laTgt[2], k);

      rig.leftForeArmBone.rotation.x = THREE.MathUtils.lerp(rig.leftForeArmBone.rotation.x, 0.4, k);
    }

    // Sweeping upper-torso/head flashlight scan while patrolling dark halls
    if (rig.spineBone) {
      let targetYawOffset = 0;
      let targetPitchOffset = 0;
      if (e.state === 'patrol') {
        targetYawOffset = Math.sin(e.scanOffset) * (e.patrolMode === 'stationary' ? 0.24 : 0.42);
        targetPitchOffset = 0.08;
      } else if (e.state === 'reload') {
        targetPitchOffset = 0.25;
      } else if (e.flinchTimer > 0) {
        targetPitchOffset = -Math.sin((e.flinchTimer / 0.22) * Math.PI) * 0.26;
      } else if (e.state === 'stunned') {
        targetYawOffset = Math.sin(nowSec * 12 + e.id) * 0.16;
      }
      // Note Spine2 inherits Mixamo clip slight twist; apply additive subtle scan on torso
      rig.spineBone.rotation.y = THREE.MathUtils.lerp(rig.spineBone.rotation.y, targetYawOffset, dt * 6);
      rig.spineBone.rotation.x = THREE.MathUtils.lerp(rig.spineBone.rotation.x, targetPitchOffset, dt * 8);
      rig.flashlightTarget.position.set(
        Math.sin(rig.spineBone.rotation.y) * 10.5,
        0.92,
        Math.cos(rig.spineBone.rotation.y) * 10.5
      );
    }
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    playerEyePos: THREE.Vector3,
    colliders: AABBCollider[],
    ramps: RampCollider[],
    waypoints: NavWaypoint[],
    spawnPoints: SpawnEntryPoint[],
    stealth: StealthContext,
    onPlayerDamaged: (damage: number) => void,
    onNearMiss: (pos: THREE.Vector3) => void
  ): void {
    const nowSec = performance.now() * 0.001;

    // Animate breach doors
    for (const sp of spawnPoints) {
      const timer = this.doorTimers.get(sp.id) ?? 0;
      if (sp.doorMesh && sp.doorClosedPos && sp.doorOpenPos) {
        if (timer > 0) {
          this.doorTimers.set(sp.id, Math.max(0, timer - dt));
          sp.doorMesh.position.lerp(sp.doorOpenPos, Math.min(1, dt * 6));
        } else {
          sp.doorMesh.position.lerp(sp.doorClosedPos, Math.min(1, dt * 3));
        }
      }
    }

    // Update living enemies
    for (const e of this.enemies) {
      e.scanOffset += dt * 0.92;

      if (e.muzzleFlashTimer > 0) {
        e.muzzleFlashTimer -= dt;
        if (e.muzzleFlashTimer <= 0) e.muzzleFlash.visible = false;
      }

      if (e.flinchTimer > 0) {
        e.flinchTimer = Math.max(0, e.flinchTimer - dt);
        if (e.procRig) {
          e.procRig.bodyPivot.rotation.x = -Math.sin((e.flinchTimer / 0.22) * Math.PI) * 0.22;
        }
      } else if (e.procRig && e.state !== 'stunned') {
        e.procRig.bodyPivot.rotation.x = THREE.MathUtils.lerp(e.procRig.bodyPivot.rotation.x, 0, dt * 10);
      }

      const eyePos = this.tmpEyePos.copy(e.pos).setY(e.pos.y + 1.52);
      const distToPlayer = this.tmpDiff.copy(playerEyePos).sub(eyePos).length();
      const canSeePlayer = this.evaluateStealthSight(e, eyePos, playerPos, playerEyePos, colliders, stealth);
      const toPlayer = this.tmpToPlayer.copy(playerEyePos).sub(eyePos);

      if (e.state === 'stunned') {
        e.stunTimer -= dt;
        if (e.procRig) {
          e.procRig.armsPivot.rotation.x = -0.65;
          e.procRig.bodyPivot.rotation.z = Math.sin(nowSec * 12 + e.id) * 0.12;
        }
        this.poseGlbSoldier(e, dt, nowSec, 0);
        if (e.stunTimer <= 0) {
          e.state = canSeePlayer ? 'combat' : 'investigate';
          if (e.procRig) {
            e.procRig.armsPivot.rotation.x = 0;
            e.procRig.bodyPivot.rotation.z = 0;
          }
        }
        continue;
      }

      if (e.state === 'reload') {
        e.reloadTimer -= dt;
        if (e.procRig) e.procRig.armsPivot.rotation.x = 0.35;
        this.poseGlbSoldier(e, dt, nowSec, 0);
        if (e.reloadTimer <= 0) {
          e.magAmmo = 24;
          if (e.procRig) e.procRig.armsPivot.rotation.x = 0;
          e.state = canSeePlayer ? 'combat' : 'investigate';
        }
        continue;
      }

      if (canSeePlayer) {
        e.lastKnownPlayerPos = playerPos.clone();
        e.investigateTimer = 10;
        if (e.state !== 'combat') {
          e.state = 'combat';
          e.reactionTimer = distToPlayer < 7 ? 0.26 : 0.48;
          this.sound.playRadioChirp('enemy', eyePos);
        }
      } else if (e.state === 'combat') {
        e.state = 'investigate';
        if (e.lastKnownPlayerPos) {
          const sWp = this.findNearestWaypoint(e.pos, waypoints);
          const tWp = this.findNearestWaypoint(e.lastKnownPlayerPos, waypoints);
          e.path = this.findPath(sWp, tWp, waypoints);
          e.pathIndex = 0;
        }
      }

      let moveDir = new THREE.Vector3();
      let moveSpeed = 0;

      if (e.state === 'patrol') {
        if (e.patrolMode === 'stationary') {
          // Stationary sentry holds post silently, scanning gently across its assigned sector
          moveSpeed = 0;
        } else if (e.path.length === 0 || e.pathIndex >= e.path.length) {
          e.patrolTimer -= dt;
          if (e.patrolTimer <= 0) {
            const curWp = this.findNearestWaypoint(e.pos, waypoints);
            const nextNbrId = curWp.neighbors[Math.floor(Math.random() * curWp.neighbors.length)];
            const nextWp = waypoints.find((w) => w.id === nextNbrId) ?? curWp;
            e.path = [nextWp];
            e.pathIndex = 0;
            e.patrolTimer = e.patrolMode === 'slow_patrol' ? 4.2 + Math.random() * 2.8 : 2.4 + Math.random() * 3.0;
          }
        } else {
          const target = e.path[e.pathIndex].pos;
          const diff = target.clone().sub(e.pos);
          diff.y = 0;
          if (diff.length() < 0.75) {
            e.pathIndex++;
          } else {
            moveDir.copy(diff.normalize());
            moveSpeed = e.patrolMode === 'slow_patrol' ? 0.78 : 1.25;
          }
        }
      } else if (e.state === 'investigate') {
        e.investigateTimer -= dt;
        if (e.path.length > 0 && e.pathIndex < e.path.length) {
          const target = e.path[e.pathIndex].pos;
          const diff = target.clone().sub(e.pos);
          diff.y = 0;
          if (diff.length() < 0.85) {
            e.pathIndex++;
          } else {
            moveDir.copy(diff.normalize());
            moveSpeed = 2.65;
          }
        } else if (e.lastKnownPlayerPos) {
          const diff = e.lastKnownPlayerPos.clone().sub(e.pos);
          diff.y = 0;
          if (diff.length() > 1.8) {
            moveDir.copy(diff.normalize());
            moveSpeed = 2.2;
          }
        }

        if (e.investigateTimer <= 0) {
          e.state = 'patrol';
          e.path = [];
        }
      } else if (e.state === 'combat') {
        const targetYaw = Math.atan2(toPlayer.x, toPlayer.z);
        e.yaw = this.lerpAngle(e.yaw, targetYaw, dt * 8.5);

        if (distToPlayer > 14) {
          moveDir.set(Math.sin(e.yaw), 0, Math.cos(e.yaw));
          moveSpeed = 2.1;
        } else if (distToPlayer < 4.5) {
          moveDir.set(-Math.sin(e.yaw), 0, -Math.cos(e.yaw));
          moveSpeed = 1.5;
        }

        e.reactionTimer -= dt;
        e.fireCooldown -= dt;

        if (e.reactionTimer <= 0 && e.fireCooldown <= 0) {
          if (e.magAmmo <= 0) {
            e.state = 'reload';
            e.reloadTimer = 2.2;
            this.sound.playRadioChirp('enemy', eyePos);
            continue;
          }

          if (e.burstRemaining <= 0) {
            e.burstRemaining = 2 + Math.floor(Math.random() * 3);
          }

          this.fireEnemyShot(e, playerEyePos, distToPlayer, colliders, onPlayerDamaged, onNearMiss);
          e.burstRemaining--;
          e.magAmmo--;
          e.fireCooldown = e.burstRemaining > 0 ? 0.14 : 0.7 + Math.random() * 0.55;
        }
      }

      if (moveSpeed > 0 && moveDir.lengthSq() > 0) {
        e.pos.addScaledVector(moveDir, moveSpeed * dt);
        this.resolveEnemyCollisions(e, colliders);
        e.pos.y = this.getHeightAt(e.pos, ramps);

        if (e.state !== 'combat') {
          const moveYaw = Math.atan2(moveDir.x, moveDir.z);
          e.yaw = this.lerpAngle(e.yaw, moveYaw, dt * 5.2);
        }

        e.stepPhase += moveSpeed * 2.8 * dt;
        const swing = Math.sin(e.stepPhase);
        if (e.procRig) {
          e.procRig.leftLegPivot.rotation.x = swing * 0.48;
          e.procRig.rightLegPivot.rotation.x = -swing * 0.48;
          e.procRig.leftShinPivot.rotation.x = Math.max(0, -swing * 0.52);
          e.procRig.rightShinPivot.rotation.x = Math.max(0, swing * 0.52);
        }

        if (e.prevStepSin >= 0 && swing < 0 && distToPlayer < 26) {
          this.sound.playFootstep(e.pos.y > 2.4 ? 'metal' : 'concrete', moveSpeed > 2.5, false, e.pos);
        }
        e.prevStepSin = swing;
      } else if (e.procRig) {
        e.procRig.leftLegPivot.rotation.x = THREE.MathUtils.lerp(e.procRig.leftLegPivot.rotation.x, 0, dt * 10);
        e.procRig.rightLegPivot.rotation.x = THREE.MathUtils.lerp(e.procRig.rightLegPivot.rotation.x, 0, dt * 10);
        e.procRig.leftShinPivot.rotation.x = THREE.MathUtils.lerp(e.procRig.leftShinPivot.rotation.x, 0, dt * 10);
        e.procRig.rightShinPivot.rotation.x = THREE.MathUtils.lerp(e.procRig.rightShinPivot.rotation.x, 0, dt * 10);
      }

      this.poseGlbSoldier(e, dt, nowSec, moveSpeed);
      e.group.position.copy(e.pos);
      e.group.rotation.y = e.yaw;
    }

    // Assign fixed pool of 3 real SpotLights to the 3 closest active flashlight sentries
    if (!this.daylightMode) {
      const candidates: Array<{ unit: EnemyUnit; distSq: number }> = [];
      for (const e of this.enemies) {
        if (!e.hasFlashlight || !e.glbRig) continue;
        const dSq = e.pos.distanceToSquared(playerPos);
        if (dSq <= 30 * 30) {
          candidates.push({ unit: e, distSq: dSq });
        }
      }
      if (candidates.length > 1) {
        candidates.sort((a, b) => a.distSq - b.distSq);
      }
      const used = Math.min(this.enemySpotPool.length, candidates.length);
      for (let i = 0; i < used; i++) {
        const u = candidates[i].unit;
        const rig = u.glbRig!;
        u.group.updateMatrixWorld(true);
        rig.flashlightOrigin.getWorldPosition(this.tmpFlashWorld);
        rig.flashlightTarget.getWorldPosition(this.tmpFlashTargetWorld);
        const slot = this.enemySpotPool[i];
        slot.light.position.copy(this.tmpFlashWorld);
        slot.target.position.copy(this.tmpFlashTargetWorld);
        slot.target.updateMatrixWorld(true);
        slot.light.intensity = u.flashlightIntensity;
        slot.light.distance = u.flashlightDistance;
        slot.light.angle = u.flashlightAngle;
      }
      for (let i = used; i < this.enemySpotPool.length; i++) {
        this.enemySpotPool[i].light.intensity = 0;
      }
    } else {
      for (const slot of this.enemySpotPool) {
        slot.light.intensity = 0;
      }
    }

    // Update collapsing corpses
    for (const c of this.corpses) {
      if (c.deathTimer < 0.75) {
        c.deathTimer += dt;
        const t = Math.min(1, c.deathTimer / 0.48);
        c.pos.addScaledVector(c.deathVel, dt * (1 - t));
        c.group.position.copy(c.pos);
        if (c.glbRig) {
          c.glbRig.modelRoot.rotation.x = THREE.MathUtils.lerp(0, -Math.PI * 0.48, t * t);
          c.glbRig.modelRoot.position.y = THREE.MathUtils.lerp(0, 0.14, t * t);
          c.glbRig.modelRoot.rotation.z = THREE.MathUtils.lerp(0, c.deathRotVel.z * 0.08, t);
        } else if (c.procRig) {
          c.procRig.bodyPivot.rotation.x = THREE.MathUtils.lerp(0, -Math.PI * 0.48, t * t);
          c.procRig.bodyPivot.position.y = THREE.MathUtils.lerp(0, 0.14, t * t);
          c.procRig.bodyPivot.rotation.z = THREE.MathUtils.lerp(0, c.deathRotVel.z * 0.08, t);
        }
      }
    }

    // Update visible enemy bullet tracers
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.life -= dt;
      tr.mesh.position.addScaledVector(tr.vel, dt);
      if (tr.life <= 0) {
        this.scene.remove(tr.mesh);
        this.tracers.splice(i, 1);
      }
    }
  }

  private fireEnemyShot(
    e: EnemyUnit,
    playerEyePos: THREE.Vector3,
    dist: number,
    colliders: AABBCollider[],
    onPlayerDamaged: (dmg: number) => void,
    onNearMiss: (pos: THREE.Vector3) => void
  ): void {
    const muzzleWorld = new THREE.Vector3();
    e.muzzleFlash.getWorldPosition(muzzleWorld);
    e.muzzleFlash.visible = true;
    e.muzzleFlashTimer = 0.045;

    this.particles.spawnFlashLightPulse(muzzleWorld, 0xffb35c, 16, 10, 0.05);
    this.sound.playGunshot('enemy_ak', muzzleWorld, false);

    const spread = 0.045 + dist * 0.0022;
    const dir = playerEyePos.clone().sub(muzzleWorld).normalize();
    dir.x += (Math.random() - 0.5) * spread * 2;
    dir.y += (Math.random() - 0.5) * spread * 1.6;
    dir.z += (Math.random() - 0.5) * spread * 2;
    dir.normalize();

    const tracerMesh = new THREE.Mesh(this.sharedTracerGeo, this.matTracer);
    tracerMesh.position.copy(muzzleWorld);
    tracerMesh.lookAt(muzzleWorld.clone().add(dir));
    this.scene.add(tracerMesh);
    this.tracers.push({ mesh: tracerMesh, vel: dir.clone().multiplyScalar(85), life: 0.25 });

    const ray = new THREE.Ray(muzzleWorld, dir);
    const closestWallDist = this.raycastCollidersDistance(ray, colliders, 50);

    const toPlayer = playerEyePos.clone().sub(muzzleWorld);
    const proj = toPlayer.dot(dir);
    if (proj > 0 && proj < closestWallDist) {
      const closestPt = muzzleWorld.clone().addScaledVector(dir, proj);
      const missDist = closestPt.distanceTo(playerEyePos);
      if (missDist < 0.38) {
        onPlayerDamaged(13 + Math.random() * 5);
      } else if (missDist < 2.2) {
        this.sound.playBulletWhiz(closestPt);
        onNearMiss(closestPt);
      }
    } else if (closestWallDist < 48) {
      const wallHit = muzzleWorld.clone().addScaledVector(dir, closestWallDist);
      this.particles.spawnBulletImpact(wallHit, dir.clone().negate(), 'concrete');
      this.sound.playImpact(wallHit, 'concrete');
    }
  }

  private raycastCollidersDistance(ray: THREE.Ray, colliders: AABBCollider[], maxDist: number): number {
    let best = maxDist;
    for (const c of colliders) {
      this.tmpRayBox.set(c.min, c.max);
      if (ray.intersectBox(this.tmpRayBox, this.tmpRayHit)) {
        const d = ray.origin.distanceTo(this.tmpRayHit);
        if (d < best) best = d;
      }
    }
    return best;
  }

  private hasLineOfSight(from: THREE.Vector3, to: THREE.Vector3, colliders: AABBCollider[]): boolean {
    this.tmpLosDir.copy(to).sub(from);
    const len = this.tmpLosDir.length();
    if (len < 0.01) return true;
    this.tmpLosDir.divideScalar(len);
    this.tmpRay.set(from, this.tmpLosDir);

    for (const c of colliders) {
      if (c.blocksSight === false) continue;
      this.tmpRayBox.set(c.min, c.max);
      if (this.tmpRay.intersectBox(this.tmpRayBox, this.tmpRayHit)) {
        if (from.distanceTo(this.tmpRayHit) < len - 0.15) return false;
      }
    }
    return true;
  }

  private isInForwardCone(yaw: number, toTarget: THREE.Vector3, minDot: number): boolean {
    const fwdX = Math.sin(yaw);
    const fwdZ = Math.cos(yaw);
    const len = Math.hypot(toTarget.x, toTarget.z) || 1;
    const dot = (fwdX * toTarget.x + fwdZ * toTarget.z) / len;
    return dot > minDot;
  }

  private findNearestWaypoint(pos: THREE.Vector3, waypoints: NavWaypoint[]): NavWaypoint {
    let best = waypoints[0];
    let bestD = Infinity;
    for (const w of waypoints) {
      const d = w.pos.distanceToSquared(pos);
      if (d < bestD) {
        bestD = d;
        best = w;
      }
    }
    return best;
  }

  private findPath(start: NavWaypoint, goal: NavWaypoint, waypoints: NavWaypoint[]): NavWaypoint[] {
    if (start.id === goal.id) return [goal];
    const map = new Map<number, NavWaypoint>();
    for (const w of waypoints) map.set(w.id, w);

    const queue: number[] = [start.id];
    const parent = new Map<number, number | null>();
    parent.set(start.id, null);

    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (cur === goal.id) break;
      const wp = map.get(cur);
      if (!wp) continue;
      for (const nbr of wp.neighbors) {
        if (!parent.has(nbr)) {
          parent.set(nbr, cur);
          queue.push(nbr);
        }
      }
    }

    if (!parent.has(goal.id)) return [goal];
    const path: NavWaypoint[] = [];
    let curr: number | null = goal.id;
    while (curr !== null) {
      const wp = map.get(curr);
      if (wp) path.push(wp);
      curr = parent.get(curr) ?? null;
    }
    return path.reverse();
  }

  private resolveEnemyCollisions(e: EnemyUnit, colliders: AABBCollider[]): void {
    const rad = 0.36;
    for (const b of colliders) {
      if (e.pos.y + 1.7 <= b.min.y || e.pos.y + 0.35 >= b.max.y) continue;
      const minX = b.min.x - rad;
      const maxX = b.max.x + rad;
      const minZ = b.min.z - rad;
      const maxZ = b.max.z + rad;
      if (e.pos.x > minX && e.pos.x < maxX && e.pos.z > minZ && e.pos.z < maxZ) {
        const dx1 = Math.abs(e.pos.x - minX);
        const dx2 = Math.abs(maxX - e.pos.x);
        const dz1 = Math.abs(e.pos.z - minZ);
        const dz2 = Math.abs(maxZ - e.pos.z);
        const m = Math.min(dx1, dx2, dz1, dz2);
        if (m === dx1) e.pos.x = minX;
        else if (m === dx2) e.pos.x = maxX;
        else if (m === dz1) e.pos.z = minZ;
        else e.pos.z = maxZ;
      }
    }
  }

  private getHeightAt(pos: THREE.Vector3, ramps: RampCollider[]): number {
    let h = 0;
    for (const r of ramps) {
      if (pos.x >= r.minX && pos.x <= r.maxX && pos.z >= r.minZ && pos.z <= r.maxZ) {
        const t = r.axis === 'z' ? (pos.z - r.minZ) / (r.maxZ - r.minZ) : (pos.x - r.minX) / (r.maxX - r.minX);
        const rh = THREE.MathUtils.lerp(r.yStart, r.yEnd, THREE.MathUtils.clamp(t, 0, 1));
        if (pos.y + 0.7 >= rh) h = Math.max(h, rh);
      }
    }
    if (pos.y > 2.6 && pos.z < -10.3 && pos.z > -13.9 && pos.x > -15.6 && pos.x < 15.6) {
      h = Math.max(h, 3.31);
    }
    return h;
  }

  public getVisibleFaceCensors(
    camera: THREE.PerspectiveCamera,
    colliders: AABBCollider[],
    out: THREE.Vector4[]
  ): number {
    camera.updateMatrixWorld();
    camera.getWorldDirection(this.tmpCensorCamFwd);
    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
    const aspect = Math.max(0.5, camera.aspect);

    const visible: Array<{ dist: number; x: number; y: number; hw: number; hh: number }> = [];
    const list = [this.enemies, this.corpses];

    for (let li = 0; li < list.length; li++) {
      const arr = list[li];
      for (let i = 0; i < arr.length; i++) {
        const e = arr[i];
        const dx = e.pos.x - camera.position.x;
        const dy = e.pos.y + (e.state === 'dead' ? 0.25 : 1.53) - camera.position.y;
        const dz = e.pos.z - camera.position.z;
        const approxDepth =
          dx * this.tmpCensorCamFwd.x + dy * this.tmpCensorCamFwd.y + dz * this.tmpCensorCamFwd.z;
        if (approxDepth <= -0.8 || approxDepth > 50) continue;

        if (e.state !== 'dead' || e.deathTimer < 0.8) {
          e.group.updateMatrixWorld(true);
        }
        if (e.faceAnchor) {
          e.faceAnchor.getWorldPosition(this.tmpCensorPos);
        } else {
          this.tmpCensorPos.set(e.pos.x, e.pos.y + (e.state === 'dead' ? 0.25 : 1.53), e.pos.z);
        }

        this.tmpCensorToFace.copy(this.tmpCensorPos).sub(camera.position);
        const fwdDepth = this.tmpCensorToFace.dot(this.tmpCensorCamFwd);
        if (fwdDepth <= 0.35 || fwdDepth > 48) continue;

        this.tmpCensorProj.copy(this.tmpCensorPos).project(camera);
        if (this.tmpCensorProj.z < -1 || this.tmpCensorProj.z > 1) continue;

        const uvX = this.tmpCensorProj.x * 0.5 + 0.5;
        const uvY = this.tmpCensorProj.y * 0.5 + 0.5;
        if (uvX < -0.18 || uvX > 1.18 || uvY < -0.18 || uvY > 1.18) continue;

        if (!this.hasLineOfSight(camera.position, this.tmpCensorPos, colliders)) continue;

        const radiusWorld = e.state === 'dead' ? 0.18 : 0.22;
        const hh = THREE.MathUtils.clamp(radiusWorld / (fwdDepth * tanHalfFov * 2), 0.020, 0.16);
        const hw = (hh * 0.94) / aspect;
        visible.push({ dist: fwdDepth, x: uvX, y: uvY, hw, hh });
      }
    }

    if (visible.length > 1) {
      visible.sort((a, b) => a.dist - b.dist);
    }

    const count = Math.min(visible.length, out.length);
    for (let i = 0; i < count; i++) {
      const v = visible[i];
      out[i].set(v.x, v.y, v.hw, v.hh);
    }
    return count;
  }

  private lerpAngle(a: number, b: number, t: number): number {
    let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * Math.min(1, t);
  }
}
