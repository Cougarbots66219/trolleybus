// Dev-only hooks for checking the game without a GPU: window.__game and URL deep links.
//   ?start=1            start a shift straight away
//   ?cam=poles|cockpit|top|chase   ?time=day|sunset|night   ?weather=clear|rain|fog
import { dewire, placeOnWire, type BusInput } from "./sim/bus";
import * as rules from "./sim/game";
import { type CameraMode, type TimeOfDay, type Weather, getGame, getUi, setUi } from "./store";

export function installDebug() {
  if (!import.meta.env.DEV) return;
  const g = getGame();
  const q = new URLSearchParams(window.location.search);
  const cam = q.get("cam") as CameraMode | null;
  const time = q.get("time") as TimeOfDay | null;
  const weather = q.get("weather") as Weather | null;
  setUi({ ...(cam ? { camera: cam } : {}), ...(time ? { time } : {}), ...(weather ? { weather } : {}) });
  if (q.get("start")) rules.startShift(g);
  const api = {
    game: g,
    rules,
    ui: getUi,
    setUi,
    dewire: () => dewire(g.bus, "swing"),
    place: (edge: number, s: number) => placeOnWire(g.bus, g.net, edge, s),
    gear: (gear: -1 | 0 | 1) => rules.actionGear(g, gear),
    /** Advance the simulation by fixed steps, with an optional held input. */
    sim(seconds: number, held: Partial<BusInput> = {}) {
      const inp: BusInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, ...held };
      for (let t = 0; t < seconds; t += 1 / 60) rules.stepGame(g, inp, 1 / 60);
      return { x: g.bus.x, z: g.bus.z, v: g.bus.v, pole: g.bus.pole.state, cause: g.bus.pole.cause };
    },
  };
  (window as unknown as { __game: typeof api }).__game = api;
}
