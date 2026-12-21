import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";

import { BUS_LANE_HALF_WIDTH, BUS_LANE_MARK_EVERY, isBusLane } from "../sim/buslanes";
import type { Network } from "../sim/network";
import { TILE_H, TILE_W } from "../sim/world";
import { useUi } from "../store";
import { viewRange } from "../view";
import { cutRailTrenches } from "./railCutout";

/** Same measured asphalt surface as lane markings; depth offset, not an air gap, separates paint. */
const PAINT_Y = 0.015;

/** Red paint with BUS ONLY lettering; the picture repeats along the lane and reads from the driver's seat. */
function makePaint(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 1024;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#9c2f27";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // worn patches so the paint does not look like a flat ribbon
    for (let i = 0; i < 260; i++) {
      ctx.fillStyle = i % 2 ? "rgba(60,20,18,0.16)" : "rgba(190,90,80,0.12)";
      ctx.fillRect((i * 53) % 128, (i * 197) % 1024, 6 + (i % 5) * 4, 3 + (i % 7) * 5);
    }
    ctx.fillStyle = "#ece7dc";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    // road lettering is stretched along the road, and the nearer word comes first
    ctx.save();
    ctx.translate(64, 600);
    ctx.scale(1, 3.2);
    ctx.font = 'bold 44px "Helvetica Neue", Helvetica, Arial, sans-serif';
    ctx.fillText("BUS", 0, 28);
    ctx.fillText("ONLY", 0, -28);
    ctx.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** The red BUS ONLY lanes, drawn one district at a time. */
export function BusLanes({ net }: { net: Network }) {
  const gl = useThree((s) => s.gl);
  const { weather, quality } = useUi();
  const { chunks, material, texture } = useMemo(() => {
    const texture = makePaint();
    texture.anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
    const material = new THREE.MeshStandardMaterial({
      map: texture,
      roughness: 0.92,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1.5,
      polygonOffsetUnits: -1.5,
    });
    material.onBeforeCompile = cutRailTrenches;
    const builders = new Map<
      string,
      { x: number; z: number; pos: number[]; uv: number[]; idx: number[] }
    >();
    for (const e of net.edges) {
      const a = e.pts[0];
      const b = e.pts[e.pts.length - 1];
      if (!a || !b || !isBusLane(e)) continue;
      const ix = Math.round((a.x + b.x) / 2 / TILE_W);
      const iz = Math.round((a.z + b.z) / 2 / TILE_H);
      const key = `${ix}:${iz}`;
      let c = builders.get(key);
      if (!c) {
        c = { x: ix * TILE_W, z: iz * TILE_H, pos: [], uv: [], idx: [] };
        builders.set(key, c);
      }
      const dx = (b.x - a.x) / e.len;
      const dz = (b.z - a.z) / e.len;
      // the driver's right is (-dz, dx)
      const rx = -dz * BUS_LANE_HALF_WIDTH;
      const rz = dx * BUS_LANE_HALF_WIDTH;
      const base = c.pos.length / 3;
      const reps = Math.max(1, Math.round(e.len / BUS_LANE_MARK_EVERY));
      c.pos.push(
        a.x - rx,
        PAINT_Y,
        a.z - rz,
        a.x + rx,
        PAINT_Y,
        a.z + rz,
        b.x + rx,
        PAINT_Y,
        b.z + rz,
        b.x - rx,
        PAINT_Y,
        b.z - rz,
      );
      c.uv.push(0, 0, 1, 0, 1, reps, 0, reps);
      c.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    const chunks = [...builders.values()].map((c) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(c.pos, 3));
      g.setAttribute(
        "normal",
        new THREE.Float32BufferAttribute(
          c.pos.map((_, i) => (i % 3 === 1 ? 1 : 0)),
          3,
        ),
      );
      g.setAttribute("uv", new THREE.Float32BufferAttribute(c.uv, 2));
      g.setIndex(c.idx);
      const mesh = new THREE.Mesh(g, material);
      mesh.receiveShadow = true;
      return { x: c.x, z: c.z, mesh };
    });
    return { chunks, material, texture };
  }, [gl, net]);
  useEffect(
    () => () => {
      for (const c of chunks) c.mesh.geometry.dispose();
      material.dispose();
      texture.dispose();
    },
    [chunks, material, texture],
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
