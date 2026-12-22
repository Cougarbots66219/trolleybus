// The shift: stops, passengers, fares, schedule, penalties and route guidance.
// Pure TypeScript: no React, no three.js.
import {
  type Bus,
  type BusInput,
  HALF_WIDTH,
  BUS_BODY_OFFSETS,
  BUS_BODY_RADIUS,
  ORIGIN_AHEAD,
  type Gear,
  createBus,
  dewire,
  lowerPoles,
  placeOnWire,
  restring,
  selectGear,
  setSignal,
  stepBus,
  toggleDoors,
  type Signal,
} from "./bus";
import { type Bulb, cornerBulbs, stopBulb } from "./bulbs";
import { type Practice, stepPractice } from "./practice";
import { type Line, type Stop, buildLines, orderedStopOccurrences } from "./lines";
import {
  type Kind,
  type Network,
  type Path,
  buildNetwork,
  findPath,
  nearestOnNetwork,
} from "./network";
import { GRID_AVENUES, GRID_STREETS, wireOffset, wiredLink } from "./routes";
import {
  type LightAhead,
  RED,
  controlAt,
  crossingAt,
  lightAhead,
  mustStop,
  signalOffset,
  movementState,
  pedestrianState,
  GREEN,
  createTransitPriority,
  requestTransitPriority,
  stepTransitPriority,
  type TransitPriority,
} from "./signals";
import {
  type Traffic,
  type TrafficHazard,
  createTraffic,
  excludePlayerTrip,
  recycleTraffic,
  stepTraffic,
} from "./traffic";
import { type Terminal, connectTerminal } from "./terminal";
import {
  type StreetLife,
  type ParkedCar,
  createParkedCars,
  parkedCarCircles,
  createStreetLife,
  stepStreetLife,
} from "./streetlife";

import {
  createRail,
  stepRail,
  railPoint,
  requestRailPriority,
  TRAIN_LENGTH,
  trainDoors,
  selectTrainGear,
  type Rail,
} from "./rail";

export type { Line, Stop } from "./lines";

import { FARE } from "./fares";
export { FARE } from "./fares";
export const CAPACITY = 60;
export const ON_TIME_BONUS = 8;
export const PERFECT_STOP_BONUS = 5;
// Penalties are gentle on purpose, and the shift's earnings never drop below zero.
export const DEWIRE_PENALTY = 5;
export const CRASH_PENALTY = 10;
export const TOW_PENALTY = 15;
export const LEFT_BEHIND_PENALTY = 2;
// Running late and rough driving cost nothing: being on time only earns a bonus.
const BOARD_INTERVAL = 0.38;
const FRONT_DOOR_AHEAD = ORIGIN_AHEAD + 5.1;

export interface Nav {
  path: Path | null;
  offWire: boolean;
  /** next junction manoeuvre on the way, null when the stop is on this lane */
  nextKind: Kind | null;
  nextDist: number;
  /** a diverging switch ahead of the poles: how far, and which way it will throw */
  switchDist: number;
  switchSet: Kind | null;
}

export interface Toast {
  text: string;
  tone: "info" | "good" | "bad";
  until: number;
}

export interface Game {
  mode: "bus" | "train";
  rail: Rail;
  depot: "none" | "driving" | "parked";
  depotStop: Stop | null;
  practice: Practice | null;
  net: Network;
  bus: Bus;
  traffic: Traffic;
  parkedCars: ParkedCar[];
  parkingFocus: { x: number; z: number };
  priority: TransitPriority;
  lines: Line[];
  /** the line being driven, and which way: 0 = outbound, 1 = the trip back */
  line: number;
  trip: 0 | 1;
  /** the stops of the line being driven, in order round the whole route */
  stops: Stop[];
  /** every stop of every line, for drawing */
  allStops: Stop[];
  terminal: Terminal;
  terminals: Terminal[];
  streetLife: StreetLife;
  phase: "menu" | "driving" | "summary";
  clock: number;
  activeStop: number;
  /** the last stop of this trip, and how many stops the trip has */
  tripEnd: number;
  tripStops: number;
  trafficTimer: number;
  service: {
    state: "idle" | "alighting" | "boarding" | "done";
    timer: number;
    toAlight: number;
    toBoard: number;
  };
  /** a passenger on board wants off at the next stop: the bell rings once the bus comes within `at` metres */
  request: { will: boolean; at: number; rung: boolean };
  inZone: boolean;
  curbGap: number;
  passengers: number;
  earnings: number;
  served: number;
  onTime: number;
  dewires: number;
  crashes: number;
  /** red lights driven through: the driver is only warned, it costs nothing */
  redLights: number;
  /** stop signs driven through without stopping: also only a warning */
  stopSignsRun: number;
  /** the bus has come to a halt at the stop sign ahead of it */
  stoppedAtSign: boolean;
  /** the next stoplight or stop sign ahead of the bus, when it is on a road that has them */
  light: LightAhead | null;
  inCrossing: boolean;
  carried: number;
  perfect: number;
  legTime: number;
  legAllowance: number;
  nav: Nav;
  navTimer: number;
  cooldown: { crash: number; gear: number };
  toast: Toast | null;
  /** one-shot happenings for sound and effects; the scene drains this */
  fx: string[];
}

/** Takes money off the shift's earnings, never below zero. */
function charge(g: Game, amount: number) {
  g.earnings = Math.max(0, g.earnings - amount);
}

