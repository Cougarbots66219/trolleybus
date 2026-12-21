import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { getGame, useUi } from "../store";
import { viewRange } from "../view";

import { type Sample, pointAt } from "../sim/network";
import { TERMINAL_CEILING, TERMINAL_LAYOUT as L, type Terminal } from "../sim/terminal";
import { TERMINAL_DOORS, terminalWalls } from "../sim/world";

const WALL_H = TERMINAL_CEILING + 1.6;
const ROAD_HALF = 3.5;
const ROAD_Y = 0.085;

/** A flat strip of road along a sim edge, so the paving follows the same path the wires do. */
function ribbon(pts: Sample[], half: number, y: number): THREE.BufferGeometry {
  const pos: number[] = [],
    idx: number[] = [];
  pts.forEach((p, i) => {
    pos.push(p.x - p.tz * half, y, p.z + p.tx * half, p.x + p.tz * half, y, p.z - p.tx * half);
    if (i > 0) {
      const k = i * 2;
      idx.push(k - 2, k - 1, k, k - 1, k + 1, k);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute(
    "normal",
    new THREE.Float32BufferAttribute(
      pos.map((_, i) => (i % 3 === 1 ? 1 : 0)),
      3,
    ),
  );
  g.setAttribute(
    "uv",
    new THREE.Float32BufferAttribute(new Array((pos.length / 3) * 2).fill(0), 2),
  );
  g.setIndex(idx);
  return g;
}

/** An indoor bus hall: walls with street doors, roads to two boarding bays, and a ceiling carrying the wires. */
export function TransitCenter() {
  return (
    <>
      {getGame().terminals.map((terminal) => (
        <Center key={terminal.name} terminal={terminal} />
      ))}
    </>
  );
}
function Center({ terminal }: { terminal: Terminal }) {
  const root = useRef<THREE.Group>(null);
  const { weather, quality } = useUi();

  const built = useMemo(() => {
    const dx = terminal.site.minX + 1267,
      dz = terminal.site.minZ - 753;
    const s = terminal.site;
    const group = new THREE.Group();
    group.name = "Transit center hall";
    const flat = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
    const materials = [
      new THREE.MeshStandardMaterial({ color: "#7f837f", roughness: 0.95 }),
      new THREE.MeshStandardMaterial({ color: "#c8c2b0", roughness: 0.92 }),
      new THREE.MeshStandardMaterial({ color: "#24444b", metalness: 0.55, roughness: 0.45 }),
      new THREE.MeshStandardMaterial({ color: "#e4b942", roughness: 0.8 }),
      new THREE.MeshStandardMaterial({ color: "#9aaeb4", metalness: 0.5, roughness: 0.35 }),
      new THREE.MeshStandardMaterial({
        color: "#34373c",
        roughness: 0.96,
        side: THREE.DoubleSide,
        ...flat,
      }),
      new THREE.MeshStandardMaterial({ color: "#a8715a", roughness: 0.9 }),
      new THREE.MeshStandardMaterial({
        color: "#d9d9d2",
        roughness: 0.8,
        side: THREE.DoubleSide,
        ...flat,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    ];
    const parts: THREE.BufferGeometry[][] = materials.map(() => []);
    const box = (mat: number, x: number, y: number, z: number, w: number, h: number, d: number) => {
      const g = new THREE.BoxGeometry(w, h, d);
      g.translate(x + dx, y, z + dz);
      parts[mat]?.push(g);
    };
    const midX = (s.minX + s.maxX) / 2 - dx,
      midZ = (s.minZ + s.maxZ) / 2 - dz,
      wide = s.maxX - s.minX,
      deep = s.maxZ - s.minZ;
    // concrete hall floor
    box(0, midX, 0.025, midZ, wide, 0.09, deep);
    // roads: a strip of asphalt along every wired path through the hall, out to the street kerb
    const sample: Sample = { x: 0, z: 0, tx: 0, tz: 1 };
    const { net } = getGame();
    for (const id of terminal.edges) {
      const e = net.edges[id];
      if (!e || e.pts.every((p) => p.z > s.maxZ)) continue;
      const n = Math.max(2, Math.ceil(e.len * 2));
      const pts: Sample[] = [];
      for (let i = 0; i <= n; i++) {
        pointAt(e, (e.len * i) / n, sample);
        pts.push({ ...sample });
      }
      if (pts.length > 1) parts[5]?.push(ribbon(pts, ROAD_HALF, ROAD_Y));
    }
    // painted lines on the inner side of both aisles, and direction arrows
    const aisleTo = L.streetZ - L.radius;
    for (const x of [L.east - ROAD_HALF + 0.3, L.west + ROAD_HALF - 0.3])
      parts[7]?.push(
        new THREE.PlaneGeometry(0.15, aisleTo - L.turnZ)
          .rotateX(-Math.PI / 2)
          .translate(x + dx, ROAD_Y, (L.turnZ + aisleTo) / 2 + dz),
      );
    const arrow = (x: number, z: number, ax: number, az: number) => {
      const yaw = Math.atan2(-ax, -az);
      const head = new THREE.ShapeGeometry(
        new THREE.Shape([
          new THREE.Vector2(-0.6, 0),
          new THREE.Vector2(0.6, 0),
          new THREE.Vector2(0, 1.3),
        ]),
      );
      head.rotateX(-Math.PI / 2);
      const shaft = new THREE.PlaneGeometry(0.3, 2).rotateX(-Math.PI / 2).translate(0, 0, 1);
      for (const g of [head, shaft]) {
        g.rotateY(yaw).translate(x + dx, ROAD_Y, z + dz);
        parts[7]?.push(g);
      }
    };
    arrow(L.east, L.bayStart + 2, 0, -1);
    arrow(L.west, L.bayStart + 2, 0, 1);
    arrow((L.east + L.west) / 2, L.turnZ - (L.east - L.west) / 2, -1, 0);
    const bayMid = (L.bayStart + L.turnZ) / 2,
      bayLen = L.bayStart - L.turnZ - 4;
    const platforms = terminal.bays.map((bay) => {
      const side = -bay.stop.dirZ; // the doors are on the driver's right
      const x = bay.stop.x - dx,
        z = bay.stop.z - dz;
      const cx = x + side * 4.4;
      // stop line ahead of the bus
      parts[7]?.push(
        new THREE.PlaneGeometry(ROAD_HALF * 2 - 1.2, 0.4)
          .rotateX(-Math.PI / 2)
          .translate(x + dx, ROAD_Y, z + bay.stop.dirZ * 6.5 + dz),
      );
      box(1, cx, 0.135, bayMid, 5, 0.27, bayLen);
      box(3, x + side * 2.15, 0.28, bayMid, 0.5, 0.025, bayLen);
      for (const o of [-8, 8]) {
        box(2, cx + side * 1.6, 1.95, bayMid + o, 0.18, 3.9, 0.18);
        box(4, cx + side * 2.3, 1.9, bayMid + o, 0.08, 2.5, 3.5);
      }
      for (const o of [-4, 4]) {
        box(2, cx + side * 1.3, 0.8, bayMid + o, 0.65, 0.18, 3.6);
        box(2, cx + side * 1.6, 1.16, bayMid + o, 0.12, 0.55, 3.6);
        for (const q of [-1.3, 1.3]) box(4, cx + side * 1.3, 0.52, bayMid + o + q, 0.45, 0.7, 0.12);
      }
      return { bay, cx, z };
    });
    // walls come from the same boxes the bus collides with
    for (const w of terminalWalls(s)) {
      const cx = (w.minX + w.maxX) / 2 - dx,
        cz = (w.minZ + w.maxZ) / 2 - dz,
        lx = w.maxX - w.minX,
        lz = w.maxZ - w.minZ;
      box(6, cx, WALL_H / 2, cz, lx, WALL_H, lz);
      box(2, cx, 0.45, cz, lx + 0.08, 0.9, lz + 0.08);
      box(2, cx, WALL_H + 0.1, cz, lx + 0.16, 0.2, lz + 0.16);
      const alongX = lx > lz;
      if ((alongX ? lx : lz) > 6)
        box(4, cx, 4.3, cz, alongX ? lx - 3 : lx + 0.06, 2, alongX ? lz + 0.06 : lz - 3);
    }
    // lintels over the doors, above the wires that pass through
    for (const d of TERMINAL_DOORS)
      box(
        6,
        -1267 + (d.from + d.to) / 2,
        (TERMINAL_CEILING + 0.2 + WALL_H) / 2,
        807 - 0.3,
        d.to - d.from,
        WALL_H - TERMINAL_CEILING - 0.2,
        0.6,
      );
    parts.forEach((list, i) => {
      const geometry = mergeGeometries(list);
      for (const g of list) g.dispose();
      if (!geometry) return;
      const mesh = new THREE.Mesh(geometry, materials[i]);
      mesh.castShadow = i !== 0 && i !== 5 && i !== 7;
      mesh.receiveShadow = true;
      group.add(mesh);
    });
    // The ceiling faces down only: it closes the hall from inside and from the street, while a view
    // from above looks through it at the bus.
    const ceilingMat = new THREE.MeshStandardMaterial({ color: "#cfcbc0", roughness: 0.9 });
    const lampMat = new THREE.MeshBasicMaterial({ color: "#fff1cf" });
    materials.push(ceilingMat);
    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(wide, deep).rotateX(Math.PI / 2),
      ceilingMat,
    );
    ceiling.position.set(midX + dx, TERMINAL_CEILING, midZ + dz);
    ceiling.castShadow = true;
    group.add(ceiling);
    const lamps = mergeGeometries(
      [L.east + 4.4, (L.east + L.west) / 2, L.west - 4.4, L.west - 16].flatMap((x) =>
        [-16, 0, 16].map((o) =>
          new THREE.PlaneGeometry(0.5, 11)
            .rotateX(Math.PI / 2)
            .translate(x + dx, TERMINAL_CEILING - 0.04, midZ + 2 + o + dz),
        ),
      ),
    );
    const lampHolder = new THREE.Mesh(lamps ?? new THREE.BufferGeometry(), lampMat);
    const owned: THREE.Material[] = [...materials, lampMat];
    const textures: THREE.Texture[] = [];
    const sign = (
      title: string,
      detail: string,
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      yaw = 0,
    ) => {
      const cv = document.createElement("canvas");
      cv.width = 1024;
      cv.height = 256;
      const ctx = cv.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#183239";
      ctx.fillRect(0, 0, 1024, 256);
      ctx.fillStyle = "#ffa839";
      ctx.fillRect(0, 0, 1024, 9);
      ctx.textAlign = "center";
      ctx.font = "bold 64px sans-serif";
      ctx.fillText(title, 512, 112);
      ctx.font = "38px sans-serif";
      ctx.fillText(detail, 512, 195);
      const texture = new THREE.CanvasTexture(cv);
      texture.colorSpace = THREE.SRGBColorSpace;
      textures.push(texture);
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshStandardMaterial({ map: texture, side: THREE.DoubleSide, roughness: 0.6 }),
      );
      mesh.position.set(x + dx, y, z + dz);
      mesh.rotation.y = yaw;
      group.add(mesh);
    };
    for (const { bay, cx, z } of platforms)
      sign(
        `BAY ${bay.label}  ·  LINE ${bay.line}`,
        terminal.name.toUpperCase(),
        cx,
        3.7,
        z + bay.stop.dirZ * 9,
        4.8,
        1.2,
        bay.stop.dirZ < 0 ? 0 : Math.PI,
      );
    // facade signs face the street
    sign(
      terminal.name.toUpperCase(),
      terminal.bays.map((b) => `LINE ${b.line}`).join("  ·  "),
      -1267 + (TERMINAL_DOORS[0].to + TERMINAL_DOORS[1].from) / 2,
      4.3,
      807.12,
      13,
      2.6,
    );
    const [exitDoor, entryDoor] = TERMINAL_DOORS;
    sign("BUSES IN", "ENTRY", -1267 + (entryDoor.from + entryDoor.to) / 2, 7.45, 807.06, 8, 1.2);
    sign("BUSES OUT", "EXIT", -1267 + (exitDoor.from + exitDoor.to) / 2, 7.45, 807.06, 8, 1.2);
    group.add(lampHolder);
    return { group, textures, materials: owned };
  }, [terminal]);
  useEffect(
    () => () => {
      built.group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          if (!built.materials.includes(o.material as THREE.Material))
            (o.material as THREE.Material).dispose();
        }
      });
      built.materials.forEach((m) => m.dispose());
      built.textures.forEach((t) => t.dispose());
    },
    [built],
  );
  useFrame(({ camera }) => {
    if (root.current)
      root.current.visible =
        Math.hypot(
          camera.position.x - (terminal.site.minX + 36),
          camera.position.z - (terminal.site.minZ + 30),
        ) <
        viewRange(weather, quality) + 60;
  });
  return (
    <group ref={root}>
      <primitive object={built.group} />
    </group>
  );
}
