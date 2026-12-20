import { describe, expect, it } from "vitest";
import { createGame, startShift, stepGame } from "@/game/sim/game";
import { placeOnWire } from "@/game/sim/bus";
import {
  CLEAR_TIME, GREEN, GREEN_TIME, LEFT_TIME, RED, SIGNAL_CYCLE, VEHICLE_HALF, WALK_TIME, YELLOW,
  createTransitPriority, requestTransitPriority, stepTransitPriority,
  signalOffset, signalState, movementState, pedestrianState,
} from "@/game/sim/signals";
import { GRID_AVENUES, GRID_STREETS } from "@/game/sim/routes";

const x = GRID_AVENUES.find((a) => a.w >= 24)!.c;
const z = GRID_STREETS.find((s) => s.w >= 24)!.c;
const base = signalOffset(x, z);
describe("transit signal priority", () => {
  it("never grants conflicting vehicle greens or a vehicle green during WALK", () => {
    for (let phase = 0; phase < SIGNAL_CYCLE; phase += 1) {
      for (const axis of [true, false]) for (const left of [true, false]) {
        const p = createTransitPriority();
        const clock = SIGNAL_CYCLE + phase - base;
        requestTransitPriority(p, clock, x, z, axis, left);
        for (let t = 0; t < 35; t += 0.5) {
          stepTransitPriority(p, clock + t);
          const states = [movementState(clock + t, x, z, true, false, p),
            movementState(clock + t, x, z, false, false, p),
            movementState(clock + t, x, z, true, true, p),
            movementState(clock + t, x, z, false, true, p)];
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
  it("keeps a full 15-second red clearance before a priority green in either direction", () => {
    for (const axis of [true, false]) for (const left of [true, false]) {
      const p = createTransitPriority();
      const opposingHalf = axis ? VEHICLE_HALF : 0;
      const clock = SIGNAL_CYCLE + opposingHalf + LEFT_TIME + CLEAR_TIME + 7 - base;
      requestTransitPriority(p, clock, x, z, axis, left);
      // Priority first completes three seconds of yellow, then fifteen seconds of all-red.
      for (let elapsed = 3; elapsed < 18; elapsed += 0.25) {
        stepTransitPriority(p, clock + elapsed);
        for (const direction of [true, false]) for (const turn of [true, false])
          expect(movementState(clock + elapsed, x, z, direction, turn, p)).toBe(RED);
      }
      stepTransitPriority(p, clock + 18);
      expect(movementState(clock + 18, x, z, axis, left, p)).toBe(GREEN);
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
        const e = net.edges[id], next = net.edges[path[i + 1] ?? -1];
        const j = net.junctions[next?.junction ?? -1];
        return e?.kind === "lane" && e.len > 100 && j && g.traffic.controls[next?.junction ?? -1] === "signal";
      });
      const edge = net.edges[path[index] ?? -1];
      if (!edge) throw new Error("Missing signal approach");
      if (fleet) {
        g.traffic.cars = [bus]; bus.routeIndex = index; bus.edge = edge.id; bus.s = edge.len - 30; bus.next = -1;
      } else {
        g.traffic.cars = [];
        placeOnWire(g.bus, g.net, edge.id, edge.len - 30);
      }
      stepGame(g, { throttle: 0, brake: 0, steer: 0, handbrake: true }, 1 / 60);
      expect(g.priority.entries.size).toBeGreaterThan(0);
    }
  });
});