export { wireOffset } from "./routes";

export function buildWireNetwork(): Network {
  return getCity().net;
}

/** Cars keep to the lane next to the centre line of every wide road, wired or not. */
export function buildTrafficNetwork(): Network {
  return buildNetwork(GRID_AVENUES, GRID_STREETS, (w) => (w >= 24 ? 2.8 : 1.6), 5);
}

interface City {
  net: Network;
  trafficNet: Network;
  lines: Line[];
  allStops: Stop[];
  stopBulbs: Bulb[];
  terminal: Terminal;
  terminals: Terminal[];
}
let city: City | null = null;
/** The wires, traffic lanes and lines never change, so they are built once. */
function getCity(): City {
  if (!city) {
    const net = buildNetwork(GRID_AVENUES, GRID_STREETS, wireOffset, 11, wiredLink);
    const built = buildLines(net);
    const terminal = connectTerminal(net, built.lines, built.allStops);
    const terminals = [terminal, connectTerminal(net, built.lines, built.allStops, true)];
    for (const line of built.lines) {
      const occurrences = orderedStopOccurrences(line);
      for (const [i, stop] of line.stops.entries()) {
        const at = occurrences[i] ?? -1;
        if (at < 0) throw new Error(`Line ${line.def.id}: stop is out of route order`);
        line.stopIndex.set(stop.id, at);
      }
    }
    built.stopBulbs = built.allStops.flatMap((st) => {
      const e = net.edges[st.edge];
      const bulb = st.bulgeOut && e ? stopBulb(e, st.s) : null;
      return bulb ? [bulb] : [];
    });
    city = { net, terminal, terminals, trafficNet: buildTrafficNetwork(), ...built };
  }
  return city;
}

/** Selected terminal/transfer stop extensions, plus the two-way stop crossing corners. */
export const cityBulbs = (): Bulb[] => [...getCity().stopBulbs, ...cornerBulbs()];

/** Where a trip of a line begins and ends in the line's stop list. */
function tripRange(line: Line, trip: 0 | 1): { first: number; end: number } {
  return trip === 0
    ? { first: 0, end: line.tripEnd[0] }
    : { first: line.tripEnd[0] + 1, end: line.tripEnd[1] };
}

/** The terminal a trip is heading for. */
export function destination(g: Game): string {
  return g.lines[g.line]?.def.termini[g.trip === 0 ? 1 : 0] ?? "";
}

/** A fresh bus waiting at the terminal where the chosen trip of the chosen line begins. */
export function createGame(lineIndex = 0, trip: 0 | 1 = 0): Game {
  const { net, trafficNet, lines, allStops, terminal, terminals } = getCity();
  const line = lines[lineIndex] ?? lines[0];
  if (!line) throw new Error("no lines");
  const bus = createBus(0, 0, 0);
  // the bus stands at the terminal the previous trip ended at, poles on the wire
  const from = line.stops[trip === 0 ? line.tripEnd[1] : line.tripEnd[0]];
  const lane = net.edges[from?.edge ?? 0];
  placeOnWire(
    bus,
    net,
    lane?.id ?? 0,
    Math.max(2, Math.min((lane?.len ?? 30) - 20, (from?.s ?? 0) + 2)),
  );
  const traffic = createTraffic(trafficNet, 102, 16, 6, net, lines);
  excludePlayerTrip(traffic, lines, line.def.id, trip);
  for (let i = 0; i < 4; i++) recycleTraffic(traffic, bus.x, bus.z);
  const range = tripRange(line, trip);
  const g: Game = {
    mode: "bus",
    rail: createRail(),
    depot: "none",
    depotStop: null,
    practice: null,
    net,
    bus,
    traffic,
    parkedCars: createParkedCars(bus.x, bus.z),
    parkingFocus: { x: bus.x, z: bus.z },
    priority: createTransitPriority(),
    lines,
    line: lines.indexOf(line),
    trip,
    stops: line.stops,
    allStops,
    terminal,
    terminals,
    streetLife: createStreetLife(trafficNet, bus.x, bus.z),
    phase: "menu",
    clock: 0,
    activeStop: -1,
    tripEnd: range.end,
    tripStops: range.end - range.first + 1,
    trafficTimer: 0,
    service: { state: "idle", timer: 0, toAlight: 0, toBoard: 0 },
    request: { will: false, at: 0, rung: false },
    inZone: false,
    curbGap: 0,
    passengers: 0,
    earnings: 0,
    served: 0,
    onTime: 0,
    dewires: 0,
    crashes: 0,
    redLights: 0,
    stopSignsRun: 0,
    stoppedAtSign: false,
    light: null,
    inCrossing: false,
    carried: 0,
    perfect: 0,
    legTime: 0,
    legAllowance: 0,
    nav: {
      path: null,
      offWire: false,
      nextKind: null,
      nextDist: 0,
      switchDist: Infinity,
      switchSet: null,
    },
    navTimer: 0,
    cooldown: { crash: 0, gear: 0 },
    toast: null,
    fx: [],
  };
  return g;
}

/** The bus stays where it is and turns round for the trip the other way. */
export function turnBack(g: Game) {
  g.trip = g.trip === 0 ? 1 : 0;
  excludePlayerTrip(g.traffic, g.lines, g.lines[g.line]?.def.id ?? "", g.trip);
}

export function say(g: Game, text: string, tone: Toast["tone"] = "info", seconds = 4.5) {
  g.toast = { text, tone, until: g.clock + seconds };
}

