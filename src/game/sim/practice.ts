// A finite driving-school session; normal route rules stay unchanged.
import { placeOnWire, type BusInput } from "./bus";
import { type Game, startShift } from "./game";

export type PracticeStage = "move" | "brake" | "signal" | "service" | "dewire" | "restring" | "complete";
export interface Practice {
  stage: PracticeStage;
  distance: number;
}

export function startPractice(g: Game) {
  startShift(g);
  const index = g.stops.findIndex((s) => !s.transitBay && s.s > 80 && g.net.edges[s.edge]?.kind === "lane");
  const stop = g.stops[index];
  if (!stop) throw new Error("No suitable practice stop");
  g.activeStop = index;
  g.tripEnd = index;
  g.tripStops = 1;
  g.request = { will: true, rung: false, at: 120 };
  g.service = { state: "idle", timer: 0, toAlight: 0, toBoard: 0 };
  placeOnWire(g.bus, g.net, stop.edge, stop.s - 70);
  g.bus.gear = 0;
  g.practice = { stage: "move", distance: 0 };
  g.navTimer = 0;
  g.toast = null;
}

export function stepPractice(g: Game, input: BusInput, dt: number) {
  const p = g.practice;
  if (!p || g.phase !== "driving") return;
  if (p.stage === "move") {
    if (g.bus.gear === 1 && input.throttle > 0) p.distance += Math.max(0, g.bus.v) * dt;
    if (p.distance >= 15) p.stage = "brake";
  } else if (p.stage === "brake" && input.brake > 0 && Math.abs(g.bus.v) < 0.15) {
    p.stage = "signal";
  } else if (p.stage === "signal" && g.bus.signal === 1) {
    p.stage = "service";
  } else if (p.stage === "dewire" && Math.abs(g.bus.v) < 0.15 && g.bus.pole.state !== "wire") {
    p.stage = "restring";
  } else if (p.stage === "restring" && g.bus.pole.state === "wire") {
    p.stage = "complete";
    g.phase = "summary";
  }
}