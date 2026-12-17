import { useMemo } from "react";
import * as THREE from "three";

import { POLE_SPACING, WIRE_HEIGHT } from "../sim/bus";
import { type Network, type Sample, pointAt } from "../sim/network";
import { AVENUES, STREETS } from "../sim/world";

const WIRE_R = 0.02;

/** All contact wires as one mesh: a thin four-sided bar along both sides of every edge. */
function buildWireGeometry(net: Network): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const e of net.edges) {
    for (const side of [-1, 1]) {
      const start = pos.length / 3;
      const n = e.pts.length;
      for (let i = 0; i < n; i++) {
        const p = e.pts[i];
        const a = e.pts[Math.max(0, i - 1)];
        const b = e.pts[Math.min(n - 1, i + 1)];
        if (!p || !a || !b) continue;
        const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
        const nx = -(b.z - a.z) / l;
        const nz = (b.x - a.x) / l;
        const cx = p.x + nx * side * POLE_SPACING;
        const cz = p.z + nz * side * POLE_SPACING;
        pos.push(cx + nx * WIRE_R, WIRE_HEIGHT, cz + nz * WIRE_R);
        pos.push(cx, WIRE_HEIGHT + WIRE_R, cz);
        pos.push(cx - nx * WIRE_R, WIRE_HEIGHT, cz - nz * WIRE_R);
        pos.push(cx, WIRE_HEIGHT - WIRE_R, cz);
      }
      for (let i = 0; i < n - 1; i++) {
        for (let k = 0; k < 4; k++) {
          const a = start + i * 4 + k;
          const b = start + i * 4 + ((k + 1) % 4);
          idx.push(a, b, a + 4, b, b + 4, a + 4);
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

interface Support {
  x: number;
  z: number;
  /** unit vector from the pole towards the wires */
  ax: number;
  az: number;
  arm: number;
}

/** Bracket-arm poles on the kerb every ~28 m, skipping the mouths of side streets. */
function buildSupports(net: Network): Support[] {
  const out: Support[] = [];
  const s: Sample = { x: 0, z: 0, tx: 0, tz: 1 };
  for (const e of net.edges) {
    if (e.kind !== "lane") continue;
    const count = Math.max(1, Math.round(e.len / 28));
    for (let i = 0; i < count; i++) {
      pointAt(e, ((i + 0.5) / count) * e.len, s);
      const along = e.heading % 2 === 0 ? s.z : s.x;
      const crossing = (e.heading % 2 === 0 ? STREETS : AVENUES).some((r) => Math.abs(along - r.c) < r.w / 2 + 1.5);
      if (crossing) continue;
      const side = e.curb + 0.75;
      out.push({ x: s.x - s.tz * side, z: s.z + s.tx * side, ax: s.tz, az: -s.tx, arm: side + POLE_SPACING + 0.25 });
    }
  }
  return out;
}

export function Wires({ net }: { net: Network }) {
  const { wires, poles, arms, hangers } = useMemo(() => {
    const supports = buildSupports(net);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x3d4a45, metalness: 0.6, roughness: 0.5 });
    const POLE_H = 7.4;
    const polesMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.1, 0.16, POLE_H, 8), poleMat, supports.length);
    const armsMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.07, 0.07), poleMat, supports.length * 2);
    const hangMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.05, 0.3, 0.12),
      new THREE.MeshStandardMaterial({ color: 0x8a5a3a, roughness: 0.6 }),
      supports.length * 2,
    );
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    const up = new THREE.Vector3(0, 1, 0);
    supports.forEach((sp, i) => {
      m.makeTranslation(sp.x, POLE_H / 2, sp.z);
      polesMesh.setMatrixAt(i, m);
      const yaw = Math.atan2(-sp.az, sp.ax);
      q.setFromAxisAngle(up, yaw);
      // the bracket arm, and a stay rod above it
      const armY = WIRE_HEIGHT + 0.32;
      m.compose(new THREE.Vector3(sp.x + (sp.ax * sp.arm) / 2, armY, sp.z + (sp.az * sp.arm) / 2), q, new THREE.Vector3(sp.arm, 1, 1));
      armsMesh.setMatrixAt(i * 2, m);
      const rise = POLE_H - 0.15 - armY;
      const stayLen = Math.hypot(sp.arm * 0.8, rise);
      const q2 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.atan2(rise, sp.arm * 0.8));
      m.compose(
        new THREE.Vector3(sp.x + sp.ax * sp.arm * 0.4, armY + rise / 2, sp.z + sp.az * sp.arm * 0.4),
        q.clone().multiply(q2),
        new THREE.Vector3(stayLen, 0.5, 0.5),
      );
      armsMesh.setMatrixAt(i * 2 + 1, m);
      for (let k = 0; k < 2; k++) {
        const d = sp.arm - 0.25 - k * 2 * POLE_SPACING;
        m.compose(new THREE.Vector3(sp.x + sp.ax * d, WIRE_HEIGHT + 0.17, sp.z + sp.az * d), q, one);
        hangMesh.setMatrixAt(i * 2 + k, m);
      }
    });
    polesMesh.castShadow = true;
    for (const im of [polesMesh, armsMesh, hangMesh]) {
      im.instanceMatrix.needsUpdate = true;
      im.frustumCulled = false;
    }
    const wireMesh = new THREE.Mesh(
      buildWireGeometry(net),
      new THREE.MeshStandardMaterial({ color: 0x2b211b, metalness: 0.7, roughness: 0.45 }),
    );
    wireMesh.frustumCulled = false;
    return { wires: wireMesh, poles: polesMesh, arms: armsMesh, hangers: hangMesh };
  }, [net]);
  return (
    <>
      <primitive object={wires} />
      <primitive object={poles} />
      <primitive object={arms} />
      <primitive object={hangers} />
    </>
  );
}