function navPosition(g: Game): { edge: number; s: number } | null {
  const b = g.bus;
  if (b.pole.state === "wire") return { edge: b.pole.edge, s: b.pole.s };
  const fx = Math.sin(b.heading);
  const fz = Math.cos(b.heading);
  const n = nearestOnNetwork(
    g.net,
    b.x + fx * ORIGIN_AHEAD,
    b.z + fz * ORIGIN_AHEAD,
    (_e, tx, tz) => tx * fx + tz * fz > 0.3,
  );
  return n && n.dist < 14 ? { edge: n.edge, s: n.s } : null;
}

/** The way to a stop along the line's own route; null when the bus has left the route or passed the stop. */
function pathAlongLine(g: Game, edge: number, s: number, stop: Stop): Path | null {
  const line = g.lines[g.line];
  let at = line?.index.get(edge);
  const goal = line?.stopIndex.get(stop.id);
  if (!line || at === undefined || goal === undefined) return null;
  // A terminal detour can reuse a street edge: use its occurrence nearest ahead of this stop.
  for (const [i, id] of line.path.entries()) {
    if (
      id === edge &&
      (goal - i + line.path.length) % line.path.length <
        (goal - at + line.path.length) % line.path.length
    )
      at = i;
  }
  if (at === goal) return stop.s >= s ? { edges: [edge], dist: stop.s - s } : null;
  const n = line.path.length;
  const steps = (goal - at + n) % n;
  // more than half the route away means the stop is behind the bus
  if (steps > n / 2) return null;
  const edges: number[] = [];
  let dist = -s;
  for (let i = 0; i < steps; i++) {
    const id = line.path[(at + i) % n] ?? -1;
    edges.push(id);
    dist += g.net.edges[id]?.len ?? 0;
  }
  edges.push(stop.edge);
  return { edges, dist: dist + stop.s };
}

function updateNav(g: Game) {
  const nav = g.nav;
  const pos = navPosition(g);
  const stop = g.depot === "driving" ? g.depotStop : g.stops[g.activeStop];
  nav.offWire = !pos;
  nav.path =
    pos && stop
      ? ((g.depot === "driving" ? null : pathAlongLine(g, pos.edge, pos.s, stop)) ??
        findPath(g.net, pos.edge, pos.s, stop.edge, stop.s))
      : null;
  nav.nextKind = null;
  nav.nextDist = nav.path?.dist ?? 0;
  if (nav.path && pos) {
    let d = -pos.s;
    for (const id of nav.path.edges) {
      const e = g.net.edges[id];
      if (!e) break;
      if (e.kind !== "lane") {
        nav.nextKind = e.kind;
        nav.nextDist = Math.max(0, d);
        break;
      }
      d += e.len;
    }
  }
  // the switch the poles will meet next
  nav.switchDist = Infinity;
  nav.switchSet = null;
  const b = g.bus;
  const e = b.pole.state === "wire" ? g.net.edges[b.pole.edge] : undefined;
  if (e) {
    const outs = g.net.nodes[e.to]?.out ?? [];
    if (outs.length > 1) {
      const kinds = outs.map((o) => g.net.edges[o]?.kind);
      const want: Kind = b.signal === -1 ? "left" : b.signal === 1 ? "right" : "straight";
      nav.switchDist = e.len - b.pole.s;
      nav.switchSet = kinds.includes(want)
        ? want
        : kinds.includes("straight")
          ? "straight"
          : (kinds[0] ?? null);
    }
  }
}

function setActiveStop(g: Game, id: number) {
  g.activeStop = id;
  g.service = { state: "idle", timer: 0, toAlight: 0, toBoard: 0 };
  g.legTime = 0;
  updateNav(g);
  // a relaxed city timetable: about 12 mph door to door, plus time to load
  g.legAllowance = Math.round((g.nav.path?.dist ?? 300) / 4.5 + 40);
  const st = g.stops[id];
  const last = id === g.tripEnd;
  const demand = stopDemand(last, g.passengers);
  // some stops have nobody waiting, and not every stop is asked for by someone on board
  if (st) st.waiting = demand.waiting;
  const dist = g.nav.path?.dist ?? 300;
  g.request = {
    will: demand.will,
    at: Math.min(dist * 0.8, PASS_NOTICE + Math.random() * 150),
    rung: false,
  };
}

/** How often a stop has nobody waiting, and how often someone on board asks for the next stop. */
const NOBODY_WAITING = 0.55;
const REQUEST_CHANCE = 0.25;
export function stopDemand(terminal: boolean, passengers: number, random = Math.random) {
  const waiting = terminal || random() < NOBODY_WAITING ? 0 : 1 + Math.floor(random() * 8);
  return { waiting, will: !terminal && passengers > 0 && random() < REQUEST_CHANCE };
}
/** From this far out the driver is told when a stop may be driven past. */
export const PASS_NOTICE = 150;

/** Whether the bus has to call at the stop it is heading for: it is the terminal or a transit center bay, someone waits there, or someone on board asked for it. */
export function stopNeeded(g: Game): boolean {
  const st = g.stops[g.activeStop];
  return (
    !!st && (g.activeStop === g.tripEnd || !!st.transitBay || st.waiting > 0 || g.request.will)
  );
}

