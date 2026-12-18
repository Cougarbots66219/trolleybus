import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";

import { POLE_SPACING, WIRE_HEIGHT } from "../sim/bus";
import { type Network, type Sample, pointAt } from "../sim/network";
import { TERMINAL_CEILING } from "../sim/terminal";
import { AVENUES, STREETS, TILE_W, TILE_H, type RoadSpec } from "../sim/world";
import { getGame, useUi } from "../store";
import { viewRange } from "../view";

const WIRE_R = 0.02;
const CABLE_R = 0.02;
const POLE_H = 7.5;
/** Height where span cables are tied to the poles, and where they carry the wire hangers. */
const HANG_Y = WIRE_HEIGHT + 0.32;
// spans run nearly level across the street, only a little above the wires they carry
const TIE_Y = HANG_Y + 0.85;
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
  /** strain insulators set into the cables next to the wires */
  insulators: { p: V3; yaw: number }[];
  /** the short curve pieces that join the straight pieces of wire on a corner */
  curvePieces: { x: number; z: number; yaw: number }[];
}

/** Points of a slack cable from a to b (a left out), drooping by `sag` in the middle. */
function slack(a: V3, b: V3, sag: number): V3[] {
  const out: V3[] = [];
  const N = 5;
  for (let i = 1; i <= N; i++) {
    const t = i / N;
    out.push([
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t),
      a[2] + (b[2] - a[2]) * t,
    ]);
  }
  return out;
}

const nearestRoad = (roads: RoadSpec[], c: number): RoadSpec | undefined =>
  roads.reduce<RoadSpec | undefined>(
    (best, r) => (!best || Math.abs(r.c - c) < Math.abs(best.c - c) ? r : best),
    undefined,
  );

/** A span from kerb pole to kerb pole across a road; `us` are the wire positions across it. */
function addSpan(
  out: Suspension,
  alongX: boolean,
  fixed: number,
  centre: number,
  reach: number,
  us: number[],
) {
  const at = (u: number, y: number): V3 =>
    alongX ? [centre + u, y, fixed] : [fixed, y, centre + u];
  const sorted = [...us].sort((a, b) => a - b);
  const marks: V3[] = [at(-reach, TIE_Y), ...sorted.map((u) => at(u, HANG_Y)), at(reach, TIE_Y)];
  const line: V3[] = [marks[0] ?? at(-reach, TIE_Y)];
  for (let i = 1; i < marks.length; i++) {
    const a = marks[i - 1];
    const b = marks[i];
    if (!a || !b) continue;
    const gap = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (gap > 1.5) line.push(...slack(a, b, Math.min(0.3, gap * 0.03)));
    else line.push(b);
  }
  out.cables.push(line);
  const yaw = alongX ? 0 : Math.PI / 2;
  for (const u of sorted) {
    const p = at(u, 0);
    out.hangers.push({ x: p[0], z: p[2], yaw });
  }
  const lo = sorted[0];
  const hi = sorted[sorted.length - 1];
  if (lo !== undefined && hi !== undefined) {
    for (const u of [lo - 0.9, hi + 0.9]) {
      if (Math.abs(u) < reach - 0.6) out.insulators.push({ p: at(u, HANG_Y + 0.07), yaw });
    }
  }
}

