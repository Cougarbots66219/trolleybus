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
function TrackChunk({ line, from, to }: { line: RailLine; from: number; to: number }) {
  const ref = useRef<THREE.Group>(null);
  const meshes = useMemo(() => {
    const parts: THREE.BufferGeometry[][] = [[], [], []];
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
        box(1, x, y - 0.2, z, line.avenue ? 7 : end - s, 0.3, line.avenue ? end - s : 7);
        for (const side of [-3.6, 3.6])
          box(
            1,
            x + (line.avenue ? side : 0),
            y + 2.8,
            z + (line.avenue ? 0 : side),
            line.avenue ? 0.25 : end - s,
            5.8,
            line.avenue ? end - s : 0.25,
          );
        if (s > line.length * 0.3 + 190 && s < line.length * 0.7 - 190)
          box(1, x, y + 5.7, z, line.avenue ? 7 : end - s, 0.25, line.avenue ? end - s : 7);
        if (Math.round(s) % 25 === 0)
          box(2, x, y + 5.4, z, line.avenue ? 5 : 1, 0.08, line.avenue ? 1 : 5);
      }
    }
    const geometries = parts.map((p) => (p.length ? mergeGeometries(p) : null));
    parts.flat().forEach((p) => p.dispose());
    const tunnel = geometries[1];
    if (tunnel) {
      const pos = tunnel.getAttribute("position"),
        colors = [];
      for (let i = 0; i < pos.count; i++) {
        const shade = 0.72 + 0.12 * Math.sin(pos.getZ(i) * 0.4 + pos.getX(i) * 0.3);
        colors.push(shade, shade, shade);
      }
      tunnel.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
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
              ) : i === 1 ? (
                <meshBasicMaterial vertexColors color="#515761" side={THREE.DoubleSide} />
              ) : (
                <meshBasicMaterial color="#fff0d0" />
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
