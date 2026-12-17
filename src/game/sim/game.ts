// The shift: stops, passengers, fares, schedule, penalties and route guidance.
// Pure TypeScript: no React, no three.js.
import {
  type Bus,
  type BusInput,
  HALF_WIDTH,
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
import { type Kind, type Network, type Path, type Sample, buildNetwork, findPath, nearestOnNetwork, pointAt } from "./network";
import { type Traffic, createTraffic, stepTraffic } from "./traffic";
import { AVENUES, SHELTERS, STREETS } from "./world";

export const FARE = 2.9;
export const CAPACITY = 60;
export const SHIFT_STOPS = 10;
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

export interface Stop {
  id: number;
  name: string;
  x: number; // on the lane centre line
  z: number;
  dirX: number;
  dirZ: number;
  curb: number;
  edge: number;
  s: number;
  shelter: boolean;
  waiting: number;
}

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
  net: Network;
  bus: Bus;
  traffic: Traffic;
  stops: Stop[];
  phase: "menu" | "driving" | "summary";
  clock: number;
  activeStop: number;
  recent: number[];
  service: { state: "idle" | "alighting" | "boarding" | "done"; timer: number; toAlight: number; toBoard: number };
  inZone: boolean;
  curbGap: number;
  passengers: number;
  earnings: number;
  served: number;
  onTime: number;
  dewires: number;
  crashes: number;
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

const NAMES = [
  "Harbor St",
  "Fulton Plaza",
  "Canal & 2nd",
  "Union Market",
  "City Hall",
  "Grand Concourse",
  "Bowery Yard",
  "Liberty Sq",
  "Pier 17",
  "Midtown Exchange",
  "Highline West",
  "Chelsea Works",
  "Broad St",
  "Tompkins Pk",
  "Delancey",
  "Astor Pl",
  "Lenox Terminal",
  "Orchard St",
  "Riverside Dr",
  "East River Bridge",
];

const tmp: Sample = { x: 0, z: 0, tx: 0, tz: 1 };
const wired = <T extends { wired: boolean }>(r: T[]) => r.filter((x) => x.wired);

/** Takes money off the shift's earnings, never below zero. */
function charge(g: Game, amount: number) {
  g.earnings = Math.max(0, g.earnings - amount);
}

/** How far the wires hang from the road's centre line: clear of the kerb, so corners stay over the road. */
export const wireOffset = (w: number) => (w >= 24 ? 6.5 : 4);

export function buildWireNetwork(): Network {
  return buildNetwork(wired(AVENUES), wired(STREETS), wireOffset, 11);
}

const wide = (r: typeof AVENUES) => r.filter((x) => x.w >= 16);

/** Cars keep to the lane next to the centre line of every wide road, wired or not. */
export function buildTrafficNetwork(): Network {
  return buildNetwork(wide(AVENUES), wide(STREETS), (w) => (w >= 24 ? 2.8 : 1.6), 5);
}

function buildStops(net: Network): Stop[] {
  const stops: Stop[] = [];
  const add = (edge: number, s: number, shelter: boolean) => {
    const e = net.edges[edge];
    if (!e) return;
    pointAt(e, s, tmp);
    stops.push({
      id: stops.length,
      name: NAMES[stops.length % NAMES.length] ?? "Stop",
      x: tmp.x,
      z: tmp.z,
      dirX: tmp.tx,
      dirZ: tmp.tz,
      curb: e.curb,
      edge,
      s,
      shelter,
      waiting: 3 + ((stops.length * 5) % 7),
    });
  };
  for (const sh of SHELTERS) {
    let best: { edge: number; s: number; r: number } | null = null;
    for (const e of net.edges) {
      if (e.kind !== "lane") continue;
      const a = e.pts[0];
      if (!a) continue;
      pointAt(e, 0, tmp);
      const along = (sh.x - a.x) * tmp.tx + (sh.z - a.z) * tmp.tz;
      const right = (sh.x - a.x) * -tmp.tz + (sh.z - a.z) * tmp.tx;
      if (along < 12 || along > e.len - 12) continue;
      if (right < e.curb || right > e.curb + 4) continue;
      if (!best || right < best.r) best = { edge: e.id, s: along, r: right };
    }
    if (best) add(best.edge, best.s, true);
  }
  // sign-post stops on the avenues
  const extra: [number, number, number][] = [
    [-406, 40, 0],
    [-388.8, 235, 2],
    [-226.9, 40, 0],
    [-215.9, 235, 2],
    [-54, 40, 0],
    [-36.8, 235, 2],
    [123.4, 235, 0],
    [134.4, 40, 2],
  ];
  for (const [x, z, h] of extra) {
    const n = nearestOnNetwork(net, x, z, (e) => e.kind === "lane" && e.heading === h);
    if (n && n.dist < 3) add(n.edge, n.s, false);
  }
  return stops;
}

export function createGame(): Game {
  const net = buildWireNetwork();
  const bus = createBus(0, 0, 0);
  const stops = buildStops(net);
  // start eastbound on the main cross street, poles on the wire
  const start = net.edges.find((e) => e.kind === "lane" && e.heading === 1 && Math.abs((e.pts[0]?.z ?? 0) - (-3.9 + wireOffset(24))) < 0.5 && (e.pts[0]?.x ?? 0) < -150 && (e.pts[0]?.x ?? 0) > -260);
  placeOnWire(bus, net, start?.id ?? 0, 3);
  const g: Game = {
    net,
    bus,
    traffic: createTraffic(buildTrafficNetwork(), 44),
    stops,
    phase: "menu",
    clock: 0,
    activeStop: -1,
    recent: [],
    service: { state: "idle", timer: 0, toAlight: 0, toBoard: 0 },
    inZone: false,
    curbGap: 0,
    passengers: 0,
    earnings: 0,
    served: 0,
    onTime: 0,
    dewires: 0,
    crashes: 0,
    carried: 0,
    perfect: 0,
    legTime: 0,
    legAllowance: 0,
    nav: { path: null, offWire: false, nextKind: null, nextDist: 0, switchDist: Infinity, switchSet: null },
    navTimer: 0,
    cooldown: { crash: 0, gear: 0 },
    toast: null,
    fx: [],
  };
  return g;
}

export function say(g: Game, text: string, tone: Toast["tone"] = "info", seconds = 4.5) {
  g.toast = { text, tone, until: g.clock + seconds };
}

function navPosition(g: Game): { edge: number; s: number } | null {
  const b = g.bus;
  if (b.pole.state === "wire") return { edge: b.pole.edge, s: b.pole.s };
  const fx = Math.sin(b.heading);
  const fz = Math.cos(b.heading);
  const n = nearestOnNetwork(g.net, b.x + fx * ORIGIN_AHEAD, b.z + fz * ORIGIN_AHEAD, (_e, tx, tz) => tx * fx + tz * fz > 0.3);
  return n && n.dist < 14 ? { edge: n.edge, s: n.s } : null;
}

function updateNav(g: Game) {
  const nav = g.nav;
  const pos = navPosition(g);
  const stop = g.stops[g.activeStop];
  nav.offWire = !pos;
  nav.path = pos && stop ? findPath(g.net, pos.edge, pos.s, stop.edge, stop.s) : null;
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
      nav.switchSet = kinds.includes(want) ? want : kinds.includes("straight") ? "straight" : (kinds[0] ?? null);
    }
  }
}

