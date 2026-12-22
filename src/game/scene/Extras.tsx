import { useGLTF } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import carGreen from "@/assets/models/car-green.glb.asset.json";
import carPurple from "@/assets/models/car-purple.glb.asset.json";
import carRed from "@/assets/models/car-red.glb.asset.json";
import carYellow from "@/assets/models/car-yellow.glb.asset.json";
import busModel from "@/assets/models/trolleybus.glb.asset.json";

import { poleTip } from "../sim/bus";
import { stopNeeded, type Stop } from "../sim/game";
import { PARKED_CAR_LIMIT } from "../sim/streetlife";
import { fleetPoleContacts } from "../sim/traffic";
import { frameFx, getGame, getUi } from "../store";

const CAR_URLS = [carRed.url, carYellow.url, carGreen.url, carPurple.url];
const FLEET_ROUTES = ["1", "14", "22", "30"];
const CAR_SCALE = 1.62;
const BLINKER_BOX = new THREE.BoxGeometry(0.28, 0.2, 0.28);
const BLINKER_MAT = new THREE.MeshBasicMaterial({ color: "#ff9a1a", toneMapped: false });

export function TrafficView() {
  const a = useGLTF(CAR_URLS[0] ?? "");
  const b = useGLTF(CAR_URLS[1] ?? "");
  const c = useGLTF(CAR_URLS[2] ?? "");
  const d = useGLTF(CAR_URLS[3] ?? "");
  const bus = useGLTF(busModel.url);
  const batches = useMemo(
    () =>
      [a.scene, b.scene, c.scene, d.scene, bus.scene, bus.scene, bus.scene, bus.scene].map(
        (source, look) => {
          source.updateMatrixWorld(true);
          const cars = getGame()
            .traffic.cars.map((car, i) => ({ car, i }))
            .filter(({ car }) =>
              look >= 4
                ? car.kind === "bus" && car.route === FLEET_ROUTES[look - 4]
                : car.kind === "car" && car.look % 4 === look,
            )
            .map(({ i }) => i);
          const meshes: THREE.InstancedMesh[] = [];
          const parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
          source.traverse((o) => {
            if (!(o instanceof THREE.Mesh) || Array.isArray(o.material)) return;
            const geo = o.geometry.clone().applyMatrix4(o.matrixWorld);
            if (look >= 4) geo.translate(0, -0.2, 0);
            const list = parts.get(o.material) ?? [];
            list.push(geo);
            parts.set(o.material, list);
          });
          for (const [mat, list] of parts) {
            const geo = mergeGeometries(list);
            list.forEach((g) => g.dispose());
            if (!geo) continue;
            const paint =
              look >= 4 &&
              (mat.name === "exterior" || mat.name.includes("paint") || mat.name.includes("body"));
            const material = paint || look < 4 ? mat.clone() : mat;
            if (look < 4 && material instanceof THREE.MeshStandardMaterial) {
              const color = new THREE.Color(
                ["#e94735", "#f5bd32", "#20bfa9", "#8874e8"][look] ?? "#e94735",
              );
              material.metalness = 0.42;
              material.roughness = 0.27;
              material.onBeforeCompile = (shader) => {
                shader.uniforms["trafficPaint"] = { value: color };
                shader.vertexShader = "varying vec3 vCarBody;\n" + shader.vertexShader;
                shader.vertexShader = shader.vertexShader.replace(
                  "#include <begin_vertex>",
                  "#include <begin_vertex>\nvCarBody=position;",
                );
                shader.fragmentShader =
                  "uniform vec3 trafficPaint; varying vec3 vCarBody;\n" + shader.fragmentShader;
                shader.fragmentShader = shader.fragmentShader.replace(
                  "#include <color_fragment>",
                  `#include <color_fragment>
                   float hi=max(diffuseColor.r,max(diffuseColor.g,diffuseColor.b));
                   float lo=min(diffuseColor.r,min(diffuseColor.g,diffuseColor.b));
                   if(hi-lo>0.12 && vCarBody.y>0.36) {
                     diffuseColor.rgb=trafficPaint;
                     float stripe=step(0.075,abs(vCarBody.x))*step(abs(vCarBody.x),0.18);
                     if(vCarBody.y>0.76) diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.028,0.036,0.045),stripe);
                     if(vCarBody.y<0.52) diffuseColor.rgb*=0.24;
                   }`,
                );
              };
              material.customProgramCacheKey = () => "traffic-sport-v1";
            }
            if (paint && material instanceof THREE.MeshStandardMaterial) {
              material.color.set(
                ["#128b98", "#bc3930", "#674ba5", "#267c4c"][look - 4] ?? "#128b98",
              );
              material.onBeforeCompile = (shader) => {
                shader.vertexShader = "varying vec3 vFleet;\n" + shader.vertexShader;
                shader.vertexShader = shader.vertexShader.replace(
                  "#include <begin_vertex>",
                  "#include <begin_vertex>\nvFleet=position;",
                );
                shader.fragmentShader = "varying vec3 vFleet;\n" + shader.fragmentShader;
                shader.fragmentShader = shader.fragmentShader.replace(
                  "#include <color_fragment>",
                  "#include <color_fragment>\nif(vFleet.y>1.65)diffuseColor.rgb=vec3(0.88,0.91,0.88); if(abs(vFleet.y-1.5)<0.065)diffuseColor.rgb=vec3(1.0,0.65,0.14);",
                );
              };
              material.customProgramCacheKey = () => "fleet-stripe-v1";
            }
            const mesh = new THREE.InstancedMesh(
              geo,
              material,
              cars.length + (look < 4 ? PARKED_CAR_LIMIT : 0),
            );
            mesh.castShadow = true;
            mesh.frustumCulled = false;
            meshes.push(mesh);
          }
          if (look < 4) {
            const details: THREE.BufferGeometry[] = [];
            const add = (x: number, y: number, z: number, w: number, h: number, d: number) => {
              const geo = new THREE.BoxGeometry(w, h, d);
              geo.translate(x, y, z);
              details.push(geo);
            };
            // A small rear wing and splitter stay inside the existing vehicle footprint.
            add(0, 0.78, -1.18, 1.25, 0.055, 0.23);
            for (const side of [-0.43, 0.43]) add(side, 0.69, -1.18, 0.045, 0.18, 0.06);
            add(0, 0.36, 1.32, 1.36, 0.055, 0.13);
            for (const side of [-0.73, 0.73]) add(side, 0.38, 0, 0.045, 0.065, 1.8);
            const geometry = mergeGeometries(details);
            details.forEach((g) => g.dispose());
            if (geometry) {
              const material = new THREE.MeshStandardMaterial({
                color: "#17212a",
                metalness: 0.65,
                roughness: 0.28,
              });
              material.customProgramCacheKey = () => "traffic-sport-v1";
              const mesh = new THREE.InstancedMesh(
                geometry,
                material,
                cars.length + (look < 4 ? PARKED_CAR_LIMIT : 0),
              );
              mesh.frustumCulled = false;
              mesh.castShadow = true;
              meshes.push(mesh);
            }
            for (const [z, color] of [
              [1.405, "#e5f6ff"],
              [-1.405, "#ee263f"],
            ] as const) {
              const parts: THREE.BufferGeometry[] = [];
              for (const x of [-0.48, 0.48]) {
                const g = new THREE.BoxGeometry(0.36, 0.065, 0.025);
                g.translate(x, 0.63, z);
                parts.push(g);
              }
              const g = mergeGeometries(parts);
              parts.forEach((p) => p.dispose());
              if (g) {
                const mat = new THREE.MeshBasicMaterial({ color, toneMapped: false });
                mat.customProgramCacheKey = () => "traffic-sport-v1";
                const mesh = new THREE.InstancedMesh(g, mat, cars.length + PARKED_CAR_LIMIT);
                mesh.frustumCulled = false;
                meshes.push(mesh);
              }
            }
          }
          if (look >= 4) {
            const cv = document.createElement("canvas");
            cv.width = 512;
            cv.height = 128;
            const ctx = cv.getContext("2d");
            if (ctx) {
              ctx.fillStyle = "#101619";
              ctx.fillRect(0, 0, 512, 128);
              ctx.fillStyle = "#ffae39";
              ctx.font = "bold 56px sans-serif";
              ctx.textAlign = "center";
              ctx.fillText(
                ["1 MARKET", "14 HARBOR", "22 PARK", "30 BOWERY"][look - 4] ?? "TRANSIT",
                256,
                83,
              );
            }
            const map = new THREE.CanvasTexture(cv);
            map.colorSpace = THREE.SRGBColorSpace;
            const mat = new THREE.MeshBasicMaterial({
              map,
              side: THREE.DoubleSide,
              toneMapped: false,
            });
            const front = new THREE.PlaneGeometry(2.2, 0.45);
            front.translate(0, 2.8, 6.18);
            const side = new THREE.PlaneGeometry(2.6, 0.45);
            side.rotateY(Math.PI / 2);
            side.translate(1.32, 2.75, 3.5);
            for (const geo of [front, side]) {
              const mesh = new THREE.InstancedMesh(
                geo,
                mat,
                cars.length + (look < 4 ? PARKED_CAR_LIMIT : 0),
              );
              mesh.frustumCulled = false;
              meshes.push(mesh);
            }
          }
          return { cars, meshes };
        },
      ),
    [a.scene, b.scene, c.scene, d.scene, bus.scene, bus.scene, bus.scene, bus.scene],
  );
  const lamps = useMemo(() => new THREE.InstancedMesh(BLINKER_BOX, BLINKER_MAT, 408), []);
  const transform = useMemo(() => new THREE.Object3D(), []);
  const fleetRig = useMemo(() => {
    const count = getGame().traffic.cars.filter((c) => c.kind === "bus").length * 2;
    const steel = new THREE.MeshStandardMaterial({
      color: "#555f65",
      metalness: 0.75,
      roughness: 0.35,
    });
    const rods = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.025, 0.04, 1, 8),
      steel,
      count,
    );
    const shoes = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 0.09, 0.35), steel, count);
    const bases = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.14, 0.16, 0.12, 12),
      steel,
      count,
    );
    for (const mesh of [rods, shoes, bases]) {
      mesh.frustumCulled = false;
      mesh.castShadow = true;
    }
    return {
      rods,
      shoes,
      bases,
      steel,
      direction: new THREE.Vector3(),
      up: new THREE.Vector3(0, 1, 0),
    };
  }, []);
  useEffect(
    () => () => {
      for (const mesh of [fleetRig.rods, fleetRig.shoes, fleetRig.bases]) mesh.geometry.dispose();
      fleetRig.steel.dispose();
    },
    [fleetRig],
  );
  useEffect(
    () => () => {
      const owned = new Set<THREE.Material>();
      batches.forEach((batch) =>
        batch.meshes.forEach((mesh) => {
          mesh.geometry.dispose();
          const mat = mesh.material as THREE.MeshStandardMaterial;
          if (
            mat.customProgramCacheKey() === "fleet-stripe-v1" ||
            mat.customProgramCacheKey() === "traffic-sport-v1" ||
            mat.map instanceof THREE.CanvasTexture
          )
            owned.add(mat);
        }),
      );
      owned.forEach((mat) => {
        const m = mat as THREE.MeshStandardMaterial;
        if (m.map instanceof THREE.CanvasTexture) m.map.dispose();
        m.dispose();
      });
    },
    [batches],
  );
  useFrame(() => {
    const g = getGame();
    let lamp = 0;
    let pole = 0;
    for (const bus of g.traffic.cars.filter((c) => c.kind === "bus")) {
      for (const contact of fleetPoleContacts(g.traffic, bus)) {
        const { base, tip } = contact;
        fleetRig.direction.set(tip.x - base.x, tip.y - base.y, tip.z - base.z);
        const length = fleetRig.direction.length();
        transform.position.set((base.x + tip.x) / 2, (base.y + tip.y) / 2, (base.z + tip.z) / 2);
        transform.quaternion.setFromUnitVectors(fleetRig.up, fleetRig.direction.normalize());
        transform.scale.set(1, length, 1);
        transform.updateMatrix();
        fleetRig.rods.setMatrixAt(pole, transform.matrix);
        transform.position.set(tip.x, tip.y, tip.z);
        transform.rotation.set(0, bus.heading, 0);
        transform.scale.setScalar(1);
        transform.updateMatrix();
        fleetRig.shoes.setMatrixAt(pole, transform.matrix);
        transform.position.set(base.x, base.y, base.z);
        transform.updateMatrix();
        fleetRig.bases.setMatrixAt(pole++, transform.matrix);
      }
    }
    for (const mesh of [fleetRig.rods, fleetRig.shoes, fleetRig.bases]) {
      mesh.count = pole;
      mesh.instanceMatrix.needsUpdate = true;
    }
    // The emergency traffic button can remove any vehicle. Rebuild the instance lists from the
    // live array so no removed car remains drawn and no index changes hands to the wrong model.
    const used = batches.map(() => 0);
    for (const car of g.traffic.cars) {
      if (car.kind === "bike") continue;
      const look =
        car.kind === "bus" ? 4 + Math.max(0, FLEET_ROUTES.indexOf(car.route)) : car.look % 4;
      const batch = batches[look];
      if (!batch) continue;
      const instance = used[look] ?? 0;
      used[look] = instance + 1;
      transform.position.set(car.x, 0, car.z);
      transform.rotation.set(0, car.heading, 0);
      transform.scale.setScalar(car.kind === "bus" ? 1 : CAR_SCALE);
      transform.updateMatrix();
      for (const mesh of batch.meshes) mesh.setMatrixAt(instance, transform.matrix);
      for (const side of [1, -1])
        for (const end of [1, -1]) {
          const on = (g.clock * 1.5) % 1 < 0.5 && car.signal === (side === 1 ? -1 : 1);
          const x = side * (car.kind === "bus" ? 1.25 : 0.86),
            z = end * (car.kind === "bus" ? 6.1 : 1.95);
          transform.position.set(
            car.x + Math.cos(car.heading) * x + Math.sin(car.heading) * z,
            0.72,
            car.z - Math.sin(car.heading) * x + Math.cos(car.heading) * z,
          );
          transform.scale.setScalar(on ? 1 : 0);
          transform.updateMatrix();
          lamps.setMatrixAt(lamp++, transform.matrix);
        }
    }
    for (const car of g.parkedCars) {
      const batch = batches[car.look % 4];
      if (!batch) continue;
      const instance = used[car.look % 4] ?? 0;
      used[car.look % 4] = instance + 1;
      transform.position.set(car.x, 0, car.z);
      transform.rotation.set(0, car.heading, 0);
      transform.scale.setScalar(CAR_SCALE);
      transform.updateMatrix();
      for (const mesh of batch.meshes) mesh.setMatrixAt(instance, transform.matrix);
    }
    batches.forEach((batch, look) => {
      for (const mesh of batch.meshes) {
        mesh.count = used[look] ?? 0;
        mesh.instanceMatrix.needsUpdate = true;
      }
    });
    lamps.count = lamp;
    lamps.instanceMatrix.needsUpdate = true;
    lamps.frustumCulled = false;
  });
  return (
    <group name="Instanced car traffic">
      {batches.flatMap((batch, i) =>
        batch.meshes.map((mesh, j) => <primitive key={`${i}:${j}`} object={mesh} />),
      )}
      <primitive object={lamps} />
      <group name="Fleet trolley poles">
        <primitive object={fleetRig.rods} />
        <primitive object={fleetRig.shoes} />
        <primitive object={fleetRig.bases} />
      </group>
    </group>
  );
}

