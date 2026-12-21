import { describe, expect, it } from "vitest";

import { type BusInput, HALF_WIDTH, lowerPoles, placeOnWire } from "@/game/sim/bus";
import { BULB_GAP, type Bulb, distanceToBulb } from "@/game/sim/bulbs";
import {
  type Game,
  buildTrafficNetwork,
  buildWireNetwork,
  cityBulbs,
  createGame,
  mayPassStop,
  startShift,
  stepGame,
  stopDemand,
} from "@/game/sim/game";
import { type Network, type Sample, pointAt } from "@/game/sim/network";
import { GRID_AVENUES, GRID_STREETS } from "@/game/sim/routes";
import {
  controlAt,
  crossingControl,
  lightAhead,
  crossingAt,
  SIGNAL_WINDOWS,
  SIGNAL_CYCLE,
  signalOffset,
} from "@/game/sim/signals";
import { RIGHT_LANE_SHIFT, createTraffic, stepTraffic } from "@/game/sim/traffic";
import { trainingCue } from "@/game/sim/training";
import { AVENUES, STREETS } from "@/game/sim/world";

const DT = 1 / 60;
const idle: BusInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const tmp: Sample = { x: 0, z: 0, tx: 0, tz: 1 };

function shift(line = 0): Game {
  const g = createGame(line);
  g.traffic.cars = [];
  startShift(g);
  return g;
}

describe("overhead stoplights on all streets", () => {
  it("releases a queue of drivers when their intermediate crossing turns green", () => {
    const traffic = createTraffic(buildTrafficNetwork(), 3);
    const lane = traffic.net.edges.find((e) => {
      if (e.kind !== "lane" || e.heading !== 0 || e.len < 80) return false;
      pointAt(e, 5, tmp);
      const next = lightAhead(tmp.x, tmp.z, tmp.tx, tmp.tz, 0)?.crossing;
      return next && STREETS.some((s) => s.c === next.z && s.w < 16);
    })!;
    pointAt(lane, 5, tmp);
    const crossing = lightAhead(tmp.x, tmp.z, tmp.tx, tmp.tz, 0)!.crossing!;
    const red = SIGNAL_CYCLE - signalOffset(crossing.x, crossing.z) + SIGNAL_WINDOWS.walk[0] + 1;
    traffic.cars.forEach((c, i) => {
      const s = 30 - i * 9;
      pointAt(lane, s, tmp);
      Object.assign(c, {
        edge: lane.id,
        s,
        v: 0,
        next: -1,
        lat: 0,
        x: tmp.x,
        z: tmp.z,
        heading: 0,
      });
    });
    for (let i = 0; i < 900; i++) stepTraffic(traffic, DT, [], red);
    expect(traffic.cars.every((c) => c.v < 0.1)).toBe(true);
    const before = traffic.cars.map((c) => c.distance);
    const green = SIGNAL_CYCLE - signalOffset(crossing.x, crossing.z) + SIGNAL_WINDOWS.green[0] + 1;
    for (let i = 0; i < 480; i++) stepTraffic(traffic, DT, [], green);
    traffic.cars.forEach((c, i) => expect(c.distance - (before[i] ?? 0)).toBeGreaterThan(5));
  });
  it("controls every narrow and wide crossing with a signal", () => {
    for (const a of AVENUES)
      for (const st of STREETS) {
        expect(controlAt(a.c, st.c)).toBe("signal");
        expect(crossingAt(a.c, st.c)).toEqual({ x: a.c, z: st.c });
      }
    GRID_AVENUES.forEach((_a, i) =>
      GRID_STREETS.forEach((_st, j) => expect(crossingControl(i, j)).toBe("signal")),
    );
  });

  it("finds the next narrow side street from all four approach directions", () => {
    const a = AVENUES.find((r) => r.w < 16)!;
    const st = STREETS.find((r) => r.w < 16)!;
    for (const [dx, dz] of [
      [0, 1],
      [1, 0],
      [0, -1],
      [-1, 0],
    ] as const) {
      const half = (dx === 0 ? st.w : a.w) / 2;
      const ahead = lightAhead(a.c - dx * (half + 10), st.c - dz * (half + 10), dx, dz, 0);
      expect(ahead?.control).toBe("signal");
      expect(ahead?.crossing).toEqual({ x: a.c, z: st.c });
      expect(ahead?.dist).toBeCloseTo(10);
    }
  });

  it("makes drivers stop at intermediate narrow-street red lights and go on green", () => {
    const traffic = createTraffic(buildTrafficNetwork(), 1);
    const car = traffic.cars[0]!;
    const lane = traffic.net.edges.find((e) => {
      if (e.kind !== "lane" || e.heading !== 0 || e.len < 80) return false;
      pointAt(e, 5, tmp);
      const ahead = lightAhead(tmp.x, tmp.z, tmp.tx, tmp.tz, 0);
      return ahead?.crossing && STREETS.some((st) => st.c === ahead.crossing?.z && st.w < 16);
    })!;
    pointAt(lane, 5, tmp);
    const ahead = lightAhead(tmp.x, tmp.z, tmp.tx, tmp.tz, 0)!;
    const cross = ahead.crossing!;
    Object.assign(car, { edge: lane.id, s: 5, v: 8, next: -1, x: tmp.x, z: tmp.z, heading: 0 });
    const red = SIGNAL_CYCLE - signalOffset(cross.x, cross.z) + SIGNAL_WINDOWS.walk[0] + 1;
    for (let i = 0; i < 600; i++) stepTraffic(traffic, DT, [], red);
    expect(car.edge).toBe(lane.id);
    expect(car.v).toBeLessThan(0.1);
    expect(car.z + 1.6).toBeLessThan(cross.z - 5.75);
    const stopped = car.s;
    const green = SIGNAL_CYCLE - signalOffset(cross.x, cross.z) + SIGNAL_WINDOWS.green[0] + 1;
    for (let i = 0; i < 180; i++) stepTraffic(traffic, DT, [], green);
    expect(car.s).toBeGreaterThan(stopped + 2);
  });
});

