import { useFrame, useThree } from "@react-three/fiber";
import { useRef } from "react";
import * as THREE from "three";

import { ORIGIN_AHEAD } from "../sim/bus";
import { getGame, getUi } from "../store";

const want = new THREE.Vector3();
const look = new THREE.Vector3();
const lookNow = new THREE.Vector3();

export function CameraRig() {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const lagHeading = useRef<number | null>(null);
  const lastMode = useRef("");

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const b = getGame().bus;
    const mode = getUi().camera;
    const fx = Math.sin(b.heading);
    const fz = Math.cos(b.heading);
    const cx = b.x + fx * ORIGIN_AHEAD;
    const cz = b.z + fz * ORIGIN_AHEAD;
    let h = lagHeading.current ?? b.heading;
    const dh = Math.atan2(Math.sin(b.heading - h), Math.cos(b.heading - h));
    h += dh * (1 - Math.exp(-2.2 * dt));
    lagHeading.current = h;
    let fov = 58;
    let snap = lastMode.current !== mode;
    lastMode.current = mode;
    if (mode === "chase") {
      // stays below the wires so they run overhead instead of across the lens
      const back = 14.5 + Math.abs(b.v) * 0.25;
      want.set(cx - Math.sin(h) * back, 4.5, cz - Math.cos(h) * back);
      look.set(cx + fx * 5, 3.0, cz + fz * 5);
    } else if (mode === "cockpit") {
      // driver's seat: left of centre, just behind the windscreen
      want.set(cx + fx * 4.5 + fz * 0.68, 2.02, cz + fz * 4.5 - fx * 0.68);
      look.set(cx + fx * 30 + fz * 0.68, 1.5, cz + fz * 30 - fx * 0.68);
      fov = 72;
      snap = true;
    } else if (mode === "poles") {
      // on the roof, looking back along the poles at the wires
      want.set(cx + fx * 3.6, 4.5, cz + fz * 3.6);
      look.set(cx - fx * 5.5, 5.4, cz - fz * 5.5);
      fov = 66;
      snap = true;
    } else if ((mode as string) === "side") {
      // dev only (?cam=side): a three-quarter view for checking the bus and its poles
      want.set(cx + fz * 13 - fx * 9, 5.5, cz - fx * 13 - fz * 9);
      look.set(cx - fx * 1.5, 3.6, cz - fz * 1.5);
      snap = true;
    } else {
      want.set(cx, 95, cz + 0.01);
      look.set(cx, 0, cz);
      fov = 50;
      snap = true;
    }
    if (snap) {
      camera.position.copy(want);
      lookNow.copy(look);
    } else {
      camera.position.lerp(want, 1 - Math.exp(-5 * dt));
      lookNow.lerp(look, 1 - Math.exp(-8 * dt));
    }
    if (mode === "top") camera.up.set(0, 0, -1);
    else camera.up.set(0, 1, 0);
    camera.lookAt(lookNow);
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  });
  return null;
}
