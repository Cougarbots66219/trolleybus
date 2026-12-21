import { useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import tramModel from "@/assets/models/caf-urbos-tram.glb.asset.json";
import { railBodyPose, railPoint, TRAM_BODY_LIFT, TRAM_SECTION_SPANS } from "../sim/rail";
import { getGame, getUi } from "../store";
import { tramHiddenFromView, tramView } from "../view";

interface Door {
  node: THREE.Object3D;
  x: number;
  z: number;
  slide: number;
}
/**
 * The CAF Urbos tram (credit in src/assets/models/CREDITS.md). The model was cut into five bodies
 * at its gangways when it was prepared, so each `section_N` follows its own stretch of track and
 * the tram bends at its joints. Right-hand door leaves are separate nodes and slide open at stops.
 */
export function TramModel({ index }: { index: number }) {
  const ref = useRef<THREE.Group>(null);
  const { scene } = useGLTF(tramModel.url);
  // The loader caches one scene per URL: every tram needs its own copy of the nodes.
  const copy = useMemo(() => scene.clone(true), [scene]);
  const sections = useRef<THREE.Object3D[]>([]);
  const doors = useRef<Door[]>([]);
  const opening = useRef(0);
  useLayoutEffect(() => {
    sections.current = TRAM_SECTION_SPANS.map(
      (_, i) => copy.getObjectByName(`section_${i}`) ?? new THREE.Object3D(),
    );
    doors.current = [];
    copy.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
      if (o.name.startsWith("door_R_"))
        doors.current.push({
          node: o,
          x: o.position.x,
          z: o.position.z,
          slide: o.name.includes("_fwd_") ? 1 : -1,
        });
    });
  }, [copy]);
  useFrame(({ camera }, dt) => {
    const g = getGame(),
      r = g.rail,
      t = r.trains[index],
      l = t && r.lines[t.line];
    if (!ref.current || !t || !l) return;
    const p = railPoint(l, t.s);
    ref.current.visible =
      Math.hypot(p.x - camera.position.x, p.z - camera.position.z) < 450 &&
      !(
        r.player === index &&
        g.mode === "train" &&
        tramHiddenFromView(tramView(getUi().camera, t.gear, p.y < -0.2))
      );
    if (!ref.current.visible) return;
    TRAM_SECTION_SPANS.forEach(([offset, length], i) => {
      const body = sections.current[i];
      if (!body) return;
      const pose = railBodyPose(l, t.s, offset, length);
      body.position.set(pose.x, pose.y + TRAM_BODY_LIFT, pose.z);
      body.rotation.set(0, pose.heading, 0);
      body.rotateX(-pose.pitch);
    });
    opening.current = THREE.MathUtils.damp(opening.current, t.doors ? 1 : 0, 6, Math.min(dt, 0.05));
    for (const d of doors.current) {
      // Plug doors: out a little, then along the body, each leaf away from its partner.
      d.node.position.x = d.x - Math.min(1, opening.current * 4) * 0.07;
      d.node.position.z = d.z + d.slide * opening.current * 0.62;
    }
  });
  return (
    <group ref={ref} name="Articulated CAF Urbos tram">
      <primitive object={copy} />
    </group>
  );
}
useGLTF.preload(tramModel.url);