const SHIRTS = [
  "#c0392b",
  "#2c6fb7",
  "#2e8b57",
  "#d9a441",
  "#6b4fa0",
  "#44484f",
  "#d06c8a",
  "#e8e4da",
];

/** Sign posts for stops without a shelter, the marker on the stop to serve, and the people waiting there. */
export function StopsLayer() {
  const g = getGame();
  const marker = useRef<THREE.Group>(null);
  const pin = useRef<THREE.Mesh>(null);
  const zone = useRef<THREE.Mesh>(null);
  const MAX = 12;

  const signs = useMemo(() => {
    const root = new THREE.Group();
    const post = new THREE.MeshStandardMaterial({
      color: 0x9aa0a6,
      metalness: 0.7,
      roughness: 0.4,
    });
    const plate = new THREE.MeshStandardMaterial({
      color: 0x0f4fa8,
      roughness: 0.5,
      emissive: 0x0a2a66,
      emissiveIntensity: 0.3,
    });
    const pad = new THREE.MeshStandardMaterial({ color: 0xc9b458, roughness: 0.9 });
    for (const st of g.allStops) {
      if (st.shelter) continue;
      const rx = -st.dirZ;
      const rz = st.dirX;
      const px = st.x + rx * (st.curb + 0.7);
      const pz = st.z + rz * (st.curb + 0.7);
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 3, 8), post);
      p.position.set(px, 1.7, pz);
      p.castShadow = true;
      const s = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.6, 0.6), plate);
      s.position.set(px, 2.9, pz);
      s.rotation.y = Math.atan2(st.dirX, st.dirZ);
      // tactile strip along the kerb
      const t = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.02, 10), pad);
      t.position.set(st.x + rx * (st.curb + 0.4), 0.215, st.z + rz * (st.curb + 0.4));
      t.rotation.y = Math.atan2(st.dirX, st.dirZ);
      root.add(p, s, t);
    }
    return root;
  }, [g]);

  const people = useMemo(() => {
    const bodies = new THREE.InstancedMesh(
      new THREE.CapsuleGeometry(0.17, 0.42, 4, 10),
      new THREE.MeshStandardMaterial({ roughness: 0.85 }),
      MAX,
    );
    const heads = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.12, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0xd9a98a, roughness: 0.7 }),
      MAX,
    );
    const legs = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.13, 0.1, 0.85, 8),
      new THREE.MeshStandardMaterial({ color: 0x23262d, roughness: 0.9 }),
      MAX,
    );
    legs.castShadow = true;
    legs.frustumCulled = false;
    const col = new THREE.Color();
    for (let i = 0; i < MAX; i++)
      bodies.setColorAt(i, col.set(SHIRTS[i % SHIRTS.length] ?? "#888"));
    bodies.castShadow = true;
    bodies.frustumCulled = false;
    heads.frustumCulled = false;
    return { bodies, heads, legs };
  }, []);
  const shown = useRef({ stop: -2, count: -1 });
  const m = useMemo(() => new THREE.Matrix4(), []);

  const layout = (st: Stop | undefined, count: number) => {
    for (let i = 0; i < MAX; i++) {
      if (!st || i >= count) {
        m.makeScale(0, 0, 0);
        people.bodies.setMatrixAt(i, m);
        people.heads.setMatrixAt(i, m);
        people.legs.setMatrixAt(i, m);
        continue;
      }
      const rx = -st.dirZ;
      const rz = st.dirX;
      const along = -5 + ((i * 2.3) % 9);
      const out = st.curb + 1.0 + ((i * 7) % 3) * 0.55;
      const x = st.x + st.dirX * along + rx * out;
      const z = st.z + st.dirZ * along + rz * out;
      m.makeTranslation(x, 0.2 + 0.43, z);
      people.legs.setMatrixAt(i, m);
      m.makeTranslation(x, 0.2 + 1.2, z);
      people.bodies.setMatrixAt(i, m);
      m.makeTranslation(x, 0.2 + 1.68, z);
      people.heads.setMatrixAt(i, m);
    }
    people.bodies.instanceMatrix.needsUpdate = true;
    people.heads.instanceMatrix.needsUpdate = true;
    people.legs.instanceMatrix.needsUpdate = true;
  };

  useFrame((state) => {
    const st = g.depot === "driving" ? (g.depotStop ?? undefined) : g.stops[g.activeStop];
    const count = st ? Math.min(MAX, st.waiting) : 0;
    if (shown.current.stop !== g.activeStop || shown.current.count !== count) {
      shown.current = { stop: g.activeStop, count };
      layout(st, count);
    }
    const grp = marker.current;
    if (!grp) return;
    grp.visible = !!st && g.phase === "driving";
    if (!st) return;
    grp.position.set(st.x, 0, st.z);
    grp.rotation.y = Math.atan2(st.dirX, st.dirZ);
    const t = state.clock.elapsedTime;
    if (pin.current) {
      pin.current.position.set(-(st.curb + 1.6), 6.2 + Math.sin(t * 2.4) * 0.35, -2);
      pin.current.rotation.y = t * 1.5;
      const mat = pin.current.material as THREE.MeshStandardMaterial;
      const needed = g.depot === "driving" || stopNeeded(g);
      mat.color.set(needed ? "#ffb020" : "#ef3333");
      mat.emissive.set(needed ? "#ff9500" : "#ef3333");
    }
    if (zone.current) {
      zone.current.position.set(-(st.curb - 1.5), 0.06, -4);
      const mat = zone.current.material as THREE.MeshBasicMaterial;
      mat.opacity = g.inZone ? 0.55 : 0.22 + Math.sin(t * 3) * 0.08;
      mat.color.set(g.inZone ? "#4ade80" : "#ffb020");
    }
  });

  return (
    <>
      <primitive object={signs} />
      <primitive object={people.bodies} />
      <primitive object={people.heads} />
      <primitive object={people.legs} />
      {/* local +Z runs along the lane; the kerb is on local -X */}
      <group ref={marker}>
        <mesh ref={zone} rotation-x={-Math.PI / 2}>
          <planeGeometry args={[3, 15]} />
          <meshBasicMaterial transparent opacity={0.3} depthWrite={false} color="#ffb020" />
        </mesh>
        <mesh ref={pin} rotation-x={Math.PI}>
          <coneGeometry args={[0.7, 1.6, 4]} />
          <meshStandardMaterial color="#ffb020" emissive="#ff9500" emissiveIntensity={1.4} />
        </mesh>
      </group>
    </>
  );
}

