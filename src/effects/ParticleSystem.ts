import * as THREE from 'three';
import { AABBCollider, SurfaceType } from '../types';
import { PBRMaterialSet } from '../graphics/ProceduralTextures';
import { SoundEngine } from '../audio/SoundEngine';
import { FireEmitter } from '../models/PropModels';

interface Particle {
  obj: THREE.Object3D;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  gravity: number;
  rotVel: THREE.Vector3;
  scaleStart: number;
  scaleEnd: number;
  bounces: number;
  baseOpacity: number;
  isSprite: boolean;
}

interface ThrownGrenade {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  timer: number;
  detonated: boolean;
  kind: 'flash' | 'smoke';
  onDetonate: (pos: THREE.Vector3) => void;
}

interface SmokeCloudZone {
  pos: THREE.Vector3;
  timer: number;
  emitAccum: number;
}

function createRadialCloudTexture(innerRGBA: string, midRGBA: string): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;

  // Offset layered soft blobs so puffs look organic, not perfectly circular
  for (let i = 0; i < 4; i++) {
    const ox = cx + (Math.random() - 0.5) * 14;
    const oy = cy + (Math.random() - 0.5) * 14;
    const r = 38 + Math.random() * 18;
    const g = ctx.createRadialGradient(ox, oy, 2, ox, oy, r);
    g.addColorStop(0, innerRGBA);
    g.addColorStop(0.45, midRGBA);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

let cachedMuzzleFlashTex: THREE.CanvasTexture | null = null;

export function createMuzzleFlashTexture(): THREE.CanvasTexture {
  if (cachedMuzzleFlashTex) return cachedMuzzleFlashTex;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;

  ctx.clearRect(0, 0, size, size);

  // Outer warm muzzle bloom
  const outer = ctx.createRadialGradient(cx, cy, 2, cx, cy, 60);
  outer.addColorStop(0.0, 'rgba(255, 250, 220, 1.0)');
  outer.addColorStop(0.18, 'rgba(255, 196, 92, 0.92)');
  outer.addColorStop(0.48, 'rgba(255, 118, 28, 0.38)');
  outer.addColorStop(1.0, 'rgba(255, 80, 0, 0.0)');
  ctx.fillStyle = outer;
  ctx.fillRect(0, 0, size, size);

  // Crisp directional muzzle gas petals (keeps edges completely circular/organic)
  const petalAngles = [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5, Math.PI * 0.25, Math.PI * 1.25];
  for (let i = 0; i < petalAngles.length; i++) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(petalAngles[i]);
    const len = i < 4 ? 56 : 42;
    const width = i < 4 ? 10 : 8;
    const g = ctx.createLinearGradient(0, 0, len, 0);
    g.addColorStop(0.0, 'rgba(255, 252, 235, 0.95)');
    g.addColorStop(0.45, 'rgba(255, 170, 56, 0.55)');
    g.addColorStop(1.0, 'rgba(255, 90, 10, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(len * 0.45, 0, len * 0.52, width * 0.48, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  cachedMuzzleFlashTex = tex;
  return tex;
}

export class ParticleSystem {
  private scene: THREE.Scene;
  private mats: PBRMaterialSet;
  private sound: SoundEngine;

  private particles: Particle[] = [];
  private maxParticles = 120;
  private decals: THREE.Mesh[] = [];
  private maxDecals = 64;
  private grenades: ThrownGrenade[] = [];
  private smokeZones: SmokeCloudZone[] = [];
  private activeFlashLights: Array<{ light: THREE.PointLight; life: number; maxLife: number; peak: number }> = [];

  private softSmokeTex: THREE.CanvasTexture;
  private softFlameTex: THREE.CanvasTexture;

  private sparkGeo = new THREE.BoxGeometry(0.016, 0.016, 0.085);
  private glassShardGeo = new THREE.BoxGeometry(0.045, 0.085, 0.015);
  private emberGeo = new THREE.BoxGeometry(0.02, 0.02, 0.02);
  private shellGeo = new THREE.CylinderGeometry(0.0065, 0.007, 0.036, 6);
  private magGeoCarbine = new THREE.BoxGeometry(0.028, 0.16, 0.068);
  private magGeoPistol = new THREE.BoxGeometry(0.022, 0.11, 0.036);
  private decalGeo = new THREE.PlaneGeometry(0.11, 0.11);

  private sparkMat = new THREE.MeshBasicMaterial({ color: 0xffbf58 });
  private emberMat = new THREE.MeshBasicMaterial({ color: 0xff7722 });
  private glassShardMat = new THREE.MeshStandardMaterial({
    color: 0xbfe2f2,
    roughness: 0.1,
    metalness: 0.2,
    transparent: true,
    opacity: 0.7,
  });
  private decalMat: THREE.MeshBasicMaterial;
  private fireSpawnAccum = 0;

  constructor(scene: THREE.Scene, mats: PBRMaterialSet, sound: SoundEngine) {
    this.scene = scene;
    this.mats = mats;
    this.sound = sound;

    this.softSmokeTex = createRadialCloudTexture('rgba(215, 222, 228, 0.55)', 'rgba(130, 138, 145, 0.22)');
    this.softFlameTex = createRadialCloudTexture('rgba(255, 240, 180, 0.95)', 'rgba(255, 95, 18, 0.48)');

    this.decalMat = new THREE.MeshBasicMaterial({
      map: mats.bulletHoleTexture,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
  }

  private pushParticle(p: Particle): void {
    if (this.particles.length >= this.maxParticles) {
      const old = this.particles.shift()!;
      this.scene.remove(old.obj);
      if (old.isSprite) {
        ((old.obj as THREE.Sprite).material as THREE.SpriteMaterial).dispose();
      }
    }
    this.particles.push(p);
  }

  private spawnSmokeSprite(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    colorHex: number,
    scaleStart: number,
    scaleEnd: number,
    maxLife: number,
    opacity: number,
    gravity = -0.35
  ): void {
    const mat = new THREE.SpriteMaterial({
      map: this.softSmokeTex,
      color: colorHex,
      transparent: true,
      opacity,
      depthWrite: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.position.copy(pos);
    sp.scale.setScalar(scaleStart);
    this.scene.add(sp);

    this.pushParticle({
      obj: sp,
      vel,
      life: 0,
      maxLife,
      gravity,
      rotVel: new THREE.Vector3(),
      scaleStart,
      scaleEnd,
      bounces: 0,
      baseOpacity: opacity,
      isSprite: true,
    });
  }

  private spawnFlameSprite(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    scaleStart: number,
    scaleEnd: number,
    maxLife: number,
    opacity = 0.85
  ): void {
    const mat = new THREE.SpriteMaterial({
      map: this.softFlameTex,
      color: 0xffaa44,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.position.copy(pos);
    sp.scale.setScalar(scaleStart);
    this.scene.add(sp);

    this.pushParticle({
      obj: sp,
      vel,
      life: 0,
      maxLife,
      gravity: -1.4, // flames rise briskly
      rotVel: new THREE.Vector3(),
      scaleStart,
      scaleEnd,
      bounces: 0,
      baseOpacity: opacity,
      isSprite: true,
    });
  }

  public spawnBulletImpact(pos: THREE.Vector3, normal: THREE.Vector3, surface: SurfaceType | 'flesh' | 'armor'): void {
    const isMetal = surface === 'metal' || surface === 'armor';
    const isBlood = surface === 'flesh';
    const isGlass = surface === 'glass';

    if (isMetal) {
      for (let i = 0; i < 8; i++) {
        const mesh = new THREE.Mesh(this.sparkGeo, this.sparkMat);
        mesh.position.copy(pos);
        const dir = normal
          .clone()
          .add(new THREE.Vector3((Math.random() - 0.5) * 1.4, Math.random() * 0.9, (Math.random() - 0.5) * 1.4))
          .normalize();
        this.scene.add(mesh);
        this.pushParticle({
          obj: mesh,
          vel: dir.multiplyScalar(4 + Math.random() * 8),
          life: 0,
          maxLife: 0.22 + Math.random() * 0.22,
          gravity: 12,
          rotVel: new THREE.Vector3(12, 12, 12),
          scaleStart: 1,
          scaleEnd: 0.15,
          bounces: 1,
          baseOpacity: 1,
          isSprite: false,
        });
      }
    } else if (isBlood) {
      for (let i = 0; i < 4; i++) {
        const vel = normal.clone().multiplyScalar(0.8 + Math.random() * 1.4);
        vel.x += (Math.random() - 0.5) * 1.1;
        vel.y += Math.random() * 0.6;
        vel.z += (Math.random() - 0.5) * 1.1;
        this.spawnSmokeSprite(pos, vel, 0x5c1111, 0.14, 0.42, 0.4, 0.55, 2.2);
      }
      return;
    } else if (isGlass) {
      for (let i = 0; i < 14; i++) {
        const mesh = new THREE.Mesh(this.glassShardGeo, this.glassShardMat);
        mesh.position.copy(pos).add(new THREE.Vector3((Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 0.8, 0));
        const vel = new THREE.Vector3((Math.random() - 0.5) * 4.5, Math.random() * 2.5, (Math.random() - 0.5) * 4.5);
        this.scene.add(mesh);
        this.pushParticle({
          obj: mesh,
          vel,
          life: 0,
          maxLife: 0.85 + Math.random() * 0.5,
          gravity: 11,
          rotVel: new THREE.Vector3(10, 14, 8),
          scaleStart: 1,
          scaleEnd: 0.8,
          bounces: 1,
          baseOpacity: 0.7,
          isSprite: false,
        });
      }
      return;
    } else {
      // Soft concrete/wood dust puff
      for (let i = 0; i < 3; i++) {
        const vel = normal.clone().multiplyScalar(0.7 + Math.random() * 1.4);
        vel.x += (Math.random() - 0.5) * 1.1;
        vel.y += Math.random() * 0.9;
        vel.z += (Math.random() - 0.5) * 1.1;
        this.spawnSmokeSprite(
          pos.clone().addScaledVector(normal, 0.05),
          vel,
          surface === 'wood' ? 0x9c8264 : 0x9ea2a6,
          0.14,
          0.55,
          0.55 + Math.random() * 0.25,
          0.42,
          0.6
        );
      }
    }

    // Bullet hole decal
    const decal = new THREE.Mesh(this.decalGeo, this.decalMat);
    decal.position.copy(pos).addScaledVector(normal, 0.008);
    decal.lookAt(pos.clone().add(normal));
    decal.rotateZ(Math.random() * Math.PI * 2);
    this.scene.add(decal);
    this.decals.push(decal);
    if (this.decals.length > this.maxDecals) {
      const old = this.decals.shift()!;
      this.scene.remove(old);
    }
  }

  public spawnSparkBurst(pos: THREE.Vector3, count = 16): void {
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.sparkGeo, this.sparkMat);
      mesh.position.copy(pos);
      const vel = new THREE.Vector3((Math.random() - 0.5) * 5, -Math.random() * 2.5, (Math.random() - 0.5) * 5);
      this.scene.add(mesh);
      this.pushParticle({
        obj: mesh,
        vel,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.45,
        gravity: 9.8,
        rotVel: new THREE.Vector3(14, 10, 12),
        scaleStart: 1,
        scaleEnd: 0.2,
        bounces: 1,
        baseOpacity: 1,
        isSprite: false,
      });
    }
  }

  public spawnExplosion(pos: THREE.Vector3, fireEmitters: FireEmitter[]): void {
    // 1. Massive orange-white fireball core sprites
    for (let i = 0; i < 14; i++) {
      const p = pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.7, Math.random() * 0.6, (Math.random() - 0.5) * 0.7));
      const vel = new THREE.Vector3((Math.random() - 0.5) * 4.5, 2.5 + Math.random() * 4.5, (Math.random() - 0.5) * 4.5);
      this.spawnFlameSprite(p, vel, 0.7 + Math.random() * 0.5, 2.8 + Math.random() * 1.4, 0.55 + Math.random() * 0.35, 0.95);
    }

    // 2. Thick billowing dark charcoal smoke column
    for (let i = 0; i < 18; i++) {
      const p = pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 1.2, 0.4 + Math.random() * 0.8, (Math.random() - 0.5) * 1.2));
      const vel = new THREE.Vector3((Math.random() - 0.5) * 2.2, 1.8 + Math.random() * 2.8, (Math.random() - 0.5) * 2.2);
      this.spawnSmokeSprite(p, vel, 0x26282a, 0.9, 4.2, 2.6 + Math.random() * 1.6, 0.7, -0.45);
    }

    // 3. Flying hot embers & shrapnel sparks
    for (let i = 0; i < 32; i++) {
      const mesh = new THREE.Mesh(this.sparkGeo, this.emberMat);
      mesh.position.copy(pos).add(new THREE.Vector3(0, 0.4, 0));
      const vel = new THREE.Vector3((Math.random() - 0.5) * 13, 4 + Math.random() * 9, (Math.random() - 0.5) * 13);
      this.scene.add(mesh);
      this.pushParticle({
        obj: mesh,
        vel,
        life: 0,
        maxLife: 1.0 + Math.random() * 0.8,
        gravity: 11,
        rotVel: new THREE.Vector3(16, 12, 18),
        scaleStart: 1.4,
        scaleEnd: 0.3,
        bounces: 2,
        baseOpacity: 1,
        isSprite: false,
      });
    }

    // 4. Intense fiery flash light + leave lingering ground fire!
    this.spawnFlashLightPulse(pos.clone().add(new THREE.Vector3(0, 1.2, 0)), 0xff7722, 160, 28, 0.55);

    const lingerLight = new THREE.PointLight(0xff5e1a, 14, 12, 1.5);
    lingerLight.position.copy(pos).add(new THREE.Vector3(0, 0.7, 0));
    this.scene.add(lingerLight);
    fireEmitters.push({
      pos: pos.clone().setY(0.15),
      light: lingerLight,
      baseIntensity: 14,
      radius: 0.55,
    });
  }

  public spawnShellCasing(pos: THREE.Vector3, right: THREE.Vector3, up: THREE.Vector3, forward: THREE.Vector3, floorSurface: SurfaceType): void {
    const mesh = new THREE.Mesh(this.shellGeo, this.mats.brassCasing);
    mesh.position.copy(pos);
    mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    this.scene.add(mesh);

    const vel = right
      .clone()
      .multiplyScalar(2.1 + Math.random() * 0.9)
      .addScaledVector(up, 1.4 + Math.random() * 0.7)
      .addScaledVector(forward, -0.4 + (Math.random() - 0.5) * 0.5);

    this.pushParticle({
      obj: mesh,
      vel,
      life: 0,
      maxLife: 1.8,
      gravity: 11.5,
      rotVel: new THREE.Vector3(24, 18, 28),
      scaleStart: 1,
      scaleEnd: 1,
      bounces: 2,
      baseOpacity: 1,
      isSprite: false,
    });

    this.sound.playShellClink(0.36 + Math.random() * 0.12, floorSurface);
  }

  public spawnDroppedMagazine(pos: THREE.Vector3, forward: THREE.Vector3, right: THREE.Vector3, isCarbine: boolean): void {
    const mesh = new THREE.Mesh(isCarbine ? this.magGeoCarbine : this.magGeoPistol, this.mats.polymerFDE);
    mesh.position.copy(pos);
    mesh.castShadow = true;
    this.scene.add(mesh);

    const vel = forward.clone().multiplyScalar(0.6).addScaledVector(right, -0.4).add(new THREE.Vector3(0, -0.4, 0));
    this.pushParticle({
      obj: mesh,
      vel,
      life: 0,
      maxLife: 6.0,
      gravity: 10.5,
      rotVel: new THREE.Vector3(6, 4, 7),
      scaleStart: 1,
      scaleEnd: 1,
      bounces: 2,
      baseOpacity: 1,
      isSprite: false,
    });
  }

  public spawnMuzzleSmoke(pos: THREE.Vector3, forward: THREE.Vector3): void {
    const vel = forward
      .clone()
      .multiplyScalar(1.1)
      .add(new THREE.Vector3((Math.random() - 0.5) * 0.35, 0.5 + Math.random() * 0.3, (Math.random() - 0.5) * 0.35));
    this.spawnSmokeSprite(pos, vel, 0xd8dfe6, 0.08, 0.45, 0.85, 0.22, -0.2);
  }

  public throwFlashbang(origin: THREE.Vector3, dir: THREE.Vector3, onDetonate: (pos: THREE.Vector3) => void): void {
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.036, 0.13, 10),
      new THREE.MeshStandardMaterial({ color: 0x3b4856, metalness: 0.65, roughness: 0.45 })
    );
    mesh.position.copy(origin);
    mesh.castShadow = true;
    this.scene.add(mesh);

    const vel = dir.clone().normalize().multiplyScalar(13.5);
    vel.y += 2.6;

    this.grenades.push({ mesh, vel, timer: 1.3, detonated: false, kind: 'flash', onDetonate });
  }

  public throwSmokeGrenade(origin: THREE.Vector3, dir: THREE.Vector3, onDetonate: (pos: THREE.Vector3) => void): void {
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.04, 0.04, 0.14, 10),
      new THREE.MeshStandardMaterial({ color: 0x3a5239, metalness: 0.45, roughness: 0.55 })
    );
    mesh.position.copy(origin);
    mesh.castShadow = true;
    this.scene.add(mesh);

    const vel = dir.clone().normalize().multiplyScalar(12.5);
    vel.y += 2.4;

    this.grenades.push({ mesh, vel, timer: 1.0, detonated: false, kind: 'smoke', onDetonate });
  }

  public spawnFlashLightPulse(pos: THREE.Vector3, color: number, intensity: number, distance: number, duration: number): void {
    const light = new THREE.PointLight(color, intensity, distance, 1.5);
    light.position.copy(pos);
    this.scene.add(light);
    this.activeFlashLights.push({ light, life: duration, maxLife: duration, peak: intensity });
  }

  public update(dt: number, colliders: AABBCollider[], fireEmitters: FireEmitter[]): void {
    // Emit realistic continuous fire tongues, embers & billowing smoke from burning barrels & fires
    this.fireSpawnAccum += dt;
    if (this.fireSpawnAccum >= 0.075) {
      this.fireSpawnAccum = 0;
      for (const fe of fireEmitters) {
        if (!fe.smokeOnly) {
          // Flicker fire light naturally
          fe.light.intensity = fe.baseIntensity * (0.72 + Math.random() * 0.56);

          // Flame tongue
          const fp = fe.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * fe.radius, 0.05, (Math.random() - 0.5) * fe.radius));
          const fv = new THREE.Vector3((Math.random() - 0.5) * 0.35, 1.1 + Math.random() * 0.8, (Math.random() - 0.5) * 0.35);
          this.spawnFlameSprite(fp, fv, 0.36 + fe.radius * 0.5, 0.12, 0.42 + Math.random() * 0.25, 0.82);

          // Occasional rising ember
          if (Math.random() < 0.35) {
            const ep = fe.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * fe.radius, 0.2, (Math.random() - 0.5) * fe.radius));
            const em = new THREE.Mesh(this.emberGeo, this.emberMat);
            em.position.copy(ep);
            this.scene.add(em);
            this.pushParticle({
              obj: em,
              vel: new THREE.Vector3((Math.random() - 0.5) * 0.9, 1.8 + Math.random() * 1.8, (Math.random() - 0.5) * 0.9),
              life: 0,
              maxLife: 1.2 + Math.random() * 0.8,
              gravity: -0.35,
              rotVel: new THREE.Vector3(6, 6, 6),
              scaleStart: 1,
              scaleEnd: 0.2,
              bounces: 0,
              baseOpacity: 1,
              isSprite: false,
            });
          }
        }

        // Rising dark charcoal smoke plume
        if (Math.random() < 0.72) {
          const sp = fe.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * fe.radius, 0.45, (Math.random() - 0.5) * fe.radius));
          const sv = new THREE.Vector3(0.25 + (Math.random() - 0.5) * 0.4, 1.15 + Math.random() * 0.6, (Math.random() - 0.5) * 0.4);
          this.spawnSmokeSprite(sp, sv, 0x2c3035, 0.42, 2.3 + fe.radius, 3.0 + Math.random() * 1.4, 0.36, -0.25);
        }
      }
    }

    // Active tactical smoke grenade zones
    for (let i = this.smokeZones.length - 1; i >= 0; i--) {
      const sz = this.smokeZones[i];
      sz.timer -= dt;
      sz.emitAccum += dt;
      if (sz.emitAccum >= 0.14) {
        sz.emitAccum = 0;
        for (let k = 0; k < 2; k++) {
          const offset = new THREE.Vector3((Math.random() - 0.5) * 1.4, 0.15 + Math.random() * 0.5, (Math.random() - 0.5) * 1.4);
          const vel = new THREE.Vector3((Math.random() - 0.5) * 0.9, 0.45 + Math.random() * 0.45, (Math.random() - 0.5) * 0.9);
          this.spawnSmokeSprite(sz.pos.clone().add(offset), vel, 0xc9d2db, 0.9, 3.6, 4.4, 0.44, -0.05);
        }
      }
      if (sz.timer <= 0) {
        this.smokeZones.splice(i, 1);
      }
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.scene.remove(p.obj);
        if (p.isSprite) {
          ((p.obj as THREE.Sprite).material as THREE.SpriteMaterial).dispose();
        }
        this.particles.splice(i, 1);
        continue;
      }

      p.vel.y -= p.gravity * dt;
      p.obj.position.addScaledVector(p.vel, dt);

      if (!p.isSprite) {
        p.obj.rotation.x += p.rotVel.x * dt;
        p.obj.rotation.y += p.rotVel.y * dt;
        p.obj.rotation.z += p.rotVel.z * dt;

        if (p.bounces > 0 && p.obj.position.y < 0.04) {
          p.obj.position.y = 0.04;
          p.vel.y = -p.vel.y * 0.42;
          p.vel.x *= 0.58;
          p.vel.z *= 0.58;
          p.rotVel.multiplyScalar(0.5);
          p.bounces--;
          if (Math.abs(p.vel.y) < 0.2) {
            p.vel.set(0, 0, 0);
            p.rotVel.set(0, 0, 0);
          }
        }
      }

      const t = p.life / p.maxLife;
      const scale = THREE.MathUtils.lerp(p.scaleStart, p.scaleEnd, t);
      p.obj.scale.setScalar(scale);

      if (p.isSprite) {
        const mat = (p.obj as THREE.Sprite).material as THREE.SpriteMaterial;
        // Fade in quickly then smooth fade out
        const fadeIn = Math.min(1, t * 5.0);
        const fadeOut = 1 - Math.pow(t, 1.6);
        mat.opacity = p.baseOpacity * fadeIn * fadeOut;
      }
    }

    // Update thrown flashbangs & smoke grenades
    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const gr = this.grenades[i];
      gr.timer -= dt;
      gr.vel.y -= 13.5 * dt;
      const next = gr.mesh.position.clone().addScaledVector(gr.vel, dt);

      if (next.y < 0.07) {
        next.y = 0.07;
        gr.vel.y = -gr.vel.y * 0.45;
        gr.vel.x *= 0.72;
        gr.vel.z *= 0.72;
      }

      for (const box of colliders) {
        if (
          next.x > box.min.x - 0.08 &&
          next.x < box.max.x + 0.08 &&
          next.y > box.min.y - 0.08 &&
          next.y < box.max.y + 0.08 &&
          next.z > box.min.z - 0.08 &&
          next.z < box.max.z + 0.08
        ) {
          gr.vel.x *= -0.5;
          gr.vel.z *= -0.5;
          next.copy(gr.mesh.position);
          break;
        }
      }

      gr.mesh.position.copy(next);
      gr.mesh.rotation.x += 12 * dt;
      gr.mesh.rotation.z += 9 * dt;

      if (gr.timer <= 0 && !gr.detonated) {
        gr.detonated = true;
        const pos = gr.mesh.position.clone();
        this.scene.remove(gr.mesh);
        this.grenades.splice(i, 1);

        if (gr.kind === 'flash') {
          this.spawnFlashLightPulse(pos.clone().add(new THREE.Vector3(0, 0.4, 0)), 0xffffff, 180, 32, 0.25);
          this.spawnSparkBurst(pos, 24);
          for (let s = 0; s < 5; s++) {
            this.spawnMuzzleSmoke(pos, new THREE.Vector3((Math.random() - 0.5) * 2, 1.2, (Math.random() - 0.5) * 2));
          }
        } else {
          this.sound.playSmokeHiss(pos);
          this.smokeZones.push({ pos, timer: 9.0, emitAccum: 0.2 });
        }
        gr.onDetonate(pos);
      }
    }

    // Fade flash lights
    for (let i = this.activeFlashLights.length - 1; i >= 0; i--) {
      const fl = this.activeFlashLights[i];
      fl.life -= dt;
      if (fl.life <= 0) {
        this.scene.remove(fl.light);
        this.activeFlashLights.splice(i, 1);
      } else {
        fl.light.intensity = fl.peak * Math.max(0, fl.life / fl.maxLife);
      }
    }
  }

  public clearAll(): void {
    for (const p of this.particles) {
      this.scene.remove(p.obj);
      if (p.isSprite) ((p.obj as THREE.Sprite).material as THREE.SpriteMaterial).dispose();
    }
    this.particles = [];
    for (const d of this.decals) this.scene.remove(d);
    this.decals = [];
    for (const g of this.grenades) this.scene.remove(g.mesh);
    this.grenades = [];
    this.smokeZones = [];
    for (const fl of this.activeFlashLights) this.scene.remove(fl.light);
    this.activeFlashLights = [];
  }
}
