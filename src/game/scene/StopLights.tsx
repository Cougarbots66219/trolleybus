import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import { DIRS } from "../sim/network";
import {
  SIGNAL_CYCLE,
  SIGNAL_WINDOWS,
  VEHICLE_HALF,
  protectedAt,
  signalOffset,
} from "../sim/signals";
import {
  SIGNAL_POLE_HEIGHT as POLE_H,
  SIGNAL_HEAD_HEIGHT as HEAD_Y,
  SIGNAL_ARM_HEIGHT as ARM_Y,
  SIGNAL_HEAD_HALF_HEIGHT as HEAD_HALF_H,
  signalPolePosition,
} from "../sim/signal-fixtures";
import { AVENUES, STREETS, TILE_H, TILE_W } from "../sim/world";
import { getGame, useUi } from "../store";
import { viewRange } from "../view";

const HEAD_HALF_W = 0.36;
const HEAD_HALF_D = 0.15;
const LAMP_HALF = 0.26;
const LAMP_STEP = 0.62;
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
  head(
    x: number,
    z: number,
    h: number,
    offset: number,
    protectedLeft: boolean,
    throughShift: number,
    leftShift: number,
    crossingX: number,
    crossingZ: number,
  ) {
    const lampStart = this.lampInfo.length / 3;
    const d = DIRS[h] ?? { x: 0, z: 1 };
    const alongX = d.x !== 0;
    this.box(x, POLE_H / 2, z, 0.07, POLE_H / 2, 0.07, 0.42);
    // the housing hangs on the side of the post that faces the driver
    const rx = -d.z;
    const rz = d.x;
    // A mast arm holds the through head over the travel lane; sidewalk posts stay out of turns.
    const armShift = protectedLeft ? leftShift : throughShift;
    this.box(
      x + (rx * armShift) / 2,
      ARM_Y,
      z + (rz * armShift) / 2,
      alongX ? 0.07 : Math.abs(armShift) / 2,
      0.07,
      alongX ? Math.abs(armShift) / 2 : 0.07,
      0.42,
    );
    const hx = x - d.x * 0.2 + rx * throughShift;
    const hz = z - d.z * 0.2 + rz * throughShift;
    this.box(
      hx + d.x * 0.2,
      (ARM_Y + HEAD_Y) / 2,
      hz + d.z * 0.2,
      0.05,
      (ARM_Y - HEAD_Y) / 2,
      0.05,
      0.42,
    );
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
    const arrowShift = leftShift - throughShift;
    if (protectedLeft) {
      this.box(
        hx + d.x * 0.2 + rx * arrowShift,
        (ARM_Y + HEAD_Y) / 2,
        hz + d.z * 0.2 + rz * arrowShift,
        0.05,
        (ARM_Y - HEAD_Y) / 2,
        0.05,
        0.42,
      );
      this.box(
        hx + rx * arrowShift,
        HEAD_Y,
        hz + rz * arrowShift,
        alongX ? HEAD_HALF_D : HEAD_HALF_W,
        HEAD_HALF_H,
        alongX ? HEAD_HALF_W : HEAD_HALF_D,
        0.05,
      );
    }
    for (let lamp = 0; lamp < (protectedLeft ? 6 : 3); lamp++) {
      const arrow = lamp >= 3;
      const y = HEAD_Y + (1 - (lamp % 3)) * LAMP_STEP;
      const base = this.lampPos.length / 3;
      for (const [su, sv] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as const) {
        this.lampPos.push(
          fx + rx * (su * LAMP_HALF + (arrow ? arrowShift : 0)),
          y + sv * LAMP_HALF,
          fz + rz * (su * LAMP_HALF + (arrow ? arrowShift : 0)),
        );
        this.lampUv.push((su + 1) / 2, (sv + 1) / 2);
        // which lamp (0 red, 1 yellow, 2 green), which way it controls (0 avenue, 1 street), when its cycle starts
        this.lampInfo.push(lamp, alongX ? 1 : 0, offset);
      }
      this.lampIdx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    this.sources.push({
      x: crossingX,
      z: crossingZ,
      start: lampStart,
      end: this.lampInfo.length / 3,
    });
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
  float state = t >= ${SIGNAL_WINDOWS.green[0].toFixed(3)} && t < ${SIGNAL_WINDOWS.green[1].toFixed(3)} ? 2.0 : (t >= ${SIGNAL_WINDOWS.yellow[0].toFixed(3)} && t < ${SIGNAL_WINDOWS.yellow[1].toFixed(3)} ? 1.0 : 0.0);
  if (aLamp.x > 2.5) state = t >= ${SIGNAL_WINDOWS.left[0].toFixed(3)} && t < ${SIGNAL_WINDOWS.left[1].toFixed(3)} ? 2.0 : 0.0;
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

/** Working overhead signals at every street crossing, drawn one district at a time. */
export function StopLights() {
  const { weather, quality } = useUi();
  const { chunks, bodyMat, lampMat } = useMemo(() => {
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
    for (const a of AVENUES) {
      for (const s of STREETS) {
        const ix = Math.round(a.c / TILE_W);
        const iz = Math.round(s.c / TILE_H);
        const key = `${ix}:${iz}`;
        let chunk = builders.get(key);
        if (!chunk) {
          chunk = { x: ix * TILE_W, z: iz * TILE_H, b: new LightBuilder() };
          builders.set(key, chunk);
        }
        const offset = signalOffset(a.c, s.c);
        for (let h = 0; h < 4; h++) {
          const pole = signalPolePosition(a, s, h);
          chunk.b.head(
            pole.x,
            pole.z,
            h,
            offset,
            protectedAt(a.c, s.c),
            pole.throughShift,
            pole.leftShift,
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
      group.name = "Overhead signals";
      group.add(body, new THREE.Mesh(lamps, lampMat));
      return { x: c.x, z: c.z, group, lamps, sources: c.b.sources };
    });
    return { chunks, bodyMat, lampMat };
  }, []);
  useEffect(
    () => () => {
      for (const c of chunks) c.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      bodyMat.dispose();
      lampMat.dispose();
    },
    [chunks, bodyMat, lampMat],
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
