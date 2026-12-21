import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { railBodyPose, railPoint, TRAIN_LENGTH, TRAM_SECTIONS } from "../sim/rail";
import { getGame, getUi } from "../store";

// Original geometry only. No imported tram, traced mesh, or third-party texture.
const COLORS = ["#e3e7e6", "#bd303c", "#172b36", "#242b31", "#a3afb4", "#fff1c8"];
function sectionGeometry(index: number) {
  const bins: THREE.BufferGeometry[][] = COLORS.map(() => []);
  const box = (
    m: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    tilt = 0,
  ) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.rotateX(tilt);
    g.translate(x, y, z);
    bins[m]?.push(g);
  };
  const rod = (m: number, a: number[], b: number[], radius: number) => {
    const start = new THREE.Vector3(a[0] ?? 0, a[1] ?? 0, a[2] ?? 0),
      end = new THREE.Vector3(b[0] ?? 0, b[1] ?? 0, b[2] ?? 0);
    const direction = end.clone().sub(start);
    const g = new THREE.CylinderGeometry(radius, radius, direction.length(), 8);
    g.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize()),
    );
    g.translate(...start.add(end).multiplyScalar(0.5).toArray());
    bins[m]?.push(g);
  };
  const cab = index === 0 || index === TRAM_SECTIONS - 1;
  const sign = index === 0 ? 1 : -1;
  // Rounded cross-section and bevelled shoulders, rather than a rectangular shell.
  const outline = new THREE.Shape();
  outline.moveTo(-1.23, 0.42);
  outline.lineTo(1.23, 0.42);
  outline.quadraticCurveTo(1.33, 0.42, 1.33, 0.62);
  outline.lineTo(1.33, 2.65);
  outline.quadraticCurveTo(1.33, 3.12, 1.02, 3.18);
  outline.lineTo(-1.02, 3.18);
  outline.quadraticCurveTo(-1.33, 3.12, -1.33, 2.65);
  outline.lineTo(-1.33, 0.62);
  outline.quadraticCurveTo(-1.33, 0.42, -1.23, 0.42);
  const shell = new THREE.ExtrudeGeometry(outline, {
    depth: cab ? 2.55 : 3.18,
    bevelEnabled: true,
    bevelSize: 0.055,
    bevelThickness: 0.055,
    bevelSegments: 3,
    steps: 1,
    curveSegments: 8,
  });
  shell.translate(0, 0, cab ? (sign === 1 ? -1.59 : -0.96) : -1.59);
  bins[0]?.push(shell);
  box(3, 0, 0.32, 0, 2.3, 0.25, 3.05);
  box(1, 0, 0.73, 0, 2.69, 0.46, 3.15);
  box(3, 0, 3.18, 0, 2.18, 0.09, 3.12);
  for (const side of [-1, 1]) {
    box(3, side * 1.342, 2.05, 0, 0.028, 1.43, cab ? 2.03 : 3.08);
    if (cab) {
      for (const z of [-0.57, 0.57]) {
        box(2, side * 1.36, 2.07, z, 0.025, 1.15, 0.91);
        box(4, side * 1.378, 1.43, z, 0.02, 0.025, 0.91);
      }
    } else {
      for (const z of [-1.17, 1.17]) box(2, side * 1.363, 2.1, z, 0.025, 1.12, 0.62);
    }
    box(1, side * 1.362, 1.2, 0, 0.028, 0.12, 3.1);
    box(4, side * 1.364, 0.47, 0, 0.03, 0.06, 3.1);
    // Roof HVAC grilles and side service hatches.
    for (let k = 0; k < 9; k++) box(4, side * 0.58, 3.43, -0.6 + k * 0.15, 0.66, 0.015, 0.045);
    box(4, side * 1.346, 0.94, -1.1, 0.025, 0.24, 0.48);
    for (let k = 0; k < 4; k++) box(3, side * 1.365, 0.87 + k * 0.04, -1.1, 0.015, 0.014, 0.4);
    for (const z of [-0.85, 0.85]) {
      const wheel = new THREE.CylinderGeometry(0.3, 0.3, 0.16, 16);
      wheel.rotateZ(Math.PI / 2);
      wheel.translate(side * 0.97, 0.3, z);
      bins[3]?.push(wheel);
      const hub = new THREE.CylinderGeometry(0.14, 0.14, 0.18, 12);
      hub.rotateZ(Math.PI / 2);
      hub.translate(side * 1.02, 0.3, z);
      bins[4]?.push(hub);
      box(3, side * 0.76, 0.36, z, 0.2, 0.16, 0.68);
    }
  }
  box(4, 0, 3.34, 0, 1.8, 0.24, 1.65);
  if (cab) {
    // Sculpted tapered end with a swept, panoramic windscreen.
    const rings = [
      [sign * 0.96, 1.31, 0.45, 3.15],
      [sign * 1.45, 1.18, 0.49, 2.98],
      [sign * 1.76, 0.99, 0.56, 2.7],
    ];
    const vertices: number[] = [];
    for (let i = 0; i < 2; i++) {
      const a = rings[i]!,
        b = rings[i + 1]!;
      const ring = (r: number[]) => [
        [-r[1]!, r[2]!, r[0]!],
        [r[1]!, r[2]!, r[0]!],
        [r[1]!, r[3]!, r[0]!],
        [-r[1]!, r[3]!, r[0]!],
      ];
      const aa = ring(a),
        bb = ring(b);
      for (let j = 0; j < 4; j++)
        for (const p of [
          aa[j]!,
          bb[j]!,
          bb[(j + 1) % 4]!,
          aa[j]!,
          bb[(j + 1) % 4]!,
          aa[(j + 1) % 4]!,
        ])
          vertices.push(...p);
    }
    const nose = new THREE.BufferGeometry();
    nose.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
    nose.computeVertexNormals();
    bins[0]?.push(nose);
    box(1, 0, 0.79, sign * 1.73, 1.95, 0.39, 0.15);
    box(3, 0, 0.51, sign * 1.75, 1.92, 0.12, 0.17);
    box(3, 0, 2.08, sign * 1.63, 2.13, 1.22, 0.11, sign * -0.28);
    box(2, 0, 2.09, sign * 1.697, 1.95, 1.06, 0.025, sign * -0.28);
    box(3, 0, 2.82, sign * 1.48, 1.4, 0.25, 0.1);
    rod(3, [-0.78, 1.61, sign * 1.87], [0.06, 2.18, sign * 1.68], 0.021);
    for (const side of [-1, 1]) {
      box(3, side * 0.75, 1.17, sign * 1.75, 0.39, 0.25, 0.1);
      box(5, side * 0.75, 1.18, sign * 1.81, 0.28, 0.075, 0.02);
      box(4, side * 0.65, 0.38, sign * 1.71, 0.22, 0.07, 0.22);
      rod(3, [side * 1.17, 2.5, sign * 0.9], [side * 1.49, 2.43, sign * 1.11], 0.03);
      box(3, side * 1.49, 2.43, sign * 1.11, 0.12, 0.25, 0.15);
    }
    box(3, 0, 0.23, sign * 1.56, 0.36, 0.21, 0.4);
  }
  if (index === 2) {
    // Folded diamond pantograph with contact shoe and ceramic insulators.
    for (const side of [-0.45, 0.45]) {
      rod(1, [side, 3.51, -0.8], [side, 4.12, 0], 0.035);
      rod(4, [side, 4.12, 0], [side, 3.51, 0.8], 0.028);
      rod(4, [side, 4.12, 0], [side, 4.48, -0.48], 0.027);
      rod(1, [side, 3.51, -0.8], [side, 4.48, -0.48], 0.025);
      box(0, side, 3.54, -0.8, 0.15, 0.17, 0.15);
    }
    box(3, 0, 4.48, -0.48, 1.3, 0.06, 0.16);
  }
  return bins.map((parts) => {
    const result = parts.length ? mergeGeometries(parts) : null;
    parts.forEach((g) => g.dispose());
    return result;
  });
}
function Section({ index, train }: { index: number; train: number }) {
  const root = useRef<THREE.Group>(null);
  const doors = useRef<(THREE.Group | null)[]>([]);
  const opening = useRef(0);
  const geometries = useMemo(() => sectionGeometry(index), [index]);
  useEffect(() => () => geometries.forEach((g) => g?.dispose()), [geometries]);
  useFrame((_, dt) => {
    const r = getGame().rail,
      t = r.trains[train],
      line = t && r.lines[t.line];
    if (!root.current || !t || !line) return;
    const pose = railBodyPose(
      line,
      t.s,
      t.dir,
      ((2 - index) * TRAIN_LENGTH) / TRAM_SECTIONS,
      TRAIN_LENGTH / TRAM_SECTIONS,
    );
    root.current.position.set(pose.x, pose.y + 0.15, pose.z);
    root.current.rotation.set(0, pose.heading, 0);
    root.current.rotateX(-pose.pitch);
    opening.current = THREE.MathUtils.damp(opening.current, t.doors ? 1 : 0, 6, Math.min(dt, 0.05));
    doors.current.forEach((d, k) => {
      if (d) {
        const open = k >= 2 ? opening.current : 0;
        d.position.z = (k % 2 === 0 ? -1 : 1) * (0.32 + open * 0.58);
        d.position.x = (k < 2 ? -1 : 1) * (1.385 + open * 0.04);
      }
    });
  });
  return (
    <group ref={root} name={`Articulated tram section ${index + 1}`}>
      {geometries.map(
        (g, m) =>
          g && (
            <mesh key={m} geometry={g} castShadow receiveShadow>
              <meshStandardMaterial
                color={COLORS[m] ?? "#e3e7e6"}
                metalness={m === 4 ? 0.72 : m === 2 ? 0.5 : 0.22}
                roughness={m === 2 ? 0.19 : 0.43}
                side={THREE.DoubleSide}
                {...(m === 5 ? { emissive: COLORS[5], emissiveIntensity: 0.8 } : {})}
              />
            </mesh>
          ),
      )}
      {index > 0 &&
        index < TRAM_SECTIONS - 1 &&
        [-1, 1].flatMap((side, si) =>
          [-1, 1].map((leaf, li) => (
            <group
              key={`${side}:${leaf}`}
              ref={(el) => {
                doors.current[si * 2 + li] = el;
              }}
              position={[side * 1.385, 0, leaf * 0.32]}
              name="Sliding tram door"
            >
              <mesh position={[0, 1.74, 0]}>
                <boxGeometry args={[0.045, 2.32, 0.62]} />
                <meshStandardMaterial color="#c6cecf" metalness={0.45} roughness={0.4} />
              </mesh>
              <mesh position={[side * 0.03, 2.08, 0]}>
                <boxGeometry args={[0.018, 1.2, 0.48]} />
                <meshStandardMaterial color="#183641" metalness={0.45} roughness={0.18} />
              </mesh>
              <mesh position={[side * 0.035, 0.91, 0]}>
                <boxGeometry args={[0.018, 0.44, 0.61]} />
                <meshStandardMaterial color="#bd303c" />
              </mesh>
              <mesh position={[side * 0.039, 1.28, -leaf * 0.21]}>
                <boxGeometry args={[0.018, 0.14, 0.035]} />
                <meshStandardMaterial color="#ffcb68" />
              </mesh>
            </group>
          )),
        )}
    </group>
  );
}
function Joint({ index, train }: { index: number; train: number }) {
  const ref = useRef<THREE.Group>(null);
  const geometry = useMemo(() => {
    const parts: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 8; k++)
      for (const [x, y, w, h] of [
        [-1.24, 1.85, 0.075, 2.55],
        [1.24, 1.85, 0.075, 2.55],
        [0, 3.12, 2.53, 0.075],
        [0, 0.57, 2.53, 0.075],
      ]) {
        const g = new THREE.BoxGeometry(w, h, 0.035);
        g.translate(x ?? 0, y ?? 0, -0.17 + k * 0.048);
        parts.push(g);
      }
    const g = mergeGeometries(parts)!;
    parts.forEach((p) => p.dispose());
    return g;
  }, []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useFrame(() => {
    const r = getGame().rail,
      t = r.trains[train],
      l = t && r.lines[t.line];
    if (!ref.current || !t || !l) return;
    const p = railBodyPose(l, t.s, t.dir, ((1.5 - index) * TRAIN_LENGTH) / TRAM_SECTIONS, 0.4);
    ref.current.position.set(p.x, p.y + 0.15, p.z);
    ref.current.rotation.set(0, p.heading, 0);
    ref.current.rotateX(-p.pitch);
  });
  return (
    <group ref={ref} name="Flexible tram bellows">
      <mesh geometry={geometry}>
        <meshStandardMaterial color="#42494d" roughness={0.85} />
      </mesh>
    </group>
  );
}
export function TramModel({ index }: { index: number }) {
  const ref = useRef<THREE.Group>(null);
  const r = getGame().rail,
    t = r.trains[index],
    line = t && r.lines[t.line];
  const sign = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 96;
    const c = canvas.getContext("2d");
    if (c) {
      c.fillStyle = "#10191b";
      c.fillRect(0, 0, 512, 96);
      c.fillStyle = "#ffb020";
      c.font = "bold 39px monospace";
      c.fillText(`${line?.id ?? ""}  CITY LIGHT RAIL`, 14, 62);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, [line]);
  useEffect(() => () => sign.dispose(), [sign]);
  useFrame(({ camera }) => {
    const r = getGame().rail,
      t = r.trains[index],
      l = t && r.lines[t.line];
    if (!ref.current || !t || !l) return;
    const p = railPoint(l, t.s, t.dir);
    ref.current.visible =
      Math.hypot(p.x - camera.position.x, p.z - camera.position.z) < 450 &&
      !(r.player === index && getGame().mode === "train" && getUi().camera === "cockpit");
  });
  return (
    <group ref={ref} name="Original articulated light rail tram">
      {Array.from({ length: TRAM_SECTIONS }, (_, i) => (
        <Section key={i} index={i} train={index} />
      ))}
      {Array.from({ length: TRAM_SECTIONS - 1 }, (_, i) => (
        <Joint key={i} index={i} train={index} />
      ))}
      <Destination train={index} texture={sign} />
    </group>
  );
}
function Destination({ train, texture }: { train: number; texture: THREE.Texture }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(() => {
    const r = getGame().rail,
      t = r.trains[train],
      l = t && r.lines[t.line];
    if (!ref.current || !t || !l) return;
    const p = railBodyPose(l, t.s, t.dir, 7.2, 3.6);
    ref.current.position.set(p.x, p.y + 0.15, p.z);
    ref.current.rotation.set(0, p.heading, 0);
    ref.current.rotateX(-p.pitch);
  });
  return (
    <group ref={ref}>
      <mesh position={[0, 2.83, 1.537]}>
        <planeGeometry args={[1.32, 0.22]} />
        <meshBasicMaterial map={texture} />
      </mesh>
    </group>
  );
}
