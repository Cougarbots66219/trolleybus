import { useFrame, useThree } from "@react-three/fiber";
import { useRef } from "react";
import * as THREE from "three";

import { ORIGIN_AHEAD } from "../sim/bus";
import { getGame, getUi } from "../store";
import { railPoint, TRAIN_LENGTH } from "../sim/rail";
import { tramView } from "../view";
import { cockpitPose } from "./busPose";

const want = new THREE.Vector3();
const look = new THREE.Vector3();
const lookNow = new THREE.Vector3();

export function CameraRig() {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const lagHeading = useRef<number | null>(null);
  const lastMode = useRef("");

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const g = getGame();
    const b = g.bus;
    const train = g.rail.trains[g.rail.player ?? -1];
    const line = train && g.rail.lines[train.line];
    if (g.mode === "train" && train && line) {
      const view = tramView(getUi().camera, train.gear, railPoint(line, train.s).y < -0.2);
      const place = (at: number, up: number) => {
        const p = railPoint(line, train.s + at);
        return { ...p, y: p.y + up };
      };
      const half = TRAIN_LENGTH / 2;
      let eye = place(-half - 14, 0),
        aim = place(half, 2.2),
        fov = 58;
      camera.up.set(0, 1, 0);
      if (view === "cockpit") {
        // The driver sits in the leading cab.
        eye = place(half - 1.6, 2.4);
        aim = place(half + 35, 2.2);
        aim.x = eye.x + Math.sin(eye.heading) * 35;
        aim.z = eye.z + Math.cos(eye.heading) * 35;
        fov = 72;
      } else if (view === "reverse") {
        // The rear cab, looking back along the track.
        eye = place(-half + 1.6, 2.4);
        aim = { ...eye, y: eye.y - 0.2 };
        aim.x = eye.x - Math.sin(eye.heading) * 35;
        aim.z = eye.z - Math.cos(eye.heading) * 35;
        fov = 72;
      } else if (view === "poles") {
        // On the roof, looking back at the rear pantograph on the wire.
        eye = place(3.2, 4.0);
        aim = place(-6.5, 4.5);
        fov = 66;
      } else if (view === "top") {
        eye = place(0, 95);
        aim = place(0, 0);
        eye.z += 0.01;
        camera.up.set(0, 0, -1);
        fov = 50;
      } else {
        // The outside view trails the last body round curves, lower inside the tunnel.
        const lead = place(half, 0);
        eye.y = lead.y + (lead.y < -0.2 ? 3.8 : 7);
      }
      camera.position.set(eye.x, eye.y, eye.z);
      camera.lookAt(aim.x, aim.y, aim.z);
      if (camera.fov !== fov) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      lastMode.current = "";
      return;
    }
    const mode = getUi().camera === "reverse" ? "chase" : getUi().camera;
    camera.up.set(0, 1, 0);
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
      // The seat moves with the body dip/roll, not independently through the windscreen.
      cockpitPose(b, want, look, camera.up);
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
    camera.lookAt(lookNow);
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  });
  return null;
}
