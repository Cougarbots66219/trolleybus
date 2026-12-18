import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import { SIGNAL_CYCLE, VEHICLE_HALF, WALK_TIME, signalOffset } from "../sim/signals";
import { AVENUES, STREETS, TILE_H, TILE_W } from "../sim/world";
import { getGame, useUi } from "../store";
import { viewRange } from "../view";

/** Working WALK / DON'T WALK heads at every crossing, including quiet side streets. */
export function PedestrianLights() {
  const { weather, quality } = useUi();
  const built = useMemo(() => {
    const cv = document.createElement("canvas");
    cv.width = 512;
    cv.height = 512;
    const ctx = cv.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#111c20";
      ctx.fillRect(0, 0, 512, 512);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#ff6234";
      ctx.font = "bold 70px sans-serif";
      ctx.fillText("DON'T", 256, 65);
      ctx.fillText("WALK", 256, 151);
      ctx.fillStyle = "#eaf5ee";
      ctx.font = "bold 100px sans-serif";
      ctx.fillText("WALK", 256, 375);
    }
    const texture = new THREE.CanvasTexture(cv);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        { uTime: { value: 0 }, uMap: { value: texture } },
      ]),
      vertexShader: `attribute float aOffset; varying vec2 vUv; varying float vWalk; uniform float uTime;
      #include <fog_pars_vertex>
      void main(){vUv=uv; float t=mod(uTime+aOffset,${SIGNAL_CYCLE.toFixed(2)}); vWalk=(t>=${(VEHICLE_HALF * 2).toFixed(2)} && t<${(VEHICLE_HALF * 2 + WALK_TIME).toFixed(2)})?1.0:0.0; vec4 mvPosition=modelViewMatrix*vec4(position,1.0);gl_Position=projectionMatrix*mvPosition;
      #include <fog_vertex>
      }`,
      fragmentShader: `varying vec2 vUv;varying float vWalk;uniform sampler2D uMap;
      #include <fog_pars_fragment>
      void main(){vec2 uv=vec2(vUv.x,vUv.y*0.5+(vWalk>0.5?0.0:0.5));gl_FragColor=texture2D(uMap,uv);
      #include <colorspace_fragment>
      #include <fog_fragment>
      }`,
      fog: true,
      side: THREE.DoubleSide,
    });
    const postMaterial = new THREE.MeshStandardMaterial({
      color: "#606d72",
      metalness: 0.5,
      roughness: 0.65,
    });
    const chunks = new Map<
      string,
      {
        x: number;
        z: number;
        pos: number[];
        uv: number[];
        offsets: number[];
        posts: { x: number; z: number }[];
        sources: { x: number; z: number; start: number; end: number }[];
      }
    >();
    for (const av of AVENUES)
      for (const st of STREETS) {
        const x = Math.round(av.c / TILE_W) * TILE_W,
          z = Math.round(st.c / TILE_H) * TILE_H,
          key = `${x}:${z}`;
        let c = chunks.get(key);
        if (!c) {
          c = { x, z, pos: [], uv: [], offsets: [], posts: [], sources: [] };
          chunks.set(key, c);
        }
        const start = c.offsets.length;
        for (const sx of [-1, 1])
          for (const sz of [-1, 1]) {
            const px = av.c + sx * (av.w / 2 + 1.4),
              pz = st.c + sz * (st.w / 2 + 1.4);
            c.posts.push({ x: px, z: pz });
            // One face looks across the avenue; the other looks across the street.
            for (const axis of [0, 1]) {
              const dx = axis === 0 ? 0 : 1,
                dz = axis === 0 ? 1 : 0;
              for (const [u, v] of [
                [-1, -1],
                [1, -1],
                [1, 1],
                [-1, -1],
                [1, 1],
                [-1, 1],
              ]) {
                if (u === undefined || v === undefined) continue;
                c.pos.push(
                  px + dx * u * 0.3 - (axis === 0 ? sx * 0.12 : 0),
                  2.5 + v * 0.32,
                  pz + dz * u * 0.3 - (axis === 1 ? sz * 0.12 : 0),
                );
                c.uv.push((u + 1) / 2, (v + 1) / 2);
                c.offsets.push(signalOffset(av.c, st.c));
              }
            }
          }
        c.sources.push({ x: av.c, z: st.c, start, end: c.offsets.length });
      }
    const parts = [...chunks.values()].map((c) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(c.pos, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(c.uv, 2));
      g.setAttribute("aOffset", new THREE.Float32BufferAttribute(c.offsets, 1));
      const poles = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(0.035, 0.035, 2.8, 5),
        postMaterial,
        c.posts.length,
      );
      const m = new THREE.Matrix4();
      c.posts.forEach((p, i) => {
        m.makeTranslation(p.x, 1.4, p.z);
        poles.setMatrixAt(i, m);
      });
      poles.instanceMatrix.needsUpdate = true;
      const group = new THREE.Group();
      group.add(new THREE.Mesh(g, material), poles);
      return { group, x: c.x, z: c.z, geometry: g, sources: c.sources };
    });
    return { parts, material, postMaterial, texture };
  }, []);
  useEffect(
    () => () => {
      built.parts.forEach((c) =>
        c.group.traverse((o) => {
          if (o instanceof THREE.Mesh) o.geometry.dispose();
        }),
      );
      built.material.dispose();
      built.postMaterial.dispose();
      built.texture.dispose();
    },
    [built],
  );
  const lastPriority = useRef<unknown>(null);
  const version = useRef(-1);
  useFrame(({ camera }) => {
    const game = getGame();
    if (lastPriority.current !== game.priority || version.current !== game.priority.version) {
      for (const c of built.parts) {
        const offsets = c.geometry.getAttribute("aOffset") as THREE.BufferAttribute;
        for (const s of c.sources) {
          const offset = signalOffset(s.x, s.z, game.priority);
          for (let i = s.start; i < s.end; i++) offsets.setX(i, offset);
        }
        offsets.needsUpdate = true;
      }
      lastPriority.current = game.priority;
      version.current = game.priority.version;
    }
    const time = built.material.uniforms["uTime"];
    if (time) time.value = game.clock;
    const range = viewRange(weather, quality) + Math.hypot(TILE_W, TILE_H) / 2;
    for (const c of built.parts)
      c.group.visible = Math.hypot(camera.position.x - c.x, camera.position.z - c.z) < range;
  });
  return (
    <group name="Citywide pedestrian signals">
      {built.parts.map((c, i) => (
        <primitive key={i} object={c.group} />
      ))}
    </group>
  );
}
