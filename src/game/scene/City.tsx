import { useGLTF } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";

import cityModel from "@/assets/models/city.glb.asset.json";

import { TILES_X, TILES_Z, TILE_H, TILE_W, TERMINAL_SITES } from "../sim/world";
import { getGame, setUi, useUi } from "../store";
import { terminalAccessAreas } from "../sim/terminal";
import { railPortals, railTunnelBoxes, railLampMoves } from "../sim/rail";
import { ROAD_CLOSURES } from "../sim/road-closures";
import { viewRange } from "../view";
import { isOriginalCityPaint } from "./cityVisibility";

useGLTF.preload(cityModel.url);

/** The color and shadow passes cut out the same redeveloped block. */
function cutTerminal(shader: Parameters<THREE.Material["onBeforeCompile"]>[0]) {
  // Joined city props cannot be moved as separate objects: move their lamp vertices in world space.
  shader.vertexShader = shader.vertexShader.replace("#include <begin_vertex>",
    "#include <begin_vertex>\nvec3 lampWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\n" +
    railLampMoves().map((m, i) =>
      `${i ? "else " : ""}if (distance(lampWorld.xz, vec2(${m.x.toFixed(3)}, ${m.z.toFixed(3)})) < 4.5 && lampWorld.y > 0.0 && lampWorld.y < ${(m.y + 1).toFixed(3)}) transformed += vec3(${m.dx.toFixed(3)} / modelMatrix[0][0], 0.0, ${m.dz.toFixed(3)} / modelMatrix[2][2]);`
    ).join("\n"));
  shader.vertexShader = "varying vec3 vTerminalWorld;\n" + shader.vertexShader;
  shader.vertexShader = shader.vertexShader.replace(
    "#include <project_vertex>",
    "#include <project_vertex>\nvTerminalWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;",
  );
  shader.fragmentShader = "varying vec3 vTerminalWorld;\n" + shader.fragmentShader;

  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <clipping_planes_fragment>",
    `#include <clipping_planes_fragment>\n${[
      ...[
        ...TERMINAL_SITES,
        ...getGame().terminals.flatMap((t) => terminalAccessAreas(t, getGame().net)),
      ].map((s) => [s, "&& vTerminalWorld.y > -0.05"] as const),
      // Open ramps clear everything; the roofed tunnel clears only what is buried below the street.
      ...railPortals(getGame().rail.lines).map((s) => [s, ""] as const),
      ...ROAD_CLOSURES.map(
        (s) => [s, "&& vTerminalWorld.y < 0.5 && vTerminalWorld.y > -0.3"] as const,
      ),
      ...railTunnelBoxes(getGame().rail.lines).map(
        (s) => [s, "&& vTerminalWorld.y < -0.3"] as const,
      ),
    ]
      .map(
        ([s, level]) =>
          `if (vTerminalWorld.x > ${s.minX.toFixed(1)} && vTerminalWorld.x < ${s.maxX.toFixed(1)} && vTerminalWorld.z > ${s.minZ.toFixed(1)} && vTerminalWorld.z < ${s.maxZ.toFixed(1)} ${level}) discard;`,
      )
      .join("\n")}`,
  );
}

/**
 * One tile of the city: a copy of the model, mirrored in odd columns and rows, whose materials are
 * cut off at the seams it shares with its neighbours. The outer sides of the city stay uncut, so the
 * model's own surroundings (the river and its bridge) show around the edge.
 */
