import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

import {
  GameMode,
  GamePhase,
  GameSettings,
  MapScenario,
  MatchStats,
  PlayerHUDState,
  TimeOfDay,
  SurfaceType,
  WeaponHUDState,
} from '../types';
import { SoundEngine } from '../audio/SoundEngine';
import { createPBRMaterials, PBRMaterialSet } from '../graphics/ProceduralTextures';
import { createAsylumMaterials, AsylumMaterialSet } from '../graphics/AsylumMaterials';
import { BodycamShader } from '../graphics/BodycamPostProcess';
import { buildTacticalMap, MapData } from '../world/MapBuilder';
import { buildCorridorMap } from '../world/CorridorMapBuilder';
import { ParticleSystem } from '../effects/ParticleSystem';
import { WeaponSystem } from '../weapons/WeaponSystem';
import { PlayerController } from '../player/PlayerController';
import { EnemySystem, StealthContext } from '../enemies/EnemySystem';
import { Assets } from '../models/AssetLoader';

export interface HUDCallbacks {
  onPhaseChange: (phase: GamePhase) => void;
  onHUDUpdate: (
    player: PlayerHUDState,
    weapon: WeaponHUDState,
    stats: MatchStats,
    hitMarker: 'none' | 'hit' | 'kill' | 'headshot'
  ) => void;
  onRadioFeed: (text: string) => void;
}

export class GameEngine {
  private container: HTMLElement;
  private callbacks: HUDCallbacks;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private bodycamPass: ShaderPass;

  private sound: SoundEngine;
  private mats: PBRMaterialSet;
  private asylumMats: AsylumMaterialSet;
  private map: MapData;
  private particles: ParticleSystem;
  private weapons: WeaponSystem;
  private player: PlayerController;
  private enemies: EnemySystem;

  private phase: GamePhase = 'menu';
  private mode: GameMode = 'raid';
  private scenario: MapScenario = 'corridor';
  private timeOfDay: TimeOfDay = 'night';
  private settings: GameSettings = {
    sensitivity: 1.0,
    adsSensitivity: 0.65,
    fov: 100,
    fisheye: 0.14,
    grain: 0.045,
    masterVolume: 0.85,
    shadows: true,
    bloom: true,
    adsToggle: false,
    showCrosshairHint: false,
  };

  private stats: MatchStats = {
    wave: 1,
    enemiesRemaining: 0,
    enemiesKilled: 0,
    headshots: 0,
    shotsFired: 0,
    shotsHit: 0,
    elapsedSeconds: 0,
  };

  private mouseDownLeft = false;
  private mouseJustPressedLeft = false;
  private mouseDownRight = false;
  private adsToggled = false;
  private nvgOn = false;
  private nvgFactor = 0;
  private nvgIrLight: THREE.SpotLight;
  private nvgAmbientLight: THREE.HemisphereLight;
  private menuGuardsSpawned = false;
  private hitMarkerType: 'none' | 'hit' | 'kill' | 'headshot' = 'none';
  private hitMarkerTimer = 0;

  // Postprocess transient impulses
  private shockImpulse = 0;
  private flashWhiteImpulse = 0;
  private damageImpulse = 0;
  private outdoorsWet = 1.0;
  private lastExposedToRain = true;
  private stormThunderTimer = 10.5;
  private pendingThunderDelay = -1;
  private pendingThunderStrength = 0.85;
  private prevStealthStatus = 'HIDDEN';

  // Wave progression
  private waveIntermissionTimer = 0;
  private waitingNextWave = false;

  private lastTime = performance.now();
  private rafId = 0;
  private menuCamTime = 0;
  private initialFireEmitterCount = 0;
  private pointerLockRejected = false;

  // Hardware-aware render scaling & adaptive FPS safeguard
  private isLowPowerGpu = false;
  private dynamicScaleMult = 1.0;
  private currentAppliedScale = 1.0;
  private frameTimeAccum = 0;
  private frameCount = 0;
  private lastScaleAdjustTime = 0;
  private tmpMenuPlayerPos = new THREE.Vector3(0, 20, 80);
  private tmpMenuEyePos = new THREE.Vector3(0, 22, 80);

  constructor(container: HTMLElement, callbacks: HUDCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.detectGpuTier();
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    const initW = container.clientWidth || window.innerWidth;
    const initH = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(this.settings.fov, initW / initH, 0.05, 130);
    this.scene.add(this.camera);

    // Post-processing Composer
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(initW, initH),
      0.38, // strength
      0.55, // radius
      0.86  // threshold
    );
    this.composer.addPass(this.bloomPass);

    this.composer.addPass(new OutputPass());

    this.bodycamPass = new ShaderPass(BodycamShader);
    this.bodycamPass.uniforms.uAspect.value = initW / initH;
    this.composer.addPass(this.bodycamPass);
    this.applyRenderResolution(initW, initH, true);