/** The stop ahead is close and nobody needs it: the driver may carry straight on. */
export function mayPassStop(g: Game): boolean {
  return (
    g.activeStop >= 0 &&
    !stopNeeded(g) &&
    g.service.state === "idle" &&
    !!g.nav.path &&
    g.nav.path.dist < PASS_NOTICE
  );
}

/** Rings the bell when a passenger asks for the next stop. */
function stepRequest(g: Game) {
  const r = g.request;
  if (!r.will || r.rung) return;
  if ((g.nav.path && g.nav.path.dist < r.at) || g.legTime > 90) {
    r.rung = true;
    g.fx.push("bell");
    say(
      g,
      `Stop requested: a passenger wants off at ${g.stops[g.activeStop]?.name ?? "the next stop"}.`,
      "info",
      4,
    );
  }
}

export function startShift(g: Game) {
  g.mode = "bus";
  g.depot = "none";
  g.depotStop = null;
  g.practice = null;
  g.phase = "driving";
  g.passengers = 0;
  g.earnings = 0;
  g.served = 0;
  g.onTime = 0;
  g.dewires = 0;
  g.crashes = 0;
  g.redLights = 0;
  g.stopSignsRun = 0;
  g.stoppedAtSign = false;
  g.carried = 0;
  g.perfect = 0;
  g.activeStop = -1;
  const line = g.lines[g.line];
  if (!line) return;
  excludePlayerTrip(g.traffic, g.lines, line.def.id, g.trip);
  g.stops = line.stops;
  const range = tripRange(line, g.trip);
  g.tripEnd = range.end;
  g.tripStops = range.end - range.first + 1;
  setActiveStop(g, range.first);
  say(
    g,
    `Line ${line.def.id} ${line.def.name} to ${destination(g)}. Pull up at the highlighted stop and open the doors (F).`,
    "info",
    8,
  );
}

function completeStop(g: Game, leftBehind: boolean, passed = false) {
  if (g.practice) {
    g.served++;
    g.practice.stage = "dewire";
    g.activeStop = -1;
    g.nav.path = null;
    g.inZone = false;
    return;
  }
  const late = g.legTime - g.legAllowance;
  g.served++;
  let note: string;
  if (late <= 0) {
    g.onTime++;
    g.earnings += ON_TIME_BONUS;
    note = `On time +$${ON_TIME_BONUS}`;
  } else {
    note = "Stop served";
  }
  if (passed) note = `Nobody for that stop: passed. ${note}`;
  if (leftBehind) {
    charge(g, LEFT_BEHIND_PENALTY);
    note += ` · passengers left behind −$${LEFT_BEHIND_PENALTY}`;
  }
  g.fx.push("chime");
  if (g.activeStop >= g.tripEnd) {
    g.phase = "summary";
    g.activeStop = -1;
    return;
  }
  setActiveStop(g, g.activeStop + 1);
  say(
    g,
    `${note}. Next stop: ${g.stops[g.activeStop]?.name ?? ""}`,
    late <= 0 ? "good" : "info",
    6,
  );
}

function stepService(g: Game, dt: number) {
  const b = g.bus;
  const st = g.stops[g.activeStop];
  const sv = g.service;
  if (!st) {
    g.inZone = false;
    return;
  }
  const fx = Math.sin(b.heading);
  const fz = Math.cos(b.heading);
  const doorX = b.x + fx * FRONT_DOOR_AHEAD;
  const doorZ = b.z + fz * FRONT_DOOR_AHEAD;
  const along = (doorX - st.x) * st.dirX + (doorZ - st.z) * st.dirZ;
  const mx = b.x + fx * ORIGIN_AHEAD;
  const mz = b.z + fz * ORIGIN_AHEAD;
  const right = (mx - st.x) * -st.dirZ + (mz - st.z) * st.dirX;
  g.curbGap = st.curb - right - HALF_WIDTH;
  const aligned = fx * st.dirX + fz * st.dirZ > 0.92;
  g.inZone = aligned && along > -9 && along < 5 && g.curbGap < 4.6 && g.curbGap > -1.5;
  if (g.practice && g.practice.stage !== "service") return;
  // nobody waiting and no stop request: driving past the stop is as good as serving it
  if (
    !stopNeeded(g) &&
    sv.state === "idle" &&
    !b.doorsOpen &&
    aligned &&
    along > 7 &&
    along < 60 &&
    Math.abs(right) < 14
  ) {
    completeStop(g, false, true);
    return;
  }

  const started = sv.state !== "idle";
  if (
    g.inZone &&
    b.doorsOpen &&
    b.doors > 0.95 &&
    (!(st.transitBay || g.practice) || Math.abs(b.v) <= 0.2)
  ) {
    if (sv.state === "idle") {
      const last = g.activeStop === g.tripEnd;
      // people get off only where the bus ends its trip or where somebody rang the bell
      sv.toAlight = last
        ? g.passengers
        : g.request.will
          ? Math.max(
              1,
              Math.min(g.passengers, Math.round(g.passengers * (0.15 + Math.random() * 0.35))),
            )
          : 0;
      sv.toBoard = last ? 0 : Math.min(st.waiting, CAPACITY - (g.passengers - sv.toAlight));
      sv.state = "alighting";
      sv.timer = 0;
      if (Math.abs(along + 2) < 3 && g.curbGap < 1.1) {
        g.perfect++;
        g.earnings += PERFECT_STOP_BONUS;
        say(g, `Perfect stop +$${PERFECT_STOP_BONUS}`, "good", 3);
      }
    }
    sv.timer += dt;
    while (sv.timer >= BOARD_INTERVAL && sv.state !== "done") {
      sv.timer -= BOARD_INTERVAL;
      if (sv.toAlight > 0) {
        sv.toAlight--;
        g.passengers--;
      } else if (sv.toBoard > 0) {
        sv.state = "boarding";
        sv.toBoard--;
        st.waiting--;
        g.passengers++;
        g.carried++;
        g.earnings += FARE;
        g.fx.push("fare");
      } else {
        sv.state = "done";
        say(g, "All aboard. Close the doors (F) and pull away.", "good", 5);
      }
    }
  }
  if (started && !b.doorsOpen && b.doors < 0.02) {
    if (sv.state === "done") completeStop(g, false);
    else if (!g.inZone && !st.transitBay && !g.practice) completeStop(g, sv.toBoard > 0);
  }
}