describe("sidewalk bulge-outs", () => {
  const bulbs = cityBulbs();
  const CELL = 60;
  const cells = new Map<string, Bulb[]>();
  for (const b of bulbs) {
    const p = b.pts[0];
    if (!p) continue;
    const key = `${Math.round(p.x / CELL)}:${Math.round(p.z / CELL)}`;
    cells.set(key, [...(cells.get(key) ?? []), b]);
  }
  const clearance = (x: number, z: number) => {
    let best = Infinity;
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const b of cells.get(`${Math.round(x / CELL) + i}:${Math.round(z / CELL) + j}`) ?? [])
          best = Math.min(best, distanceToBulb(b, x, z));
    return best;
  };
  const closest = (net: Network) => {
    let best = Infinity;
    for (const e of net.edges)
      for (let s = 0; s <= e.len; s += 1.5)
        best = Math.min(best, clearance(pointAt(e, s, tmp).x, tmp.z));
    return best;
  };

  it("stand at selected terminal and transfer stops, not every stop", () => {
    const g = createGame(0);
    const extended = g.allStops.filter((s) => s.bulgeOut);
    expect(extended.length).toBeGreaterThan(0);
    expect(extended.length).toBeLessThan(g.allStops.length / 2);
    expect(bulbs.filter((b) => b.kind === "stop").length).toBe(extended.length);
    for (const st of extended) {
      expect(
        st.terminal || g.lines.filter((l) => l.stops.some((s) => s.key === st.key)).length > 1,
      ).toBe(true);
    }
    expect(bulbs.filter((b) => b.kind === "corner").length).toBeGreaterThan(100);
  });

  it("uses the original kerb at ordinary stops on every line", () => {
    const g = createGame(0);
    for (const l of g.lines)
      for (const st of l.stops) {
        const e = g.net.edges[st.edge];
        if (!e) throw new Error("missing stop lane");
        if (!st.bulgeOut) expect(st.curb).toBe(e.curb);
        else expect(st.curb).toBeCloseTo(HALF_WIDTH + BULB_GAP);
      }
  });

  it("leave room for a bus under the wires and for the cars in their lanes", () => {
    expect(closest(buildWireNetwork())).toBeGreaterThan(HALF_WIDTH + 0.4);
    expect(closest(buildTrafficNetwork())).toBeGreaterThan(1.3);
  });

  it("bring the kerb out to the bus: a bus that stays under the wires is right at the stop", () => {
    const g = shift();
    g.activeStop = g.stops.findIndex((s) => s.bulgeOut);
    const st = g.stops[g.activeStop];
    if (!st) throw new Error("no stop");
    placeOnWire(g.bus, g.net, st.edge, st.s - 12);
    for (let t = 0; t < 1; t += DT) stepGame(g, { ...idle, handbrake: true }, DT);
    expect(g.inZone).toBe(true);
    expect(g.curbGap).toBeCloseTo(BULB_GAP, 1);
  });
});