const N_SPARKS = 140;
const tip = { x: 0, y: 0, z: 0 };

/** Arcing at the collector shoes: a shower when the poles come off, a flick at switches and on contact. */
export function Sparks() {
  const light = useRef<THREE.PointLight>(null);
  const flash = useRef(0);
  const next = useRef(0);
  const sim = useMemo(
    () => ({ vel: new Float32Array(N_SPARKS * 3), life: new Float32Array(N_SPARKS) }),
    [],
  );
  const points = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(new Float32Array(N_SPARKS * 3).fill(-999), 3),
    );
    const mat = new THREE.PointsMaterial({
      color: 0xbfe0ff,
      size: 0.16,
      sizeAttenuation: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    const p = new THREE.Points(geo, mat);
    p.frustumCulled = false;
    return p;
  }, []);

  const emit = (count: number, power: number) => {
    const b = getGame().bus;
    const pos = points.geometry.getAttribute("position") as THREE.BufferAttribute;
    for (let n = 0; n < count; n++) {
      const i = next.current;
      next.current = (i + 1) % N_SPARKS;
      poleTip(b, n % 2, tip);
      pos.setXYZ(i, tip.x, tip.y, tip.z);
      sim.vel[i * 3] = (Math.random() - 0.5) * 5 * power;
      sim.vel[i * 3 + 1] = (Math.random() - 0.2) * 4 * power;
      sim.vel[i * 3 + 2] = (Math.random() - 0.5) * 5 * power;
      sim.life[i] = 0.35 + Math.random() * 0.7;
    }
    flash.current = Math.max(flash.current, power);
    if (light.current) light.current.position.set(tip.x, tip.y, tip.z);
  };

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    for (const ev of frameFx) {
      if (ev === "dewire") emit(90, 1.6);
      else if (ev === "contact") emit(24, 0.8);
      else if (ev === "switch") emit(10, 0.5);
    }
    const pos = points.geometry.getAttribute("position") as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    for (let i = 0; i < N_SPARKS; i++) {
      const life = sim.life[i] ?? 0;
      if (life <= 0) continue;
      const nl = life - dt;
      sim.life[i] = nl;
      if (nl <= 0) {
        arr[i * 3 + 1] = -999;
        continue;
      }
      sim.vel[i * 3 + 1] = (sim.vel[i * 3 + 1] ?? 0) - 9.8 * dt;
      arr[i * 3] = (arr[i * 3] ?? 0) + (sim.vel[i * 3] ?? 0) * dt;
      arr[i * 3 + 1] = (arr[i * 3 + 1] ?? 0) + (sim.vel[i * 3 + 1] ?? 0) * dt;
      arr[i * 3 + 2] = (arr[i * 3 + 2] ?? 0) + (sim.vel[i * 3 + 2] ?? 0) * dt;
    }
    pos.needsUpdate = true;
    flash.current = Math.max(0, flash.current - dt * 4);
    if (light.current) light.current.intensity = flash.current * 600;
  });

  return (
    <>
      <primitive object={points} />
      <pointLight ref={light} color="#a8d4ff" intensity={0} distance={40} decay={1.6} />
    </>
  );
}

