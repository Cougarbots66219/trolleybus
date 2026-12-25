import { useFrame } from "@react-three/fiber";
import { Suspense, useMemo, useRef, useEffect } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { TramModel } from "./TramModel";
import { RailCurveSpans, RailWires } from "./RailWires";
import {
  railPoint,
  railHeight,
  railCurve,
  railStationAt,
  railTunnelEnclosed,
  railViaductSupports,
  RAIL_BOARDING_HEIGHT,
  RAIL_OFFSET,
  RAIL_PLATFORM_CROWD,
  RAIL_PLATFORM_EDGE,
  RAIL_STATION_HALF_LENGTH,
  RAIL_STREET_PLATFORM,
  RAIL_SURFACE,
  RAIL_TRANSIT_LANE_RUN,
  RAIL_TRANSIT_LANE_SIDES,
  type RailLine,
  type RailStop,
} from "../sim/rail";
import { getGame, getUi } from "../store";
import { viewRange } from "../view";
const LINE_COLOR: Record<string, string> = { J: "#2f8fb8", K: "#8a5cc2" };
function concreteFinish(shader: THREE.WebGLProgramParametersWithUniforms) {
  shader.vertexShader = `varying vec3 vTunnelSurface;\n${shader.vertexShader}`.replace(
    "#include <begin_vertex>",
    "#include <begin_vertex>\nvTunnelSurface = position;",
  );
  shader.fragmentShader = `varying vec3 vTunnelSurface;\n${shader.fragmentShader}`.replace(
    "#include <color_fragment>",
    `#include <color_fragment>
     float grain = fract(sin(dot(floor(vTunnelSurface * 85.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
     float mottling = sin(vTunnelSurface.x * 2.7 + sin(vTunnelSurface.z * 1.9)) * sin(vTunnelSurface.y * 3.1);
     float joint = step(0.985, fract(vTunnelSurface.y * 0.8));
     diffuseColor.rgb *= 0.92 + grain * 0.12 + mottling * 0.045 - joint * 0.12;`,
  );
}
/** One stretch of a single track. In a tunnel each track builds its own (right-hand) half. */
function TrackChunk({ line, from, to }: { line: RailLine; from: number; to: number }) {
  const ref = useRef<THREE.Group>(null);
  const meshes = useMemo(() => {
    // Merge repeated details per district, not one draw call per sleeper or lamp.
    const parts: THREE.BufferGeometry[][] = Array.from({ length: 7 }, () => []);
    // `left` is metres to the left of the track centre; the tunnel centre line is at +RAIL_OFFSET.
    const localBox = (
      material: number,
      s: number,
      left: number,
      height: number,
      w: number,
      h: number,
      length: number,
      roll = 0,
      followGrade = true,
    ) => {
      const p = railPoint(line, s);
      const pitch = Math.atan(railHeight(line, s + 0.5) - railHeight(line, s - 0.5));
      const b = new THREE.BoxGeometry(w, h, length);
      if (material !== 0 && material !== 2) {
        // Baked pools of light keep the underground readable without hundreds of lights.
        const pos = b.getAttribute("position"),
          colors: number[] = [];
        for (let i = 0; i < pos.count; i++) {
          const at = s + pos.getZ(i),
            up = height + pos.getY(i);
          const lampDistance = Math.abs(((((at - 2.5) % 20) + 20) % 20) - 10);
          const pool = Math.exp(-(((10 - lampDistance) / 5) ** 2));
          const grit = Math.sin(at * 31.3 + up * 11.1 + left * 19.7);
          const shade = 0.42 + 0.35 * pool + 0.04 * grit;
          const stain = material === 1 && up < 0.8 ? 0.7 : 1;
          colors.push(shade * stain, shade * stain * 0.98, shade * stain * 0.94);
        }
        b.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
      }
      b.rotateZ(roll);
      if (followGrade) b.rotateX(-pitch);
      b.rotateY(p.heading);
      b.translate(p.x + Math.cos(p.heading) * left, p.y + height, p.z - Math.sin(p.heading) * left);
      parts[material]?.push(b);
    };
    const C = RAIL_OFFSET;
    for (const pier of railViaductSupports(line)) {
      if (pier.s < from || pier.s >= to) continue;
      const ground = RAIL_SURFACE - railHeight(line, pier.s);
      localBox(1, pier.s, C, (ground - 0.65) / 2, 0.85, -ground - 0.65, 1.2, 0, false);
      localBox(1, pier.s, C - 2.5, -0.85, 5, 0.3, 1.5);
    }
    const arch = (s: number, length: number, rib: boolean) => {
      for (let k = 8; k < 16; k++) {
        const a = (k * Math.PI) / 16,
          b = ((k + 1) * Math.PI) / 16;
        const x1 = 3.6 * Math.cos(a),
          y1 = 3.15 + 2.55 * Math.sin(a);
        const x2 = 3.6 * Math.cos(b),
          y2 = 3.15 + 2.55 * Math.sin(b);
        localBox(
          rib ? 5 : 1,
          s,
          C + (x1 + x2) / 2,
          (y1 + y2) / 2 - (rib ? 0.08 : 0),
          Math.hypot(x2 - x1, y2 - y1) + 0.015,
          rib ? 0.12 : 0.25,
          length,
          Math.atan2(y2 - y1, x2 - x1),
        );
      }
    };
    // The tunnel shell must meet each station's end wall exactly: neither poke into the hall nor stop short.
    const hallEnds = line.stations
      .filter((st) => st.underground)
      .flatMap((st) =>
        [-line.length, 0, line.length].flatMap((turn) => [
          st.s + turn - RAIL_STATION_HALF_LENGTH,
          st.s + turn + RAIL_STATION_HALF_LENGTH,
        ]),
      );
    // Likewise the roof starts exactly where the street above stops being cut away.
    const roofEdge = (a: number, b: number) => {
      const roofed = railTunnelEnclosed(line, a + 1e-3);
      if (roofed === railTunnelEnclosed(line, b - 1e-3)) return b;
      let lo = a,
        hi = b;
      for (let i = 0; i < 24; i++) {
        const m = (lo + hi) / 2;
        if (railTunnelEnclosed(line, m) === roofed) lo = m;
        else hi = m;
      }
      return hi - a > 0.02 ? hi : b;
    };
    let s = from;
    while (s < to) {
      const step = Math.min(to, s + (railCurve(line, s) || railCurve(line, s + 5) ? 2 : 5)),
        hallEnd = hallEnds.reduce((e, at) => (at > s + 1e-6 && at < e ? at : e), step),
        end = roofEdge(s, hallEnd),
        mid = (s + end) / 2,
        y = railHeight(line, mid),
        len = end - s;
      for (const side of [-0.7, 0.7]) localBox(0, mid, side, 0.06, 0.08, 0.12, len + 0.02);
      if (y > RAIL_SURFACE + 0.02) {
        // A real viaduct deck, outer parapets and median supports; roads remain underneath.
        localBox(1, mid, C - 2.5, -0.42, 5, 0.55, len + 0.03);
        for (const left of [C - 4.9, C - 0.1]) {
          localBox(5, mid, left, 0.65, 0.12, 1.25, len + 0.03);
          localBox(1, mid, left, 0.15, 0.28, 0.35, len + 0.03);
        }
        for (let sleeper = s + 0.3; sleeper < end; sleeper += 0.75)
          localBox(3, sleeper, 0, -0.055, 2.05, 0.13, 0.22);
      }
      if (y < RAIL_SURFACE - 1e-6 || railHeight(line, end) < RAIL_SURFACE - 1e-6) {
        localBox(4, mid, C - 1.75, -0.3, 3.5, 0.4, len + 0.03);
        for (let sleeper = s + 0.3; sleeper < end; sleeper += 0.75)
          localBox(3, sleeper, 0, -0.055, 2.05, 0.13, 0.22);
        if (!railStationAt(line, mid)) {
          const enclosed = railTunnelEnclosed(line, mid);
          // Open ramps get retaining walls up to a street parapet; no exposed world underside.
          const wallHeight = enclosed ? 3.3 : RAIL_SURFACE - y + 1.05;
          localBox(1, mid, C - 3.6, wallHeight / 2 - 0.15, 0.25, wallHeight, len + 0.03);
          if (enclosed) arch(mid, len, false);
          // A headwall closes the space between the arch and the street at each tunnel mouth.
          if (enclosed)
            for (const at of [s, end]) {
              const outside = at === s ? at - 0.05 : at + 0.05;
              if (railTunnelEnclosed(line, outside) || railStationAt(line, outside)) continue;
              const top = RAIL_SURFACE - railHeight(line, at) + 1.05;
              for (let k = 0; k < 8; k++) {
                const x0 = -3.6 + k * 0.45,
                  bottom = 3.15 + 2.55 * Math.sqrt(1 - (x0 / 3.6) ** 2);
                if (top > bottom)
                  localBox(1, at, C + x0 + 0.225, (top + bottom) / 2, 0.46, top - bottom, 0.3);
              }
            }
          // Low side maintenance walk leaves the tram envelope clear.
          localBox(6, mid, C - 3.15, 0.18, 0.55, 0.36, len);
          if (wallHeight > 2.4) {
            localBox(5, mid, C - 3.37, 2.1, 0.13, 0.16, len);
            for (const h of [1.5, 1.65, 1.8]) localBox(5, mid, C - 3.465, h, 0.045, 0.045, len);
          }
          if (Math.ceil(s / 10) !== Math.ceil(end / 10)) {
            if (enclosed) arch(mid, 0.12, true);
            localBox(5, mid, C - 3.42, wallHeight / 2 - 0.1, 0.12, wallHeight - 0.2, 0.12);
          }
          if (Math.ceil(s / 20) !== Math.ceil(end / 20) && wallHeight > 3.2) {
            localBox(5, mid, C - 3.35, 3.05, 0.25, 0.22, 1.5);
            localBox(2, mid, C - 3.283, 2.98, 0.22, 0.08, 1.25);
          }
        }
      }
      s = end;
    }
    const geometries = parts.map((p) => (p.length ? mergeGeometries(p) : null));
    parts.flat().forEach((p) => p.dispose());
    return geometries;
  }, [line, from, to]);
  useEffect(() => () => meshes.forEach((g) => g?.dispose()), [meshes]);
  useFrame(({ camera }) => {
    const p = railPoint(line, (from + to) / 2);
    if (ref.current)
      ref.current.visible =
        Math.hypot(camera.position.x - p.x, camera.position.z - p.z) <
        viewRange(getUi().weather, getUi().quality) + 120;
  });
  return (
    <group ref={ref} name="Rail tracks and tunnel">
      {meshes.map(
        (g, i) =>
          g && (
            <mesh key={i} geometry={g} receiveShadow>
              {i === 0 ? (
                <meshStandardMaterial color="#9fa5aa" metalness={0.8} roughness={0.3} />
              ) : i === 2 ? (
                <meshBasicMaterial color="#fff0d0" toneMapped={false} />
              ) : (
                <meshBasicMaterial
                  vertexColors
                  color={
                    ["", "#a6a49b", "", "#766e60", "#6a6861", "#646e73", "#a6a29a"][i] ?? "#a6a49b"
                  }
                  {...(i === 1 || i === 4 ? { onBeforeCompile: concreteFinish } : {})}
                  side={THREE.DoubleSide}
                />
              )}
            </mesh>
          ),
      )}
    </group>
  );
}
let tiles: THREE.CanvasTexture | null = null;
/** Glazed wall tiles with grout lines, shared by every underground station. */
function tileTexture() {
  if (tiles) return tiles;
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const ctx = c.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#8f9692";
    ctx.fillRect(0, 0, 256, 256);
    for (let row = 0; row < 8; row++)
      for (let col = 0; col < 4; col++) {
        const tone = 226 + ((row * 7 + col * 13) % 5) * 4;
        ctx.fillStyle = `rgb(${tone},${tone - 3},${tone - 12})`;
        ctx.fillRect(col * 64 + (row % 2 ? 32 : 0) + 2, row * 32 + 2, 60, 28);
        ctx.fillRect(col * 64 + (row % 2 ? 32 : 0) - 254, row * 32 + 2, 60, 28);
      }
  }
  tiles = new THREE.CanvasTexture(c);
  tiles.wrapS = tiles.wrapT = THREE.RepeatWrapping;
  tiles.colorSpace = THREE.SRGBColorSpace;
  tiles.anisotropy = 8;
  return tiles;
}
const STATION_CEILING = 5.9;
let hall: (THREE.BufferGeometry | null)[] | null = null;
/**
 * The right-hand half of an underground station, in track space (+x left, +z ahead):
 * side platform, tiled back wall, beamed ceiling, centre columns, lighting, benches and exit stairs.
 * Buckets: 0 tiles, 1 pale concrete, 2 dark fittings, 3 tactile yellow, 4 lamps, 5 line band, 6 exit green.
 */