const CAUSE_TEXT: Record<string, string> = {
  swing: "Dewired! The bus strayed too far from the wires.",
  lost: "Dewired! The poles ran off the end of their reach.",
  curve: "Dewired! Too fast through the curve (18 mph max).",
  switch: "Dewired! Too fast over the switch (25 mph max).",
  reverse: "Dewired! Reversing too fast with the poles up.",
};

function handleEvents(g: Game) {
  const b = g.bus;
  for (const ev of b.events) {
    g.fx.push(ev);
    switch (ev) {
      case "dewire":
        if (b.pole.cause === "manual") {
          // the driver pulled the poles off on purpose: no fine, and it does not count against the shift
          say(
            g,
            "Poles pulled off the wire. Stop under the wires and press R to restring.",
            "info",
            6,
          );
          break;
        }
        g.dewires++;
        charge(g, DEWIRE_PENALTY);
        say(
          g,
          `${CAUSE_TEXT[b.pole.cause ?? "lost"] ?? "Dewired!"} −$${DEWIRE_PENALTY}. Stop under the wires and press R.`,
          "bad",
          7,
        );
        break;
      case "crash":
        if (g.cooldown.crash <= 0) {
          g.crashes++;
          charge(g, CRASH_PENALTY);
          g.cooldown.crash = 5;
          say(g, `Collision −$${CRASH_PENALTY}`, "bad");
        }
        break;
      case "contact":
        say(g, "Poles on the wire. Line power restored.", "good");
        break;
      case "noWire":
        say(g, "No overhead wire within reach. Line the bus up under the wires first.", "bad");
        break;
      case "mustStop":
        say(g, "Stop the bus before handling the poles.", "bad");
        break;
      case "restringStart":
        say(g, "Restringing: swinging the poles under the wire…", "info", 3.2);
        break;
      case "hooked":
        say(g, "Poles lowered and hooked. Running on battery.", "info");
        break;
    }
  }
  b.events.length = 0;
}

/** A halt this close to the line counts as stopping for a stop sign. */
const STOP_SIGN_REACH = 14;

/** Watches the stoplights and stop signs: tells the driver what the next one shows, and warns when a red one is run. */
function stepLights(g: Game) {
  const b = g.bus;
  const fx = Math.sin(b.heading);
  const fz = Math.cos(b.heading);
  const x = b.x + fx * 8.6;
  const z = b.z + fz * 8.6;
  g.light = lightAhead(x, z, fx, fz, g.clock, b.signal === -1, g.priority);
  if (g.light?.control === "stop" && g.light.dist < STOP_SIGN_REACH && Math.abs(b.v) < 0.3)
    g.stoppedAtSign = true;
  const crossing = crossingAt(x, z);
  if (crossing && !g.inCrossing && b.v > 1) {
    const alongAvenue = Math.abs(fz) > Math.abs(fx);
    const control = controlAt(crossing.x, crossing.z);
    const walk =
      pedestrianState(g.clock, signalOffset(crossing.x, crossing.z, g.priority)) === GREEN;
    if (control === "signal" || walk) {
      if (
        walk ||
        movementState(g.clock, crossing.x, crossing.z, alongAvenue, b.signal === -1, g.priority) ===
          RED
      ) {
        g.redLights++;
        say(
          g,
          walk
            ? "Pedestrians have WALK. Wait behind the crosswalk."
            : "That light was red! Wait for green at the stoplights.",
          "bad",
          5,
        );
      }
    } else if (mustStop(control, alongAvenue) && !g.stoppedAtSign) {
      g.stopSignsRun++;
      say(g, "That was a stop sign! Stop first, then go when the way is clear.", "bad", 5);
    }
  }
  if (!crossing && g.inCrossing) g.stoppedAtSign = false;
  g.inCrossing = !!crossing;
}

const busPts = BUS_BODY_OFFSETS.map(() => ({ x: 0, z: 0, r: BUS_BODY_RADIUS }));
const carCircles: { x: number; z: number; r: number }[] = [];
const trafficHazards: TrafficHazard[] = [];

