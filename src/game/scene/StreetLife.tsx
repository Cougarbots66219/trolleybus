import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { SIDEWALK_WALKERS, CROSSWALK_WALKERS } from "../sim/streetlife";
import { getGame } from "../store";

/** Small repeated street users: instanced walkers, bicycle frames, wheels and riders. */
export function StreetLife() {
  const built = useMemo(() => {
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
    const colored = (g: THREE.BufferGeometry, color: string) => {
      const c = new THREE.Color(color),
        arr = new Float32Array(g.getAttribute("position").count * 3);
      for (let i = 0; i < arr.length; i += 3) {
        arr[i] = c.r;
        arr[i + 1] = c.g;
        arr[i + 2] = c.b;
      }
      g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
      return g;
    };
    const bar = (a: THREE.Vector3, b: THREE.Vector3, radius: number, color: string) => {
      const g = new THREE.CylinderGeometry(radius, radius, a.distanceTo(b), 6);
      g.applyQuaternion(
        new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          b.clone().sub(a).normalize(),
        ),
      );
      g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
      return colored(g, color);
    };
    const join = (parts: THREE.BufferGeometry[]) => {
      const g = mergeGeometries(parts);
      parts.forEach((p) => p.dispose());
      if (!g) throw new Error("Street geometry failed");
      return g;
    };
    const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const rear = v(0, 0.36, -0.65),
      front = v(0, 0.36, 0.65),
      crank = v(0, 0.38, -0.08),
      seat = v(0, 0.88, -0.25),
      stem = v(0, 0.88, 0.48);
    const frame = join(
      [
        [rear, crank],
        [rear, seat],
        [seat, crank],
        [seat, stem],
        [stem, crank],
        [stem, front],
      ]
        .map(([a, b]) => bar(a ?? rear, b ?? front, 0.035, "#ca542f"))
        .concat([
          bar(v(-0.27, 0.95, 0.5), v(0.27, 0.95, 0.5), 0.035, "#777c81"),
          colored(new THREE.BoxGeometry(0.2, 0.09, 0.3).translate(0, 0.93, -0.25), "#25292c"),
        ]),
    );
    const wheel = join([
      colored(new THREE.TorusGeometry(0.33, 0.035, 6, 16).rotateY(Math.PI / 2), "#202326"),
      ...[0, Math.PI / 3, (2 * Math.PI) / 3].map((a) =>
        bar(
          v(0, Math.cos(a) * 0.31, Math.sin(a) * 0.31),
          v(0, -Math.cos(a) * 0.31, -Math.sin(a) * 0.31),
          0.01,
          "#aab4ba",
        ),
      ),
    ]);
    const rider = join([
      colored(
        new THREE.CapsuleGeometry(0.16, 0.35, 3, 8).rotateX(0.45).translate(0, 1.25, -0.1),
        "#38888c",
      ),
      colored(new THREE.SphereGeometry(0.12, 8, 6).translate(0, 1.64, 0.08), "#d8ac88"),
      colored(
        new THREE.SphereGeometry(0.14, 8, 6).scale(1, 0.6, 1).translate(0, 1.74, 0.08),
        "#f2cd54",
      ),
      ...[-1, 1].flatMap((side) => [
        bar(v(side * 0.15, 1.4, 0), v(side * 0.26, 0.98, 0.5), 0.055, "#d8ac88"),
        bar(v(side * 0.12, 0.95, -0.24), v(side * 0.15, 0.57, 0.12), 0.07, "#303f54"),
        bar(v(side * 0.15, 0.57, 0.12), v(side * 0.15, 0.28, -0.05), 0.06, "#303f54"),
      ]),
    ]);
    const torso = join([
      colored(new THREE.CapsuleGeometry(0.17, 0.4, 3, 8).translate(0, 1.15, 0), "#d9ae5b"),
      colored(new THREE.SphereGeometry(0.12, 8, 6).translate(0, 1.66, 0), "#d8ac88"),
      ...[-1, 1].map((side) =>
        bar(v(side * 0.22, 1.34, 0), v(side * 0.25, 0.9, 0), 0.06, "#d9ae5b"),
      ),
    ]);
    const leg = colored(
      new THREE.CapsuleGeometry(0.075, 0.5, 3, 6).translate(0, -0.29, 0),
      "#283340",
    );
    const mesh = (g: THREE.BufferGeometry, count: number) => {
      const m = new THREE.InstancedMesh(g, material, count);
      m.castShadow = true;
      m.frustumCulled = false;
      return m;
    };
    return {
      material,
      frame: mesh(frame, 16),
      wheel: mesh(wheel, 32),
      rider: mesh(rider, 16),
      torso: mesh(torso, SIDEWALK_WALKERS + CROSSWALK_WALKERS),
      legs: mesh(leg, (SIDEWALK_WALKERS + CROSSWALK_WALKERS) * 2),
    };
  }, []);
  useMemo(() => {
    const color = new THREE.Color();
    const colors = ["#e7a35b", "#5598cf", "#80b27a", "#c9748f", "#a18bcb", "#d8d4c8"];
    for (let i = 0; i < SIDEWALK_WALKERS + CROSSWALK_WALKERS; i++)
      built.torso.setColorAt(i, color.set(colors[i % colors.length] ?? "#ffffff"));
  }, [built]);
  const transform = useMemo(() => new THREE.Object3D(), []);
  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const rotation = useMemo(() => new THREE.Matrix4(), []);
  useEffect(
    () => () => {
      [built.frame, built.wheel, built.rider, built.torso, built.legs].forEach((m) =>
        m.geometry.dispose(),
      );
      built.material.dispose();
    },
    [built],
  );
  useFrame(() => {
    const g = getGame();
    const bikes = g.traffic.cars.filter((c) => c.kind === "bike");
    built.frame.count = built.rider.count = bikes.length;
    built.wheel.count = bikes.length * 2;
    for (const [i, b] of bikes.entries()) {
      transform.position.set(b.x, 0.05, b.z);
      transform.rotation.set(0, b.heading, 0);
      transform.updateMatrix();
      built.frame.setMatrixAt(i, transform.matrix);
      built.rider.setMatrixAt(i, transform.matrix);
      for (const [j, end] of [-1, 1].entries()) {
        matrix.makeTranslation(0, 0.36, end * 0.65);
        rotation.makeRotationX(b.distance / 0.33);
        matrix.multiply(rotation);
        matrix.premultiply(transform.matrix);
        built.wheel.setMatrixAt(i * 2 + j, matrix);
      }
    }
    const walkers = g.streetLife.walkers;
    built.torso.count = walkers.length;
    built.legs.count = walkers.length * 2;
    for (const [i, p] of walkers.entries()) {
      transform.position.set(p.x, 0.2, p.z);
      transform.rotation.set(0, p.heading, 0);
      transform.updateMatrix();
      built.torso.setMatrixAt(i, transform.matrix);
      for (const [j, side] of [-1, 1].entries()) {
        matrix.makeTranslation(side * 0.1, 0.77, 0);
        rotation.makeRotationX(p.moving ? Math.sin(p.distance * 5 + i) * 0.42 * side : 0);
        matrix.multiply(rotation);
        matrix.premultiply(transform.matrix);
        built.legs.setMatrixAt(i * 2 + j, matrix);
      }
    }
    [built.frame, built.wheel, built.rider, built.torso, built.legs].forEach((m) => {
      m.instanceMatrix.needsUpdate = true;
    });
  });
  return (
    <group name="Moving pedestrians and cyclists">
      {[built.frame, built.wheel, built.rider, built.torso, built.legs].map((mesh, i) => (
        <primitive key={i} object={mesh} />
      ))}
    </group>
  );
}
