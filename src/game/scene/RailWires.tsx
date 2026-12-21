import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { railContactPoint, railHeight, railWireSupports, type RailLine } from "../sim/rail";
import { getUi } from "../store";
import { viewRange } from "../view";

/** Contact and suspension geometry follows the same rail profile as each tram. */
export function RailWires({ line, from, to }: { line: RailLine; from: number; to: number }) {
  const root = useRef<THREE.Group>(null);
  const meshes = useMemo(() => {
    const bins: THREE.BufferGeometry[][] = [[], []];
    const rod = (bin: number, a: THREE.Vector3, b: THREE.Vector3, r: number) => {
      const delta = b.clone().sub(a),
        g = new THREE.CylinderGeometry(r, r, delta.length(), 6);
      g.applyQuaternion(
        new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize()),
      );
      const mid = a.clone().add(b).multiplyScalar(0.5);
      g.translate(mid.x, mid.y, mid.z);
      bins[bin]?.push(g);
    };
    const point = (s: number, dir: 1 | -1, extra = 0) => {
      const p = railContactPoint(line, s, dir);
      return new THREE.Vector3(p.x, p.y + extra, p.z);
    };
    const across = (s: number, side: number, height: number) =>
      new THREE.Vector3(
        line.avenue ? line.c + side : line.start + s,
        railHeight(line, s) + height,
        line.avenue ? line.start + s : line.c + side,
      );
    for (let s = from; s < to; s += 5) {
      const end = Math.min(to, s + 5);
      for (const dir of [1, -1] as const) {
        rod(0, point(s, dir), point(end, dir), 0.045);
        // A messenger cable above the contact wire, with gentle sag between supports.
        const sag = (at: number) => 0.48 + (0.22 * (Math.cos((at * Math.PI * 2) / 25) + 1)) / 2;
        rod(0, point(s, dir, sag(s)), point(end, dir, sag(end)), 0.032);
        if (s % 10 === 0) rod(0, point(s, dir), point(s, dir, sag(s)), 0.024);
      }
    }
    for (const { s, underground } of railWireSupports(line)) {
      if (s < from || s >= to) continue;
      if (underground) {
        // Wall-mounted insulated hangers; no poles through the tunnel ceiling.
        for (const dir of [1, -1] as const) {
          const p = point(s, dir, 0.7),
            side = line.avenue ? -dir : dir;
          rod(1, across(s, side * 3.38, 5.35), p, 0.035);
          rod(1, p, point(s, dir, 0.1), 0.04);
        }
      } else {
        // One median mast carries both tracks, leaving the roadside clear.
        rod(1, across(s, 0, 0.1), across(s, 0, 6.45), 0.095);
        for (const dir of [1, -1] as const) {
          rod(1, across(s, 0, 6.35), point(s, dir, 0.7), 0.045);
          rod(1, across(s, 0, 5.8), point(s, dir, 0.7), 0.03);
          rod(1, point(s, dir, 0.7), point(s, dir, 0.1), 0.04);
        }
      }
    }
    return bins.map((parts) => {
      const g = parts.length ? mergeGeometries(parts) : null;
      parts.forEach((p) => p.dispose());
      return g;
    });
  }, [line, from, to]);
  useEffect(() => () => meshes.forEach((g) => g?.dispose()), [meshes]);
  useFrame(({ camera }) => {
    const p = railContactPoint(line, (from + to) / 2, 1);
    if (root.current)
      root.current.visible =
        Math.hypot(camera.position.x - p.x, camera.position.z - p.z) <
        viewRange(getUi().weather, getUi().quality) + 120;
  });
  return (
    <group ref={root} name="Tram overhead contact wires">
      {meshes.map(
        (g, i) =>
          g && (
            <mesh key={i} geometry={g}>
              {i === 0 ? (
                <meshBasicMaterial color="#33291f" />
              ) : (
                <meshStandardMaterial color="#59636a" metalness={0.4} roughness={0.6} />
              )}
            </mesh>
          ),
      )}
    </group>
  );
}
