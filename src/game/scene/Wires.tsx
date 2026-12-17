import { useMemo } from "react";
import * as THREE from "three";

import { POLE_SPACING, WIRE_HEIGHT } from "../sim/bus";
import { type Edge, type Network, type Sample, pointAt } from "../sim/network";
import { AVENUES, STREETS, type RoadSpec } from "../sim/world";

const WIRE_R = 0.02;
const CABLE_R = 0.013;
const POLE_H = 7.7;
/** Height where span cables are tied to the poles, and where they carry the wire hangers. */
const TIE_Y = POLE_H - 0.3;
const HANG_Y = WIRE_HEIGHT + 0.32;
/** Poles stand this far behind the kerb. */
const POLE_BACK = 0.75;

type V3 = [number, number, number];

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

interface Hanger {
  x: number;
  z: number;
  /** direction of the cable it hangs from */
  yaw: number;
}

/**
 * San Francisco style suspension: steel span cables strung across the street between poles on both
 * kerbs, with the contact wires hung under them; at junctions a square of spans between the four
 * corner poles, and pull-off cables holding every curve out towards a corner pole.
 */
interface Suspension {
  poles: { x: number; z: number }[];
  /** cables as polylines */
  cables: V3[][];
  hangers: Hanger[];
}

const nearestRoad = (roads: RoadSpec[], c: number): RoadSpec | undefined =>
  roads.reduce<RoadSpec | undefined>((best, r) => (!best || Math.abs(r.c - c) < Math.abs(best.c - c) ? r : best), undefined);

/** A span from kerb pole to kerb pole across a road; `us` are the wire positions across it. */
function addSpan(out: Suspension, alongX: boolean, fixed: number, centre: number, reach: number, us: number[]) {
  const at = (u: number, y: number): V3 => (alongX ? [centre + u, y, fixed] : [fixed, y, centre + u]);
  const sorted = [...us].sort((a, b) => a - b);
  out.cables.push([at(-reach, TIE_Y), ...sorted.map((u) => at(u, HANG_Y)), at(reach, TIE_Y)]);
  for (const u of sorted) {
    const p = at(u, 0);
    out.hangers.push({ x: p[0], z: p[2], yaw: alongX ? 0 : Math.PI / 2 });
  }
}

function buildSuspension(net: Network): Suspension {
  const out: Suspension = { poles: [], cables: [], hangers: [] };
  const s: Sample = { x: 0, z: 0, tx: 0, tz: 1 };

  // spans along the blocks, every ~30 m, skipping the mouths of side streets
  for (const e of net.edges) {
    if (e.kind !== "lane" || e.heading > 1) continue;
    const onAvenue = e.heading === 0;
    const start = e.pts[0];
    if (!start) continue;
    const road = nearestRoad(onAvenue ? AVENUES : STREETS, onAvenue ? start.x : start.z);
    if (!road) continue;
    const off = Math.abs((onAvenue ? start.x : start.z) - road.c);
    const reach = road.w / 2 + POLE_BACK;
    const count = Math.max(1, Math.round(e.len / 30));
    for (let i = 0; i < count; i++) {
      pointAt(e, ((i + 0.5) / count) * e.len, s);
      const along = onAvenue ? s.z : s.x;
      if ((onAvenue ? STREETS : AVENUES).some((r) => Math.abs(along - r.c) < r.w / 2 + 1.5)) continue;
      addSpan(out, onAvenue, along, road.c, reach, [-off - POLE_SPACING, -off + POLE_SPACING, off - POLE_SPACING, off + POLE_SPACING]);
      for (const u of [-reach, reach]) {
        out.poles.push(onAvenue ? { x: road.c + u, z: along } : { x: along, z: road.c + u });
      }
    }
  }

  // junctions
  net.junctions.forEach((j, jid) => {
    const av = nearestRoad(AVENUES, j.x);
    const st = nearestRoad(STREETS, j.z);
    if (!av || !st) return;
    const a = av.w / 2 + POLE_BACK;
    const b = st.w / 2 + POLE_BACK;
    const corners = [
      { x: j.x - a, z: j.z - b },
      { x: j.x + a, z: j.z - b },
      { x: j.x + a, z: j.z + b },
      { x: j.x - a, z: j.z + b },
    ];
    out.poles.push(...corners);
    const inside = net.edges.filter((e) => e.junction === jid);
    // a square of spans around the junction carries the wires that run straight through
    const acrossAvenue: number[] = [];
    const acrossStreet: number[] = [];
    for (const e of inside) {
      const p = e.pts[0];
      if (e.kind !== "straight" || !p) continue;
      if (e.heading % 2 === 0) acrossAvenue.push(p.x - j.x - POLE_SPACING, p.x - j.x + POLE_SPACING);
      else acrossStreet.push(p.z - j.z - POLE_SPACING, p.z - j.z + POLE_SPACING);
    }
    for (const side of [-1, 1]) {
      if (acrossAvenue.length) addSpan(out, true, j.z + side * b, j.x, a, acrossAvenue);
      if (acrossStreet.length) addSpan(out, false, j.x + side * a, j.z, b, acrossStreet);
    }
    // pull-offs hold each curve out towards the corner pole on the outside of the bend
    for (const e of inside) {
      if (e.kind === "straight") continue;
      for (const sample of curvePoints(e)) {
        const outX = (e.kind === "left" ? -1 : 1) * sample.tz;
        const outZ = (e.kind === "left" ? 1 : -1) * sample.tx;
        let best = corners[0];
        let bestScore = -Infinity;
        for (const c of corners) {
          const d = Math.hypot(c.x - sample.x, c.z - sample.z) || 1;
          const score = ((c.x - sample.x) * outX + (c.z - sample.z) * outZ) / d - d * 0.004;
          if (score > bestScore) {
            bestScore = score;
            best = c;
          }
        }
        if (!best) continue;
        out.cables.push([
          [sample.x, HANG_Y - 0.12, sample.z],
          [best.x, TIE_Y, best.z],
        ]);
        out.hangers.push({ x: sample.x, z: sample.z, yaw: Math.atan2(-(best.z - sample.z), best.x - sample.x) });
      }
    }
  });
  return out;
}

