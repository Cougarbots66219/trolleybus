import { useGLTF } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useMemo, useRef, useEffect } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import trainModel from "@/assets/models/train.glb.asset.json";
import { railPoint, railHeight, type RailLine } from "../sim/rail";
import { getGame, getUi } from "../store";
import { viewRange } from "../view";
useGLTF.preload(trainModel.url);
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
function TrackChunk({ line, from, to }: { line: RailLine; from: number; to: number }) {
  const ref = useRef<THREE.Group>(null);
  const meshes = useMemo(() => {
    // Merge repeated details per district, not one draw call per sleeper or lamp.
    const parts: THREE.BufferGeometry[][] = Array.from({ length: 7 }, () => []);
    const box = (
      material: number,
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      tilt = 0,
    ) => {
      const b = new THREE.BoxGeometry(w, h, d);
      if (line.avenue) b.rotateX(tilt);
      else b.rotateZ(tilt);
      b.translate(x, y, z);
      parts[material]?.push(b);
    };
    const localBox = (
      material: number,
      s: number,
      side: number,
      height: number,
      w: number,
      h: number,
      length: number,
      roll = 0,
    ) => {
      const p = railPoint(line, s, 1);
      const slope = railHeight(line, s + 0.5) - railHeight(line, s - 0.5);
      const b = new THREE.BoxGeometry(w, h, length);
      b.rotateZ(roll);
      b.rotateX(-Math.atan(slope));
      if (!line.avenue) b.rotateY(Math.PI / 2);
      b.translate(
        line.avenue ? line.c + side : p.x,
        p.y + height,
        line.avenue ? p.z : line.c - side,
      );
      parts[material]?.push(b);
    };
    const arch = (s: number, length: number, rib: boolean) => {
      for (let k = 0; k < 16; k++) {
        const a = (k * Math.PI) / 16,
          b = ((k + 1) * Math.PI) / 16;
        const x1 = 3.6 * Math.cos(a),
          y1 = 3.15 + 2.55 * Math.sin(a);
        const x2 = 3.6 * Math.cos(b),
          y2 = 3.15 + 2.55 * Math.sin(b);
        localBox(
          rib ? 5 : 1,
          s,
          (x1 + x2) / 2,
          (y1 + y2) / 2 - (rib ? 0.08 : 0),
          Math.hypot(x2 - x1, y2 - y1) + 0.015,
          rib ? 0.12 : 0.25,
          length,
          Math.atan2(y2 - y1, x2 - x1),
        );
      }
    };
    for (let s = from; s < to; s += 5) {
      const end = Math.min(to, s + 5),
        mid = (s + end) / 2,
        p = railPoint(line, mid, 1),
        y = railHeight(line, mid),
        slope = (railHeight(line, end) - railHeight(line, s)) / (end - s);
      const x = line.avenue ? line.c : p.x,
        z = line.avenue ? p.z : line.c;
      for (const offset of [-2.55, -1.15, 1.15, 2.55])
        box(
          0,
          x + (line.avenue ? offset : 0),
          y + 0.06,
          z + (line.avenue ? 0 : offset),
          line.avenue ? 0.08 : end - s,
          0.12,
          line.avenue ? end - s : 0.08,
          line.avenue ? -Math.atan(slope) : Math.atan(slope),
        );
      if (y < -0.1) {
        localBox(4, mid, 0, -0.3, 7, 0.4, end - s);
        for (const side of [-3.6, 3.6]) localBox(1, mid, side, 1.5, 0.25, 3.3, end - s);
        const enclosed = s > line.length * 0.3 + 190 && s < line.length * 0.7 - 190;
        if (enclosed) arch(mid, end - s, false);
        // Low side maintenance walks leave both train envelopes clear.
        for (const side of [-3.15, 3.15]) {
          localBox(6, mid, side, 0.18, 0.55, 0.36, end - s);
          localBox(5, mid, side * 1.07, 2.1, 0.13, 0.16, end - s);
          for (const h of [1.5, 1.65, 1.8]) localBox(5, mid, side * 1.1, h, 0.045, 0.045, end - s);
        }
        for (let sleeper = s + 0.3; sleeper < end; sleeper += 0.75)
          for (const side of [-1.85, 1.85]) localBox(3, sleeper, side, -0.055, 2.05, 0.13, 0.22);
        if (Math.round(s) % 10 === 0) {
          if (enclosed) arch(mid, 0.12, true);
          for (const side of [-3.42, 3.42]) localBox(5, mid, side, 1.55, 0.12, 3.1, 0.12);
        }
        if (Math.round(s) % 20 === 0)
          for (const side of [-3.35, 3.35]) {
            localBox(5, mid, side, 3.05, 0.25, 0.22, 1.5);
            localBox(2, mid, side * 0.98, 2.98, 0.22, 0.08, 1.25);
          }
      }
    }
    const geometries = parts.map((p) => (p.length ? mergeGeometries(p) : null));
    parts.flat().forEach((p) => p.dispose());
    // Baked pools of light keep the underground readable without hundreds of lights.
    for (const index of [1, 3, 4, 5, 6]) {
      const geometry = geometries[index];
      if (!geometry) continue;
      const pos = geometry.getAttribute("position"),
        colors = [];
      for (let i = 0; i < pos.count; i++) {
        const s = (line.avenue ? pos.getZ(i) : pos.getX(i)) - line.start;
        const side = Math.abs((line.avenue ? pos.getX(i) : pos.getZ(i)) - line.c);
        const height = pos.getY(i) - railHeight(line, s);
        const lampDistance = Math.abs(((((s - 2.5) % 20) + 20) % 20) - 10);
        const pool = Math.exp(-(((10 - lampDistance) / 5) ** 2));
        const grit = Math.sin(pos.getX(i) * 19.7 + pos.getZ(i) * 31.3 + height * 11.1);
        const shade = 0.38 + 0.35 * pool + 0.04 * grit + 0.05 * Math.min(side / 3.5, 1);
        const stain = index === 1 && height < 0.8 ? 0.7 : 1;
        colors.push(shade * stain, shade * stain * 0.98, shade * stain * 0.94);
      }
      geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    }
    return geometries;
  }, [line, from, to]);
  useEffect(() => () => meshes.forEach((g) => g?.dispose()), [meshes]);
  useFrame(({ camera }) => {
    const p = railPoint(line, (from + to) / 2, 1);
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
function Station({ line, s, name }: { line: RailLine; s: number; name: string }) {
  const p = railPoint(line, s, 1);
  const root = useRef<THREE.Group>(null);
  const texture = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 128;
    const ctx = c.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#15282c";
      ctx.fillRect(0, 0, 512, 128);
      ctx.fillStyle = "#ffb020";
      ctx.font = "bold 28px sans-serif";
      ctx.fillText(`${line.id} · ${name}`, 15, 55, 480);
      ctx.font = "22px sans-serif";
      ctx.fillText(p.y < -0.2 ? "UNDERGROUND · RAIL" : "LIGHT RAIL", 15, 100);
    }
    return new THREE.CanvasTexture(c);
  }, [line, name, p.y]);
  useEffect(() => () => texture.dispose(), [texture]);
  useFrame(({ camera }) => {
    if (root.current)
      root.current.visible = Math.hypot(p.x - camera.position.x, p.z - camera.position.z) < 300;
  });
  return (
    <group
      ref={root}
      position={[line.avenue ? line.c : p.x, p.y, line.avenue ? p.z : line.c]}
      rotation-y={line.avenue ? 0 : Math.PI / 2}
      name="Rail station"
    >
      <mesh position={[0, 0.16, 0]}>
        <boxGeometry args={[0.8, 0.3, 26]} />
        <meshStandardMaterial color="#e0be66" />
      </mesh>
      <mesh position={[0, 2.3, 0]}>
        <boxGeometry args={[0.1, 4.6, 0.1]} />
        <meshStandardMaterial color="#354b51" />
      </mesh>
      <mesh position={[0, 3.9, 0]}>
        <boxGeometry args={[0.12, 0.9, 4]} />
        <meshStandardMaterial map={texture} />
      </mesh>
    </group>
  );
}
function TrainView({ index }: { index: number }) {
  const { scene } = useGLTF(trainModel.url);
  const ref = useRef<THREE.Group>(null);
  const model = useMemo(() => {
    const copy = scene.clone(true);
    const bounds = new THREE.Box3().setFromObject(copy),
      size = bounds.getSize(new THREE.Vector3()),
      center = bounds.getCenter(new THREE.Vector3());
    copy.position.set(-center.x, -bounds.min.y, -center.z);
    const normalized = new THREE.Group();
    normalized.add(copy);
    normalized.scale.set(2.7 / size.x, 3.5 / size.y, 18 / size.z);
    copy.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    return normalized;
  }, [scene]);
  useFrame(({ camera }) => {
    const r = getGame().rail,
      t = r.trains[index],
      l = t && r.lines[t.line];
    if (!ref.current || !t || !l) return;
    const p = railPoint(l, t.s, t.dir);
    ref.current.position.set(p.x, p.y + 0.15, p.z);
    ref.current.rotation.y = p.heading;
    ref.current.visible =
      Math.hypot(p.x - camera.position.x, p.z - camera.position.z) < 700 &&
      !(r.player === index && getGame().mode === "train" && getUi().camera === "cockpit");
  });
  return (
    <group ref={ref} name="Electric rail train">
      <primitive object={model} />
      <mesh position={[0, 2.2, 9.1]}>
        <boxGeometry args={[2, 0.15, 0.05]} />
        <meshBasicMaterial color="#ffb020" />
      </mesh>
      <pointLight position={[0, 2, 9.5]} intensity={3} distance={30} color="#ffe6be" />
    </group>
  );
}
export function Railway() {
  const r = getGame().rail;
  return (
    <>
      {r.lines.map((l) => (
        <group key={l.id}>
          {Array.from({ length: Math.ceil(l.length / 200) }, (_, i) => (
            <TrackChunk key={i} line={l} from={i * 200} to={Math.min(l.length, (i + 1) * 200)} />
          ))}
          {l.stations.map((s, i) => (
            <Station key={i} line={l} {...s} />
          ))}
        </group>
      ))}
      {r.trains.map((_, i) => (
        <TrainView key={i} index={i} />
      ))}
    </>
  );
}