function pickNextStop(g: Game) {
  const pos = navPosition(g);
  let best = -1;
  const options: { id: number; d: number }[] = [];
  for (const st of g.stops) {
    if (st.id === g.activeStop || g.recent.includes(st.id)) continue;
    const p = pos ? findPath(g.net, pos.edge, pos.s, st.edge, st.s) : null;
    if (p) options.push({ id: st.id, d: p.dist });
  }
  options.sort((a, b) => a.d - b.d);
  const good = options.filter((o) => o.d > 160 && o.d < 750);
  const pool = good.length > 0 ? good : options.slice(0, 3);
  best = pool[Math.floor(Math.random() * pool.length)]?.id ?? (g.activeStop + 1) % g.stops.length;
  setActiveStop(g, best);
}

function setActiveStop(g: Game, id: number) {
  g.activeStop = id;
  g.service = { state: "idle", timer: 0, toAlight: 0, toBoard: 0 };
  g.legTime = 0;
  updateNav(g);
  // a relaxed city timetable: about 12 mph door to door, plus time to load
  g.legAllowance = Math.round((g.nav.path?.dist ?? 300) / 4.5 + 40);
  const st = g.stops[id];
  if (st) st.waiting = Math.max(st.waiting, 2 + Math.floor(Math.random() * 8));
}

export function startShift(g: Game) {
  g.phase = "driving";
  g.passengers = 0;
  g.earnings = 0;
  g.served = 0;
  g.onTime = 0;
  g.dewires = 0;
  g.crashes = 0;
  g.carried = 0;
  g.perfect = 0;
  g.recent = [];
  g.activeStop = -1;
  // first stop: the nearest one ahead
  const pos = navPosition(g);
  let first = 0;
  let bestD = Infinity;
  for (const st of g.stops) {
    const p = pos ? findPath(g.net, pos.edge, pos.s, st.edge, st.s) : null;
    if (p && p.dist > 12 && p.dist < bestD) {
      bestD = p.dist;
      first = st.id;
    }
  }
  setActiveStop(g, first);
  say(g, "Shift started. Pull up at the highlighted stop and open the doors (F).", "info", 7);
}