export function stepGame(g: Game, input: BusInput, dt: number) {
  g.clock += dt;
  stepTransitPriority(g.priority, g.clock);
  requestRailPriority(g.rail, g.priority, g.clock);
  const playerTrain = g.mode === "train" ? g.rail.trains[g.rail.player ?? -1] : undefined;
  const carriedBefore = playerTrain?.carried ?? 0;
  stepRail(
    g.rail,
    g.phase === "driving" && g.mode === "train"
      ? input
      : { throttle: 0, brake: 1, steer: 0, handbrake: true },
    dt,
    g.clock,
    g.priority,
    g.traffic.cars.map((c) => ({ x: c.x, z: c.z, r: c.kind === "bus" ? 5 : 2 })),
  );
  if (g.mode === "train") {
    const t = g.rail.trains[g.rail.player ?? -1];
    for (let n = carriedBefore; n < (t?.carried ?? carriedBefore); n++) g.fx.push("fare");
    for (const violation of t?.violations.splice(0) ?? []) say(g, violation, "bad", 5);
    if (t?.complete) g.phase = "summary";
  }
  const b = g.bus;
  const approach = lightAhead(
    b.x,
    b.z,
    Math.sin(b.heading),
    Math.cos(b.heading),
    g.clock,
    b.signal === -1,
    g.priority,
  );
  if (approach?.crossing && approach.dist < 100 && !b.doorsOpen)
    requestTransitPriority(
      g.priority,
      g.clock,
      approach.crossing.x,
      approach.crossing.z,
      Math.abs(Math.cos(b.heading)) > Math.abs(Math.sin(b.heading)),
      b.signal === -1,
    );
  for (const bus of g.traffic.cars.filter((c) => c.kind === "bus")) {
    const e = g.traffic.net.edges[bus.edge];
    const next =
      g.traffic.net.edges[bus.routePath[(bus.routeIndex + 1) % bus.routePath.length] ?? -1];
    const j = g.traffic.net.junctions[next?.junction ?? -1];
    if (e?.kind === "lane" && e.len - bus.s < 100 && j)
      requestTransitPriority(
        g.priority,
        g.clock,
        j.x,
        j.z,
        e.heading % 2 === 0,
        next?.kind === "left",
      );
  }
  const fx = Math.sin(b.heading);
  const fz = Math.cos(b.heading);
  BUS_BODY_OFFSETS.forEach((o, i) => {
    const p = busPts[i];
    if (p) {
      p.x = b.x + fx * o;
      p.z = b.z + fz * o;
    }
  });
  stepStreetLife(g.streetLife, dt, g.clock, g.priority);
  trafficHazards.length = 0;
  trafficHazards.push(
    ...busPts,
    ...g.streetLife.walkers
      .filter((p) => p.crossing && p.s > 1 && p.s < p.len - 1)
      .map((p) => ({ x: p.x, z: p.z, r: 0.3 })),
  );
  for (const t of g.rail.trains) {
    const l = g.rail.lines[t.line];
    if (!l) continue;
    const p = railPoint(l, t.s);
    if (p.y < -0.2 || p.y > 0.42) continue;
    // Along the track itself: a tram in a curve is not a straight line.
    for (let o = -TRAIN_LENGTH / 2; o <= TRAIN_LENGTH / 2; o += 3) {
      const body = railPoint(l, t.s + o);
      trafficHazards.push({ x: body.x, z: body.z, r: 1.4 });
    }
  }
  stepTraffic(g.traffic, dt, trafficHazards, g.clock, g.priority);
  carCircles.length = 0;
  for (const c of g.traffic.cars) {
    if (Math.abs(c.x - b.x) + Math.abs(c.z - b.z) < 30) {
      const cx = Math.sin(c.heading) * 1.1;
      const cz = Math.cos(c.heading) * 1.1;
      if (c.kind === "bike") carCircles.push({ x: c.x, z: c.z, r: 0.4 });
      else if (c.kind === "bus") {
        for (const along of [-4.5, -1.5, 1.5, 4.5])
          carCircles.push({
            x: c.x + Math.sin(c.heading) * along,
            z: c.z + Math.cos(c.heading) * along,
            r: 1.3,
          });
      } else
        carCircles.push(
          { x: c.x + cx, z: c.z + cz, r: 1.05 },
          { x: c.x - cx, z: c.z - cz, r: 1.05 },
        );
    }
  }
  // Parking is on side streets, outside the moving-traffic graph. Only nearby bodies
  // need player collision checks; do not add all parked cars to every driver's path probe.
  for (const p of parkedCarCircles(
    g.parkedCars.filter((c) => Math.abs(c.x - b.x) + Math.abs(c.z - b.z) < 50),
  ))
    if (Math.hypot(p.x - b.x, p.z - b.z) < 35) carCircles.push(p);
  for (const p of g.streetLife.walkers)
    if (p.crossing && Math.hypot(p.x - b.x, p.z - b.z) < 25)
      carCircles.push({ x: p.x, z: p.z, r: 0.3 });
  for (const h of trafficHazards.slice(busPts.length))
    if (Math.hypot(h.x - b.x, h.z - b.z) < 35) carCircles.push({ x: h.x, z: h.z, r: h.r ?? 1.4 });
  stepBus(
    b,
    g.net,
    g.phase === "driving" && g.mode === "bus"
      ? input
      : { throttle: 0, brake: 1, steer: 0, handbrake: true },
    dt,
    carCircles,
  );
  handleEvents(g);
  g.cooldown.crash -= dt;
  g.cooldown.gear -= dt;
  g.trafficTimer -= dt;
  if (g.trafficTimer <= 0) {
    g.trafficTimer = 1;
    const train = g.rail.trains[g.rail.player ?? -1];
    const line = train && g.rail.lines[train.line];
    const focus = g.mode === "train" && train && line ? railPoint(line, train.s) : b;
    recycleTraffic(g.traffic, focus.x, focus.z);
    if (g.streetLife.walkers.every((p) => Math.hypot(p.x - focus.x, p.z - focus.z) > 300))
      g.streetLife = createStreetLife(g.traffic.net, focus.x, focus.z);
    if (Math.hypot(focus.x - g.parkingFocus.x, focus.z - g.parkingFocus.z) > 180) {
      const fresh = createParkedCars(focus.x, focus.z);
      const jumped = Math.hypot(focus.x - g.parkingFocus.x, focus.z - g.parkingFocus.z) > 400;
      const close = g.parkedCars.filter((c) => Math.hypot(c.x - focus.x, c.z - focus.z) < 150);
      g.parkedCars = jumped
        ? fresh
        : [...close, ...fresh.filter((c) => Math.hypot(c.x - focus.x, c.z - focus.z) >= 150)].slice(
            0,
            128,
          );
      g.parkingFocus = { x: focus.x, z: focus.z };
    }
  }
  if (g.phase !== "driving" || g.mode === "train") return;
  stepLights(g);
  g.legTime += dt;
  if (b.gear === 0 && input.throttle > 0.1 && g.cooldown.gear <= 0) {
    g.cooldown.gear = 4;
    say(g, "The bus is in neutral. Shift to D (X) to drive.", "info", 3);
  }
  if (g.depot === "driving") {
    const st = g.depotStop;
    if (
      st &&
      Math.hypot(
        b.x + Math.sin(b.heading) * ORIGIN_AHEAD - st.x,
        b.z + Math.cos(b.heading) * ORIGIN_AHEAD - st.z,
      ) < 7 &&
      Math.abs(b.v) < 0.15 &&
      input.handbrake
    ) {
      g.depot = "parked";
      g.phase = "summary";
      g.nav.path = null;
      say(g, "Parked at Chambers Depot. Choose your next shift.", "good", 8);
    } else {
      g.navTimer -= dt;
      if (g.navTimer <= 0) {
        g.navTimer = 0.5;
        updateNav(g);
      }
    }
    return;
  }
  stepRequest(g);
  stepService(g, dt);
  stepPractice(g, input, dt);
  g.navTimer -= dt;
  if (g.navTimer <= 0) {
    g.navTimer = 0.25;
    updateNav(g);
  }
}

