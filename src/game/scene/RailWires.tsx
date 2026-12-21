import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  railContactPoint,
  railCurve,
  railCurveSuspension,
  railOffset,
  railWireSupports,
  RAIL_CONTACT_HEIGHT,
  RAIL_OFFSET,
  type RailLine,
} from "../sim/rail";
import { getUi } from "../store";
import { viewRange } from "../view";

const STATION_ROOF = 5.9;
/** Contact and suspension geometry follows the same rail profile as each tram. */
export function RailWires({ line, from, to }: { line: RailLine; from: number; to: number }) {
  const root = useRef<THREE.Group>(null);
  const meshes = useMemo(() => {
    const bins: THREE.BufferGeometry[][] = [[], [], []];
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
    const at = (s: number, left: number, up: number) => {
      const p = railOffset(line, s, -left, up);
      return new THREE.Vector3(p.x, p.y, p.z);
    };
    const wire = (s: number, extra = 0) => at(s, 0, RAIL_CONTACT_HEIGHT + extra);
    // A messenger cable above the contact wire, with gentle sag between supports.
    const sag = (s: number) => 0.35 + (0.2 * (Math.cos((s * Math.PI * 2) / 35) + 1)) / 2;
    let s = from;
    while (s < to) {
      const end = Math.min(to, s + (railCurve(line, s) || railCurve(line, s + 5) ? 2.5 : 5));
      rod(0, wire(s), wire(end), 0.045);
      rod(0, wire(s, sag(s)), wire(end, sag(end)), 0.032);
      if (Math.round(s) % 10 === 0) rod(0, wire(s), wire(s, sag(s)), 0.024);
      s = end;
    }
    for (const support of railWireSupports(line)) {
      const s = support.s;
      if (s < from || s >= to) continue;
      if (support.kind === "ceiling") {
        rod(1, at(s, 0, STATION_ROOF), wire(s, 0.1), 0.04);
      } else if (support.kind === "wall") {
        // Wall-mounted insulated hangers; no poles through the tunnel ceiling.
        rod(1, at(s, RAIL_OFFSET - 3.38, 5.35), wire(s, 0.7), 0.035);
        rod(1, wire(s, 0.7), wire(s, 0.1), 0.04);
      } else {
        // The mast stands on the road's centre line, to the left of this track.
        rod(1, at(s, RAIL_OFFSET, 0.1), at(s, RAIL_OFFSET, 6.45), 0.095);
        // A kerbed concrete footing, so the mast stands on concrete even where the median has a gap.
        const base = railOffset(line, s, -RAIL_OFFSET, 0.02),
          footing = new THREE.BoxGeometry(0.8, 0.24, 1.6);
        footing.rotateY(base.heading);
        footing.translate(base.x, base.y, base.z);
        bins[2]?.push(footing);
        rod(1, at(s, RAIL_OFFSET, 6.35), wire(s, 0.7), 0.045);
        rod(1, at(s, RAIL_OFFSET, 5.8), wire(s, 0.7), 0.03);
        rod(1, wire(s, 0.7), wire(s, 0.1), 0.04);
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
    const p = railContactPoint(line, (from + to) / 2);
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
              ) : i === 2 ? (
                <meshStandardMaterial color="#b3b0a6" roughness={0.95} />
              ) : (
                <meshStandardMaterial color="#59636a" metalness={0.4} roughness={0.6} />
              )}
            </mesh>
          ),
      )}
    </group>
  );
}

/** Trolleybus-style corner suspension for one line's curves: corner poles, span square and pull-offs. */
export function RailCurveSpans({ line }: { line: RailLine }) {
  const meshes = useMemo(() => {
    const { poles, cables } = railCurveSuspension(line);
    const cable: THREE.BufferGeometry[] = [],
      pole: THREE.BufferGeometry[] = [];
    for (const [a, b] of cables) {
      const from = new THREE.Vector3(a.x, a.y, a.z),
        delta = new THREE.Vector3(b.x, b.y, b.z).sub(from),
        g = new THREE.CylinderGeometry(0.022, 0.022, delta.length(), 5);
      g.applyQuaternion(
        new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize()),
      );
      g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
      cable.push(g);
    }
    for (const p of poles) {
      const g = new THREE.CylinderGeometry(0.09, 0.13, p.y + 0.3, 8);
      g.translate(p.x, (p.y + 0.3) / 2, p.z);
      pole.push(g);
    }
    return [cable, pole].map((parts) => {
      const g = parts.length ? mergeGeometries(parts) : null;
      parts.forEach((x) => x.dispose());
      return g;
    });
  }, [line]);
  useEffect(() => () => meshes.forEach((g) => g?.dispose()), [meshes]);
  return (
    <group name="Tram curve span wires">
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
