import { Environment, Lightformer, Sky, Stars } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import { ORIGIN_AHEAD } from "../sim/bus";
import { LAMPS } from "../sim/world";
import { railLampMoves } from "../sim/rail";
import { type TimeOfDay, type Weather, getGame, useUi } from "../store";
import { viewRange } from "../view";

interface Look {
  sky: string;
  fog: string;
  sun: [number, number, number];
  sunColor: string;
  sunPower: number;
  hemiSky: string;
  hemiGround: string;
  hemiPower: number;
  env: number;
  exposure: number;
}

const LOOKS: Record<TimeOfDay, Look> = {
  day: {
    sky: "#a9cbe6",
    fog: "#c3d6e4",
    sun: [-110, 170, -70],
    sunColor: "#fff1dc",
    sunPower: 3.1,
    hemiSky: "#cfe4ff",
    hemiGround: "#59544d",
    hemiPower: 1.0,
    env: 0.55,
    exposure: 1,
  },
  sunset: {
    sky: "#f3b07c",
    fog: "#e2a983",
    sun: [-190, 42, 60],
    sunColor: "#ff9a52",
    sunPower: 3.4,
    hemiSky: "#f4c3a4",
    hemiGround: "#4a4050",
    hemiPower: 0.75,
    env: 0.4,
    exposure: 1.05,
  },
  night: {
    sky: "#070c18",
    fog: "#0b1322",
    sun: [90, 150, 40],
    sunColor: "#8fa8ff",
    sunPower: 0.35,
    hemiSky: "#3a4a78",
    hemiGround: "#2a2018",
    hemiPower: 0.55,
    env: 0.12,
    exposure: 1.15,
  },
};

const FOG_NEAR: Record<Weather, number> = { clear: 160, rain: 60, fog: 18 };

export function Atmosphere() {
  const { time, weather, quality } = useUi();
  const look = LOOKS[time];
  const scene = useThree((s) => s.scene);
  const gl = useThree((s) => s.gl);
  const sun = useRef<THREE.DirectionalLight>(null);
  const street = useRef<THREE.PointLight>(null);
  const dull = weather === "clear" ? 1 : 0.55;

  const fogColor = useMemo(() => {
    const c = new THREE.Color(look.fog);
    if (weather !== "clear") c.lerp(new THREE.Color(time === "night" ? "#10151f" : "#9aa3aa"), 0.6);
    return c;
  }, [look, weather, time]);

  useEffect(() => {
    scene.fog = new THREE.Fog(fogColor, FOG_NEAR[weather], viewRange(weather, quality));
    scene.environmentIntensity = look.env * (weather === "clear" ? 1 : 0.8);
    gl.toneMappingExposure = look.exposure;
  }, [scene, gl, look, weather, quality, fogColor]);

  // the shadow box rides along with the bus
  useFrame(() => {
    const b = getGame().bus;
    const cx = b.x + Math.sin(b.heading) * ORIGIN_AHEAD;
    const cz = b.z + Math.cos(b.heading) * ORIGIN_AHEAD;
    const l = sun.current;
    if (l) {
      l.position.set(cx + look.sun[0], look.sun[1], cz + look.sun[2]);
      l.target.position.set(cx, 0, cz);
      l.target.updateMatrixWorld();
    }
    street.current?.position.set(cx, 9, cz);
  });

  const lampGlow = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        LAMPS.flatMap((l) => {
          const move = railLampMoves().find((m) => m.x === l.x && m.z === l.z);
          return [l.x + (move?.dx ?? 0), l.y - 0.1, l.z + (move?.dz ?? 0)];
        }),
        3,
      ),
    );
    return g;
  }, []);

  // a soft round dot, so each lamp glows instead of showing a square
  const glowMap = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const ctx = c.getContext("2d");
    if (ctx) {
      const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, "rgba(255,255,255,1)");
      grad.addColorStop(0.25, "rgba(255,255,255,0.55)");
      grad.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 64, 64);
    }
    return new THREE.CanvasTexture(c);
  }, []);

  const overcast = weather !== "clear" || time === "night";
  return (
    <>
      <color attach="background" args={[overcast ? fogColor : look.sky]} />
      {!overcast && (
        <Sky
          distance={4000}
          sunPosition={look.sun}
          turbidity={time === "sunset" ? 9 : 4}
          rayleigh={time === "sunset" ? 3 : 1.2}
          mieCoefficient={0.006}
        />
      )}
      {time === "night" && weather === "clear" && (
        <Stars radius={600} depth={80} count={2500} factor={6} fade speed={0} />
      )}
      <hemisphereLight args={[look.hemiSky, look.hemiGround, look.hemiPower]} />
      <directionalLight
        ref={sun}
        color={look.sunColor}
        intensity={look.sunPower * dull}
        castShadow={quality === "high"}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-70}
        shadow-camera-right={70}
        shadow-camera-top={70}
        shadow-camera-bottom={-70}
        shadow-camera-near={10}
        shadow-camera-far={520}
        shadow-bias={-0.0004}
        shadow-normalBias={0.06}
      />
      {time !== "day" && (
        <>
          <pointLight
            ref={street}
            color="#ffc98a"
            intensity={time === "night" ? 900 : 250}
            distance={75}
            decay={1.7}
          />
          <points geometry={lampGlow} frustumCulled={false}>
            <pointsMaterial
              map={glowMap}
              color="#ffd9a0"
              size={time === "night" ? 3.4 : 1.8}
              sizeAttenuation
              transparent
              opacity={0.95}
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              fog={false}
            />
          </points>
        </>
      )}
      <Environment resolution={64} frames={1}>
        <color attach="background" args={["#8fa6bd"]} />
        <Lightformer
          intensity={3}
          color="#ffffff"
          position={[0, 8, 0]}
          rotation-x={Math.PI / 2}
          scale={[30, 30, 1]}
        />
        <Lightformer
          intensity={1.2}
          color="#cfe0ff"
          position={[-10, 2, 0]}
          rotation-y={Math.PI / 2}
          scale={[30, 6, 1]}
        />
        <Lightformer
          intensity={1.2}
          color="#ffe6c8"
          position={[10, 2, 0]}
          rotation-y={-Math.PI / 2}
          scale={[30, 6, 1]}
        />
        <Lightformer
          intensity={0.6}
          color="#5b5750"
          position={[0, -6, 0]}
          rotation-x={-Math.PI / 2}
          scale={[30, 30, 1]}
        />
      </Environment>
    </>
  );
}
