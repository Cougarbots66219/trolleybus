import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import { DIRS } from "../sim/network";
import { bulbDepth } from "../sim/bulbs";
import { GRID_AVENUES, GRID_STREETS, wireOffset } from "../sim/routes";
import {
  GREEN_TIME,
  SIGNAL_CYCLE,
  YELLOW_TIME,
  LEFT_TIME,
  CLEAR_TIME,
  VEHICLE_HALF,
  protectedAt,
  crossingControl,
  mustStop,
  signalOffset,
} from "../sim/signals";
import { TILE_H, TILE_W } from "../sim/world";
import { getGame, useUi } from "../store";
import { viewRange } from "../view";

const POLE_H = 6.3;
const HEAD_Y = 5.3;
const HEAD_HALF_W = 0.36;
const HEAD_HALF_H = 0.95;
const HEAD_HALF_D = 0.15;
const LAMP_HALF = 0.26;
const LAMP_STEP = 0.62;
/** The post stands this far behind the kerb and past the corner, and the lamps sit above the street sign blades. */
const POST_BACK = 2;
const POST_ALONG = 2.4;
// Suspend the protected-turn head above the inner lane, rather than beside the kerb head.
const LEFT_HEAD_Y = 5.3;
const LEFT_ARM_Y = 6.5;
const INNER_LANE_OFFSET = 1.8;

const SIGN_Y = 2.7;
const SIGN_HALF = 0.46;
const SIGN_POST_H = 3.2;

/** A red octagon with STOP on it; everything outside the octagon is cut away. */
function makeStopSign(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const octagon = (r: number) => {
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = Math.PI / 8 + (i * Math.PI) / 4;
        ctx.lineTo(128 + r * Math.cos(a), 128 + r * Math.sin(a));
      }
      ctx.closePath();
    };
    octagon(136);
    ctx.fillStyle = "#f2efe6";
    ctx.fill();
    octagon(124);
    ctx.fillStyle = "#b3201c";
    ctx.fill();
    ctx.fillStyle = "#f2efe6";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = 'bold 86px "Helvetica Neue", Helvetica, Arial, sans-serif';
    ctx.fillText("STOP", 128, 134);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Posts and housings (lit by the scene) and the lamps (which light themselves) of one district. */
class LightBuilder {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  lampPos: number[] = [];
  lampUv: number[] = [];
  lampInfo: number[] = [];
  lampIdx: number[] = [];
  sources: { x: number; z: number; start: number; end: number }[] = [];
  signPos: number[] = [];
  signNor: number[] = [];
  signUv: number[] = [];
  signIdx: number[] = [];