function makeTile(source: THREE.Object3D, ix: number, iz: number, aniso: number): THREE.Object3D {
  const copy = source.clone(true);
  const cx = ix * TILE_W;
  const cz = iz * TILE_H;
  const planes: THREE.Plane[] = [];
  if (ix !== TILES_X[0])
    planes.push(new THREE.Plane(new THREE.Vector3(1, 0, 0), -(cx - TILE_W / 2)));
  if (ix !== TILES_X[TILES_X.length - 1])
    planes.push(new THREE.Plane(new THREE.Vector3(-1, 0, 0), cx + TILE_W / 2));
  if (iz !== TILES_Z[0])
    planes.push(new THREE.Plane(new THREE.Vector3(0, 0, 1), -(cz - TILE_H / 2)));
  if (iz !== TILES_Z[TILES_Z.length - 1])
    planes.push(new THREE.Plane(new THREE.Vector3(0, 0, -1), cz + TILE_H / 2));
  const cache = new Map<THREE.Material, THREE.Material>();
  const cut = (m: THREE.Material) => {
    let c = cache.get(m);
    if (!c) {
      c = m.clone();
      c.clippingPlanes = planes;
      // Clear this one redeveloped block in world space, including joined model meshes.
      c.onBeforeCompile = cutTerminal;
      c.customProgramCacheKey = () => "terminal-rail-clearing-v8-lamps";
      const std = c as THREE.MeshStandardMaterial;
      for (const tex of [std.map, std.normalMap, std.roughnessMap]) if (tex) tex.anisotropy = aniso;
      cache.set(m, c);
    }
    return c;
  };
  copy.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (isOriginalCityPaint(mesh)) {
      mesh.visible = false;
      return;
    }
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(cut) : cut(mesh.material);
    if (mesh.name.includes("Road")) {
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        m.polygonOffset = true;
        m.polygonOffsetFactor = mesh.name.includes("Markings")
          ? -3
          : mesh.name.endsWith("_1")
            ? -2
            : -1;
        m.polygonOffsetUnits = m.polygonOffsetFactor;
      }
    }
    const depth = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      clippingPlanes: planes,
    });
    depth.onBeforeCompile = cutTerminal;
    depth.customProgramCacheKey = () => "terminal-clearing-depth-v4-lamps";
    mesh.customDepthMaterial = depth;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  });
  copy.scale.set(ix % 2 !== 0 ? -1 : 1, 1, iz % 2 !== 0 ? -1 : 1);
  copy.position.set(cx, 0, cz);
  copy.updateMatrixWorld(true);
  return copy;
}

interface Part {
  mesh: THREE.Mesh;
  centre: THREE.Vector3;
  radius: number;
}

interface TileParts {
  tile: THREE.Object3D;
  parts: Part[];
}

export function City() {
  const { scene } = useGLTF(cityModel.url);
  const gl = useThree((s) => s.gl);
  const { weather, quality } = useUi();
  const { tiles, parts } = useMemo(() => {
    const aniso = Math.min(8, gl.capabilities.getMaxAnisotropy());
    const tiles = TILES_X.flatMap((ix) => TILES_Z.map((iz) => makeTile(scene, ix, iz, aniso)));
    // every block of every tile, with its place in the world, so far-away blocks can be skipped
    const parts: TileParts[] = [];
    for (const t of tiles) {
      const blocks: Part[] = [];
      t.traverse((o) => {
        const mesh = o as THREE.Mesh;
        // Permanently excluded model paint must never enter the distance-culling pool: the
        // per-frame visibility update would otherwise turn its floating/bridge paint back on.
        if (!mesh.isMesh || !mesh.visible || isOriginalCityPaint(mesh)) return;
        if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
        const s = mesh.geometry.boundingSphere;
        if (!s) return;
        const scale = mesh.matrixWorld.getMaxScaleOnAxis();
        blocks.push({
          mesh,
          centre: s.center.clone().applyMatrix4(mesh.matrixWorld),
          radius: s.radius * scale,
        });
      });
      parts.push({ tile: t, parts: blocks });
    }
    return { tiles, parts };
  }, [scene, gl]);
  useEffect(() => {
    gl.localClippingEnabled = true;
    setUi({ ready: true });
  }, [gl]);
  // blocks beyond the fog are not drawn: the city is far bigger than what can be seen at once
  useFrame(({ camera }) => {
    const range = viewRange(weather, quality) + 20;
    const p = camera.position;
    for (const chunk of parts) {
      // Skip whole remote tiles before visiting individual blocks or drawing their children.
      const dx = Math.max(0, Math.abs(p.x - chunk.tile.position.x) - TILE_W / 2 - 220);
      const dz = Math.max(0, Math.abs(p.z - chunk.tile.position.z) - TILE_H / 2 - 100);
      // Only a camera deep inside a roofed tunnel skips the city; open ramps still see it.
      chunk.tile.visible = p.y >= -5.5 && dx * dx + dz * dz < range * range;
      if (!chunk.tile.visible) continue;
      for (const part of chunk.parts) {
        const reach = range + part.radius;
        part.mesh.visible = part.centre.distanceToSquared(p) < reach * reach;
      }
    }
  });
  return (
    <>
      {tiles.map((h, i) => (
        <primitive key={i} object={h} />
      ))}
    </>
  );
}
