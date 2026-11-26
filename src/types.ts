import * as THREE from 'three';

export type WeaponId = 'mk18' | 'carbine' | 'sidearm';
export type FireMode = 'AUTO' | 'SEMI';
export type SurfaceType = 'concrete' | 'metal' | 'wood' | 'asphalt' | 'glass';
export type GameMode = 'raid' | 'sweep';
export type MapScenario = 'corridor' | 'compound';
export type TimeOfDay = 'day' | 'night';
export type GamePhase = 'menu' | 'playing' | 'paused' | 'victory' | 'kia';

export interface GameSettings {
  sensitivity: number;
  adsSensitivity: number;
  fov: number;
  fisheye: number;
  grain: number;
  masterVolume: number;
  shadows: boolean;
  bloom: boolean;
  adsToggle: boolean;
  showCrosshairHint: boolean;
}

export interface AABBCollider {
  min: THREE.Vector3;
  max: THREE.Vector3;
  surface: SurfaceType;
  blocksSight?: boolean;
  shootable?: boolean;
  id?: string;
}

export interface RampCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  yStart: number;
  yEnd: number;
  axis: 'x' | 'z'; // axis along which height interpolates from min->max
  surface: SurfaceType;
}

export interface ZoneVolume {
  name: string;
  indoor: boolean;
  min: THREE.Vector3;
  max: THREE.Vector3;
  ambientLightScale: number;
}

export interface NavWaypoint {
  id: number;
  pos: THREE.Vector3;
  neighbors: number[];
  isCover?: boolean;
  coverDir?: THREE.Vector3;
  indoor?: boolean;
}

export interface SpawnEntryPoint {
  id: string;
  label: string;
  pos: THREE.Vector3;
  approachWaypointId: number;
  doorMesh?: THREE.Object3D;
  doorClosedPos?: THREE.Vector3;
  doorOpenPos?: THREE.Vector3;
  soundPos: THREE.Vector3;
}

export interface ShootableLight {
  id: string;
  light: THREE.Light;
  emissiveMesh: THREE.Mesh;
  hitMesh: THREE.Mesh;
  alive: boolean;
  flickerSpeed: number;
  flickerPhase: number;
  baseIntensity: number;
  brokenTimer: number;
}

export interface WeaponHUDState {
  id: WeaponId;
  name: string;
  caliber: string;
  ammoInMag: number;
  magSize: number;
  reserveMags: number;
  fireMode: FireMode;
  reloading: boolean;
  reloadStage: string;
  flashlightOn: boolean;
  boltLocked: boolean;
  flashbangs: number;
  smokeGrenades: number;
}

export interface PlayerHUDState {
  health: number;
  armor: number;
  stamina: number;
  heartRate: number;
  stance: 'STAND' | 'CROUCH' | 'SPRINT';
  lean: 'L' | 'R' | 'CTR';
  bearingDeg: number;
  bearingDir: string;
  zoneName: string;
  indoor: boolean;
  nvgOn: boolean;
  stealthStatus: 'HIDDEN' | 'LIT' | 'ALERT' | 'COMBAT';
}

export interface MatchStats {
  wave: number;
  enemiesRemaining: number;
  enemiesKilled: number;
  headshots: number;
  shotsFired: number;
  shotsHit: number;
  elapsedSeconds: number;
}