  box(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, grey: number) {
    const h = [hx, hy, hz];
    const c = [cx, cy, cz];
    for (let a = 0; a < 3; a++) {
      const u = (a + 1) % 3;
      const v = (a + 2) % 3;
      for (const s of [-1, 1]) {
        const base = this.pos.length / 3;
        for (const [su, sv] of [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ] as const) {
          const p = [0, 0, 0];
          p[a] = (c[a] ?? 0) + s * (h[a] ?? 0);
          p[u] = (c[u] ?? 0) + su * (h[u] ?? 0);
          p[v] = (c[v] ?? 0) + sv * (h[v] ?? 0);
          this.pos.push(p[0] ?? 0, p[1] ?? 0, p[2] ?? 0);
          const n = [0, 0, 0];
          n[a] = s;
          this.nor.push(n[0] ?? 0, n[1] ?? 0, n[2] ?? 0);
          this.col.push(grey, grey, grey);
        }
        this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    }
  }

  /** One signal: a post on the far right corner of the crossing, facing traffic that drives in direction `h`. */
  head(x: number, z: number, h: number, offset: number, protectedLeft: boolean, side: number, crossingX: number, crossingZ: number) {
    const lampStart = this.lampInfo.length / 3;
    const d = DIRS[h] ?? { x: 0, z: 1 };
    const alongX = d.x !== 0;
    this.box(x, POLE_H / 2, z, 0.07, POLE_H / 2, 0.07, 0.42);
    // the housing hangs on the side of the post that faces the driver
    const hx = x - d.x * 0.2;
    const hz = z - d.z * 0.2;
    this.box(
      hx,
      HEAD_Y,
      hz,
      alongX ? HEAD_HALF_D : HEAD_HALF_W,
      HEAD_HALF_H,
      alongX ? HEAD_HALF_W : HEAD_HALF_D,
      0.05,
    );
    const fx = hx - d.x * (HEAD_HALF_D + 0.02);
    const fz = hz - d.z * (HEAD_HALF_D + 0.02);
    // across the face of the housing
    const rx = -d.z;
    const rz = d.x;
    const leftShift = -(side - INNER_LANE_OFFSET);
    if (protectedLeft) {
      // One cantilever from the existing sidewalk post; no new obstacle in the roadway.
      this.box(x, (POLE_H + LEFT_ARM_Y) / 2, z, 0.07, (LEFT_ARM_Y - POLE_H) / 2, 0.07, 0.42);
      this.box(
        x + rx * leftShift / 2, LEFT_ARM_Y, z + rz * leftShift / 2,
        alongX ? 0.07 : Math.abs(leftShift) / 2, 0.07,
        alongX ? Math.abs(leftShift) / 2 : 0.07, 0.42,
      );
      this.box(hx + rx * leftShift, (LEFT_ARM_Y + LEFT_HEAD_Y) / 2, hz + rz * leftShift,
        0.05, (LEFT_ARM_Y - LEFT_HEAD_Y) / 2, 0.05, 0.42);
      this.box(
        hx + rx * leftShift,
        LEFT_HEAD_Y,
        hz + rz * leftShift,
        alongX ? HEAD_HALF_D : HEAD_HALF_W,
        HEAD_HALF_H,
        alongX ? HEAD_HALF_W : HEAD_HALF_D,
        0.05,
      );
    }
    for (let lamp = 0; lamp < (protectedLeft ? 6 : 3); lamp++) {
      const arrow = lamp >= 3;
      const y = (arrow ? LEFT_HEAD_Y : HEAD_Y) + (1 - (lamp % 3)) * LAMP_STEP;
      const base = this.lampPos.length / 3;
      for (const [su, sv] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as const) {
        this.lampPos.push(
          fx + rx * (su * LAMP_HALF + (arrow ? leftShift : 0)),
          y + sv * LAMP_HALF,
          fz + rz * (su * LAMP_HALF + (arrow ? leftShift : 0)),
        );
        this.lampUv.push((su + 1) / 2, (sv + 1) / 2);
        // which lamp (0 red, 1 yellow, 2 green), which way it controls (0 avenue, 1 street), when its cycle starts
        this.lampInfo.push(lamp, alongX ? 1 : 0, offset);
      }
      this.lampIdx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    this.sources.push({ x: crossingX, z: crossingZ, start: lampStart, end: this.lampInfo.length / 3 });
  }

  /** One stop sign on a post, facing traffic that drives in direction `h`. */
  stopSign(x: number, z: number, h: number) {
    const d = DIRS[h] ?? { x: 0, z: 1 };
    const alongX = d.x !== 0;
    this.box(x, SIGN_POST_H / 2, z, 0.05, SIGN_POST_H / 2, 0.05, 0.42);
    const fx = x - d.x * 0.09;
    const fz = z - d.z * 0.09;
    // the grey back of the plate
    this.box(
      x - d.x * 0.06,
      SIGN_Y,
      z - d.z * 0.06,
      alongX ? 0.015 : 0.3,
      0.3,
      alongX ? 0.3 : 0.015,
      0.5,
    );
    const rx = -d.z;
    const rz = d.x;
    const base = this.signPos.length / 3;
    for (const [su, sv] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      this.signPos.push(
        fx + rx * su * SIGN_HALF,
        SIGN_Y + sv * SIGN_HALF,
        fz + rz * su * SIGN_HALF,
      );
      this.signNor.push(-d.x, 0, -d.z);
      this.signUv.push((su + 1) / 2, (sv + 1) / 2);
    }
    this.signIdx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  signs(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.signPos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.signNor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.signUv, 2));
    g.setIndex(this.signIdx);
    return g;
  }

  body(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    return g;
  }

  lamps(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.lampPos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.lampUv, 2));
    g.setAttribute("aLamp", new THREE.Float32BufferAttribute(this.lampInfo, 3));
    g.setIndex(this.lampIdx);
    return g;
  }
}

// The lamps work out for themselves which one is lit, from the same cycle the rules use in sim/signals.ts.
const LAMP_VERTEX = /* glsl */ `
uniform float uTime;
attribute vec3 aLamp;
varying vec2 vUv;
varying float vLit;
varying float vLamp;
#include <fog_pars_vertex>
void main() {
  vUv = uv;
  vLamp = aLamp.x;
  float t = mod(uTime + aLamp.z, ${SIGNAL_CYCLE.toFixed(3)}) - aLamp.y * ${VEHICLE_HALF.toFixed(3)};
  float start = ${(LEFT_TIME + CLEAR_TIME).toFixed(3)};
  float state = t >= start && t < start + ${GREEN_TIME.toFixed(3)} ? 2.0 : (t >= start + ${GREEN_TIME.toFixed(3)} && t < start + ${(GREEN_TIME + YELLOW_TIME).toFixed(3)} ? 1.0 : 0.0);
  if (aLamp.x > 2.5) state = t >= 0.0 && t < ${LEFT_TIME.toFixed(3)} ? 2.0 : 0.0;
  // lamp 0 is red and shows in state 0, lamp 2 is green and shows in state 2
  vLit = abs(state - mod(aLamp.x, 3.0)) < 0.5 ? 1.0 : 0.0;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const LAMP_FRAGMENT = /* glsl */ `
