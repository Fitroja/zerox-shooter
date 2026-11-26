import * as THREE from 'three';
import { AABBCollider, SurfaceType } from '../types';
import { PBRMaterialSet } from '../graphics/ProceduralTextures';

export interface ExplosiveDrum {
  id: string;
  mesh: THREE.Group;
  hitMesh: THREE.Mesh;
  pos: THREE.Vector3;
  collider: AABBCollider;
  hp: number;
  exploded: boolean;
}

export interface FireEmitter {
  pos: THREE.Vector3;
  light: THREE.PointLight;
  baseIntensity: number;
  radius: number;
  smokeOnly?: boolean;
}

export function createTwilightSkyDome(scene: THREE.Scene): THREE.Mesh {
  const skyGeo = new THREE.SphereGeometry(95, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uDaylight: { value: 0 },
      uLightning: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorldPos;
      uniform float uTime;
      uniform float uDaylight;
      uniform float uLightning;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash(i);
        float b = hash(i + vec2(1.0, 0.0));
        float c = hash(i + vec2(0.0, 1.0));
        float d = hash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      void main() {
        vec3 dir = normalize(vWorldPos);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 horizon = vec3(0.012, 0.015, 0.022);
        vec3 midSky = vec3(0.005, 0.007, 0.012);
        vec3 zenith = vec3(0.001, 0.002, 0.004);
        vec3 nightCol = mix(horizon, midSky, smoothstep(0.0, 0.25, h));
        nightCol = mix(nightCol, zenith, smoothstep(0.22, 0.85, h));

        // Drifting heavy rainstorm clouds shared across stormy night & misty overcast day
        vec2 uv = dir.xz / (h + 0.18) * 1.4 + vec2(uTime * 0.022, uTime * 0.011);
        float c1 = noise(uv * 2.2) * 0.6 + noise(uv * 4.5) * 0.4;
        float cDetail = noise(uv * 8.5 + vec2(uTime * 0.008, -uTime * 0.006));
        float cloudCover = clamp(c1 * 0.76 + cDetail * 0.24, 0.0, 1.0);
        nightCol += vec3(0.012, 0.015, 0.021) * smoothstep(0.40, 0.85, cloudCover) * (1.0 - h * 0.5);

        // Moody rainy overcast storm sky (cool misty horizon, brooding storm deck overhead)
        vec3 dayHorizon = vec3(0.45, 0.50, 0.56);
        vec3 dayMid = vec3(0.28, 0.34, 0.42);
        vec3 dayZenith = vec3(0.18, 0.23, 0.31);
        vec3 dayCol = mix(dayHorizon, dayMid, smoothstep(0.0, 0.28, h));
        dayCol = mix(dayCol, dayZenith, smoothstep(0.22, 0.85, h));
        dayCol = mix(dayCol * 0.72, dayCol * 1.15, smoothstep(0.28, 0.86, cloudCover));
        vec3 sunDir = normalize(vec3(24.0, 38.0, 18.0));
        float sunHalo = pow(max(dot(dir, sunDir), 0.0), 10.0);
        dayCol += vec3(0.12, 0.12, 0.11) * sunHalo * (1.0 - cloudCover * 0.55);
        dayCol = mix(dayHorizon * 0.96, dayCol, smoothstep(0.0, 0.14, h));

        vec3 finalSky = mix(nightCol, dayCol, uDaylight);
        // Subtle distant sheet-lightning cloud scatter
        if (uLightning > 0.001) {
          float boltScatter = smoothstep(0.32, 0.88, cloudCover) * (0.4 + 0.6 * h);
          finalSky += vec3(0.55, 0.64, 0.82) * uLightning * boltScatter;
        }
        gl_FragColor = vec4(finalSky, 1.0);
      }
    `,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  scene.add(skyMesh);
  return skyMesh;
}

export function buildSlopedJerseyBarrier(
  parent: THREE.Group,
  x: number,
  z: number,
  rotY: number,
  length: number,
  mat: THREE.Material,
  colliders: AABBCollider[],
  shootableMeshes: THREE.Object3D[]
): THREE.Mesh {
  const shape = new THREE.Shape();
  shape.moveTo(-0.36, 0);
  shape.lineTo(0.36, 0);
  shape.lineTo(0.34, 0.22);
  shape.lineTo(0.14, 0.6);
  shape.lineTo(0.12, 1.15);
  shape.lineTo(-0.12, 1.15);
  shape.lineTo(-0.14, 0.6);
  shape.lineTo(-0.34, 0.22);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: length,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.02,
    bevelSegments: 2,
  });
  geo.translate(0, 0, -length / 2);
  geo.rotateY(Math.PI / 2);
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, 0, z);
  mesh.rotation.y = rotY;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.surface = 'concrete' as SurfaceType;
  parent.add(mesh);
  shootableMeshes.push(mesh);

  const box = new THREE.Box3().setFromObject(mesh);
  colliders.push({
    min: box.min,
    max: box.max,
    surface: 'concrete',
    blocksSight: false,
  });

  return mesh;
}

export function buildArmoredCargoTruck(
  parent: THREE.Group,
  x: number,
  z: number,
  rotY: number,
  mats: PBRMaterialSet,
  colliders: AABBCollider[],
  shootableMeshes: THREE.Object3D[]
): THREE.Group {
  const truck = new THREE.Group();
  truck.position.set(x, 0, z);
  truck.rotation.y = rotY;
  parent.add(truck);

  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x3a4046, roughness: 0.58, metalness: 0.48 });
  const cargoMat = new THREE.MeshStandardMaterial({ color: 0x4b5154, roughness: 0.68, metalness: 0.35 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x161719, roughness: 0.9, metalness: 0.05 });
  const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x16222c, roughness: 0.12, metalness: 0.3 });

  const reg = (m: THREE.Mesh, surface: SurfaceType = 'metal') => {
    m.castShadow = true;
    m.receiveShadow = true;
    m.userData.surface = surface;
    shootableMeshes.push(m);
  };

  // Chassis frame
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.25, 5.8), mats.steelBeam);
  chassis.position.set(0, 0.55, 0);
  truck.add(chassis);
  reg(chassis);

  // Rear Cargo Box
  const cargo = new THREE.Mesh(new THREE.BoxGeometry(2.26, 2.05, 3.85), cargoMat);
  cargo.position.set(0, 1.72, -0.95);
  truck.add(cargo);
  reg(cargo);

  // Cab (beveled/stepped nose + hood)
  const cab = new THREE.Mesh(new THREE.BoxGeometry(2.12, 1.55, 1.35), bodyMat);
  cab.position.set(0, 1.48, 1.65);
  truck.add(cab);
  reg(cab);

  const hood = new THREE.Mesh(new THREE.BoxGeometry(2.02, 0.78, 0.85), bodyMat);
  hood.position.set(0, 1.1, 2.65);
  truck.add(hood);
  reg(hood);

  // Windshield & Grille
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.62, 0.08), glassMat);
  windshield.position.set(0, 1.78, 2.33);
  windshield.rotation.x = -0.22;
  truck.add(windshield);

  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.45, 0.08), mats.steelBeam);
  grille.position.set(0, 1.05, 3.09);
  truck.add(grille);

  // Unlit dark smoked headlight lenses (blackout compound)
  const headlightGlass = new THREE.MeshStandardMaterial({ color: 0x22262b, roughness: 0.25, metalness: 0.4 });
  for (const sx of [-0.78, 0.78]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.16, 0.06), headlightGlass);
    hl.position.set(sx, 0.98, 3.09);
    truck.add(hl);
  }

  // 4 Heavy Wheels (Tire + Rim)
  for (const wx of [-1.02, 1.02]) {
    for (const wz of [-1.85, 2.05]) {
      const wheel = new THREE.Group();
      wheel.position.set(wx, 0.46, wz);
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.34, 16), tireMat);
      tire.rotation.z = Math.PI / 2;
      wheel.add(tire);
      reg(tire);
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.36, 12), mats.steelBeam);
      rim.rotation.z = Math.PI / 2;
      wheel.add(rim);
      truck.add(wheel);
    }
  }

  truck.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(truck);
  colliders.push({
    min: box.min,
    max: box.max,
    surface: 'metal',
    blocksSight: true,
  });

  return truck;
}

export function buildForklift(
  parent: THREE.Group,
  x: number,
  z: number,
  rotY: number,
  mats: PBRMaterialSet,
  colliders: AABBCollider[],
  shootableMeshes: THREE.Object3D[]
): THREE.Group {
  const fl = new THREE.Group();
  fl.position.set(x, 0, z);
  fl.rotation.y = rotY;
  parent.add(fl);

  const yellowMat = new THREE.MeshStandardMaterial({ color: 0xc28a1d, roughness: 0.48, metalness: 0.38 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x161719, roughness: 0.92 });

  const reg = (m: THREE.Mesh, surf: SurfaceType = 'metal') => {
    m.castShadow = true;
    m.receiveShadow = true;
    m.userData.surface = surf;
    shootableMeshes.push(m);
  };

  // Body & Counterweight
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.72, 1.75), yellowMat);
  body.position.set(0, 0.56, -0.15);
  fl.add(body);
  reg(body);

  const counter = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.58, 0.72, 10, 1, false, -Math.PI / 2, Math.PI), yellowMat);
  counter.position.set(0, 0.56, -1.0);
  counter.rotation.y = Math.PI;
  fl.add(counter);

  // Operator Seat & Steering Column
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.48, 0.48), tireMat);
  seat.position.set(0, 1.12, -0.25);
  fl.add(seat);

  // ROPS Overhead Roll Cage
  for (const cx of [-0.48, 0.48]) {
    for (const cz of [-0.72, 0.42]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 1.22, 8), mats.steelBeam);
      post.position.set(cx, 1.5, cz);
      fl.add(post);
    }
  }
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.06, 1.24), mats.steelBeam);
  roof.position.set(0, 2.1, -0.15);
  fl.add(roof);
  reg(roof);

  // Hydraulic Lifting Mast & Steel Forks
  for (const mx of [-0.36, 0.36]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.11, 2.35, 0.14), mats.steelBeam);
    rail.position.set(mx, 1.35, 0.85);
    fl.add(rail);
    reg(rail);

    const fork = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 1.15), mats.steelBeam);
    fork.position.set(mx, 0.22, 1.48);
    fl.add(fork);
    reg(fork);
  }

  // Wooden Pallet sitting on Forks
  const pallet = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.16, 1.15), mats.woodCrate);
  pallet.position.set(0, 0.33, 1.48);
  fl.add(pallet);
  reg(pallet, 'wood');

  // 4 Wheels
  for (const wx of [-0.58, 0.58]) {
    for (const wz of [-0.75, 0.55]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.22, 12), tireMat);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(wx, 0.3, wz);
      fl.add(wheel);
    }
  }

  fl.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(fl);
  colliders.push({
    min: box.min,
    max: box.max,
    surface: 'metal',
    blocksSight: true,
  });

  return fl;
}

export function buildOilDrum(
  parent: THREE.Group,
  id: string,
  x: number,
  z: number,
  kind: 'explosive' | 'burning' | 'rust',
  colliders: AABBCollider[],
  shootableMeshes: THREE.Object3D[],
  explosiveDrums: ExplosiveDrum[],
  fireEmitters: FireEmitter[],
  scene: THREE.Scene
): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  parent.add(g);

  // Lathed ribbed 55-gallon drum silhouette
  const pts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.3, 0.0),
    new THREE.Vector2(0.315, 0.04),
    new THREE.Vector2(0.295, 0.08),
    new THREE.Vector2(0.295, 0.29),
    new THREE.Vector2(0.32, 0.31),
    new THREE.Vector2(0.295, 0.33),
    new THREE.Vector2(0.295, 0.57),
    new THREE.Vector2(0.32, 0.59),
    new THREE.Vector2(0.295, 0.61),
    new THREE.Vector2(0.295, 0.85),
    new THREE.Vector2(0.315, 0.89),
    new THREE.Vector2(0.3, 0.92),
    new THREE.Vector2(0.0, kind === 'burning' ? 0.82 : 0.92),
  ];
  const geo = new THREE.LatheGeometry(pts, 18);
  const colHex = kind === 'explosive' ? 0x9c221b : kind === 'burning' ? 0x262422 : 0x354d5c;
  const mat = new THREE.MeshStandardMaterial({
    color: colHex,
    roughness: kind === 'burning' ? 0.85 : 0.52,
    metalness: 0.55,
  });

  const drumMesh = new THREE.Mesh(geo, mat);
  drumMesh.castShadow = true;
  drumMesh.receiveShadow = true;
  drumMesh.userData.surface = 'metal' as SurfaceType;
  if (kind === 'explosive') {
    drumMesh.userData.explosiveDrumId = id;
  }
  g.add(drumMesh);
  shootableMeshes.push(drumMesh);

  // Yellow hazard band on explosive drums
  if (kind === 'explosive') {
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(0.302, 0.302, 0.14, 18, 1, true),
      new THREE.MeshStandardMaterial({ color: 0xe6ad1e, roughness: 0.6, metalness: 0.2 })
    );
    band.position.y = 0.45;
    band.userData.explosiveDrumId = id;
    band.userData.surface = 'metal';
    g.add(band);
    shootableMeshes.push(band);
  }

  const collider: AABBCollider = {
    min: new THREE.Vector3(x - 0.34, 0, z - 0.34),
    max: new THREE.Vector3(x + 0.34, 0.95, z + 0.34),
    surface: 'metal',
    blocksSight: false,
  };
  colliders.push(collider);

  if (kind === 'explosive') {
    explosiveDrums.push({
      id,
      mesh: g,
      hitMesh: drumMesh,
      pos: new THREE.Vector3(x, 0.45, z),
      collider,
      hp: 40,
      exploded: false,
    });
  }

  if (kind === 'burning') {
    // Glowing ember bed inside top of barrel + flickering orange fire PointLight
    const coalMat = new THREE.MeshStandardMaterial({
      color: 0xff5a1f,
      emissive: 0xff4500,
      emissiveIntensity: 4.5,
      roughness: 0.9,
    });
    const coals = new THREE.Mesh(new THREE.CircleGeometry(0.26, 12), coalMat);
    coals.rotation.x = -Math.PI / 2;
    coals.position.y = 0.85;
    g.add(coals);

    const fireLight = new THREE.PointLight(0xff6e24, 26, 17, 1.45);
    fireLight.position.set(x, 1.38, z);
    scene.add(fireLight);

    fireEmitters.push({
      pos: new THREE.Vector3(x, 0.92, z),
      light: fireLight,
      baseIntensity: 26,
      radius: 0.22,
    });
  }

  return g;
}

export function buildPalletRack(
  parent: THREE.Group,
  x: number,
  z: number,
  rotY: number,
  mats: PBRMaterialSet,
  colliders: AABBCollider[],
  shootableMeshes: THREE.Object3D[]
): THREE.Group {
  const rack = new THREE.Group();
  rack.position.set(x, 0, z);
  rack.rotation.y = rotY;
  parent.add(rack);

  const orangeSteel = new THREE.MeshStandardMaterial({ color: 0xa64b17, roughness: 0.55, metalness: 0.65 });
  const reg = (m: THREE.Mesh, surf: SurfaceType = 'metal') => {
    m.castShadow = true;
    m.receiveShadow = true;
    m.userData.surface = surf;
    shootableMeshes.push(m);
  };

  // 4 Vertical Uprights
  for (const ux of [-1.4, 1.4]) {
    for (const uz of [-0.55, 0.55]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.09, 3.3, 0.09), mats.steelBeam);
      post.position.set(ux, 1.65, uz);
      rack.add(post);
      reg(post);
    }
  }

  // 2 Shelf Levels with Orange Crossbeams & Wooden Crates
  for (const sy of [1.15, 2.35]) {
    for (const bz of [-0.52, 0.52]) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(2.88, 0.1, 0.07), orangeSteel);
      beam.position.set(0, sy, bz);
      rack.add(beam);
      reg(beam);
    }
    const plank = new THREE.Mesh(new THREE.BoxGeometry(2.78, 0.05, 1.05), mats.woodCrate);
    plank.position.set(0, sy + 0.06, 0);
    rack.add(plank);
    reg(plank, 'wood');
  }

  // Stored Crates on Ground & First Shelf
  const c1 = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.85, 0.95), mats.woodCrate);
  c1.position.set(-0.65, 0.43, 0);
  rack.add(c1);
  reg(c1, 'wood');

  const c2 = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.9, 0.95), mats.woodCrate);
  c2.position.set(0.62, 1.68, 0);
  rack.add(c2);
  reg(c2, 'wood');

  const c3 = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.72, 0.88), mats.containerOlive);
  c3.position.set(-0.65, 1.6, 0);
  rack.add(c3);
  reg(c3, 'metal');

  rack.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(rack);
  colliders.push({
    min: box.min,
    max: box.max,
    surface: 'metal',
    blocksSight: true,
  });

  return rack;
}
