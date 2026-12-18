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
import { GRID_AVENUES, GRID_STREETS, wiredAt } from "@/game/sim/routes";
import { controlAt, crossingControl, lightAhead, mustStop } from "@/game/sim/signals";
import { RIGHT_LANE_SHIFT, createTraffic, stepTraffic } from "@/game/sim/traffic";
import { trainingCue } from "@/game/sim/training";

const DT = 1 / 60;
const idle: BusInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const tmp: Sample = { x: 0, z: 0, tx: 0, tz: 1 };

function shift(line = 0): Game {
  const g = createGame(line);
  g.traffic.cars = [];
  startShift(g);
  return g;
}

describe("stoplights and two-way stops", () => {
  it("keeps stoplights where bus routes meet or turn and gives the side road stop signs elsewhere", () => {
    let signals = 0;
    let stops = 0;
    GRID_AVENUES.forEach((_a, i) =>
      GRID_STREETS.forEach((_s, j) => {
        const wired = wiredAt(i, j);
        const control = crossingControl(i, j);
        if (wired.avenue && wired.street) expect(control).toBe("signal");
        if (control === "signal") signals++;
        else {
          stops++;
          // the road the bus route runs along never has the stop signs
          if (wired.avenue) expect(control).toBe("streetStops");
          if (wired.street) expect(control).toBe("avenueStops");
        }
      }),
    );
    expect(signals).toBeGreaterThan(0);
    expect(stops).toBeGreaterThan(signals);
  });

  it("never puts a stop sign in front of a bus on its route", () => {
    const g = createGame(0);
    for (const line of g.lines) {
      for (const id of line.path) {
        const e = g.net.edges[id];
        if (!e || e.kind !== "lane") continue;
        pointAt(e, e.len / 2, tmp);
        expect(lightAhead(tmp.x, tmp.z, tmp.tx, tmp.tz, 0)?.control).not.toBe("stop");
      }
    }
  });

  function stopSignLane(net: Network) {
    for (const e of net.edges) {
      const j = net.junctions[net.edges[net.nodes[e.to]?.out[0] ?? -1]?.junction ?? -1];
      if (
        e.kind === "lane" &&
        e.len > 60 &&
        j &&
        mustStop(controlAt(j.x, j.z), e.heading % 2 === 0)
      )
        return { lane: e, junction: j };
    }
    throw new Error("no lane leads to a stop sign");
  }

  it("makes cars halt at a stop sign, wait for the bus on the through road, then go", () => {
    const tnet = buildTrafficNetwork();
    const traffic = createTraffic(tnet, 1);
    const car = traffic.cars[0];
    const { lane, junction } = stopSignLane(tnet);
    if (!car) throw new Error("no car");
    car.edge = lane.id;
    car.s = lane.len - 30;
    car.v = 8;
    car.next = -1;
    // a bus is passing through the crossing: the car stays at the line
    for (let t = 0; t < 12; t += DT) stepTraffic(traffic, DT, [junction], t);
    expect(car.edge).toBe(lane.id);
    expect(car.v).toBeLessThan(0.1);
    expect(car.waited).toBe(true);
    for (let t = 0; t < 8; t += DT) stepTraffic(traffic, DT, [], 12 + t);
    expect(car.edge).not.toBe(lane.id);
  });

  it("only warns a driver who runs a stop sign, and not one who stops first", () => {
    const { lane } = stopSignLane(buildTrafficNetwork());
    const approach = (halt: boolean) => {
      const g = shift();
      lowerPoles(g.bus);
      for (let t = 0; t < 4; t += DT) stepGame(g, { ...idle, handbrake: true }, DT);
      g.earnings = 50;
      pointAt(lane, lane.len - 45, tmp);
      Object.assign(g.bus, { x: tmp.x, z: tmp.z, heading: Math.atan2(tmp.tx, tmp.tz), v: 0 });
      for (let t = 0; t < 3; t += DT) stepGame(g, { ...idle, throttle: 1 }, DT);
      expect(g.light?.control).toBe("stop");
      if (halt) {
        for (let t = 0; t < 20 && (g.light?.dist ?? 99) > 8; t += DT)
          stepGame(g, { ...idle, throttle: g.bus.v < 3 ? 1 : 0 }, DT);
        for (let t = 0; t < 6; t += DT) stepGame(g, { ...idle, brake: 1 }, DT);
        expect(g.stoppedAtSign).toBe(true);
      }
      for (let t = 0; t < 25 && !g.inCrossing; t += DT) stepGame(g, { ...idle, throttle: 1 }, DT);
      expect(g.inCrossing).toBe(true);
      expect(g.earnings).toBe(50);
      return g.stopSignsRun;
    };
    expect(approach(false)).toBe(1);
    expect(approach(true)).toBe(0);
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
    const k = line.path.findIndex((id) => ["left", "right"].includes(g.net.edges[id]?.kind ?? ""));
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
