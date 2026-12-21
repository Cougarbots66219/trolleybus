import { Canvas, useFrame } from "@react-three/fiber";
import { Suspense, useEffect, useRef } from "react";
import * as THREE from "three";

import { playFx, setMuted, speak, startAudio, updateAudio } from "./audio";
import { installDebug } from "./debug";
import { Atmosphere } from "./scene/Atmosphere";
import { Bulbs } from "./scene/Bulbs";
import { BusLanes } from "./scene/BusLanes";
import { BikeLanes } from "./scene/BikeLanes";
import { BusView } from "./scene/BusView";
import { CameraRig } from "./scene/CameraRig";
import { Depot } from "./scene/Depot";
import { Railway } from "./scene/Railway";
import { RoadClosures } from "./scene/RoadClosures";
import { RailHud } from "./ui/RailHud";
import { City } from "./scene/City";
import { Rain, Sparks, StopsLayer, TrafficView } from "./scene/Extras";
import { StopLights } from "./scene/StopLights";
import { StreetSigns } from "./scene/StreetSigns";
import { TransitCenter } from "./scene/TransitCenter";
import { StreetLife } from "./scene/StreetLife";
import { RoadMarkings } from "./scene/RoadMarkings";
import { PedestrianLights } from "./scene/PedestrianLights";
import { WireCam } from "./scene/WireCam";
import { Wires } from "./scene/Wires";
import {
  actionDewire,
  actionDoors,
  actionGear,
  actionPoles,
  actionRestring,
  actionShift,
  actionSignal,
  actionTow,
  stepGame,
} from "./sim/game";
import { trainingCue } from "./sim/training";
import { frameFx, getGame, getUi, input, nextCamera, setUi, useUi } from "./store";
import { Hud } from "./ui/Hud";
import { Menu } from "./ui/Menu";

/** The one place the simulation, sound and one-shot effects advance, before anything draws. */
function StreetScene({ children }: { children: React.ReactNode }) {
  const root = useRef<THREE.Group>(null);
  useFrame(() => {
    // The city must remain visible through an open trench until the tunnel roof encloses it.
    if (root.current) root.current.visible = true;
  });
  return <group ref={root}>{children}</group>;
}

function Stepper() {
  const coach = useRef({ at: 0, key: "" });
  useFrame((_, delta) => {
    const g = getGame();
    frameFx.length = 0;
    const ui = getUi();
    // the training instructor speaks each new instruction once
    const c = coach.current;
    if ((!ui.training && !g.practice) || ui.paused || g.phase !== "driving") {
      if (c.key) speak("", false);
      c.key = "";
    } else if (g.clock < c.at || g.clock - c.at > 0.25) {
      c.at = g.clock;
      const cue = trainingCue(g, ui.units);
      if (cue && cue.key !== c.key) {
        c.key = cue.key;
        speak(cue.say, ui.sound);
      }
    }
    if (ui.paused) return;
    let left = Math.min(delta, 0.05);
    while (left > 1e-5) {
      const h = Math.min(left, 1 / 60);
      stepGame(g, input, h);
      left -= h;
    }
    frameFx.push(...g.fx.splice(0));
    for (const ev of frameFx) playFx(ev);
    updateAudio(g.bus, input.horn, g.clock);
  }, -1);
  return null;
}

function useKeyboard() {
  useEffect(() => {
    const held = new Set<string>();
    const sync = () => {
      const on = (...k: string[]) => k.some((c) => held.has(c));
      input.throttle = on("KeyW", "ArrowUp") ? 1 : 0;
      input.brake = on("KeyS", "ArrowDown") ? 1 : 0;
      input.steer = (on("KeyD", "ArrowRight") ? 1 : 0) - (on("KeyA", "ArrowLeft") ? 1 : 0);
      input.handbrake = on("Space");
      input.horn = on("KeyH");
    };
    const down = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.code.startsWith("Arrow") || e.code === "Space") e.preventDefault();
      const first = !held.has(e.code);
      held.add(e.code);
      sync();
      if (!first) return;
      startAudio();
      const g = getGame();
      if (e.code === "Escape" && g.phase === "driving") setUi({ paused: !getUi().paused });
      if (e.code === "KeyC") nextCamera();
      if (e.code === "KeyG") setUi({ training: !getUi().training });
      if (e.code === "KeyM") {
        const sound = !getUi().sound;
        setUi({ sound });
        setMuted(!sound);
      }
      if (g.phase !== "driving" || getUi().paused) return;
      if (e.code === "KeyQ") actionSignal(g, -1);
      if (e.code === "KeyE") actionSignal(g, 1);
      if (e.code === "KeyF") actionDoors(g);
      if (e.code === "KeyZ") actionShift(g, -1);
      if (e.code === "KeyX") actionShift(g, 1);
      if (e.code === "Digit1") actionGear(g, -1);
      if (e.code === "Digit2") actionGear(g, 0);
      if (e.code === "Digit3") actionGear(g, 1);
      if (g.mode === "train") return;
      if (e.code === "KeyR") actionRestring(g);
      if (e.code === "KeyP") actionPoles(g);
      if (e.code === "KeyT") actionTow(g);
      if (e.code === "KeyV") actionDewire(g);
    };
    const up = (e: KeyboardEvent) => {
      held.delete(e.code);
      sync();
    };
    const blur = () => {
      held.clear();
      sync();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);
}

export default function Game() {
  useKeyboard();
  useEffect(installDebug, []);
  const net = getGame().net;
  const { ready, quality } = useUi();
  // ?lite=1 (dev only): cheap rendering for machines without a GPU
  const lite = import.meta.env.DEV && new URLSearchParams(window.location.search).has("lite");
  return (
    <div
      className="fixed inset-0 overflow-hidden bg-background text-foreground select-none"
      {...(ready ? { "data-scene-ready": "" } : {})}
    >
      <Canvas
        shadows={!lite}
        dpr={lite ? 0.5 : quality === "high" ? [1, 1.5] : 1}
        camera={{ fov: 58, near: 0.3, far: 2500, position: [-190, 8, -10] }}
        gl={{ antialias: true, powerPreference: "high-performance" }}
        onCreated={({ gl, scene, camera }) => {
          gl.localClippingEnabled = true;
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          if (import.meta.env.DEV) Object.assign(window, { __three: { gl, scene, camera } });
        }}
      >
        <Stepper />
        <Atmosphere />
        <StreetScene>
          <Suspense fallback={null}>
            <City />
          </Suspense>
          <Wires net={net} />
          <BusLanes net={net} />
          <BikeLanes />
          <RoadMarkings />
          <RoadClosures />
          <Bulbs />
          <TransitCenter />
          <Depot />

          <StreetLife />
          <StopsLayer />
          <StreetSigns />
          <StopLights />
          <PedestrianLights />
          <Suspense fallback={null}>
            <BusView />
          </Suspense>
          <Suspense fallback={null}>
            <TrafficView />
          </Suspense>
          <Sparks />
          <Rain />
        </StreetScene>
        <Suspense fallback={null}>
          <Railway />
        </Suspense>
        <CameraRig />
        <WireCam />
      </Canvas>
      <Hud />
      <RailHud />
      <Menu />
    </div>
  );
}
