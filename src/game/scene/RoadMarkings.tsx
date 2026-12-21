import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";

import { roadMarkings } from "../sim/roadmarkings";
import { TILE_W, TILE_H } from "../sim/world";
import { useUi } from "../store";
import { viewRange } from "../view";
import { cutRailTrenches } from "./railCutout";

/** Measured flat asphalt surface of the city model; depth offset keeps coplanar paint visible. */
const MARK_Y = 0.015;

/** Lane dividers, double yellow center lines, stop bars and zebra crossings, batched by district. */
export function RoadMarkings() {
  const { weather, quality } = useUi();
  const built = useMemo(() => {
    const chunks = new Map<string, { x: number; z: number; pos: number[]; col: number[] }>();
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.98,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      side: THREE.DoubleSide,
    });
    material.onBeforeCompile = cutRailTrenches;
    for (const m of roadMarkings()) {
      const x = Math.round(m.x / TILE_W) * TILE_W,
        z = Math.round(m.z / TILE_H) * TILE_H,
        key = `${x}:${z}`;
      let c = chunks.get(key);
      if (!c) {
        c = { x, z, pos: [], col: [] };
        chunks.set(key, c);
      }
      if (m.arrowHeading !== undefined) {
        const angle = (m.arrowHeading * Math.PI) / 2,
          fx = Math.sin(angle),
          fz = Math.cos(angle),
          rx = -fz,
          rz = fx;
        const triangle = (points: number[][]) => {
          for (const [u = 0, v = 0] of points)
            c?.pos.push(m.x + rx * u + fx * v, MARK_Y, m.z + rz * u + fz * v);
          for (let i = 0; i < 3; i++) c?.col.push(0.72, 0.72, 0.68);
        };
        triangle([
          [-0.15, -2],
          [0.15, -2],
          [0.15, 0.8],
        ]);
        triangle([
          [-0.15, -2],
          [0.15, 0.8],
          [-0.15, 0.8],
        ]);
        triangle([
          [-0.7, 0.4],
          [0, 2],
          [0.7, 0.4],
        ]);
        continue;
      }
      const x0 = m.x - m.w / 2,
        x1 = m.x + m.w / 2,
        z0 = m.z - m.d / 2,
        z1 = m.z + m.d / 2;
      c.pos.push(
        x0,
        MARK_Y,
        z0,
        x1,
        MARK_Y,
        z1,
        x1,
        MARK_Y,
        z0,
        x0,
        MARK_Y,
        z0,
        x0,
        MARK_Y,
        z1,
        x1,
        MARK_Y,
        z1,
      );
      const color = new THREE.Color(m.yellow ? "#d8b544" : "#d5d3c7");
      for (let i = 0; i < 6; i++) c.col.push(color.r, color.g, color.b);
    }
    const meshes = [...chunks.values()].map((c) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(c.pos, 3));
      geo.setAttribute("color", new THREE.Float32BufferAttribute(c.col, 3));
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, material);
      mesh.receiveShadow = true;
      return { mesh, x: c.x, z: c.z };
    });
    return { meshes, material };
  }, []);
  useEffect(
    () => () => {
      built.meshes.forEach((c) => c.mesh.geometry.dispose());
      built.material.dispose();
    },
    [built],
  );
  useFrame(({ camera }) => {
    const r = viewRange(weather, quality) + Math.hypot(TILE_W, TILE_H) / 2;
    for (const c of built.meshes)
      c.mesh.visible = Math.hypot(camera.position.x - c.x, camera.position.z - c.z) < r;
  });
  return (
    <group name="Road lane markings">
      {built.meshes.map((c, i) => (
        <primitive key={i} object={c.mesh} />
      ))}
    </group>
  );
}