/** Points spread along the bent part of a corner edge. */
function curvePoints(e: Edge): Sample[] {
  const first = e.pts[0];
  const second = e.pts[1];
  if (!first || !second) return [];
  const probe: Sample = { x: 0, z: 0, tx: 0, tz: 1 };
  const t0 = pointAt(e, 0.01, { ...probe });
  const t1 = pointAt(e, e.len - 0.01, { ...probe });
  let from = 0;
  let to = e.len;
  const STEP = 0.25;
  for (let d = 0; d < e.len; d += STEP) {
    pointAt(e, d, probe);
    if (probe.tx * t0.tx + probe.tz * t0.tz < 0.999) {
      from = d;
      break;
    }
  }
  for (let d = e.len; d > from; d -= STEP) {
    pointAt(e, d, probe);
    if (probe.tx * t1.tx + probe.tz * t1.tz < 0.999) {
      to = d;
      break;
    }
  }
  const arc = to - from;
  const n = Math.max(1, Math.round(arc / 7));
  const out: Sample[] = [];
  for (let i = 0; i < n; i++) out.push(pointAt(e, from + ((i + 0.5) / n) * arc, { ...probe }));
  return out;
}

/** Every cable segment as a thin four-sided bar, all in one mesh. */
function buildCableGeometry(cables: V3[][]): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const d = new THREE.Vector3();
  const u = new THREE.Vector3();
  const v = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  for (const line of cables) {
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1];
      const b = line[i];
      if (!a || !b) continue;
      d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      if (d.lengthSq() < 1e-8) continue;
      d.normalize();
      u.crossVectors(d, up).normalize().multiplyScalar(CABLE_R);
      v.crossVectors(d, u).normalize().multiplyScalar(CABLE_R);
      const base = pos.length / 3;
      for (const p of [a, b]) {
        pos.push(p[0] + u.x, p[1] + u.y, p[2] + u.z);
        pos.push(p[0] + v.x, p[1] + v.y, p[2] + v.z);
        pos.push(p[0] - u.x, p[1] - u.y, p[2] - u.z);
        pos.push(p[0] - v.x, p[1] - v.y, p[2] - v.z);
      }
      for (let k = 0; k < 4; k++) {
        const p = base + k;
        const q = base + ((k + 1) % 4);
        idx.push(p, q, p + 4, q, q + 4, p + 4);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function Wires({ net }: { net: Network }) {
  const { wires, poles, cables, hangers } = useMemo(() => {
    const sus = buildSuspension(net);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x3d4a45, metalness: 0.6, roughness: 0.5 });
    const polesMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.1, 0.17, POLE_H, 8), poleMat, sus.poles.length);
    const hangMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.05, 0.3, 0.12),
      new THREE.MeshStandardMaterial({ color: 0x8a5a3a, roughness: 0.6 }),
      sus.hangers.length,
    );
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    const up = new THREE.Vector3(0, 1, 0);
    sus.poles.forEach((p, i) => {
      m.makeTranslation(p.x, POLE_H / 2, p.z);
      polesMesh.setMatrixAt(i, m);
    });
    sus.hangers.forEach((h, i) => {
      q.setFromAxisAngle(up, h.yaw);
      m.compose(new THREE.Vector3(h.x, WIRE_HEIGHT + 0.17, h.z), q, one);
      hangMesh.setMatrixAt(i, m);
    });
    polesMesh.castShadow = true;
    for (const im of [polesMesh, hangMesh]) {
      im.instanceMatrix.needsUpdate = true;
      im.frustumCulled = false;
    }
    const wireMesh = new THREE.Mesh(
      buildWireGeometry(net),
      new THREE.MeshStandardMaterial({ color: 0x2b211b, metalness: 0.7, roughness: 0.45 }),
    );
    wireMesh.frustumCulled = false;
    const cableMesh = new THREE.Mesh(
      buildCableGeometry(sus.cables),
      new THREE.MeshStandardMaterial({ color: 0x59615f, metalness: 0.8, roughness: 0.4 }),
    );
    cableMesh.frustumCulled = false;
    return { wires: wireMesh, poles: polesMesh, cables: cableMesh, hangers: hangMesh };
  }, [net]);
  return (
    <>
      <primitive object={wires} />
      <primitive object={cables} />
      <primitive object={poles} />
      <primitive object={hangers} />
    </>
  );
}