    // Subsystems
    Assets.preloadAll();
    this.sound = new SoundEngine();
    this.mats = createPBRMaterials();
    this.asylumMats = createAsylumMaterials();
    this.map =
      this.scenario === 'corridor'
        ? buildCorridorMap(this.scene, this.asylumMats)
        : buildTacticalMap(this.scene, this.mats);
    this.initialFireEmitterCount = this.map.fireEmitters.length;
    this.particles = new ParticleSystem(this.scene, this.mats, this.sound);
    this.weapons = new WeaponSystem(this.camera, this.scene, this.sound, this.particles);
    this.weapons.setShadowMapSize(this.isLowPowerGpu ? 512 : 768);
    this.player = new PlayerController(this.camera, this.sound);
    this.enemies = new EnemySystem(this.scene, this.sound, this.particles);

    // Night-vision IR illuminator & subtle moon ambient (disabled unless [N] NVG is active!)
    this.nvgIrLight = new THREE.SpotLight(0x98ffb8, 0, 32, 0.95, 0.88, 1.4);
    this.nvgIrLight.visible = false;
    this.nvgIrLight.position.set(0, 0.08, 0);
    const irTarget = new THREE.Object3D();
    irTarget.position.set(0, -0.05, -15);
    this.camera.add(this.nvgIrLight);
    this.camera.add(irTarget);
    this.nvgIrLight.target = irTarget;

    this.nvgAmbientLight = new THREE.HemisphereLight(0x2e5838, 0x0a140d, 0);
    this.nvgAmbientLight.visible = false;
    this.scene.add(this.nvgAmbientLight);

