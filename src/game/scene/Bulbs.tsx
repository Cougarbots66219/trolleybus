import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";

import { cityBulbs } from "../sim/game";
import { TILE_H, TILE_W } from "../sim/world";
import { useUi } from "../store";
import { viewRange } from "../view";

/** Level with the sidewalks of the city model. */
const BULB_TOP = 0.2;
const TOP = [0.62, 0.6, 0.55] as const;
const KERB = [0.42, 0.41, 0.39] as const;

/** The sidewalk bulge-outs at stops and corners: raised concrete slabs, drawn one district at a time. */
export function Bulbs() {
  const { weather, quality } = useUi();
  const { chunks, material } = useMemo(() => {
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.95,
      side: THREE.DoubleSide,
    });
    const builders = new Map<
      string,
      { x: number; z: number; pos: number[]; nor: number[]; col: number[]; idx: number[] }
    >();
    for (const bulb of cityBulbs()) {
      const first = bulb.pts[0];
      if (!first) continue;
      const ix = Math.round(first.x / TILE_W);
      const iz = Math.round(first.z / TILE_H);
      const key = `${ix}:${iz}`;
      let c = builders.get(key);
      if (!c) {
        c = { x: ix * TILE_W, z: iz * TILE_H, pos: [], nor: [], col: [], idx: [] };
        builders.set(key, c);
      }
      const n = bulb.pts.length;
      // the top, as a fan round the first corner
      const top = c.pos.length / 3;
      for (const p of bulb.pts) {
        c.pos.push(p.x, BULB_TOP, p.z);
        c.nor.push(0, 1, 0);
        c.col.push(...TOP);
      }
      // wound so that the top faces up, whichever way round the outline runs
      const a = bulb.pts[1] ?? first;
      const b = bulb.pts[2] ?? first;
      const up = (a.z - first.z) * (b.x - first.x) - (a.x - first.x) * (b.z - first.z) > 0;
      for (let i = 1; i < n - 1; i++)
        c.idx.push(top, top + (up ? i : i + 1), top + (up ? i + 1 : i));
      // the kerb faces
      for (let i = 0; i < n; i++) {
        const p = bulb.pts[i];
        const q = bulb.pts[(i + 1) % n];
        if (!p || !q) continue;
        const len = Math.hypot(q.x - p.x, q.z - p.z) || 1;
        // the normal matches the way the face is wound; the material is lit from both sides
        const nx = -(q.z - p.z) / len;
        const nz = (q.x - p.x) / len;
        const base = c.pos.length / 3;
        c.pos.push(p.x, 0, p.z, q.x, 0, q.z, q.x, BULB_TOP, q.z, p.x, BULB_TOP, p.z);
        for (let k = 0; k < 4; k++) {
          c.nor.push(nx, 0, nz);
          c.col.push(...KERB);
        }
        c.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    }
    const chunks = [...builders.values()].map((c) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(c.pos, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(c.nor, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(c.col, 3));
      g.setIndex(c.idx);
      const mesh = new THREE.Mesh(g, material);
      mesh.receiveShadow = true;
      return { x: c.x, z: c.z, mesh };
    });
    return { chunks, material };
  }, []);
  useEffect(
    () => () => {
      for (const c of chunks) c.mesh.geometry.dispose();
      material.dispose();
    },
    [chunks, material],
  );
  useFrame(({ camera }) => {
    const range = viewRange(weather, quality) + 20;
    for (const c of chunks) {
      const dx = Math.max(0, Math.abs(camera.position.x - c.x) - TILE_W);
      const dz = Math.max(0, Math.abs(camera.position.z - c.z) - TILE_H);
      c.mesh.visible = dx * dx + dz * dz < range * range;
    }
  });
  return (
    <>
      {chunks.map((c, i) => (
        <primitive key={i} object={c.mesh} />
      ))}
    </>
  );
}
