import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { BIKE_LANE_HALF_WIDTH } from "../sim/bikelanes";
import { getGame, useUi } from "../store";
import { TILE_W, TILE_H } from "../sim/world";
import { viewRange } from "../view";
import { cutRailTrenches } from "./railCutout";

/** Green cycle lanes use exactly the same dedicated edges the cyclists ride. */
export function BikeLanes() {
  const { weather, quality } = useUi();
  const built = useMemo(() => {
    const chunks = new Map<string, { x: number; z: number; pos: number[]; col: number[] }>();
    const t = getGame().traffic;
    for (const e of t.net.edges) {
      if (e.id < t.bikeEdgeOffset || e.kind !== "lane") continue;
      const a = e.pts[0],
        b = e.pts[e.pts.length - 1];
      if (!a || !b) continue;
      const x = Math.round((a.x + b.x) / 2 / TILE_W) * TILE_W;
      const z = Math.round((a.z + b.z) / 2 / TILE_H) * TILE_H;
      const key = `${x}:${z}`;
      let c = chunks.get(key);
      if (!c) {
        c = { x, z, pos: [], col: [] };
        chunks.set(key, c);
      }
      const dx = (b.x - a.x) / e.len,
        dz = (b.z - a.z) / e.len;
      const strip = (offset: number, half: number, color: readonly number[]) => {
        const points = [-1, 1].flatMap((side) => [
          [a.x - dz * (offset + side * half), a.z + dx * (offset + side * half)],
          [b.x - dz * (offset + side * half), b.z + dx * (offset + side * half)],
        ]);
        for (const i of [0, 1, 3, 0, 3, 2]) {
          const p = points[i];
          if (!p) continue;
          c!.pos.push(p[0] ?? 0, 0.015, p[1] ?? 0);
          c!.col.push(...color);
        }
      };
      strip(0, BIKE_LANE_HALF_WIDTH, [0.045, 0.26, 0.12]);
      strip(-BIKE_LANE_HALF_WIDTH, 0.04, [0.7, 0.7, 0.65]);
      strip(BIKE_LANE_HALF_WIDTH, 0.04, [0.7, 0.7, 0.65]);
    }
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.95,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2.5,
      polygonOffsetUnits: -2.5,
    });
    material.onBeforeCompile = cutRailTrenches;
    const meshes = [...chunks.values()].map((c) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(c.pos, 3));
      geometry.setAttribute("color", new THREE.Float32BufferAttribute(c.col, 3));
      geometry.computeVertexNormals();
      return { mesh: new THREE.Mesh(geometry, material), x: c.x, z: c.z };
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
    <group name="Dedicated bicycle lanes">
      {built.meshes.map((c, i) => (
        <primitive key={i} object={c.mesh} />
      ))}
    </group>
  );
}