    this.weapons.setEquippedVisible(false); // hidden during menu flyover
    this.bindEvents();
    this.applySettings(this.settings);
    this.loop(performance.now());
  }

  private detectGpuTier(): void {
    try {
      const gl = this.renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const rendererName = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
      this.isLowPowerGpu = /intel|uhd|hd graphics|iris|microsoft basic|swiftshader|llvmpipe/i.test(rendererName);
    } catch {
      this.isLowPowerGpu = false;
    }
  }

  private applyRenderResolution(w: number, h: number, force = false): void {
    const maxPixels = this.isLowPowerGpu ? 1280 * 720 : 1600 * 900;
    const dprCap = Math.min(window.devicePixelRatio || 1, 1.0);
    const fitScale = Math.sqrt(maxPixels / Math.max(1, w * h));
    const baseScale = THREE.MathUtils.clamp(Math.min(dprCap, fitScale), 0.34, 1.0);
    const targetScale = THREE.MathUtils.clamp(baseScale * this.dynamicScaleMult, 0.30, 1.0);

    if (!force && Math.abs(targetScale - this.currentAppliedScale) < 0.025) return;
    this.currentAppliedScale = targetScale;

    this.renderer.setPixelRatio(targetScale);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(targetScale);
    this.composer.setSize(w, h);
  }

  private syncNvgLights(factor: number): void {
    const active = factor > 0.01;
    this.nvgIrLight.visible = active;
    this.nvgAmbientLight.visible = active;
    this.nvgIrLight.intensity = factor * 1.45;
    this.nvgAmbientLight.intensity = factor * 0.55;
  }

  private toggleNightVision(): void {
    this.nvgOn = !this.nvgOn;
    this.sound.playNvgToggle(this.nvgOn);
    this.sound.playCameraAutoFocus();
    this.pushRadio(
      this.nvgOn
        ? '[OPTIC]: PVS-31 NIGHT VISION ONLINE — REDUCE VISIBLE LIGHT TO AVOID DETECTION.'
        : '[OPTIC]: NIGHT VISION STOWED — SWITCHING TO VISIBLE SPECTRUM.'
    );
  }

  public getSettings(): GameSettings {
    return { ...this.settings };
  }

  public applySettings(next: GameSettings): void {
    this.settings = { ...next };
    this.camera.fov = next.fov;
    this.camera.updateProjectionMatrix();
    this.bodycamPass.uniforms.uFisheye.value = next.fisheye;
    this.bodycamPass.uniforms.uGrain.value = next.grain;
    this.bloomPass.enabled = next.bloom;
    this.renderer.shadowMap.enabled = next.shadows;
    this.weapons.setShadowsEnabled(next.shadows);
    this.sound.setMasterVolume(next.masterVolume);
  }

  public setScenarioAndTime(scenario: MapScenario, tod: TimeOfDay): void {
    if (scenario !== this.scenario) {
      this.scenario = scenario;
      this.map.dispose?.();
      this.enemies.clearAll();
      this.particles.clearAll();
      this.menuGuardsSpawned = false;
      this.map =
        scenario === 'corridor'
          ? buildCorridorMap(this.scene, this.asylumMats)
          : buildTacticalMap(this.scene, this.mats);
      this.initialFireEmitterCount = this.map.fireEmitters.length;
    }
    this.setTimeOfDay(tod);
  }

  public setTimeOfDay(tod: TimeOfDay): void {
    this.timeOfDay = tod;
    const isDay = this.scenario === 'compound' && tod === 'day';
    this.map.setTimeOfDay(tod);
    this.enemies.setDaylight(isDay);
    this.bloomPass.strength = isDay ? 0.22 : 0.38;
    this.bloomPass.threshold = isDay ? 0.96 : 0.86;
    this.bodycamPass.uniforms.uDaylight.value = isDay ? 1.0 : 0.0;
  }

  private updateFaceCensorUniforms(): void {
    const rects = this.bodycamPass.uniforms.uCensorRects.value as THREE.Vector4[];
    this.bodycamPass.uniforms.uCensorCount.value = this.enemies.getVisibleFaceCensors(
      this.camera,
      this.map.colliders,
      rects
    );
  }

  public async startGame(
    mode: GameMode,
    timeOfDay: TimeOfDay = this.timeOfDay,
    scenario: MapScenario = this.scenario
  ): Promise<void> {
    this.sound.init();
    this.sound.resume();
    this.mode = mode;
    this.setScenarioAndTime(scenario, timeOfDay);

    await Assets.preloadAll();

    const isCorridor = this.scenario === 'corridor';
    this.particles.clearAll();
    this.enemies.clearAll();
    this.player.reset(this.map.playerStart);
    this.weapons.reset(isCorridor ? 'mk18' : 'sidearm');
    this.weapons.setEquippedVisible(true);
    this.weapons.setFlashlightEnabled(isCorridor || timeOfDay === 'night');
    this.nvgOn = false;
    this.nvgFactor = 0;
    this.syncNvgLights(0);
    this.outdoorsWet = isCorridor ? 0.0 : 1.0;
    this.lastExposedToRain = !isCorridor;
    this.prevStealthStatus = 'HIDDEN';
    this.stormThunderTimer = 8.0 + Math.random() * 8.0;
    this.pendingThunderDelay = -1;
    this.sound.setEnvironment(isCorridor, !isCorridor);
    this.sound.playBodycamBeep('start');
    window.setTimeout(() => this.sound.playCameraAutoFocus(), 180);

    // Reset shootable lights & glass if any were broken previously
    for (const sl of this.map.shootableLights) {
      sl.alive = true;
      sl.light.intensity = sl.baseIntensity;
      sl.emissiveMesh.visible = true;
    }
    for (const bg of this.map.breakableGlasses) {
      if (bg.broken) {
        bg.broken = false;
        bg.mesh.visible = true;
        this.map.colliders.push(bg.collider);
      }
    }
    for (const ed of this.map.explosiveDrums) {
      if (ed.exploded) {
        ed.exploded = false;
        ed.hp = 40;
        ed.mesh.visible = true;
        this.map.colliders.push(ed.collider);
      }
    }
    while (this.map.fireEmitters.length > this.initialFireEmitterCount) {
      const fe = this.map.fireEmitters.pop()!;
      this.scene.remove(fe.light);
    }

    this.stats = {
      wave: 1,
      enemiesRemaining: 0,
      enemiesKilled: 0,
      headshots: 0,
      shotsFired: 0,
      shotsHit: 0,
      elapsedSeconds: 0,
    };

    this.waitingNextWave = false;
    this.adsToggled = false;
    this.mouseDownLeft = false;
    this.mouseJustPressedLeft = false;
    this.mouseDownRight = false;
    this.shockImpulse = 0;
    this.flashWhiteImpulse = 0;
    this.damageImpulse = 0;

    if (this.scenario === 'corridor') {
      const sentryCount = mode === 'raid' ? 6 : 10;
      this.enemies.spawnInitialGarrison(sentryCount, this.map.waypoints, this.map.stealthSpawns);
      this.pushRadio(
        `[DISPATCH]: ASYLUM CORRIDOR // STEALTH. ${sentryCount} HOSTILES INSIDE. MK18 SUPPRESSED ACTIVE — [C] CROUCH // [2] MK18 // [3] AKM.`
      );
    } else if (mode === 'raid') {
      this.enemies.spawnInitialGarrison(6, this.map.waypoints);
      this.pushRadio(
        timeOfDay === 'day'
          ? '[DISPATCH]: DAYLIGHT INSERTION ACTIVE. EXPECT VISUAL CONTACT // [C] CROUCH // [F] LIGHT.'
          : '[DISPATCH]: STEALTH INSERTION ACTIVE. [N] NIGHT VISION // [F] LIGHT // [C] SILENT CROUCH.'
      );
    } else {
      this.enemies.spawnInitialGarrison(12, this.map.waypoints);
      this.pushRadio(
        timeOfDay === 'day'
          ? '[DISPATCH]: DAYLIGHT SWEEP — 12 HOSTILES IN COMPOUND. OVERCAST VISIBILITY HIGH.'
          : '[DISPATCH]: SILENT SWEEP — 12 FLASHLIGHT PATROLS IN DARKNESS. STAY SILENT.'
      );
    }

    this.setPhase('playing');
    this.requestPointerLock();
  }

  public resumeGame(): void {
    if (this.phase === 'paused') {
      this.sound.resume();
      this.setPhase('playing');
      this.requestPointerLock();
    }
  }

  public pauseGame(): void {
    if (this.phase === 'playing') {
      this.mouseDownLeft = false;
      this.mouseDownRight = false;
      this.player.clearKeys();
      this.setPhase('paused');
      if (document.pointerLockElement === this.renderer.domElement) {
        document.exitPointerLock();
      }
    }
  }

  public returnToMenu(): void {
    this.mouseDownLeft = false;
    this.mouseDownRight = false;
    this.player.clearKeys();
    this.enemies.clearAll();
    this.particles.clearAll();
    this.menuGuardsSpawned = false;
    this.nvgOn = false;
    this.nvgFactor = 0;
    this.syncNvgLights(0);
    this.weapons.setEquippedVisible(false);
    this.setPhase('menu');
    if (document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock();
    }
  }

  public requestPointerLock(): void {
    try {
      const maybePromise = this.renderer.domElement.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {
          this.pointerLockRejected = true;
        });
      }
    } catch {
      this.pointerLockRejected = true;
    }
  }

  private setPhase(p: GamePhase): void {
    this.phase = p;
    this.callbacks.onPhaseChange(p);
  }

  private pushRadio(text: string): void {
    this.sound.playRadioChirp('friendly');
    this.callbacks.onRadioFeed(text);
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('mouseup', this.handleMouseUp);
    window.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
    document.addEventListener('pointerlockerror', this.handlePointerLockError);
  }

  private handleResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.applyRenderResolution(w, h, true);
    this.bodycamPass.uniforms.uAspect.value = w / h;
  };

  private handlePointerLockChange = (): void => {
    if (document.pointerLockElement === this.renderer.domElement) {
      this.pointerLockRejected = false;
    } else if (this.phase === 'playing') {
      this.pauseGame();
    }
  };

  private handlePointerLockError = (): void => {
    this.pointerLockRejected = true;
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (this.phase !== 'playing') return;
    if (e.repeat) return;

    this.player.setKey(e.code, true);

    switch (e.code) {
      case 'KeyR':
        this.weapons.startReload();
        this.sound.playCameraAutoFocus();
        this.sound.playGearRustle(0.55);
        break;
      case 'KeyF':
        this.weapons.toggleFlashlight();
        this.sound.playBodycamBeep('click');
        this.sound.playCameraAutoFocus();
        break;
      case 'KeyN':
        this.toggleNightVision();
        this.sound.playBodycamBeep('click');
        break;
      case 'KeyV':
        this.weapons.toggleFireMode();
        this.sound.playBodycamBeep('click');
        break;
      case 'KeyT':
        this.weapons.startInspect();
        this.sound.playCameraAutoFocus();
        this.sound.playGearRustle(0.42);
        break;
      case 'Digit1':
        this.weapons.switchWeapon('sidearm');
        this.sound.playGearRustle(0.75);
        this.sound.playCameraAutoFocus();
        break;
      case 'Digit2':
        this.weapons.switchWeapon('mk18');
        this.sound.playGearRustle(0.8);
        this.sound.playCameraAutoFocus();
        break;
      case 'Digit3':
        this.weapons.switchWeapon('carbine');
        this.sound.playGearRustle(0.8);
        this.sound.playCameraAutoFocus();
        break;
      case 'KeyG':
        this.handleThrowFlashbang();
        this.sound.playGearRustle(0.85);
        this.sound.playCameraAutoFocus();
        break;
      case 'KeyX':
        this.handleThrowSmoke();
        this.sound.playGearRustle(0.85);
        this.sound.playCameraAutoFocus();
        break;
      case 'Escape':
        this.pauseGame();
        break;
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.player.setKey(e.code, false);
  };

  private handleMouseMove = (e: MouseEvent): void => {
    if (this.phase !== 'playing') return;
    if (document.pointerLockElement !== this.renderer.domElement) return;
    const isAiming = this.settings.adsToggle ? this.adsToggled : this.mouseDownRight;
    const { dYaw, dPitch } = this.player.applyMouseLook(
      e.movementX,
      e.movementY,
      this.settings.sensitivity,
      this.settings.adsSensitivity,
      isAiming
    );
    this.weapons.addLookImpulse(dYaw, dPitch);
  };

  private handleMouseDown = (e: MouseEvent): void => {
    if (this.phase !== 'playing') return;
    if (document.pointerLockElement !== this.renderer.domElement && !this.pointerLockRejected) {
      this.requestPointerLock();
      if (e.button === 0) return;
    }
    this.sound.resume();
    if (e.button === 0) {
      this.mouseDownLeft = true;
      this.mouseJustPressedLeft = true;
    } else if (e.button === 2) {
      this.mouseDownRight = true;
      this.sound.playCameraAutoFocus();
      this.sound.playGearRustle(0.4);
      if (this.settings.adsToggle) {
        this.adsToggled = !this.adsToggled;
      }
    }
  };

  private handleMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) {
      this.mouseDownLeft = false;
      this.weapons.releaseTrigger();
    } else if (e.button === 2) {
      this.mouseDownRight = false;
    }
  };

  private handleThrowFlashbang(): void {
    if (!this.weapons.canThrowFlashbang()) return;
    this.weapons.consumeFlashbang();
    this.sound.playReloadSound('weapon_switch');

    const origin = new THREE.Vector3();
    this.camera.getWorldPosition(origin);
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    origin.addScaledVector(dir, 0.55);

    this.particles.throwFlashbang(origin, dir, (detPos) => {
      const dist = this.camera.position.distanceTo(detPos);
      this.sound.playFlashbang(detPos, dist);
      this.enemies.applyFlashbang(detPos, this.map.colliders);
      this.enemies.alertNearbyBySound(detPos, 45, this.map.waypoints);

      if (dist < 14) {
        const power = THREE.MathUtils.clamp(1.1 - dist / 14, 0.25, 1.0);
        this.flashWhiteImpulse = Math.max(this.flashWhiteImpulse, power * 0.92);
        this.shockImpulse = Math.max(this.shockImpulse, power * 0.85);
      }
    });
  }

  private handleThrowSmoke(): void {
    if (!this.weapons.canThrowSmoke()) return;
    this.weapons.consumeSmoke();
    this.sound.playReloadSound('weapon_switch');

    const origin = new THREE.Vector3();
    this.camera.getWorldPosition(origin);
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    origin.addScaledVector(dir, 0.55);

    this.particles.throwSmokeGrenade(origin, dir, (detPos) => {
      this.enemies.alertNearbyBySound(detPos, 18, this.map.waypoints);
    });
  }

  private processPlayerShot(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    damage: number,
    headshotMult: number,
    soundRadius = 36
  ): void {
    this.stats.shotsFired++;
    this.enemies.alertNearbyBySound(this.player.pos, soundRadius, this.map.waypoints);

    const targets = [...this.enemies.getAllHitMeshes(), ...this.map.shootableMeshes];
    const ray = new THREE.Raycaster(origin, dir, 0.08, 110);
    const hits = ray.intersectObjects(targets, false);
    if (hits.length === 0) return;

    for (const hit of hits) {
      const obj = hit.object;

      // 1. Check Shootable Glass
      if (obj.userData.glassId) {
        const bg = this.map.breakableGlasses.find((g) => g.id === obj.userData.glassId);
        if (bg && !bg.broken) {
          bg.broken = true;
          bg.mesh.visible = false;
          const idx = this.map.colliders.indexOf(bg.collider);
          if (idx !== -1) this.map.colliders.splice(idx, 1);
          this.particles.spawnBulletImpact(hit.point, dir.clone().negate(), 'glass');
          this.sound.playImpact(hit.point, 'glass');
          this.enemies.alertNearbyBySound(hit.point, 22, this.map.waypoints);
          continue; // bullet passes through shattered glass!
        }
      }

      // 2. Check Shootable Fluorescent Lights
      if (obj.userData.lightId) {
        const sl = this.map.shootableLights.find((l) => l.id === obj.userData.lightId);
        if (sl && sl.alive) {
          sl.alive = false;
          sl.light.intensity = 0;
          sl.emissiveMesh.visible = false;
          this.particles.spawnSparkBurst(hit.point, 22);
          this.sound.playImpact(hit.point, 'glass');
          continue;
        }
      }

      // 3. Check Explosive Red Fuel Drums
      if (obj.userData.explosiveDrumId) {
        const drum = this.map.explosiveDrums.find((d) => d.id === obj.userData.explosiveDrumId);
        if (drum && !drum.exploded) {
          drum.hp -= damage;
          this.particles.spawnBulletImpact(hit.point, dir.clone().negate(), 'metal');
          this.sound.playImpact(hit.point, 'metal');
          if (drum.hp <= 0) {
            drum.exploded = true;
            drum.mesh.visible = false;
            const idx = this.map.colliders.indexOf(drum.collider);
            if (idx !== -1) this.map.colliders.splice(idx, 1);

            const distToPlayer = this.camera.position.distanceTo(drum.pos);
            this.particles.spawnExplosion(drum.pos, this.map.fireEmitters);
            this.sound.playExplosion(drum.pos, distToPlayer);
            const kills = this.enemies.applyExplosionDamage(drum.pos, 7.5, 145);
            this.stats.enemiesKilled += kills;
            this.enemies.alertNearbyBySound(drum.pos, 55, this.map.waypoints);
            this.shockImpulse = Math.max(this.shockImpulse, THREE.MathUtils.clamp(1.1 - distToPlayer / 16, 0.25, 1.0));
          }
          return;
        }
      }

      // 4. Check Enemy Hitbox
      if (obj.userData.enemyId) {
        this.stats.shotsHit++;
        const hitbox = (obj.userData.hitbox ?? 'torso') as 'head' | 'torso' | 'limb';
        const res = this.enemies.applyHit(obj.userData.enemyId, hitbox, damage, headshotMult, hit.point, dir);

        if (res.killed) {
          this.stats.enemiesKilled++;
          if (res.headshot) {
            this.stats.headshots++;
            this.hitMarkerType = 'headshot';
            this.shockImpulse = Math.max(this.shockImpulse, 0.35);
          } else {
            this.hitMarkerType = 'kill';
          }
          this.hitMarkerTimer = 0.24;
        } else {
          this.hitMarkerType = 'hit';
          this.hitMarkerTimer = 0.14;
        }
        return;
      }

      // 4. World Surface Impact
      const surface = (obj.userData.surface as SurfaceType) || 'concrete';
      const normal = hit.face ? hit.face.normal.clone().transformDirection(obj.matrixWorld) : dir.clone().negate();
      this.particles.spawnBulletImpact(hit.point, normal, surface);
      this.sound.playImpact(hit.point, surface);
      return;
    }
  }

  private loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    const rawDtMs = now - this.lastTime;
    const dt = Math.min(0.05, rawDtMs / 1000);
    this.lastTime = now;
    const elapsedSec = now * 0.001;

    // Smooth adaptive resolution guard: keeps laptop at smooth 50-60fps automatically
    if (document.visibilityState === 'visible' && rawDtMs > 1 && rawDtMs < 220) {
      this.frameTimeAccum += rawDtMs;
      this.frameCount++;
      if (this.frameCount >= 45 && now - this.lastScaleAdjustTime > 2000) {
        const avgMs = this.frameTimeAccum / this.frameCount;
        this.frameTimeAccum = 0;
        this.frameCount = 0;
        let nextMult = this.dynamicScaleMult;
        if (avgMs > 21.0 && this.dynamicScaleMult > 0.60) {
          nextMult = Math.max(0.60, this.dynamicScaleMult * 0.86);
        } else if (avgMs < 13.5 && this.dynamicScaleMult < 1.0) {
          nextMult = Math.min(1.0, this.dynamicScaleMult * 1.08);
        }
        if (nextMult !== this.dynamicScaleMult) {
          this.dynamicScaleMult = nextMult;
          this.lastScaleAdjustTime = now;
          const w = this.container.clientWidth || window.innerWidth;
          const h = this.container.clientHeight || window.innerHeight;
          this.applyRenderResolution(w, h);
        }
      }
    }

    // Storm lightning + delayed distant thunder cycle (only active in outdoor compound storm scenario)
    if (this.scenario === 'compound') {
      this.stormThunderTimer -= dt;
      if (this.stormThunderTimer <= 0) {
        this.stormThunderTimer = 17 + Math.random() * 14;
        this.pendingThunderStrength = 0.72 + Math.random() * 0.35;
        this.map.triggerLightningFlash(this.pendingThunderStrength);
        this.pendingThunderDelay = 0.55 + Math.random() * 0.65;
      }
      if (this.pendingThunderDelay > 0) {
        this.pendingThunderDelay -= dt;
        if (this.pendingThunderDelay <= 0) {
          this.pendingThunderDelay = -1;
          this.sound.playThunder(this.pendingThunderStrength);
        }
      }
    }

    if (this.phase === 'menu') {
      if (Assets.isReady() && !this.menuGuardsSpawned) {
        this.menuGuardsSpawned = true;
        this.enemies.spawnInitialGarrison(
          this.scenario === 'corridor' ? 6 : 4,
          this.map.waypoints,
          this.map.stealthSpawns
        );
      }

      // Cinematic surveillance flyover tailored to active scenario
      if (this.scenario === 'corridor') {
        this.menuCamTime += dt * 0.16;
        const cz = 17.5 - ((this.menuCamTime * 5.0) % 28);
        const cx = Math.sin(this.menuCamTime * 1.1) * 0.45;
        this.camera.position.set(cx, 1.55 + Math.sin(this.menuCamTime * 2.2) * 0.04, cz);
        this.camera.lookAt(0, 1.4, cz - 10.0);
        this.camera.rotation.z = Math.sin(this.menuCamTime * 0.7) * 0.014;
      } else {
        this.menuCamTime += dt * 0.22;
        const cx = Math.sin(this.menuCamTime) * 10.5;
        const cz = 11.5 + Math.cos(this.menuCamTime * 0.8) * 5.0;
        this.camera.position.set(cx, 3.2 + Math.sin(this.menuCamTime * 1.4) * 0.5, cz);
        this.camera.lookAt(0, 1.4, -4.5);
        this.camera.rotation.z = Math.sin(this.menuCamTime * 0.5) * 0.02;
      }

      this.map.update(elapsedSec, dt, this.camera.position);

      if (this.menuGuardsSpawned) {
        const flyoverDummyStealth: StealthContext = {
          playerFlashlightOn: false,
          playerCrouching: true,
          playerSprinting: false,
          playerSpeed: 0,
          firePositions: [],
          daylight: this.timeOfDay === 'day',
        };
        this.enemies.update(
          dt,
          this.tmpMenuPlayerPos,
          this.tmpMenuEyePos,
          this.map.colliders,
          this.map.ramps,
          this.map.waypoints,
          this.map.spawnPoints,
          flyoverDummyStealth,
          () => {},
          () => {}
        );
      }

      this.particles.update(dt, this.map.colliders, this.map.fireEmitters);

      this.bodycamPass.uniforms.uTime.value = elapsedSec;
      this.bodycamPass.uniforms.uShock.value = 0;
      this.bodycamPass.uniforms.uFlashWhite.value = 0;
      this.bodycamPass.uniforms.uDamagePulse.value = 0;
      this.bodycamPass.uniforms.uExposureBoost.value = this.timeOfDay === 'day' ? 1.08 : 1.05;
      this.bodycamPass.uniforms.uNightVision.value = 0;
      this.bodycamPass.uniforms.uDaylight.value = this.timeOfDay === 'day' ? 1.0 : 0.0;
      this.bodycamPass.uniforms.uOutdoorsWet.value = this.scenario === 'corridor' ? 0.0 : 0.88;
      this.bodycamPass.uniforms.uBreathMist.value = 0;
      this.updateFaceCensorUniforms();
      this.composer.render();
      return;
    }

    this.map.update(elapsedSec, dt, this.camera.position);

    if (this.phase === 'playing') {
      this.stats.elapsedSeconds += dt;
      const isAiming = this.settings.adsToggle ? this.adsToggled : this.mouseDownRight;

      const firePositions = this.map.fireEmitters.map((f) => f.pos);
      const moveState = this.player.update(
        dt,
        this.map.colliders,
        this.map.ramps,
        this.map.zones,
        isAiming,
        this.weapons.isFlashlightOn(),
        this.player.flashlightHitDist,
        this.timeOfDay
      );

      // Stealth noise propagation: crouching is silent; walking upright quiet; sprinting loud!
      const isCrouching = this.player.isCrouching();
      if (!isCrouching && moveState.speedRatio > 0.45) {
        const footNoiseRadius = this.player.isSprinting() ? 10.5 : 3.6;
        this.enemies.alertNearbyBySound(this.player.pos, footNoiseRadius, this.map.waypoints);
      }

      this.weapons.update(dt, this.player, isAiming, this.map.colliders);

      // Dynamic FOV zoom strictly synced to viewmodel ADS factor so camera zoom and sight alignment never desync
      const adsFactor = this.weapons.getAdsFactor();
      const sprintBoost = this.player.isSprinting() ? 0.04 * (1 - adsFactor) : 0;
      const targetFov = THREE.MathUtils.lerp(this.settings.fov * (1 + sprintBoost), this.settings.fov * 0.78, adsFactor);
      if (Math.abs(this.camera.fov - targetFov) > 0.05) {
        this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 16));
        this.camera.updateProjectionMatrix();
      }

      // Firing
      const floorSurf = this.player.getFloorSurface(this.map.ramps);
      this.weapons.tryFire(this.mouseDownLeft, this.mouseJustPressedLeft, this.player, floorSurf, (origin, dir, spec) => {
        this.shockImpulse = Math.max(
          this.shockImpulse,
          spec.suppressed ? 0.34 : spec.id === 'sidearm' ? 0.65 : 0.85
        );
        this.sound.playCameraAutoFocus();
        this.processPlayerShot(origin, dir, spec.damage, spec.headshotMult, spec.soundRadius);
      });
      this.mouseJustPressedLeft = false;

      const stealthCtx: StealthContext = {
        playerFlashlightOn: this.weapons.isFlashlightOn(),
        playerCrouching: isCrouching,
        playerSprinting: this.player.isSprinting(),
        playerSpeed: Math.hypot(this.player.vel.x, this.player.vel.z),
        firePositions,
        daylight: this.timeOfDay === 'day',
      };

      // Enemies AI & Combat with stealth detection
      this.enemies.update(
        dt,
        this.player.pos,
        this.camera.position,
        this.map.colliders,
        this.map.ramps,
        this.map.waypoints,
        this.map.spawnPoints,
        stealthCtx,
        (dmg) => {
          const res = this.player.takeDamage(dmg);
          this.damageImpulse = Math.min(1, this.damageImpulse + 0.72);
          this.shockImpulse = Math.min(1, this.shockImpulse + 0.45);
          if (res.killed) {
            this.mouseDownLeft = false;
            this.player.clearKeys();
            this.setPhase('kia');
            if (document.pointerLockElement === this.renderer.domElement) {
              document.exitPointerLock();
            }
          }
        },
        () => {
          this.player.addAdrenaline(8);
          this.shockImpulse = Math.max(this.shockImpulse, 0.18);
        }
      );

      this.particles.update(dt, this.map.colliders, this.map.fireEmitters);
      this.sound.update(dt, this.player.heartRate, firePositions);

      // Night vision tube ramp
      this.nvgFactor = THREE.MathUtils.lerp(this.nvgFactor, this.nvgOn ? 1 : 0, Math.min(1, dt * 11));
      this.syncNvgLights(this.nvgFactor);

      // Wave / Mission Progress Check
      const aliveCount = this.enemies.getAliveCount();
      this.stats.enemiesRemaining = aliveCount;

      if (this.mode === 'sweep') {
        if (aliveCount === 0) {
          this.mouseDownLeft = false;
          this.player.clearKeys();
          this.pushRadio('[DISPATCH]: ALL SECTORS CLEAR. GREAT WORK, UNIT-7.');
          this.setPhase('victory');
          if (document.pointerLockElement === this.renderer.domElement) {
            document.exitPointerLock();
          }
        }
      } else {
        if (aliveCount === 0 && !this.waitingNextWave) {
          this.waitingNextWave = true;
          this.waveIntermissionTimer = 5.0;
          this.weapons.refillResupply();
          this.player.armor = Math.min(100, this.player.armor + 35);
          this.player.health = Math.min(100, this.player.health + 25);
          this.pushRadio(`[DISPATCH]: WAVE ${this.stats.wave} CLEARED. RESUPPLY DROPPED — PREPARE FOR BREACH.`);
        }
        if (this.waitingNextWave) {
          this.waveIntermissionTimer -= dt;
          if (this.waveIntermissionTimer <= 0) {
            this.waitingNextWave = false;
            this.stats.wave++;
            const count = Math.min(14, 5 + this.stats.wave * 2);
            this.enemies.spawnBreachSquad(
              count,
              this.player.pos,
              this.map.spawnPoints,
              this.map.waypoints,
              this.map.colliders,
              (msg) => this.pushRadio(msg)
            );
          }
        }
      }

      // Decay postprocessing effects
      this.shockImpulse = Math.max(0, this.shockImpulse - dt * 4.5);
      this.flashWhiteImpulse = Math.max(0, this.flashWhiteImpulse - dt * 0.42);
      this.damageImpulse = Math.max(0, this.damageImpulse - dt * 1.4);

      if (this.hitMarkerTimer > 0) {
        this.hitMarkerTimer -= dt;
        if (this.hitMarkerTimer <= 0) this.hitMarkerType = 'none';
      }

      const stealthStatus = this.enemies.getStealthStatus(this.player.pos, stealthCtx);
      if (stealthStatus === 'COMBAT' && this.prevStealthStatus !== 'COMBAT') {
        this.sound.playBodycamBeep('alert');
      }
      this.prevStealthStatus = stealthStatus;

      // Outdoor rain vs covered warehouse shelter acoustics + optical lens droplet accumulation
      const exposedToRain = this.map.isExposedToRain(this.camera.position.x, this.camera.position.z);
      this.outdoorsWet = THREE.MathUtils.lerp(
        this.outdoorsWet,
        exposedToRain ? 1.0 : 0.0,
        Math.min(1, dt * (exposedToRain ? 0.95 : 0.35))
      );
      if (exposedToRain !== this.lastExposedToRain) {
        this.lastExposedToRain = exposedToRain;
        this.sound.setEnvironment(this.player.isIndoor(), exposedToRain);
        this.sound.playCameraAutoFocus();
      }

      this.callbacks.onHUDUpdate(
        this.player.getHUDState(this.nvgOn, stealthStatus),
        this.weapons.getHUDState(),
        { ...this.stats },
        this.hitMarkerType
      );
    }

    // Update Bodycam Shader Uniforms
    this.bodycamPass.uniforms.uTime.value = elapsedSec;
    this.bodycamPass.uniforms.uShock.value = this.shockImpulse;
    this.bodycamPass.uniforms.uFlashWhite.value = this.flashWhiteImpulse;
    this.bodycamPass.uniforms.uDamagePulse.value = this.damageImpulse;
    this.bodycamPass.uniforms.uExposureBoost.value = this.player.currentExposure;
    this.bodycamPass.uniforms.uNightVision.value = this.nvgFactor;
    this.bodycamPass.uniforms.uDaylight.value = this.timeOfDay === 'day' ? 1.0 : 0.0;
    this.bodycamPass.uniforms.uOutdoorsWet.value = this.outdoorsWet;
    this.bodycamPass.uniforms.uBreathMist.value = THREE.MathUtils.clamp((this.player.heartRate - 115) / 60, 0, 1);
    this.updateFaceCensorUniforms();

    this.composer.render();
  };

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('mousemove', this.handleMouseMove);
    window.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('mouseup', this.handleMouseUp);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
    document.removeEventListener('pointerlockerror', this.handlePointerLockError);
    this.renderer.dispose();
  }
}
