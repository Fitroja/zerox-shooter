import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface MergeOptions {
  skip?: (obj: THREE.Object3D) => boolean;
  disposeReplaced?: boolean;
}

function getAttributeSignature(geo: THREE.BufferGeometry): string {
  const keys = Object.keys(geo.attributes).sort();
  return keys.map((k) => `${k}:${geo.attributes[k].itemSize}`).join('|');
}

/**
 * Merges static sibling/descendant Meshes under `root` grouped by material UUID,
 * surface userData, shadow flags, index presence, and vertex attribute layout.
 * Visually identical while slashing WebGL draw calls dramatically.
 */
export function mergeStaticMeshesInGroup(root: THREE.Object3D, options: MergeOptions = {}): void {
  const { skip, disposeReplaced = false } = options;
  root.updateMatrixWorld(true);

  const invRootWorld = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const relMatrix = new THREE.Matrix4();

  interface Bucket {
    material: THREE.Material;
    surface: unknown;
    castShadow: boolean;
    receiveShadow: boolean;
    frustumCulled: boolean;
    meshes: THREE.Mesh[];
    geos: THREE.BufferGeometry[];
  }

  const buckets = new Map<string, Bucket>();

  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) return;
    if ((obj as THREE.InstancedMesh).isInstancedMesh) return;
    if (skip && skip(obj)) return;

    const mesh = obj as THREE.Mesh;
    if (Array.isArray(mesh.material) || !mesh.material) return;
    if (mesh.renderOrder !== 0) return;

    const geo = mesh.geometry;
    if (!geo || !geo.attributes.position) return;

    if (mesh.parent === root) {
      mesh.updateMatrix();
      relMatrix.copy(mesh.matrix);
    } else {
      relMatrix.multiplyMatrices(invRootWorld, mesh.matrixWorld);
    }

    // Skip mirrored transforms that would invert triangle winding
    if (relMatrix.determinant() <= 0) return;

    const indexed = geo.index !== null ? '1' : '0';
    const sig = getAttributeSignature(geo);
    const surface = mesh.userData.surface ?? '';
    const key = `${mesh.material.uuid}::${surface}::${mesh.castShadow ? 1 : 0}${mesh.receiveShadow ? 1 : 0}${mesh.frustumCulled ? 1 : 0}::${indexed}::${sig}`;

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        material: mesh.material,
        surface: mesh.userData.surface,
        castShadow: mesh.castShadow,
        receiveShadow: mesh.receiveShadow,
        frustumCulled: mesh.frustumCulled,
        meshes: [],
        geos: [],
      };
      buckets.set(key, bucket);
    }

    const cloned = geo.clone();
    cloned.applyMatrix4(relMatrix);
    bucket.meshes.push(mesh);
    bucket.geos.push(cloned);
  });

  for (const bucket of buckets.values()) {
    if (bucket.meshes.length < 2) {
      for (const g of bucket.geos) g.dispose();
      continue;
    }

    const merged = mergeGeometries(bucket.geos, false);
    for (const g of bucket.geos) g.dispose();
    if (!merged) continue;

    for (const m of bucket.meshes) {
      m.parent?.remove(m);
      if (disposeReplaced) {
        m.geometry.dispose();
      }
    }

    const combined = new THREE.Mesh(merged, bucket.material);
    combined.castShadow = bucket.castShadow;
    combined.receiveShadow = bucket.receiveShadow;
    combined.frustumCulled = bucket.frustumCulled;
    if (bucket.surface !== undefined) {
      combined.userData.surface = bucket.surface;
    }
    root.add(combined);
  }
}