function buildSuspension(net: Network): Suspension {
  const out: Suspension = { poles: [], cables: [], hangers: [], insulators: [], curvePieces: [] };
  const s: Sample = { x: 0, z: 0, tx: 0, tz: 1 };
  // Transit centers: inside the hall the wires hang from the ceiling; the curves through the doors
  // are tied back to the facade. The street lane past the doors keeps ordinary street spans.
  const terminalEdges = new Set<number>();
  for (const t of getGame().terminals) {
    const site = t.site;
    for (const id of t.edges) {
      const e = net.edges[id];
      if (!e) continue;
      if (e.pts.every((p) => p.z > site.maxZ)) continue;
      terminalEdges.add(id);
      const count = Math.max(1, Math.round(e.len / 7));
      for (let i = 0; i < count; i++) {
        pointAt(e, ((i + 0.5) / count) * e.len, s);
        const nx = -s.tz,
          nz = s.tx;
        const yaw = Math.atan2(s.tx, s.tz);
        for (const side of [-1, 1])
          out.hangers.push({
            x: s.x + nx * side * POLE_SPACING,
            z: s.z + nz * side * POLE_SPACING,
            yaw,
          });
        if (s.z < site.maxZ - 0.5) {
          // a trapeze: two drop rods from the ceiling carrying a short bar over both wires
          const half = POLE_SPACING + 0.4;
          const at = (u: number, y: number): V3 => [s.x + nx * u, y, s.z + nz * u];
          out.cables.push([
            at(-half - 0.35, TERMINAL_CEILING),
            at(-half, HANG_Y),
            at(half, HANG_Y),
            at(half + 0.35, TERMINAL_CEILING),
          ]);
        } else {
          const from: V3 = [s.x, HANG_Y, s.z];
          const to: V3 = [s.x, TERMINAL_CEILING + 0.6, site.maxZ];
          out.cables.push([from, ...slack(from, to, 0.1)]);
        }
      }
      for (const j of e.joints)
        for (const side of [-1, 1])
          out.curvePieces.push({
            x: j.x - j.tz * side * POLE_SPACING,
            z: j.z + j.tx * side * POLE_SPACING,
            yaw: Math.atan2(j.tx, j.tz),
          });
    }
  }

  // spans along the blocks, every ~30 m, skipping the mouths of side streets
  for (const e of net.edges) {
    if (e.kind !== "lane" || terminalEdges.has(e.id)) continue;
    const onAvenue = e.heading % 2 === 0;
    const start = e.pts[0];
    if (!start) continue;
    const road = nearestRoad(onAvenue ? AVENUES : STREETS, onAvenue ? start.x : start.z);
    if (!road) continue;
    // where this lane's wires hang across the road; a turning loop has wires one way only
    const own = (onAvenue ? start.x : start.z) - road.c;
    pointAt(e, e.len / 2, s);
    const mid = onAvenue ? s.z : s.x;
    const twin = net.edges.some((o) => {
      const p = o.pts[0];
      const q = o.pts[o.pts.length - 1];
      if (o.kind !== "lane" || o.heading !== (e.heading + 2) % 4 || !p || !q) return false;
      return (
        Math.abs((onAvenue ? p.x : p.z) - road.c + own) < 0.5 &&
        Math.abs((onAvenue ? p.z + q.z : p.x + q.x) / 2 - mid) < 2
      );
    });
    if (twin && e.heading > 1) continue;
    const wires = twin
      ? [-own - POLE_SPACING, -own + POLE_SPACING, own - POLE_SPACING, own + POLE_SPACING]
      : [own - POLE_SPACING, own + POLE_SPACING];
    const reach = road.w / 2 + POLE_BACK;
    const count = Math.max(1, Math.round(e.len / 30));
    for (let i = 0; i < count; i++) {
      pointAt(e, ((i + 0.5) / count) * e.len, s);
      const along = onAvenue ? s.z : s.x;
      if ((onAvenue ? STREETS : AVENUES).some((r) => Math.abs(along - r.c) < r.w / 2 + 1.5))
        continue;
      addSpan(out, onAvenue, along, road.c, reach, wires);
      for (const u of [-reach, reach]) {
        out.poles.push(onAvenue ? { x: road.c + u, z: along } : { x: along, z: road.c + u });
      }
    }
  }

  // junctions
  net.junctions.forEach((j, jid) => {
    const inside = net.edges.filter((e) => e.junction === jid);
    if (!inside.length) return;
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
    // a square of spans around the junction carries the wires that run straight through
    const acrossAvenue: number[] = [];
    const acrossStreet: number[] = [];
    for (const e of inside) {
      const p = e.pts[0];
      if (e.kind !== "straight" || !p) continue;
      if (e.heading % 2 === 0)
        acrossAvenue.push(p.x - j.x - POLE_SPACING, p.x - j.x + POLE_SPACING);
      else acrossStreet.push(p.z - j.z - POLE_SPACING, p.z - j.z + POLE_SPACING);
    }
    for (const side of [-1, 1]) {
      if (acrossAvenue.length) addSpan(out, true, j.z + side * b, j.x, a, acrossAvenue);
      if (acrossStreet.length) addSpan(out, false, j.x + side * a, j.z, b, acrossStreet);
    }
    // pull-offs hold each curve out towards the corner pole on the outside of the bend
    for (const e of inside) {
      if (e.kind === "straight") continue;
      for (const sample of e.joints) {
        const nx = -sample.tz;
        const nz = sample.tx;
        for (const side of [-1, 1]) {
          out.curvePieces.push({
            x: sample.x + nx * side * POLE_SPACING,
            z: sample.z + nz * side * POLE_SPACING,
            yaw: Math.atan2(sample.tx, sample.tz),
          });
        }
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
        const from: V3 = [sample.x, HANG_Y - 0.12, sample.z];
        const to: V3 = [best.x, TIE_Y, best.z];
        const run = Math.hypot(best.x - sample.x, best.z - sample.z) || 1;
        out.cables.push([from, ...slack(from, to, Math.min(0.35, run * 0.025))]);
        const yaw = Math.atan2(-(best.z - sample.z), best.x - sample.x);
        const f = Math.min(0.4, 1.1 / run);
        out.insulators.push({
          p: [
            sample.x + (best.x - sample.x) * f,
            HANG_Y - 0.1 + (TIE_Y - HANG_Y) * f,
            sample.z + (best.z - sample.z) * f,
          ],
          yaw,
        });
        out.hangers.push({
          x: sample.x,
          z: sample.z,
          yaw: Math.atan2(-(best.z - sample.z), best.x - sample.x),
        });
      }
    }
  });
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

function WireChunk({ net, x, z }: { net: Network; x: number; z: number }) {
  const ref = useRef<THREE.Group>(null);
  const { weather, quality } = useUi();
  useFrame(({ camera }) => {
    if (!ref.current) return;
    const dx = Math.max(0, Math.abs(camera.position.x - x) - TILE_W);
    const dz = Math.max(0, Math.abs(camera.position.z - z) - TILE_H);
    ref.current.visible = dx * dx + dz * dz < (viewRange(weather, quality) + 20) ** 2;
  });
  const { wires, poles, cables, hangers, insulators, curvePieces } = useMemo(() => {
    const sus = buildSuspension(net);
    const poleMat = new THREE.MeshStandardMaterial({
      color: 0x3d4a45,
      metalness: 0.6,
      roughness: 0.5,
    });
    const polesMesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.1, 0.17, POLE_H, 8),
      poleMat,
      sus.poles.length,
    );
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
    const insMesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.055, 0.055, 0.28, 8).rotateZ(Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x6b3f2a, roughness: 0.35 }),
      sus.insulators.length,
    );
    sus.insulators.forEach((n, i) => {
      q.setFromAxisAngle(up, n.yaw);
      m.compose(new THREE.Vector3(n.p[0], n.p[1], n.p[2]), q, one);
      insMesh.setMatrixAt(i, m);
    });
    // curve pieces: chunky bronze runners clamped under the wire where two straight pieces meet
    const pieceMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.07, 0.1, 2),
      new THREE.MeshStandardMaterial({ color: 0x7a5a2e, metalness: 0.8, roughness: 0.4 }),
      sus.curvePieces.length,
    );
    sus.curvePieces.forEach((c, i) => {
      q.setFromAxisAngle(up, c.yaw);
      m.compose(new THREE.Vector3(c.x, WIRE_HEIGHT + 0.06, c.z), q, one);
      pieceMesh.setMatrixAt(i, m);
    });
    polesMesh.castShadow = true;
    for (const im of [polesMesh, hangMesh, insMesh, pieceMesh]) {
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
    return {
      wires: wireMesh,
      poles: polesMesh,
      cables: cableMesh,
      hangers: hangMesh,
      insulators: insMesh,
      curvePieces: pieceMesh,
    };
  }, [net]);
  return (
    <group ref={ref}>
      <primitive object={wires} />
      <primitive object={cables} />
      <primitive object={poles} />
      <primitive object={hangers} />
      <primitive object={insulators} />
      <primitive object={curvePieces} />
    </group>
  );
}

/** Draw only nearby wire districts rather than the entire enlarged network every frame. */
export function Wires({ net }: { net: Network }) {
  const chunks = useMemo(() => {
    const groups = new Map<string, { x: number; z: number; edges: Network["edges"] }>();
    for (const e of net.edges) {
      const mid = e.pts[Math.floor(e.pts.length / 2)];
      const j = net.junctions[e.junction];
      const p = j ?? mid;
      if (!p) continue;
      const ix = Math.round(p.x / TILE_W);
      const iz = Math.round(p.z / TILE_H);
      const key = `${ix}:${iz}`;
      let chunk = groups.get(key);
      if (!chunk) {
        chunk = { x: ix * TILE_W, z: iz * TILE_H, edges: [] };
        groups.set(key, chunk);
      }
      chunk.edges.push(e);
    }
    return [...groups.entries()].map(([key, c]) => ({
      key,
      x: c.x,
      z: c.z,
      net: { ...net, edges: c.edges },
    }));
  }, [net]);
  return (
    <>
      {chunks.map((c) => (
        <WireChunk key={c.key} net={c.net} x={c.x} z={c.z} />
      ))}
    </>
  );
}
