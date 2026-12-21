// Shared, mutable game objects. Per-frame state lives here, outside React.
import { useSyncExternalStore } from "react";

import type { BusInput } from "./sim/bus";
import { type Game, createGame } from "./sim/game";
import type { Units } from "./sim/units";

let game: Game | null = null;
/** The one game instance; created on first use, in the browser. */
export function getGame(): Game {
  game ??= createGame();
  return game;
}

export const input: BusInput & { horn: boolean } = {
  throttle: 0,
  brake: 0,
  steer: 0,
  handbrake: false,
  horn: false,
};

/** One-shot happenings of the current frame, for sound and effects. */
export const frameFx: string[] = [];

export type TimeOfDay = "day" | "sunset" | "night";
export type Weather = "clear" | "rain" | "fog";
export type CameraMode = "chase" | "cockpit" | "poles" | "top" | "reverse";
export const CAMERA_MODES: CameraMode[] = ["chase", "cockpit", "poles", "top"];
/** The tram has every bus view plus the rear cab looking back. */
export const TRAM_CAMERA_MODES: CameraMode[] = [...CAMERA_MODES, "reverse"];

export interface Ui {
  units: Units;
  time: TimeOfDay;
  weather: Weather;
  camera: CameraMode;
  paused: boolean;
  sound: boolean;
  ready: boolean;
  /** "low" drops shadows and renders at the screen's base resolution, for slower computers */
  quality: "high" | "low";
  /** training mode: an instructor says what to do next, above all when to turn */
  training: boolean;
}

let ui: Ui = {
  units: "metric",
  time: "day",
  weather: "clear",
  camera: "chase",
  paused: false,
  sound: true,
  ready: false,
  quality: "high",
  training: false,
};
const listeners = new Set<() => void>();

export const getUi = () => ui;
export function setUi(patch: Partial<Ui>) {
  ui = { ...ui, ...patch };
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const useUi = () => useSyncExternalStore(subscribe, getUi, getUi);

export function nextCamera() {
  const modes = getGame().mode === "train" ? TRAM_CAMERA_MODES : CAMERA_MODES;
  const i = modes.indexOf(ui.camera);
  setUi({ camera: modes[(i + 1) % modes.length] ?? "chase" });
}
