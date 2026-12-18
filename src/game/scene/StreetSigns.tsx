import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";

import { NAMED_AVENUES, NAMED_STREETS } from "../sim/streets";
import { TILE_H, TILE_W } from "../sim/world";
import { useUi } from "../store";
import { viewRange } from "../view";

// One picture holds every name plate; each sign blade shows its own cell of it.
const COLS = 5;
const CELL_W = 384;
const CELL_H = 80;
const BLADE_HALF = 1.25;
const BLADE_H = 0.52;
const POST_H = 5.2;
const POST_HALF = 0.04;
const AVENUE_BLADE_Y = 4.9;
const STREET_BLADE_Y = 4.3;
/** How far behind the kerb the sign post stands. */
const POST_BACK = 2;

interface Atlas {
  texture: THREE.CanvasTexture;
  /** [u0, v0, u1, v1] of a name's plate */
  cell: Map<string, [number, number, number, number]>;
  post: [number, number];
}

function makeAtlas(names: string[]): Atlas {
  const rows = Math.ceil((names.length + 1) / COLS);
  const canvas = document.createElement("canvas");
  canvas.width = COLS * CELL_W;
  canvas.height = rows * CELL_H;
  const ctx = canvas.getContext("2d");
  const cell = new Map<string, [number, number, number, number]>();
  const place = (i: number) => ({ x: (i % COLS) * CELL_W, y: Math.floor(i / COLS) * CELL_H });
  const uv = (x: number, y: number): [number, number] => [x / canvas.width, 1 - y / canvas.height];
  if (ctx) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    names.forEach((name, i) => {
      const { x, y } = place(i);
      ctx.fillStyle = "#0b6b3a";
      ctx.fillRect(x, y, CELL_W, CELL_H);
      ctx.strokeStyle = "#f4f6f2";
      ctx.lineWidth = 4;
      ctx.strokeRect(x + 6, y + 6, CELL_W - 12, CELL_H - 12);
      ctx.fillStyle = "#f4f6f2";
      let size = 46;
      do {
        ctx.font = `bold ${size}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
        size -= 2;
      } while (ctx.measureText(name).width > CELL_W - 44 && size > 18);
      ctx.fillText(name, x + CELL_W / 2, y + CELL_H / 2 + 2);
    });
    const p = place(names.length);
    ctx.fillStyle = "#7d858a";
    ctx.fillRect(p.x, p.y, CELL_W, CELL_H);
  }
  names.forEach((name, i) => {
    const { x, y } = place(i);
    // stay a pixel inside the plate so neighbouring plates never bleed in
    const [u0, v1] = uv(x + 1, y + 1);
    const [u1, v0] = uv(x + CELL_W - 1, y + CELL_H - 1);
    cell.set(name, [u0, v0, u1, v1]);
  });
  const p = place(names.length);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return { texture, cell, post: uv(p.x + CELL_W / 2, p.y + CELL_H / 2) };
}

class SignBuilder {
  pos: number[] = [];
  nor: number[] = [];
  uvs: number[] = [];
  idx: number[] = [];

  /** A flat panel centred on (x, y, z), facing (nx, nz), `half` wide each way and `h` tall. */
  panel(
    x: number,
    y: number,
    z: number,
    nx: number,
    nz: number,
    half: number,
    h: number,
    uv: [number, number, number, number],
  ) {
    // to someone facing the panel, "right" is (nz, -nx): text then reads left to right
    const rx = nz;
    const rz = -nx;
    const base = this.pos.length / 3;
    const [u0, v0, u1, v1] = uv;
    this.pos.push(
      x - rx * half,
      y - h / 2,
      z - rz * half,
      x + rx * half,
      y - h / 2,
      z + rz * half,
      x + rx * half,
      y + h / 2,
      z + rz * half,
      x - rx * half,
      y + h / 2,
      z - rz * half,
    );
    this.uvs.push(u0, v0, u1, v0, u1, v1, u0, v1);
    for (let i = 0; i < 4; i++) this.nor.push(nx, 0, nz);
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** A sign post with the avenue's name on the upper blade and the street's on the lower one. */
  sign(
    x: number,
    z: number,
    avenue: [number, number, number, number],
    street: [number, number, number, number],
    post: [number, number],
  ) {
    const grey: [number, number, number, number] = [post[0], post[1], post[0], post[1]];
    for (const [nx, nz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      this.panel(
        x + nx * POST_HALF,
        POST_H / 2,
        z + nz * POST_HALF,
        nx,
        nz,
        POST_HALF,
        POST_H,
        grey,
      );
    }
    // each blade runs along the road it names and reads from both sides
    for (const side of [1, -1]) {
      this.panel(x + side * 0.012, AVENUE_BLADE_Y, z, side, 0, BLADE_HALF, BLADE_H, avenue);
      this.panel(x, STREET_BLADE_Y, z + side * 0.012, 0, side, BLADE_HALF, BLADE_H, street);
    }
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setIndex(this.idx);
    return g;
  }
}

/** Street name signs on two opposite corners of every crossing, drawn one district at a time. */
export function StreetSigns() {
  const gl = useThree((s) => s.gl);
  const { weather, quality } = useUi();
  const { chunks, material, atlas } = useMemo(() => {
    const atlas = makeAtlas([...NAMED_AVENUES, ...NAMED_STREETS].map((r) => r.name));
    atlas.texture.anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
    const material = new THREE.MeshStandardMaterial({
      map: atlas.texture,
      roughness: 0.6,
      emissive: 0xffffff,
      emissiveMap: atlas.texture,
      emissiveIntensity: 0.16,
    });
    const builders = new Map<string, { x: number; z: number; b: SignBuilder }>();
    for (const a of NAMED_AVENUES) {
      for (const s of NAMED_STREETS) {
        const ix = Math.round(a.c / TILE_W);
        const iz = Math.round(s.c / TILE_H);
        const key = `${ix}:${iz}`;
        let chunk = builders.get(key);
        if (!chunk) {
          chunk = { x: ix * TILE_W, z: iz * TILE_H, b: new SignBuilder() };
          builders.set(key, chunk);
        }
        const au = atlas.cell.get(a.name);
        const su = atlas.cell.get(s.name);
        if (!au || !su) continue;
        for (const side of [1, -1]) {
          chunk.b.sign(
            a.c + side * (a.w / 2 + POST_BACK),
            s.c + side * (s.w / 2 + POST_BACK),
            au,
            su,
            atlas.post,
          );
        }
      }
    }
    const chunks = [...builders.values()].map((c) => {
      const mesh = new THREE.Mesh(c.b.geometry(), material);
      mesh.receiveShadow = true;
      return { x: c.x, z: c.z, mesh };
    });
    return { chunks, material, atlas };
  }, [gl]);
  useEffect(
    () => () => {
      for (const c of chunks) c.mesh.geometry.dispose();
      material.dispose();
      atlas.texture.dispose();
    },
    [chunks, material, atlas],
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