describe("training mode", () => {
  it("says when to signal and when to turn, towards the side the route turns", () => {
    const g = shift();
    const line = g.lines[g.line];
    if (!line) throw new Error("no line");
    const k = line.path.findIndex(
      (id) =>
        ["left", "right"].includes(g.net.edges[id]?.kind ?? "") &&
        (g.net.edges[id]?.junction ?? -1) >= 0,
    );
    const turn = g.net.edges[line.path[k] ?? -1];
    const lane = g.net.edges[line.path[k - 1] ?? -1];
    const next = line.stops.findIndex((s) => (line.index.get(s.edge) ?? 0) > k);
    if (!turn || !lane || next < 0) throw new Error("no turn on the line");
    g.activeStop = next;
    const side = turn.kind === "left" ? "LEFT" : "RIGHT";
    const at = (back: number) => {
      placeOnWire(g.bus, g.net, lane.id, lane.len - back);
      for (let t = 0; t < 0.5; t += DT) stepGame(g, { ...idle, handbrake: true }, DT);
      // Isolate turn coaching; red-light coaching has its own beginner test.
      g.light = null;
      return trainingCue(g);
    };
    // the distance is measured from the poles, which trail the front of the bus
    const far = at(150);
    expect(far?.arrow).toBe(turn.kind);
    expect(far?.title).toBe(`${side} turn ahead`);
    const near = at(50);
    expect(near?.title).toBe(`Signal ${side} now`);
    g.bus.signal = turn.kind === "left" ? -1 : 1;
    expect(trainingCue(g)?.title).toContain(`${side} turn in`);
    const now = at(4);
    expect(now?.title).toBe(`Turn ${side} now`);
    expect(now?.arrow).toBe(turn.kind);
  });
});