// ---- driver actions ---------------------------------------------------------
export function actionDoors(g: Game) {
  if (g.mode === "train") {
    trainDoors(g.rail);
    return;
  }
  if (!toggleDoors(g.bus)) say(g, "Stop the bus before opening the doors.", "bad", 3);
}

/** R: put the poles back on the wire. */
export function actionRestring(g: Game) {
  const p = g.bus.pole;
  if (p.state === "wire") say(g, "The poles are already on the wire.", "info", 2.5);
  else if (p.state === "flying") say(g, "Wait for the retrievers to catch the poles.", "info", 2.5);
  else restring(g.bus, g.net);
}

/** P: lower the poles to the hooks, or raise them again. */
export function actionPoles(g: Game) {
  const b = g.bus;
  if (b.pole.state === "wire") {
    if (Math.abs(b.v) > 0.3) say(g, "Stop the bus before handling the poles.", "bad");
    else lowerPoles(b);
  } else actionRestring(g);
}

const GEAR_NAME = { "-1": "R: reverse", "0": "N: neutral", "1": "D: drive" } as const;

/** Moves the gear selector; the bus must be stopped. */
export function actionGear(g: Game, gear: Gear) {
  if (g.mode === "train") {
    if (gear === g.rail.trains[g.rail.player ?? -1]?.gear) return;
    if (selectTrainGear(g.rail, gear)) say(g, `Gear ${GEAR_NAME[`${gear}`]}`, "info", 2);
    else say(g, "Stop the tram before changing gear.", "bad", 3);
    return;
  }
  if (gear === g.bus.gear) return;
  if (selectGear(g.bus, gear)) say(g, `Gear ${GEAR_NAME[`${gear}`]}`, "info", 2);
  else say(g, "Stop the bus before changing gear.", "bad", 3);
}

/** Z / X: one step down (towards R) or up (towards D). */
export function actionShift(g: Game, dir: -1 | 1) {
  const gear = g.mode === "train" ? (g.rail.trains[g.rail.player ?? -1]?.gear ?? 0) : g.bus.gear;
  const next = Math.max(-1, Math.min(1, gear + dir)) as Gear;
  actionGear(g, next);
}

/** V: pull the poles off the wire on purpose, at any speed. Free of charge. */
export function actionDewire(g: Game) {
  if (g.bus.pole.state === "wire") dewire(g.bus, "manual");
  else say(g, "The poles are already off the wire.", "info", 2.5);
}

export function actionSignal(g: Game, s: Signal) {
  setSignal(g.bus, s);
  updateNav(g);
}

