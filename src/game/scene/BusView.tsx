import { useGLTF } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import busModel from "@/assets/models/trolleybus.glb.asset.json";

import {
  ORIGIN_AHEAD,
  POLE_BASE_AHEAD,
  POLE_BASE_HEIGHT,
  POLE_LENGTH,
  POLE_SPACING,
} from "../sim/bus";
import { getGame, getUi } from "../store";
import { setBodyRotation } from "./busPose";

useGLTF.preload(busModel.url);

/** The model floats this far above its own origin. */
const MODEL_LIFT = 0.2;
const WHEEL_RADIUS = 0.5;
const BASE_Z = POLE_BASE_AHEAD - ORIGIN_AHEAD;
/** rope drums on the rear panel */
const DRUM = { x: 0.55, y: 1.55, z: -6.14 };

/** World-to-bus transform, refreshed every frame so the paint is laid out in the bus's own length, height and width. */
const BUS_INV = new THREE.Matrix4();

/**
 * "Live Wire" livery, painted onto the single-colour body: a pearl front, a navy-to-teal sweep that
 * rises to the roof at the rear, cyan and amber pinstripes riding the sweep, and a lightning bolt.
 * Bus space: x across, y up from the road, z along the bus (front at about +6, rear at about -6).
 */
function liveryMaterial(): THREE.MeshPhysicalMaterial {
  const m = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    metalness: 0.3,
    roughness: 0.3,
    clearcoat: 0.9,
    clearcoatRoughness: 0.12,
    side: THREE.DoubleSide,
  });
  m.onBeforeCompile = (shader) => {
    shader.uniforms["uBusInv"] = { value: BUS_INV };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform mat4 uBusInv;\nvarying vec3 vBus;")
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvBus = (uBusInv * modelMatrix * vec4(transformed, 1.0)).xyz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vBus;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float by = vBus.y;
        float bz = vBus.z;
        float aa = 0.012;
        // how far the sweep has risen: 0 at the front, 1 at the rear
        float rise = 1.0 - smoothstep(-4.6, 3.8, bz);
        float edge = 0.62 + 2.5 * pow(rise, 1.35) + 0.05 * sin(bz * 1.7);
        vec3 pearl = vec3(0.94, 0.95, 0.96);
        vec3 deep = mix(vec3(0.0, 0.42, 0.46), vec3(0.02, 0.05, 0.2), 1.0 - smoothstep(-6.0, 1.5, bz));
        vec3 cyan = vec3(0.1, 0.85, 0.95);
        vec3 amber = vec3(1.0, 0.62, 0.05);
        vec3 livery = pearl;
        // amber then cyan pinstripes just above the sweep
        livery = mix(livery, amber, smoothstep(edge + 0.26, edge + 0.26 - aa, by) * smoothstep(edge + 0.17, edge + 0.17 + aa, by));
        livery = mix(livery, cyan, smoothstep(edge + 0.11, edge + 0.11 - aa, by) * smoothstep(edge + 0.04, edge + 0.04 + aa, by));
        float inSweep = smoothstep(edge, edge - aa, by);
        livery = mix(livery, deep, inSweep);
        // lightning bolt across the dark rear half
        float tri = abs(fract(bz * 0.55) - 0.5) * 2.0;
        float boltY = 1.25 + 0.5 * tri + 0.12 * rise;
        float bolt = smoothstep(0.05, 0.05 - aa, abs(by - boltY)) * smoothstep(-0.6, -1.0, bz) * smoothstep(-5.9, -5.5, bz);
        livery = mix(livery, cyan, bolt * inSweep);
        // thin amber sill line, dark skirt, satin grey roof
        livery = mix(livery, amber, smoothstep(0.47, 0.47 - aa, by) * smoothstep(0.42, 0.42 + aa, by));
        livery = mix(livery, vec3(0.04, 0.05, 0.07), smoothstep(0.42, 0.42 - aa, by));
        livery = mix(livery, vec3(0.2, 0.22, 0.25), smoothstep(2.94, 2.94 + aa, by));
        diffuseColor.rgb = livery;`,
      );
  };
  return m;
}

function buildMaterials(): Record<string, THREE.Material> {
  return {
    exterior: liveryMaterial(),
    glass_beffio: new THREE.MeshPhysicalMaterial({
      color: 0x1a262c,
      metalness: 0.7,
      roughness: 0.06,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    interior: new THREE.MeshStandardMaterial({
      color: 0x6d737a,
      roughness: 0.85,
      side: THREE.DoubleSide,
    }),
    dash: new THREE.MeshStandardMaterial({
      color: 0x1c1f23,
      roughness: 0.7,
      side: THREE.DoubleSide,
    }),
    gauges: new THREE.MeshStandardMaterial({
      color: 0x111111,
      emissive: 0x3fd0ff,
      emissiveIntensity: 0.6,
    }),
    placa_electronica: new THREE.MeshStandardMaterial({
      color: 0x1a0e00,
      emissive: 0xff8a00,
      emissiveIntensity: 1.6,
      side: THREE.DoubleSide,
    }),
    custom_plate: new THREE.MeshStandardMaterial({ color: 0xf3f0e0, roughness: 0.5 }),
    mirrors: new THREE.MeshStandardMaterial({
      color: 0x15171a,
      metalness: 0.6,
      roughness: 0.3,
      side: THREE.DoubleSide,
    }),
    "07___Default": new THREE.MeshStandardMaterial({
      color: 0x14161a,
      roughness: 0.8,
      side: THREE.DoubleSide,
    }),
    "02___Default": new THREE.MeshStandardMaterial({
      color: 0x17181a,
      roughness: 0.82,
      metalness: 0.1,
    }),
    Material__93: new THREE.MeshStandardMaterial({
      color: 0x17181a,
      roughness: 0.82,
      metalness: 0.1,
    }),
  };
}

interface Rig {
  root: THREE.Group;
  poles: THREE.Group[];
  ropes: THREE.Line[];
}

/** Roof gear the diesel model lacks: base, two sprung poles with shoes, retriever drums and ropes. */
function buildPoleRig(): Rig {
  const root = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({
    color: 0x23272b,
    metalness: 0.75,
    roughness: 0.4,
  });
  const bright = new THREE.MeshStandardMaterial({
    color: 0xa9adb2,
    metalness: 0.9,
    roughness: 0.3,
  });
  const carbon = new THREE.MeshStandardMaterial({ color: 0x0c0c0c, roughness: 0.6 });
  const plate = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.12, 1.9), steel);
  plate.position.set(0, POLE_BASE_HEIGHT - 0.14, BASE_Z - 0.1);
  plate.castShadow = true;
  root.add(plate);
  // insulated walkway and cable duct behind the bases, where the poles rest when hooked
  const duct = new THREE.Mesh(
    new THREE.BoxGeometry(0.5, 0.08, 4.4),
    new THREE.MeshStandardMaterial({ color: 0x3b3f44, roughness: 0.7 }),
  );
  duct.position.set(0, POLE_BASE_HEIGHT - 0.2, BASE_Z - 3.2);
  root.add(duct);
  const hook = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.22, 0.08), steel);
  hook.position.set(0, POLE_BASE_HEIGHT - 0.06, BASE_Z - 5.3);
  root.add(hook);

  const poles: THREE.Group[] = [];
  const ropes: THREE.Line[] = [];
  const ropeMat = new THREE.LineBasicMaterial({ color: 0x111111 });
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? 1 : -1; // pole 0 is the left one: +X in bus space
    const g = new THREE.Group();
    g.rotation.order = "YXZ";
    g.position.set(side * POLE_SPACING, POLE_BASE_HEIGHT, BASE_Z);
    const swivel = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.16, 12), bright);
    swivel.position.y = -0.06;
    g.add(swivel);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.04, POLE_LENGTH, 8), steel);
    pole.rotation.x = -Math.PI / 2;
    pole.position.z = -POLE_LENGTH / 2;
    pole.castShadow = true;
    g.add(pole);
    for (const sx of [-0.07, 0.07]) {
      const spring = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.9, 8), bright);
      spring.rotation.x = -Math.PI / 2;
      spring.position.set(sx, -0.02, -0.5);
      g.add(spring);
    }
    const harp = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.1, 0.34), bright);
    harp.position.set(0, 0, -POLE_LENGTH + 0.05);
    g.add(harp);
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.26), carbon);
    shoe.position.set(0, 0.05, -POLE_LENGTH + 0.05);
    g.add(shoe);
    root.add(g);
    poles.push(g);

    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.12, 14), steel);
    drum.rotation.x = Math.PI / 2;
    drum.position.set(side * DRUM.x, DRUM.y, DRUM.z);
    root.add(drum);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 0, 1, 0], 3));
    const rope = new THREE.Line(geo, ropeMat);
    rope.frustumCulled = false;
    root.add(rope);
    ropes.push(rope);
  }
  return { root, poles, ropes };
}

interface Lamps {
  root: THREE.Group;
  head: THREE.MeshStandardMaterial;
  tail: THREE.MeshStandardMaterial;
  left: THREE.MeshStandardMaterial;
  right: THREE.MeshStandardMaterial;
  beams: THREE.SpotLight[];
  cabin: THREE.PointLight;
}

function buildLamps(): Lamps {
  const root = new THREE.Group();
  const head = new THREE.MeshStandardMaterial({
    color: 0xfff6dd,
    emissive: 0xfff0c8,
    emissiveIntensity: 0.4,
  });
  const tail = new THREE.MeshStandardMaterial({
    color: 0x5a0a0a,
    emissive: 0xff1010,
    emissiveIntensity: 0.4,
  });
  const left = new THREE.MeshStandardMaterial({
    color: 0x6a3a00,
    emissive: 0xff9000,
    emissiveIntensity: 0,
  });
  const right = left.clone();
  const add = (mat: THREE.Material, x: number, y: number, z: number, w: number, h: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.05), mat);
    m.position.set(x, y, z);
    root.add(m);
  };
  for (const s of [-1, 1]) {
    add(head, s * 0.98, 0.72, 6.07, 0.34, 0.16);
    add(tail, s * 1.05, 1.25, -6.1, 0.2, 0.34);
    add(s === 1 ? left : right, s * 1.24, 0.72, 6.05, 0.14, 0.14);
    add(s === 1 ? left : right, s * 1.05, 0.88, -6.1, 0.2, 0.2);
  }
  const beams: THREE.SpotLight[] = [];
  for (const s of [-1, 1]) {
    const l = new THREE.SpotLight(0xfff0d0, 0, 70, 0.5, 0.6, 1.4);
    l.position.set(s * 0.95, 0.8, 6.1);
    l.target.position.set(s * 1.4, 0, 30);
    root.add(l, l.target);
    beams.push(l);
  }
  const cabin = new THREE.PointLight(0xdfeaff, 0, 9, 1.5);
  cabin.position.set(0, 2.3, 0);
  root.add(cabin);
  return { root, head, tail, left, right, beams, cabin };
}

export function BusView() {
  const { scene } = useGLTF(busModel.url);
  const outer = useRef<THREE.Group>(null);
  const tilt = useRef<THREE.Group>(null);
  const spin = useRef(0);

  const model = useMemo(() => {
    const copy = scene.clone(true);
    const mats = buildMaterials();
    copy.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const name = (mesh.material as THREE.Material).name;
      mesh.material = mats[name] ?? mesh.material;
      mesh.castShadow = name !== "glass_beffio";
      mesh.receiveShadow = true;
      if (name === "glass_beffio") mesh.renderOrder = 2;
    });
    copy.position.y = -MODEL_LIFT;
    return copy;
  }, [scene]);
  const rig = useMemo(buildPoleRig, []);
  const lamps = useMemo(buildLamps, []);

  const parts = useRef<{
    steer: THREE.Object3D[];
    roll: THREE.Object3D[];
    doors: { node: THREE.Object3D; home: THREE.Vector3; slide: number }[];
    wheel: THREE.Object3D | null;
  }>({ steer: [], roll: [], doors: [], wheel: null });

  useLayoutEffect(() => {
    const find = (n: string) => model.getObjectByName(n) ?? null;
    const p = parts.current;
    p.steer = [find("Wheel_Pivot"), find("Wheel_Pivot_1")].filter((o): o is THREE.Object3D => !!o);
    p.roll = [...p.steer, find("Wheel_Pivot_2"), find("Wheel_Pivot_3")].filter(
      (o): o is THREE.Object3D => !!o,
    );
    for (const o of p.roll) o.rotation.order = "YXZ";
    // each doorway has two leaves that part: one slides towards the rear, one towards the front
    const leaves: [string, number][] = [
      ["front_door", -1],
      ["front_doo0", 1],
      ["rear_door0", -1],
      ["rear_door_", 1],
    ];
    p.doors = leaves.flatMap(([n, slide]) => {
      const node = find(n);
      return node ? [{ node, home: node.position.clone(), slide }] : [];
    });
    p.wheel = find("steer");
  }, [model]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const g = getGame();
    const b = g.bus;
    const o = outer.current;
    if (!o) return;
    const fx = Math.sin(b.heading);
    const fz = Math.cos(b.heading);
    o.position.set(b.x + fx * ORIGIN_AHEAD, 0, b.z + fz * ORIGIN_AHEAD);
    o.rotation.y = b.heading;
    o.updateMatrixWorld();
    BUS_INV.copy(o.matrixWorld).invert();
    if (tilt.current) {
      // body leans out of a turn and dips under braking
      setBodyRotation(tilt.current.rotation, b);
    }
    const p = parts.current;
    spin.current += (b.v / WHEEL_RADIUS) * dt;
    for (const w of p.roll) w.rotation.x = spin.current;
    for (const w of p.steer) w.rotation.y = -b.steer;
    // model units are centimetres
    for (const d of p.doors) {
      const open = b.doors;
      d.node.position.set(
        d.home.x - Math.min(1, open * 3) * 9,
        d.home.y,
        d.home.z + d.slide * Math.max(0, open - 0.25) * 62,
      );
    }
    for (let i = 0; i < 2; i++) {
      const pole = rig.poles[i];
      const rope = rig.ropes[i];
      if (!pole || !rope) continue;
      const yaw = b.pole.yaw[i] ?? 0;
      const pitch = b.pole.pitch[i] ?? 0;
      pole.rotation.set(pitch, yaw, 0);
      const h = POLE_LENGTH * Math.cos(pitch);
      const side = i === 0 ? 1 : -1;
      const attr = rope.geometry.getAttribute("position") as THREE.BufferAttribute;
      attr.setXYZ(
        0,
        pole.position.x - Math.sin(yaw) * h,
        POLE_BASE_HEIGHT + POLE_LENGTH * Math.sin(pitch),
        BASE_Z - Math.cos(yaw) * h,
      );
      attr.setXYZ(1, side * DRUM.x, DRUM.y, DRUM.z);
      attr.needsUpdate = true;
    }
    // lamps
    const ui = getUi();
    const dark = ui.time !== "day" || ui.weather !== "clear";
    const blink = Math.floor(state.clock.elapsedTime / 0.42) % 2 === 0;
    lamps.head.emissiveIntensity = dark ? 3 : 0.5;
    lamps.tail.emissiveIntensity =
      (dark ? 1 : 0.3) + (b.motor < 0 || (Math.abs(b.v) < 0.1 && g.phase === "driving") ? 2.2 : 0);
    lamps.left.emissiveIntensity = b.signal === -1 && blink ? 3.5 : 0;
    lamps.right.emissiveIntensity = b.signal === 1 && blink ? 3.5 : 0;
    for (const l of lamps.beams) l.intensity = ui.time === "night" ? 900 : dark ? 250 : 0;
    lamps.cabin.intensity = ui.time === "night" ? 14 : 0;
  });

  return (
    <group ref={outer}>
      <group ref={tilt}>
        <primitive object={model} />
        <primitive object={lamps.root} />
      </group>
      <primitive object={rig.root} />
    </group>
  );
}
