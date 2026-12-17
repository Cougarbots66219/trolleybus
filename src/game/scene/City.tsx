import { useGLTF } from "@react-three/drei";
import { useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";

import cityModel from "@/assets/models/city.glb.asset.json";

import { MIRROR_Z } from "../sim/world";
import { setUi } from "../store";

useGLTF.preload(cityModel.url);

/** One half of the city: a copy of the model whose materials are cut off at the mirror line. */
function makeHalf(source: THREE.Object3D, mirrored: boolean, aniso: number): THREE.Object3D {
  const copy = source.clone(true);
  // keep z < MIRROR_Z for the original, z > MIRROR_Z for the mirror image
  const plane = mirrored ? new THREE.Plane(new THREE.Vector3(0, 0, 1), -MIRROR_Z) : new THREE.Plane(new THREE.Vector3(0, 0, -1), MIRROR_Z);
  const cache = new Map<THREE.Material, THREE.Material>();
  const cut = (m: THREE.Material) => {
    let c = cache.get(m);
    if (!c) {
      c = m.clone();
      c.clippingPlanes = [plane];
      const std = c as THREE.MeshStandardMaterial;
      for (const tex of [std.map, std.normalMap, std.roughnessMap]) if (tex) tex.anisotropy = aniso;
      cache.set(m, c);
    }
    return c;
  };
  copy.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(cut) : cut(mesh.material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  });
  if (mirrored) {
    copy.scale.z = -1;
    copy.position.z = 2 * MIRROR_Z;
  }
  copy.updateMatrixWorld(true);
  return copy;
}

export function City() {
  const { scene } = useGLTF(cityModel.url);
  const gl = useThree((s) => s.gl);
  const halves = useMemo(() => {
    const aniso = Math.min(8, gl.capabilities.getMaxAnisotropy());
    return [makeHalf(scene, false, aniso), makeHalf(scene, true, aniso)];
  }, [scene, gl]);
  useEffect(() => {
    gl.localClippingEnabled = true;
    setUi({ ready: true });
  }, [gl]);
  return (
    <>
      {halves.map((h, i) => (
        <primitive key={i} object={h} />
      ))}
    </>
  );
}