/** Emergency jam recovery: remove road vehicles around whichever vehicle the player drives. */
export const CLEAR_TRAFFIC_RADIUS = 120;
export function actionClearTraffic(g: Game): number {
  const train = g.mode === "train" ? g.rail.trains[g.rail.player ?? -1] : undefined;
  const line = train && g.rail.lines[train.line];
  const focus = train && line ? railPoint(line, train.s) : g.bus;
  const before = g.traffic.cars.length + g.parkedCars.length;
  g.traffic.cars = g.traffic.cars.filter(
    (c) => Math.hypot(c.x - focus.x, c.z - focus.z) > CLEAR_TRAFFIC_RADIUS,
  );
  g.parkedCars = g.parkedCars.filter(
    (c) => Math.hypot(c.x - focus.x, c.z - focus.z) > CLEAR_TRAFFIC_RADIUS,
  );
  const removed = before - g.traffic.cars.length - g.parkedCars.length;
  if (removed > 0) {
    // A removed vehicle must not leave a junction permanently reserved.
    for (const lock of g.traffic.locks) {
      lock.h = -1;
      lock.n = 0;
    }
  }
  say(
    g,
    removed > 0
      ? `Removed ${removed} nearby ${removed === 1 ? "vehicle" : "vehicles"}. Traffic ahead is clear.`
      : "No nearby traffic to remove.",
    removed > 0 ? "good" : "info",
    4,
  );
  return removed;
}

/** T: call the tow truck: onto nearby wires with room for the whole bus, at a price. */
export function actionTow(g: Game) {
  const b = g.bus;
  const checked = new Set<number>();
  const candidate = createBus(b.x, b.z, b.heading);
  let landing: { edge: number; s: number } | undefined;
  for (let lane = 0; lane < 12 && !landing; lane++) {
    const n = nearestOnNetwork(
      g.net,
      b.x,
      b.z,
      (e) => e.kind === "lane" && e.len > 40 && !checked.has(e.id),
    );
    if (!n || n.dist > 160) break;
    checked.add(n.edge);
    const e = g.net.edges[n.edge]!;
    const preferred = Math.max(2, Math.min(e.len - 25, n.s));
    for (let distance = 0; distance <= 120 && !landing; distance += 4) {
      for (const sign of distance === 0 ? [1] : [-1, 1]) {
        const s = preferred + sign * distance;
        if (s < 2 || s > e.len - 25) continue;
        placeOnWire(candidate, g.net, n.edge, s);
        if (Math.hypot(candidate.x - b.x, candidate.z - b.z) > 160) continue;
        const fx = Math.sin(candidate.heading),
          fz = Math.cos(candidate.heading);
        const occupied = BUS_BODY_OFFSETS.some((off) => {
          const x = candidate.x + fx * off,
            z = candidate.z + fz * off;
          return (
            [...g.traffic.cars, ...g.parkedCars.map((c) => ({ ...c, kind: "car" }))].some((c) => {
              const dx = x - c.x,
                dz = z - c.z;
              const tx = Math.sin(c.heading),
                tz = Math.cos(c.heading);
              const along = dx * tx + dz * tz,
                side = -dx * tz + dz * tx;
              const half = c.kind === "bus" ? 4.5 : c.kind === "bike" ? 0.5 : 1.6;
              const radius = c.kind === "bus" ? 1.3 : c.kind === "bike" ? 0.45 : 1.05;
              return (
                Math.hypot(Math.max(0, Math.abs(along) - half), side) <
                BUS_BODY_RADIUS + radius + 0.6
              );
            }) ||
            g.rail.trains.some((t) => {
              const l = g.rail.lines[t.line];
              if (!l) return false;
              const p = railPoint(l, t.s);
              if (p.y < -0.2 || p.y > 0.42) return false;
              const dx = x - p.x,
                dz = z - p.z,
                tx = Math.sin(p.heading),
                tz = Math.cos(p.heading);
              return (
                Math.hypot(
                  Math.max(0, Math.abs(dx * tx + dz * tz) - TRAIN_LENGTH / 2),
                  -dx * tz + dz * tx,
                ) <
                BUS_BODY_RADIUS + 1.4 + 0.6
              );
            }) ||
            g.streetLife.walkers.some((p) => Math.hypot(x - p.x, z - p.z) < BUS_BODY_RADIUS + 0.9)
          );
        });
        if (!occupied) {
          landing = { edge: n.edge, s };
          break;
        }
      }
    }
  }
  if (!landing) {
    say(g, "No clear towing spot nearby. Wait for traffic to move and try again.", "info", 4);
    return;
  }
  b.doorsOpen = false;
  b.doors = 0;
  placeOnWire(b, g.net, landing.edge, landing.s);
  b.battery = Math.max(b.battery, 0.35);
  if (g.phase === "driving") charge(g, TOW_PENALTY);
  g.fx.push("contact");
  say(g, `Towed back to the wires −$${TOW_PENALTY}`, "bad");
  updateNav(g);
}

export function rating(g: Game): number {
  if (g.served === 0) return 0;
  let r = (g.onTime / g.served) * 2;
  r += g.dewires === 0 ? 1 : g.dewires <= 2 ? 0.5 : 0;
  r += g.crashes === 0 ? 1 : g.crashes <= 1 ? 0.5 : 0;
  r += 1;
  return Math.round(r * 2) / 2;
}

/** An off-service parking bay inside the existing wired Chambers facility. */
export function driveToDepot(g: Game) {
  if (g.phase !== "summary" || g.practice || g.mode !== "bus") return;
  g.depotStop = g.terminal.bays[0]?.stop ?? null;
  if (!g.depotStop) return;
  g.depot = "driving";
  g.phase = "driving";
  g.activeStop = -1;
  g.passengers = 0;
  g.bus.doorsOpen = false;
  g.service.state = "idle";
  updateNav(g);
  say(
    g,
    "Drive to Chambers Depot. Follow the map to the depot bay, stop and hold Space to park.",
    "info",
    12,
  );
}
