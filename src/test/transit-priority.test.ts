import { describe, expect, it } from "vitest";
import { createGame, startShift, stepGame } from "@/game/sim/game";
import { placeOnWire } from "@/game/sim/bus";
import {
  CLEAR_TIME,
  GREEN,
  GREEN_TIME,
  LEFT_TIME,
  RED,
  SIGNAL_CYCLE,
  VEHICLE_HALF,
  WALK_TIME,
  YELLOW,
  createTransitPriority,
  requestTransitPriority,
  stepTransitPriority,
  signalOffset,
  signalState,
  movementState,
  pedestrianState,
  lightAhead,
  protectedAt,
} from "@/game/sim/signals";
import { GRID_AVENUES, GRID_STREETS } from "@/game/sim/routes";
import { createRail, requestRailPriority, railPoint } from "@/game/sim/rail";
import { AVENUES, STREETS } from "@/game/sim/world";

const [testAv, testSt] = GRID_AVENUES.flatMap((a) => GRID_STREETS.map((s) => [a, s] as const)).find(
  ([a, s]) => protectedAt(a.c, s.c),
)!;
const x = testAv.c;
const z = testSt.c;
const base = signalOffset(x, z);
describe("transit signal priority", () => {
  it("requests safe priority for player and automatic surface trams on both axes", () => {
    for (const line of [0, 1])
      for (const player of [true, false]) {
        const r = createRail();
        const l = r.lines[line]!;
        // Both directions and, on line K, both roads: try every surface stop's approach.
        let checked = 0;
        for (const stop of l.stations) {
          if (stop.underground || railPoint(l, stop.s).y > 0.42) continue;
          const t = r.trains.find((train) => train.line === line)!;
          t.s = stop.s;
          t.doors = false;
          r.trains = [t];
          r.player = player ? 0 : null;
          const here = railPoint(l, t.s);
          const ahead = lightAhead(
            here.x,
            here.z,
            Math.sin(here.heading),
            Math.cos(here.heading),
            0,
          );
          if (!ahead?.crossing || ahead.dist >= 100) continue;
          const avenue = Math.abs(Math.cos(here.heading)) > 0.5;
          const { x: cx, z: cz } = ahead.crossing;
          const clock =
            SIGNAL_CYCLE +
            (avenue ? VEHICLE_HALF : 0) +
            LEFT_TIME +
            CLEAR_TIME +
            7 -
            signalOffset(cx, cz);
          const p = createTransitPriority();
          requestRailPriority(r, p, clock);
          expect(p.entries.size).toBe(1);
          for (let elapsed = 3; elapsed < 3 + CLEAR_TIME; elapsed += 0.5) {
            stepTransitPriority(p, clock + elapsed);
            expect(movementState(clock + elapsed, cx, cz, true, false, p)).toBe(RED);
            expect(movementState(clock + elapsed, cx, cz, false, false, p)).toBe(RED);
          }
          stepTransitPriority(p, clock + 3 + CLEAR_TIME);
          expect(movementState(clock + 3 + CLEAR_TIME, cx, cz, avenue, false, p)).toBe(GREEN);
          checked++;
        }
        expect(checked).toBeGreaterThan(3);
      }
  });
  it("still serves the cross street and the walk when a vehicle keeps requesting priority", () => {
    const p = createTransitPriority();
    let cross = 0,
      walk = 0,
      own = 0;
    for (let clock = 0; clock < 3 * SIGNAL_CYCLE; clock += 0.05) {
      stepTransitPriority(p, clock);
      requestTransitPriority(p, clock, x, z, true);
      if (movementState(clock, x, z, false, false, p) === GREEN) cross += 0.05;
      if (movementState(clock, x, z, true, false, p) === GREEN) own += 0.05;
      if (pedestrianState(clock, signalOffset(x, z, p)) === GREEN) walk += 0.05;
    }
    expect(cross).toBeGreaterThan(2 * 10);
    expect(walk).toBeGreaterThan(2 * 20);
    expect(own).toBeGreaterThan(cross);
  });
  it("does not request street priority for underground, door-service or completed trams", () => {
    for (const state of ["underground", "doors", "complete"]) {
      const r = createRail(),
        t = r.trains[0]!,
        l = r.lines[0]!;
      r.trains = [t];
      t.s = l.stations.find((s) => s.underground === (state === "underground"))!.s - 60;
      if (state === "doors") t.doors = true;
      if (state === "complete") t.complete = true;
      if (state === "underground") expect(railPoint(l, t.s).y).toBeLessThan(-0.2);
      const p = createTransitPriority();
      requestRailPriority(r, p, 1);
      expect(p.entries.size).toBe(0);
    }
  });
  it("never grants conflicting vehicle greens or a vehicle green during WALK", () => {
    for (let phase = 0; phase < SIGNAL_CYCLE; phase += 1) {
      for (const axis of [true, false])
        for (const left of [true, false]) {
          const p = createTransitPriority();
          const clock = SIGNAL_CYCLE + phase - base;
          requestTransitPriority(p, clock, x, z, axis, left);
          for (let t = 0; t < 35; t += 0.5) {
            stepTransitPriority(p, clock + t);
            const states = [
              movementState(clock + t, x, z, true, false, p),
              movementState(clock + t, x, z, false, false, p),
              movementState(clock + t, x, z, true, true, p),
              movementState(clock + t, x, z, false, true, p),
            ];
            expect(states.filter((s) => s === GREEN).length).toBeLessThanOrEqual(1);
            if (pedestrianState(clock + t, signalOffset(x, z, p)) === GREEN)
              expect(states).not.toContain(GREEN);
          }
        }
    }
  });
  it("gives a waiting bus early green after the full yellow and all-red clearance", () => {
    const p = createTransitPriority();
    const clock = SIGNAL_CYCLE + LEFT_TIME + CLEAR_TIME + 7 - base;
    requestTransitPriority(p, clock, x, z, false);
    expect(movementState(clock, x, z, true, false, p)).toBe(YELLOW);
    expect(movementState(clock, x, z, false, false, p)).toBe(RED);
    stepTransitPriority(p, clock + 3.1);
    expect(movementState(clock + 3.1, x, z, true, false, p)).toBe(RED);
    expect(movementState(clock + 3.1, x, z, false, false, p)).toBe(RED);
    stepTransitPriority(p, clock + 3 + CLEAR_TIME);
    expect(movementState(clock + 3 + CLEAR_TIME, x, z, false, false, p)).toBe(GREEN);
    expect(movementState(clock + 3 + CLEAR_TIME, x, z, true, false, p)).toBe(RED);
    expect(signalState(clock + 3 + CLEAR_TIME, base, false)).toBe(RED);
  });
  it("uses only a short all-red clearance before an opposing priority green", () => {
    for (const axis of [true, false])
      for (const left of [true, false]) {
        const p = createTransitPriority();
        const opposingHalf = axis ? VEHICLE_HALF : 0;
        const clock = SIGNAL_CYCLE + opposingHalf + LEFT_TIME + CLEAR_TIME + 7 - base;
        requestTransitPriority(p, clock, x, z, axis, left);
        // The requested light was already red; only the safety changeover remains.
        for (let elapsed = 3; elapsed < 3 + CLEAR_TIME; elapsed += 0.25) {
          stepTransitPriority(p, clock + elapsed);
          for (const direction of [true, false])
            for (const turn of [true, false])
              expect(movementState(clock + elapsed, x, z, direction, turn, p)).toBe(RED);
        }
        stepTransitPriority(p, clock + 3 + CLEAR_TIME);
        expect(movementState(clock + 3 + CLEAR_TIME, x, z, axis, left, p)).toBe(GREEN);
      }
  });
  it("does not give the same light priority green until it has spent 15 seconds red", () => {
    for (const axis of [true, false]) {
      const p = createTransitPriority();
      const yellowStart = (axis ? 0 : VEHICLE_HALF) + LEFT_TIME + CLEAR_TIME + GREEN_TIME;
      const clock = SIGNAL_CYCLE + yellowStart - base;
      requestTransitPriority(p, clock, x, z, axis);
      for (let elapsed = 3; elapsed < 18; elapsed += 0.25) {
        stepTransitPriority(p, clock + elapsed);
        expect(movementState(clock + elapsed, x, z, axis, false, p)).toBe(RED);
        expect(movementState(clock + elapsed, x, z, !axis, false, p)).toBe(RED);
      }
      stepTransitPriority(p, clock + 18);
      expect(movementState(clock + 18, x, z, axis, false, p)).toBe(GREEN);
    }
  });
  it("never cuts short an active WALK phase to serve a bus", () => {
    const p = createTransitPriority();
    const clock = SIGNAL_CYCLE + 2 * VEHICLE_HALF + 1 - base;
    requestTransitPriority(p, clock, x, z, true);
    for (let t = 0; t < WALK_TIME - 1; t += 0.25) {
      stepTransitPriority(p, clock + t);
      expect(pedestrianState(clock + t, signalOffset(x, z, p))).toBe(GREEN);
      expect(movementState(clock + t, x, z, true, false, p)).toBe(RED);
    }
    stepTransitPriority(p, clock + WALK_TIME - 1 + CLEAR_TIME);
    expect(movementState(clock + WALK_TIME - 1 + CLEAR_TIME, x, z, true, false, p)).toBe(GREEN);
  });
  it("extends an approaching bus's green by no more than eight seconds", () => {
    const p = createTransitPriority();
    const clock = SIGNAL_CYCLE + LEFT_TIME + CLEAR_TIME + GREEN_TIME - 2 - base;
    for (let t = 0; t < 8; t += 0.025) {
      stepTransitPriority(p, clock + t);
      requestTransitPriority(p, clock + t, x, z, true);
      expect(movementState(clock + t, x, z, true, false, p)).toBe(GREEN);
      expect(movementState(clock + t, x, z, false, false, p)).toBe(RED);
    }
    const entry = [...p.entries.values()][0];
    expect(entry?.extension).toBeLessThanOrEqual(8);
    expect(movementState(clock + 11, x, z, true, false, p)).not.toBe(GREEN);
  });
  it("requests priority for the player bus and for the wired route fleet", () => {
    for (const fleet of [false, true]) {
      const g = createGame();
      startShift(g);
      const bus = g.traffic.cars.find((c) => c.kind === "bus");
      if (!bus) throw new Error("Missing trolleybus");
      const net = fleet ? g.traffic.net : g.net;
      const path = fleet ? bus.routePath : g.lines[g.line]!.path;
      const index = path.findIndex((id, i) => {
        const e = net.edges[id],
          next = net.edges[path[i + 1] ?? -1];
        const j = net.junctions[next?.junction ?? -1];
        return (
          e?.kind === "lane" &&
          e.len > 100 &&
          j &&
          g.traffic.controls[next?.junction ?? -1] === "signal"
        );
      });
      const edge = net.edges[path[index] ?? -1];
      if (!edge) throw new Error("Missing signal approach");
      if (fleet) {
        g.traffic.cars = [bus];
        bus.routeIndex = index;
        bus.edge = edge.id;
        bus.s = edge.len - 30;
        bus.next = -1;
      } else {
        g.traffic.cars = [];
        placeOnWire(g.bus, g.net, edge.id, edge.len - 30);
      }
      stepGame(g, { throttle: 0, brake: 0, steer: 0, handbrake: true }, 1 / 60);
      expect(g.priority.entries.size).toBeGreaterThan(0);
    }
  });
});