const N_RAIN = 2200;

export function Rain() {
  const camera = useThree((s) => s.camera);
  const lines = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    const arr = new Float32Array(N_RAIN * 6);
    for (let i = 0; i < N_RAIN; i++) {
      const x = (Math.random() - 0.5) * 70;
      const y = Math.random() * 30;
      const z = (Math.random() - 0.5) * 70;
      arr.set([x, y, z, x + 0.05, y - 0.7, z], i * 6);
    }
    geo.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3));
    const l = new THREE.LineSegments(
      geo,
      new THREE.LineBasicMaterial({
        color: 0xb8c8d8,
        transparent: true,
        opacity: 0.35,
        fog: false,
      }),
    );
    l.frustumCulled = false;
    return l;
  }, []);
  useFrame((_, delta) => {
    lines.visible = getUi().weather === "rain";
    if (!lines.visible) return;
    const dt = Math.min(delta, 0.05);
    const arr = (lines.geometry.getAttribute("position") as THREE.BufferAttribute)
      .array as Float32Array;
    for (let i = 0; i < N_RAIN; i++) {
      let y = (arr[i * 6 + 1] ?? 0) - 26 * dt;
      if (y < 0) y += 30;
      arr[i * 6 + 1] = y;
      arr[i * 6 + 4] = y - 0.7;
    }
    (lines.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    lines.position.set(camera.position.x, 0, camera.position.z);
  });
  return <primitive object={lines} />;
}