describe("stop requests", () => {
  it("leaves a substantial share of stops empty instead of requiring nearly every stop", () => {
    let skippable = 0;
    for (let empty = 0; empty < 100; empty++)
      for (let request = 0; request < 100; request++) {
        const values = [(empty + 0.5) / 100, 0.5, (request + 0.5) / 100];
        if (empty < 55) values.splice(1, 1);
        let at = 0;
        const demand = stopDemand(false, 10, () => values[at++] ?? 0.5);
        if (demand.waiting === 0 && !demand.will) skippable++;
      }
    expect(skippable).toBe(4125);
  });
  it("never generates an alighting request on an empty bus or waiting passengers at the terminal", () => {
    expect(stopDemand(false, 0, () => 0).will).toBe(false);
    expect(stopDemand(true, 10, () => 0)).toEqual({ waiting: 0, will: false });
  });
  function approach(waiting: number, will: boolean) {
    const g = shift();
    const st = g.stops[g.activeStop];
    if (!st) throw new Error("no stop");
    g.passengers = 10;
    g.earnings = 20;
    st.waiting = waiting;
    g.request = { will, at: 120, rung: false };
    placeOnWire(g.bus, g.net, st.edge, Math.max(2, st.s - 100));
    return { g, st };
  }

  it("lets the bus drive past a stop where nobody waits and nobody asked to get off", () => {
    const { g, st } = approach(0, false);
    for (let t = 0; t < 1; t += DT) stepGame(g, { ...idle, handbrake: true }, DT);
    expect(mayPassStop(g)).toBe(true);
    for (let t = 0; t < 40 && g.activeStop === st.id; t += DT)
      stepGame(g, { ...idle, throttle: g.bus.v < 8 ? 1 : 0 }, DT);
    expect(g.activeStop).toBe(st.id + 1);
    expect(g.served).toBe(1);
    expect(g.earnings).toBeGreaterThanOrEqual(20);
    expect(g.passengers).toBe(10);
  });

  it("rings the bell on the way in and keeps the stop when a passenger asked for it", () => {
    const { g, st } = approach(0, true);
    const heard: string[] = [];
    for (let t = 0; t < 25; t += DT) {
      stepGame(g, { ...idle, throttle: g.bus.v < 8 ? 1 : 0 }, DT);
      heard.push(...g.fx.splice(0));
    }
    expect(heard).toContain("bell");
    expect(g.request.rung).toBe(true);
    expect(mayPassStop(g)).toBe(false);
    expect(g.activeStop).toBe(st.id);
    expect(g.served).toBe(0);
  });

  it("keeps the stop when people are waiting there, even without a request", () => {
    const { g, st } = approach(3, false);
    for (let t = 0; t < 25; t += DT) stepGame(g, { ...idle, throttle: g.bus.v < 8 ? 1 : 0 }, DT);
    expect(g.activeStop).toBe(st.id);
  });
});

describe("cars turning", () => {
  /** Drives one car down a lane that ends at a stoplight crossing, set to make the given move there. */
  function drive(kind: "right" | "left" | "straight") {
    const tnet = buildTrafficNetwork();
    const traffic = createTraffic(tnet, 1);
    const car = traffic.cars[0];
    if (!car) throw new Error("no car");
    for (const lane of tnet.edges) {
      const next = (tnet.nodes[lane.to]?.out ?? [])
        .map((o) => tnet.edges[o])
        .find((o) => o?.kind === kind);
      if (
        lane.kind !== "lane" ||
        lane.len < 90 ||
        !next ||
        traffic.controls[next.junction] !== "signal"
      )
        continue;
      Object.assign(car, {
        edge: lane.id,
        s: lane.len - 80,
        v: 8,
        next: next.id,
        lat: 0,
        signal: 0,
      });
      const early = { signal: 0, lat: 0 };
      const late = { signal: 0, lat: 0 };
      let side = 0;
      for (let t = 0; t < 60 && car.edge === lane.id; t += DT) {
        stepTraffic(traffic, DT, [], t);
        if (car.edge !== lane.id) break;
        const left = lane.len - car.s;
        if (left > 65) Object.assign(early, { signal: car.signal, lat: car.lat });
        if (left < 12) {
          Object.assign(late, { signal: car.signal, lat: car.lat });
          // how far the car really stands to the right of its lane line
          pointAt(lane, car.s, tmp);
          side = (car.x - tmp.x) * -tmp.tz + (car.z - tmp.z) * tmp.tx;
        }
      }
      return { early, late, side };
    }
    throw new Error(`no lane with a ${kind} move at a stoplight`);
  }

  it("move over to the right-hand lane before a right turn, and signal right", () => {
    const { early, late, side } = drive("right");
    expect(early).toEqual({ signal: 0, lat: 0 });
    expect(late.signal).toBe(1);
    expect(late.lat).toBeCloseTo(RIGHT_LANE_SHIFT, 1);
    expect(side).toBeCloseTo(RIGHT_LANE_SHIFT, 1);
  });

  it("stay in their lane and signal left before a left turn, and do not signal when going straight", () => {
    const left = drive("left");
    expect(left.late).toEqual({ signal: -1, lat: 0 });
    expect(drive("straight").late).toEqual({ signal: 0, lat: 0 });
  });
});
