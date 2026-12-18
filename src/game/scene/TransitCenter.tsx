import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { getGame, useUi } from "../store";
import { viewRange } from "../view";

/** An off-street paved terminal with two covered, wired boarding bays. */
export function TransitCenter() {
  return (
    <>
      {getGame().terminals.map((terminal) => (
        <Center key={terminal.name} terminal={terminal} />
      ))}
    </>
  );
}
function Center({ terminal }: { terminal: ReturnType<typeof getGame>["terminal"] }) {
  const root = useRef<THREE.Group>(null);
  const { weather, quality } = useUi();

  const built = useMemo(() => {
    const dx = terminal.site.minX + 1267,
      dz = terminal.site.minZ - 753;
    const group = new THREE.Group();
    group.name = "Off-street transit center";
    const materials = [
      new THREE.MeshStandardMaterial({ color: "#33373c", roughness: 0.94 }),
      new THREE.MeshStandardMaterial({ color: "#c8c2b0", roughness: 0.92 }),
      new THREE.MeshStandardMaterial({ color: "#24444b", metalness: 0.55, roughness: 0.45 }),
      new THREE.MeshStandardMaterial({ color: "#e4b942", roughness: 0.8 }),
      new THREE.MeshStandardMaterial({ color: "#9aaeb4", metalness: 0.5, roughness: 0.35 }),
    ];
    const parts: THREE.BufferGeometry[][] = materials.map(() => []);
    const box = (mat: number, x: number, y: number, z: number, w: number, h: number, d: number) => {
      const g = new THREE.BoxGeometry(w, h, d);
      g.translate(x + dx, y, z + dz);
      parts[mat]?.push(g);
    };
    const s = terminal.site;
    box(
      0,
      (s.minX + s.maxX) / 2 - dx,
      0.025,
      (s.minZ - dz + 812.2) / 2,
      s.maxX - s.minX,
      0.09,
      812.2 - (s.minZ - dz),
    );
    for (const bay of terminal.bays) {
      const z = bay.stop.z - dz;
      box(1, -1231, 0.135, z - 4.4, 20, 0.27, 5);
      box(3, -1231, 0.28, z - 2.15, 20, 0.025, 0.5);
      box(2, -1231, 3.9, z - 4.7, 23, 0.22, 4.8);
      box(4, -1231, 3.72, z - 4.7, 22.5, 0.09, 4.2);
      for (const x of [-1239, -1223]) {
        box(2, x, 1.95, z - 6, 0.18, 3.9, 0.18);
        box(4, x, 1.9, z - 6.8, 3.5, 2.5, 0.08);
      }
      for (const x of [-1237, -1225]) {
        box(2, x, 0.8, z - 5.7, 3.6, 0.18, 0.65);
        box(2, x, 1.16, z - 6, 3.6, 0.55, 0.12);
        for (const dx of [-1.3, 1.3]) box(4, x + dx, 0.52, z - 5.7, 0.12, 0.7, 0.45);
      }
    }
    // The outer boundary stays clear of the two driveway mouths.
    box(1, -1266.5, 0.15, 779, 0.45, 0.3, 50);
    box(1, -1234.5, 0.15, 753.3, 64, 0.3, 0.45);
    for (let x = -1260; x < -1208; x += 8) box(3, x, 0.85, 754.5, 0.15, 1.7, 0.15);
    parts.forEach((list, i) => {
      const geometry = mergeGeometries(list);
      for (const g of list) g.dispose();
      if (!geometry) return;
      const mesh = new THREE.Mesh(geometry, materials[i]);
      mesh.castShadow = i !== 0;
      mesh.receiveShadow = true;
      group.add(mesh);
    });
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
    for (const bay of terminal.bays)
      sign(
        `BAY ${bay.label}  ·  LINE ${bay.line}`,
        terminal.name.toUpperCase(),
        -1231,
        3.6,
        bay.stop.z - dz - 2.25,
        12,
        1.1,
      );
    sign(
      terminal.name.toUpperCase(),
      terminal.bays.map((b) => `LINE ${b.line}`).join(" · ") + "  /  ENTRY →",
      -1204,
      4.5,
      799,
      11,
      2,
      Math.PI / 2,
    );
    // The entrance sign post is separate because the merged batches are already built.
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 4.2, 0.18), materials[2]);
    post.position.set(-1204 + dx, 2.1, 799 + dz);
    group.add(post);
    return { group, textures, materials };
  }, [terminal]);
  useEffect(
    () => () => {
      built.group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          if (!built.materials.includes(o.material as THREE.MeshStandardMaterial))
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