function completeStop(g: Game, leftBehind: boolean) {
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
  if (leftBehind) {
    charge(g, LEFT_BEHIND_PENALTY);
    note += ` · passengers left behind −$${LEFT_BEHIND_PENALTY}`;
  }
  g.fx.push("chime");
  g.recent.push(g.activeStop);
  if (g.recent.length > 4) g.recent.shift();
  if (g.served >= SHIFT_STOPS) {
    g.phase = "summary";
    g.activeStop = -1;
    return;
  }
  pickNextStop(g);
  say(g, `${note}. Next stop: ${g.stops[g.activeStop]?.name ?? ""}`, late <= 0 ? "good" : "info", 6);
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

  const started = sv.state !== "idle";
  if (g.inZone && b.doorsOpen && b.doors > 0.95) {
    if (sv.state === "idle") {
      const last = g.served === SHIFT_STOPS - 1;
      sv.toAlight = last ? g.passengers : Math.min(g.passengers, Math.round(g.passengers * (0.3 + Math.random() * 0.4)));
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
    else if (!g.inZone) completeStop(g, sv.toBoard > 0);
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
          say(g, "Poles pulled off the wire. Stop under the wires and press R to restring.", "info", 6);
          break;
        }
        g.dewires++;
        charge(g, DEWIRE_PENALTY);
        say(g, `${CAUSE_TEXT[b.pole.cause ?? "lost"] ?? "Dewired!"} −$${DEWIRE_PENALTY}. Stop under the wires and press R.`, "bad", 7);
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

const busPts = [
  { x: 0, z: 0 },
  { x: 0, z: 0 },
  { x: 0, z: 0 },
  { x: 0, z: 0 },
];
const carCircles: { x: number; z: number; r: number }[] = [];

export function stepGame(g: Game, input: BusInput, dt: number) {
  g.clock += dt;
  const b = g.bus;
  const fx = Math.sin(b.heading);
  const fz = Math.cos(b.heading);
  [-1.5, 2, 5.5, 8.6].forEach((o, i) => {
    const p = busPts[i];
    if (p) {
      p.x = b.x + fx * o;
      p.z = b.z + fz * o;
    }
  });
  stepTraffic(g.traffic, dt, busPts);
  carCircles.length = 0;
  for (const c of g.traffic.cars) {
    if (Math.abs(c.x - b.x) + Math.abs(c.z - b.z) < 30) {
      const cx = Math.sin(c.heading) * 1.1;
      const cz = Math.cos(c.heading) * 1.1;
      carCircles.push({ x: c.x + cx, z: c.z + cz, r: 1.05 }, { x: c.x - cx, z: c.z - cz, r: 1.05 });
    }
  }
  stepBus(b, g.net, g.phase === "driving" ? input : { throttle: 0, brake: 1, steer: 0, handbrake: true }, dt, carCircles);
  handleEvents(g);
  g.cooldown.crash -= dt;
  g.cooldown.gear -= dt;
  if (g.phase !== "driving") return;
  g.legTime += dt;
  if (b.gear === 0 && input.throttle > 0.1 && g.cooldown.gear <= 0) {
    g.cooldown.gear = 4;
    say(g, "The bus is in neutral. Shift to D (X) to drive.", "info", 3);
  }
  stepService(g, dt);
  g.navTimer -= dt;
  if (g.navTimer <= 0) {
    g.navTimer = 0.25;
    updateNav(g);
  }
}

// ---- driver actions ---------------------------------------------------------
export function actionDoors(g: Game) {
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
  if (gear === g.bus.gear) return;
  if (selectGear(g.bus, gear)) say(g, `Gear ${GEAR_NAME[`${gear}`]}`, "info", 2);
  else say(g, "Stop the bus before changing gear.", "bad", 3);
}

/** Z / X: one step down (towards R) or up (towards D). */
export function actionShift(g: Game, dir: -1 | 1) {
  const next = Math.max(-1, Math.min(1, g.bus.gear + dir)) as Gear;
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

/** T: call the tow truck: back onto the nearest wire, at a price. */
export function actionTow(g: Game) {
  const b = g.bus;
  const n = nearestOnNetwork(g.net, b.x, b.z, (e) => e.kind === "lane" && e.len > 40);
  if (!n) return;
  const e = g.net.edges[n.edge];
  b.doorsOpen = false;
  b.doors = 0;
  placeOnWire(b, g.net, n.edge, Math.max(2, Math.min((e?.len ?? 20) - 25, n.s)));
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
