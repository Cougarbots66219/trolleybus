import * as THREE from "three";

import { ORIGIN_AHEAD, type Bus } from "../sim/bus";

type BodyState = Pick<Bus, "x" | "z" | "heading" | "accelLong" | "accelLat">;
const body = new THREE.Euler();
const yaw = new THREE.Euler();

/** Shared by the visible body and the seat attached to it. */
export function setBodyRotation(rotation: THREE.Euler, b: BodyState) {
  rotation.set(
    THREE.MathUtils.clamp(-b.accelLong * 0.006, -0.025, 0.025),
    0,
    THREE.MathUtils.clamp(-b.accelLat * 0.012, -0.05, 0.05),
    "XYZ",
  );
}

export function cockpitPose(
  b: BodyState,
  position: THREE.Vector3,
  target: THREE.Vector3,
  up: THREE.Vector3,
) {
  setBodyRotation(body, b);
  yaw.set(0, b.heading, 0);
  const cx = b.x + Math.sin(b.heading) * ORIGIN_AHEAD;
  const cz = b.z + Math.cos(b.heading) * ORIGIN_AHEAD;
  // Lower the eye point to open the upper windscreen view toward overhead signals.
  position.set(0.68, 1.72, 5.5).applyEuler(body).applyEuler(yaw);
  target.set(0.68, 1.5, 30).applyEuler(body).applyEuler(yaw);
  up.set(0, 1, 0).applyEuler(body).applyEuler(yaw);
  position.x += cx;
  position.z += cz;
  target.x += cx;
  target.z += cz;
}
