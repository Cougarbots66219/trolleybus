import { useGLTF } from "@react-three/drei";
import { useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";

import cityModel from "@/assets/models/city.glb.asset.json";

import { MIRROR_X, MIRROR_Z } from "../sim/world";
import { setUi } from "../store";

useGLTF.preload(cityModel.url);

/** One quarter of the city: a copy of the model, flipped as asked, whose materials are cut off at both mirror lines. */
function makeQuarter(source: THREE.Object3D, flipX: boolean, flipZ: boolean, aniso: number): THREE.Object3D {
  const copy = source.clone(true);
  // the original keeps x > MIRROR_X and z < MIRROR_Z; each mirror image keeps the other side
  const planes = [
    flipX ? new THREE.Plane(new THREE.Vector3(-1, 0, 0), MIRROR_X) : new THREE.Plane(new THREE.Vector3(1, 0, 0), -MIRROR_X),
    flipZ ? new THREE.Plane(new THREE.Vector3(0, 0, 1), -MIRROR_Z) : new THREE.Plane(new THREE.Vector3(0, 0, -1), MIRROR_Z),
  ];
  const cache = new Map<THREE.Material, THREE.Material>();
  const cut = (m: THREE.Material) => {
    let c = cache.get(m);
    if (!c) {
      c = m.clone();
      c.clippingPlanes = planes;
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
  if (flipX) {
    copy.scale.x = -1;
    copy.position.x = 2 * MIRROR_X;
  }
  if (flipZ) {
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
    return [false, true].flatMap((fx) => [false, true].map((fz) => makeQuarter(scene, fx, fz, aniso)));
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
