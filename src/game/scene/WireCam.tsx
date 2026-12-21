import { useFrame } from "@react-three/fiber";
import { useMemo } from "react";
import * as THREE from "three";

import { ORIGIN_AHEAD } from "../sim/bus";
import { getGame, getUi } from "../store";
import { isTouch, wireCamRect } from "../wirecam";

const look = new THREE.Vector3();

/**
 * Draws the frame, and in the driver's view adds a small monitor picture from a roof camera
 * that looks back along the poles at the wires.
 */
export function WireCam() {
  const cam = useMemo(() => new THREE.PerspectiveCamera(70, 5 / 3, 0.2, 400), []);
  useFrame(({ gl, scene, camera, size }) => {
    gl.setViewport(0, 0, size.width, size.height);
    gl.render(scene, camera);
    if (getGame().mode === "train" || getUi().camera !== "cockpit" || getGame().phase !== "driving")
      return;
    const b = getGame().bus;
    const fx = Math.sin(b.heading);
    const fz = Math.cos(b.heading);
    const cx = b.x + fx * ORIGIN_AHEAD;
    const cz = b.z + fz * ORIGIN_AHEAD;
    cam.position.set(cx + fx * 3.6, 4.5, cz + fz * 3.6);
    look.set(cx - fx * 5.5, 5.4, cz - fz * 5.5);
    cam.lookAt(look);
    const r = wireCamRect(size.width, size.height, isTouch());
    const shadows = gl.shadowMap.autoUpdate;
    gl.shadowMap.autoUpdate = false;
    gl.setScissorTest(true);
    gl.setScissor(r.x, r.y, r.w, r.h);
    gl.setViewport(r.x, r.y, r.w, r.h);
    gl.render(scene, cam);
    gl.setScissorTest(false);
    gl.setViewport(0, 0, size.width, size.height);
    gl.shadowMap.autoUpdate = shadows;
  }, 1);
  return null;
}