function stationHall() {
  if (hall) return hall;
  const parts: THREE.BufferGeometry[][] = Array.from({ length: 7 }, () => []);
  const L = RAIL_STATION_HALF_LENGTH,
    edge = -RAIL_PLATFORM_EDGE,
    back = -5.2,
    C = RAIL_OFFSET;
  const box = (
    m: number,
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    z0: number,
    z1: number,
  ) => {
    const b = new THREE.BoxGeometry(Math.abs(x1 - x0), y1 - y0, z1 - z0);
    b.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    parts[m]?.push(b);
  };
  // Platform with a darker edge face, tactile strip and white edge line.
  box(1, back, edge, RAIL_BOARDING_HEIGHT - 0.12, RAIL_BOARDING_HEIGHT, -L, L);
  box(2, back, edge - 0.02, -0.5, RAIL_BOARDING_HEIGHT - 0.12, -L, L);
  box(3, edge - 0.75, edge - 0.3, RAIL_BOARDING_HEIGHT, RAIL_BOARDING_HEIGHT + 0.015, -L, L);
  box(4, edge - 0.16, edge - 0.02, RAIL_BOARDING_HEIGHT, RAIL_BOARDING_HEIGHT + 0.012, -L, L);
  // Tiled back wall with the line's colour band.
  const wall = new THREE.PlaneGeometry(2 * L, STATION_CEILING - RAIL_BOARDING_HEIGHT);
  const uv = wall.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 20, uv.getY(i) * 5);
  wall.rotateY(Math.PI / 2);
  wall.translate(back, (STATION_CEILING + RAIL_BOARDING_HEIGHT) / 2, 0);
  parts[0]?.push(wall);
  box(5, back, back + 0.03, 2.95, 3.3, -L, L);
  box(5, back, back + 0.03, RAIL_BOARDING_HEIGHT, RAIL_BOARDING_HEIGHT + 0.25, -L, L);
  // Ceiling slab with cross beams and two continuous light strips.
  box(2, back - 0.3, C, STATION_CEILING, STATION_CEILING + 0.3, -L, L);
  for (let z = -L + 2.5; z < L; z += 5)
    box(2, back, C, STATION_CEILING - 0.35, STATION_CEILING, z - 0.2, z + 0.2);
  box(4, edge - 1.1, edge - 0.8, STATION_CEILING - 0.45, STATION_CEILING - 0.38, -L + 1, L - 1);
  box(4, back + 0.5, back + 0.75, STATION_CEILING - 0.45, STATION_CEILING - 0.38, -L + 1, L - 1);
  // Half of each centre column; the opposite platform builds the other half.
  for (let z = -L + 4; z < L; z += 8) {
    box(1, C - 0.28, C, -0.1, STATION_CEILING, z - 0.28, z + 0.28);
    box(5, C - 0.29, C, 1.2, 1.5, z - 0.29, z + 0.29);
  }
  // End walls close the wider hall around each tunnel mouth.
  for (const z of [-L, L]) {
    const z0 = Math.min(z, z - Math.sign(z) * 0.3),
      z1 = Math.max(z, z - Math.sign(z) * 0.3);
    box(1, back - 0.3, C - 3.6, -0.5, STATION_CEILING, z0, z1);
    for (let k = 0; k < 16; k++) {
      const x0 = -3.6 + (k * 3.6) / 16,
        x1 = x0 + 3.6 / 16;
      box(1, C + x0, C + x1, 3.15 + 2.55 * Math.sqrt(1 - (x0 / 3.6) ** 2), STATION_CEILING, z0, z1);
    }
  }
  // Benches along the wall.
  for (const z of [-11, -3, 5]) {
    box(
      2,
      back + 0.15,
      back + 0.65,
      RAIL_BOARDING_HEIGHT + 0.42,
      RAIL_BOARDING_HEIGHT + 0.5,
      z - 1.2,
      z + 1.2,
    );
    for (const leg of [-1, 1])
      box(
        2,
        back + 0.2,
        back + 0.6,
        RAIL_BOARDING_HEIGHT,
        RAIL_BOARDING_HEIGHT + 0.42,
        z + leg - 0.05,
        z + leg + 0.05,
      );
  }
  // Exit stairs climbing along the back wall, with a lit way-out sign.
  for (let k = 0; k < 14; k++)
    box(
      1,
      back,
      back + 1.6,
      RAIL_BOARDING_HEIGHT,
      RAIL_BOARDING_HEIGHT + 0.19 * (k + 1),
      11 + k * 0.32,
      11.32 + k * 0.32,
    );
  box(2, back + 1.6, back + 1.68, RAIL_BOARDING_HEIGHT, RAIL_BOARDING_HEIGHT + 3.6, 11, 15.5);
  box(2, back, back + 1.6, 3.9, STATION_CEILING, 15.4, 15.6);
  box(6, back + 0.2, back + 1.4, 3.35, 3.75, 10.9, 10.96);
  hall = parts.map((p) => {
    const g = p.length ? mergeGeometries(p) : null;
    p.forEach((b) => b.dispose());
    return g;
  });
  return hall;
}
function nameTexture(line: RailLine, stop: RailStop) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext("2d");
  if (ctx) {
    ctx.fillStyle = stop.underground ? "#f4f1e6" : "#15282c";
    ctx.fillRect(0, 0, 512, 128);
    ctx.fillStyle = LINE_COLOR[line.id] ?? "#2f8fb8";
    ctx.fillRect(0, 0, 512, 14);
    ctx.fillRect(0, 114, 512, 14);
    ctx.beginPath();
    ctx.arc(64, 64, 34, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 44px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(stop.name === "San Francisco Central" ? "J K" : line.id, 64, 80);
    ctx.textAlign = "left";
    ctx.fillStyle = stop.underground ? "#15282c" : "#ffb020";
    ctx.font = "bold 30px sans-serif";
    ctx.fillText(stop.name, 116, 74, 384);
    if (stop.name === "San Francisco Central") {
      ctx.font = "bold 18px sans-serif";
      ctx.fillText("TRANSFER · J / K · CONCOURSE ↑", 116, 100, 384);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
let tramPaint: THREE.CanvasTexture | null = null;
/** Red transit-lane paint with TRAM ONLY lettering, shared by every street stop. */
function tramLaneTexture() {
  if (tramPaint) return tramPaint;
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 1024;
  const ctx = c.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#9c2f27";
    ctx.fillRect(0, 0, 128, 1024);
    for (let i = 0; i < 260; i++) {
      ctx.fillStyle = i % 2 ? "rgba(60,20,18,0.16)" : "rgba(190,90,80,0.12)";
      ctx.fillRect((i * 53) % 128, (i * 197) % 1024, 6 + (i % 5) * 4, 3 + (i % 7) * 5);
    }
    ctx.fillStyle = "#ece7dc";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.translate(64, 512);
    ctx.scale(1, 3.2);
    ctx.font = 'bold 40px "Helvetica Neue", Helvetica, Arial, sans-serif';
    ctx.fillText("TRAM", 0, 26);
    ctx.fillText("ONLY", 0, -26);
  }
  tramPaint = new THREE.CanvasTexture(c);
  tramPaint.colorSpace = THREE.SRGBColorSpace;
  tramPaint.wrapT = THREE.RepeatWrapping;
  tramPaint.repeat.set(1, 2);
  tramPaint.anisotropy = 8;
  return tramPaint;
}
const SHIRTS = ["#c0453b", "#3f6fb5", "#d9a441", "#4f9a6c", "#7b5ea7", "#e8e4da", "#3a3f4a"];
let crowd: {
  parts: { geometry: THREE.BufferGeometry; material: THREE.Material; y: number; tint: boolean }[];
} | null = null;
/** Shared shapes for the people on every platform: legs, coat and head. */
function crowdParts() {
  return (crowd ??= {
    parts: [
      {
        geometry: new THREE.CylinderGeometry(0.13, 0.1, 0.85, 8),
        material: new THREE.MeshStandardMaterial({ color: "#23262d", roughness: 0.9 }),
        y: 0.43,
        tint: false,
      },
      {
        geometry: new THREE.CapsuleGeometry(0.19, 0.42, 4, 10),
        material: new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.8 }),
        y: 1.2,
        tint: true,
      },
      {
        geometry: new THREE.SphereGeometry(0.12, 12, 10),
        material: new THREE.MeshStandardMaterial({ color: "#d9a98a", roughness: 0.7 }),
        y: 1.68,
        tint: false,
      },
    ],
  });
}
/** The people waiting on one platform; they thin out as the tram takes them on. */
function PlatformCrowd({ stop, seed }: { stop: RailStop; seed: number }) {
  const meshes = useMemo(() => {
    const color = new THREE.Color(),
      m = new THREE.Matrix4();
    return crowdParts().parts.map((part) => {
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, RAIL_PLATFORM_CROWD);
      for (let i = 0; i < RAIL_PLATFORM_CROWD; i++) {
        // Underground they spread over the wide platform; the street platform is one row deep.
        const x = stop.underground
          ? -RAIL_PLATFORM_EDGE - 1.3 - ((i * 7 + seed) % 4) * 0.75
          : -RAIL_PLATFORM_EDGE - 0.45;
        const z = stop.underground
          ? -17 + ((i * 11 + seed * 3) % 34) + (i % 2) * 0.4
          : -16 + ((i * 5 + seed) % RAIL_PLATFORM_CROWD) * 2.8;
        mesh.setMatrixAt(i, m.makeTranslation(x, RAIL_BOARDING_HEIGHT + part.y, z));
        if (part.tint)
          mesh.setColorAt(i, color.set(SHIRTS[(i + seed) % SHIRTS.length] ?? "#888888"));
      }
      mesh.count = 0;
      mesh.castShadow = !stop.underground;
      // The station group is hidden with distance; instances need no bounds of their own.
      mesh.frustumCulled = false;
      return mesh;
    });
  }, [stop.underground, seed]);
  useEffect(() => () => meshes.forEach((mesh) => mesh.dispose()), [meshes]);
  useFrame(() => {
    const count = Math.min(RAIL_PLATFORM_CROWD, stop.waiting);
    for (const mesh of meshes) mesh.count = count;
  });
  return (
    <group name="Passengers waiting on the platform">
      {meshes.map((mesh, i) => (
        <primitive key={i} object={mesh} />
      ))}
    </group>
  );
}
const HALL_COLORS = ["#ffffff", "#c9c6bc", "#4c5559", "#f2c230", "#fff6e0", "", "#2fa866"];
function Station({ line, stop }: { line: RailLine; stop: RailStop }) {
  const p = railPoint(line, stop.s);
  const root = useRef<THREE.Group>(null);
  const texture = useMemo(() => nameTexture(line, stop), [line, stop]);
  useEffect(() => () => texture.dispose(), [texture]);
  // Name boards face the track; one geometry so a station costs one draw for all of them.
  const boards = useMemo(() => {
    const planes = (stop.underground ? [-14, -5, 4, 9] : [-9]).map((z) => {
      const g = new THREE.PlaneGeometry(3.4, 0.85);
      g.rotateY(Math.PI / 2);
      g.translate(
        stop.underground ? -5.16 : -RAIL_PLATFORM_EDGE - 0.7,
        stop.underground ? 2.3 : 2.75,
        z,
      );
      return g;
    });
    const g = mergeGeometries(planes);
    planes.forEach((b) => b.dispose());
    return g;
  }, [stop.underground]);
  useEffect(() => () => boards?.dispose(), [boards]);
  useFrame(({ camera }) => {
    if (root.current)
      root.current.visible = Math.hypot(p.x - camera.position.x, p.z - camera.position.z) < 300;
  });
  const edge = -RAIL_PLATFORM_EDGE;
  const grand = stop.name === "San Francisco Central";
  return (
    <group ref={root} position={[p.x, p.y, p.z]} rotation-y={p.heading} name="Rail station">
      {stop.underground ? (
        <group
          name={
            grand
              ? "San Francisco Central underground platform · J and K"
              : "Underground station hall with right-side platform"
          }
        >
          {grand && <GrandPlatformDetails />}
          {stationHall().map(
            (g, i) =>
              g && (
                <mesh key={i} geometry={g}>
                  <meshBasicMaterial
                    color={
                      i === 5 ? (LINE_COLOR[line.id] ?? "#2f8fb8") : (HALL_COLORS[i] ?? "#fff")
                    }
                    {...(i === 0 ? { map: tileTexture() } : {})}
                    toneMapped={i !== 4 && i !== 6}
                  />
                </mesh>
              ),
          )}
        </group>
      ) : (
        <group name="Protected right-side boarding platform">
          <mesh
            name="Transit-only tram lane"
            position={[
              -(RAIL_TRANSIT_LANE_SIDES[0] - RAIL_PLATFORM_EDGE) / 2 - RAIL_PLATFORM_EDGE,
              0.02 - RAIL_SURFACE,
              0,
            ]}
            rotation-x={-Math.PI / 2}
            rotation-z={Math.PI}
          >
            <planeGeometry
              args={[
                RAIL_PLATFORM_EDGE - RAIL_TRANSIT_LANE_SIDES[0],
                RAIL_STREET_PLATFORM + 2 * RAIL_TRANSIT_LANE_RUN,
              ]}
            />
            <meshStandardMaterial
              map={tramLaneTexture()}
              roughness={0.92}
              polygonOffset
              polygonOffsetFactor={-2}
              polygonOffsetUnits={-2}
            />
          </mesh>
          <mesh position={[edge - 0.4, RAIL_BOARDING_HEIGHT / 2, 0]}>
            <boxGeometry args={[0.8, RAIL_BOARDING_HEIGHT, RAIL_STREET_PLATFORM]} />
            <meshStandardMaterial color="#a6a49b" />
          </mesh>
          <mesh
            position={[edge - 0.4, RAIL_BOARDING_HEIGHT + 0.01, 0]}
            name="Level boarding safety strip"
          >
            <boxGeometry args={[0.8, 0.02, RAIL_STREET_PLATFORM]} />
            <meshStandardMaterial color="#ffc44d" />
          </mesh>
          {[-RAIL_STREET_PLATFORM / 2 + 0.6, -9, RAIL_STREET_PLATFORM / 2 - 0.6].map((z) => (
            <mesh
              key={z}
              position={[edge - 0.7, RAIL_BOARDING_HEIGHT + (z === -9 ? 1.25 : 0.45), z]}
            >
              <boxGeometry args={[0.1, z === -9 ? 2.5 : 0.9, z === -9 ? 0.1 : 1.2]} />
              <meshStandardMaterial color="#354b51" />
            </mesh>
          ))}
        </group>
      )}
      <PlatformCrowd stop={stop} seed={Math.round(stop.s) % 97} />
      {boards && (
        <mesh geometry={boards} name="Station name boards">
          <meshBasicMaterial map={texture} side={THREE.DoubleSide} />
        </mesh>
      )}
    </group>
  );
}
/** Marble pilasters, brass-edged coffered ceiling and a lit interchange sign. */
function GrandPlatformDetails() {
  const geometries = useMemo(() => {
    const bins: THREE.BufferGeometry[][] = [[], []];
    const box = (bin: number, x: number, y: number, z: number, w: number, h: number, d: number) => {
      const g = new THREE.BoxGeometry(w, h, d);
      g.translate(x, y, z);
      bins[bin]?.push(g);
    };
    for (let z = -18; z <= 18; z += 6) {
      box(0, -5, 2.9, z, 0.3, 5, 0.45);
      box(1, -4.8, 0.8, z, 0.12, 0.5, 0.7);
      box(1, -4.8, 5.15, z, 0.12, 0.4, 0.7);
      box(1, -1.6, 5.55, z, 6.5, 0.14, 0.16);
    }
    for (const x of [-4.6, -2.5, 0]) box(1, x, 5.6, 0, 0.13, 0.12, 43);
    return bins.map((parts) => {
      const g = mergeGeometries(parts);
      parts.forEach((p) => p.dispose());
      return g;
    });
  }, []);
  useEffect(() => () => geometries.forEach((g) => g?.dispose()), [geometries]);
  return (
    <group name="San Francisco Central marble and brass coffers">
      {geometries.map(
        (g, i) =>
          g && (
            <mesh key={i} geometry={g}>
              <meshBasicMaterial color={i ? "#c8a765" : "#eee6d5"} />
            </mesh>
          ),
      )}
    </group>
  );
}
/** Shared concourse above J's platforms and K's lower level, entirely below street level. */
function GrandCentralConcourse() {
  const root = useRef<THREE.Group>(null);
  const x = getGame().rail.lines[0]?.stations.find((st) => st.name === "San Francisco Central");
  const line = getGame().rail.lines[0];
  const p = x && line ? railPoint(line, x.s) : null;
  const geometry = useMemo(() => {
    const parts: THREE.BufferGeometry[] = [];
    const box = (x: number, y: number, z: number, w: number, h: number, d: number) => {
      const g = new THREE.BoxGeometry(w, h, d);
      g.translate(x, y, z);
      parts.push(g);
    };
    box(0, -3.65, 0, 36, 0.3, 36);
    box(0, -0.55, 0, 36, 0.3, 36);
    for (const side of [-1, 1]) {
      box(side * 18, -2.1, 0, 0.3, 3.1, 36);
      box(0, -2.1, side * 18, 36, 3.1, 0.3);
    }
    for (const side of [-1, 1]) {
      // Transfer staircases outside the track envelope, down to both platform levels.
      for (let i = 0; i < 32; i++)
        box(-14 + i * 0.32, -9.43 + ((i + 1) * 0.18) / 2, side * 5.7, 0.34, (i + 1) * 0.18, 1.5);
      for (let i = 0; i < 72; i++) {
        const flight = i < 36 ? 0 : 1;
        const along = flight ? 71 - i : i;
        // Folded flights remain outside J's tunnel and both trams' swept envelopes.
        box(
          side * (5.7 + along * 0.32),
          -16.43 + ((i + 1) * 0.18) / 2,
          12 + flight * 1.8,
          0.34,
          (i + 1) * 0.18,
          1.5,
        );
      }
    }
    const g = mergeGeometries(parts);
    parts.forEach((b) => b.dispose());
    return g;
  }, []);
  useEffect(() => () => geometry?.dispose(), [geometry]);
  useFrame(({ camera }) => {
    if (root.current && p)
      root.current.visible = Math.hypot(camera.position.x - p.x, camera.position.z - p.z) < 300;
  });
  return p && geometry ? (
    <group
      ref={root}
      position={[p.x, 0, p.z - RAIL_OFFSET]}
      name="San Francisco Central shared underground transfer concourse"
    >
      <mesh geometry={geometry}>
        <meshBasicMaterial color="#d5cbb7" side={THREE.DoubleSide} />
      </mesh>
    </group>
  ) : null;
}
export function Railway() {
  const r = getGame().rail;
  return (
    <>
      <GrandCentralConcourse />
      {r.lines.map((l) => (
        <group key={l.id}>
          {Array.from({ length: Math.ceil(l.length / 200) }, (_, i) => (
            <TrackChunk key={i} line={l} from={i * 200} to={Math.min(l.length, (i + 1) * 200)} />
          ))}
          {Array.from({ length: Math.ceil(l.length / 200) }, (_, i) => (
            <RailWires key={i} line={l} from={i * 200} to={Math.min(l.length, (i + 1) * 200)} />
          ))}
          <RailCurveSpans line={l} />
          {l.stations.map((s, i) => (
            <Station key={i} line={l} stop={s} />
          ))}
        </group>
      ))}
      <Suspense fallback={null}>
        {r.trains.map((_, i) => (
          <TramModel key={i} index={i} />
        ))}
      </Suspense>
    </>
  );
}