varying vec2 vUv;
varying float vLit;
varying float vLamp;
#include <fog_pars_fragment>
void main() {
  vec2 c = vUv - 0.5;
  if (dot(c, c) > 0.25) discard;
  if (vLamp > 2.5) {
    bool shaft = abs(c.y) < 0.09 && c.x > -0.15 && c.x < 0.32;
    bool tip = c.x < -0.03 && c.x > -0.36 && abs(c.y) < (c.x + 0.36) * 0.95;
    if (!shaft && !tip) discard;
  }
  float lamp = mod(vLamp, 3.0);
  vec3 tint = lamp < 0.5 ? vec3(1.0, 0.05, 0.03) : (lamp < 1.5 ? vec3(1.0, 0.55, 0.02) : vec3(0.05, 1.0, 0.35));
  gl_FragColor = vec4(tint * mix(0.03, 1.5, vLit), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

/** Stoplights where bus routes meet or turn, stop signs for the side road everywhere else; drawn one district at a time. */
export function StopLights() {
  const { weather, quality } = useUi();
  const { chunks, bodyMat, lampMat, signMat, signTexture } = useMemo(() => {
    const signTexture = makeStopSign();
    const signMat = new THREE.MeshStandardMaterial({
      map: signTexture,
      alphaTest: 0.5,
      roughness: 0.6,
      side: THREE.DoubleSide,
    });
    const bodyMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.55,
      metalness: 0.3,
      side: THREE.DoubleSide,
    });
    const lampMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 } }]),
      vertexShader: LAMP_VERTEX,
      fragmentShader: LAMP_FRAGMENT,
      fog: true,
      side: THREE.DoubleSide,
    });
    const builders = new Map<string, { x: number; z: number; b: LightBuilder }>();
    const kerbOut = (w: number) => bulbDepth(w / 2 - wireOffset(w));
    for (const [i, a] of GRID_AVENUES.entries()) {
      for (const [j, s] of GRID_STREETS.entries()) {
        const ix = Math.round(a.c / TILE_W);
        const iz = Math.round(s.c / TILE_H);
        const key = `${ix}:${iz}`;
        let chunk = builders.get(key);
        if (!chunk) {
          chunk = { x: ix * TILE_W, z: iz * TILE_H, b: new LightBuilder() };
          builders.set(key, chunk);
        }
        const offset = signalOffset(a.c, s.c);
        const control = crossingControl(i, j);
        for (let h = 0; h < 4; h++) {
          const d = DIRS[h] ?? { x: 0, z: 1 };
          const road = h % 2 === 0 ? a : s;
          const cross = h % 2 === 0 ? s : a;
          if (control !== "signal") {
            // a two-way stop: only the side road has signs, on the near right corner, out on the bulge-out
            if (!mustStop(control, h % 2 === 0)) continue;
            const back = cross.w / 2 + 0.9;
            const out = road.w / 2 - kerbOut(road.w) + 0.5;
            chunk.b.stopSign(a.c - d.x * back - d.z * out, s.c - d.z * back + d.x * out, h);
            continue;
          }
          const along = cross.w / 2 + POST_ALONG;
          const side = road.w / 2 + POST_BACK;
          chunk.b.head(
            a.c + d.x * along - d.z * side,
            s.c + d.z * along + d.x * side,
            h,
            offset,
            protectedAt(a.c, s.c),
            side,
            a.c,
            s.c,
          );
        }
      }
    }
    const chunks = [...builders.values()].map((c) => {
      const group = new THREE.Group();
      const body = new THREE.Mesh(c.b.body(), bodyMat);
      body.castShadow = true;
      const lamps = c.b.lamps();
      group.add(body, new THREE.Mesh(lamps, lampMat), new THREE.Mesh(c.b.signs(), signMat));
      return { x: c.x, z: c.z, group, lamps, sources: c.b.sources };
    });
    return { chunks, bodyMat, lampMat, signMat, signTexture };
  }, []);
  useEffect(
    () => () => {
      for (const c of chunks) c.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      bodyMat.dispose();
      lampMat.dispose();
      signMat.dispose();
      signTexture.dispose();
    },
    [chunks, bodyMat, lampMat, signMat, signTexture],
  );
  const lastPriority = useRef<unknown>(null);
  const version = useRef(-1);
  useFrame(({ camera }) => {
    const g = getGame();
    if (lastPriority.current !== g.priority || version.current !== g.priority.version) {
      for (const c of chunks) {
        const info = c.lamps.getAttribute("aLamp") as THREE.BufferAttribute;
        for (const s of c.sources) {
          const offset = signalOffset(s.x, s.z, g.priority);
          for (let i = s.start; i < s.end; i++) info.setZ(i, offset);
        }
        info.needsUpdate = true;
      }
      lastPriority.current = g.priority;
      version.current = g.priority.version;
    }
    const time = lampMat.uniforms["uTime"];
    if (time) time.value = g.clock;
    const range = viewRange(weather, quality) + 20;
    for (const c of chunks) {
      const dx = Math.max(0, Math.abs(camera.position.x - c.x) - TILE_W);
      const dz = Math.max(0, Math.abs(camera.position.z - c.z) - TILE_H);
      c.group.visible = dx * dx + dz * dz < range * range;
    }
  });
  return (
    <>
      {chunks.map((c, i) => (
        <primitive key={i} object={c.group} />
      ))}
    </>
  );
}
