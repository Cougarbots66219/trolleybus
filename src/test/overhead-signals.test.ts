import { describe, expect, it } from "vitest";
import { NAMED_AVENUES, NAMED_STREETS } from "@/game/sim/streets";
import {
  SIGNAL_HEAD_HEIGHT,
  SIGNAL_HEAD_HALF_HEIGHT,
  SIGNAL_ARM_HEIGHT,
  SIGNAL_POLE_HEIGHT,
  signalPolePosition,
} from "@/game/sim/signal-fixtures";
import { WIRE_HEIGHT } from "@/game/sim/bus";
import {
  GREEN,
  RED,
  YELLOW,
  SIGNAL_WINDOWS,
  SIGNAL_CYCLE,
  VEHICLE_HALF,
  createTransitPriority,
  requestTransitPriority,
  stepTransitPriority,
  signalOffset,
  signalState,
  movementState,
  pedestrianState,
  protectedAt,
} from "@/game/sim/signals";

describe("overhead signal fixtures", () => {
  it("holds all vehicle lights red for 15 seconds before each scheduled green", () => {
    const [a, st] = NAMED_AVENUES.flatMap((a) => NAMED_STREETS.map((st) => [a, st] as const)).find(
      ([a, st]) => protectedAt(a.c, st.c),
    )!;
    const offset = signalOffset(a.c, st.c);
    for (const axis of [true, false])
      for (const left of [true, false]) {
        const greenAt = (axis ? 0 : VEHICLE_HALF) + (left ? 0 : SIGNAL_WINDOWS.green[0]);
        for (let before = 15; before > 0; before -= 0.25)
          for (const direction of [true, false])
            for (const turn of [true, false])
              expect(
                movementState(SIGNAL_CYCLE + greenAt - before - offset, a.c, st.c, direction, turn),
              ).toBe(RED);
        expect(movementState(SIGNAL_CYCLE + greenAt - offset, a.c, st.c, axis, left)).toBe(GREEN);
      }
  });

  it("raises through and left-turn housings above the trolley wires and span cables", () => {
    const highestSpanCable = WIRE_HEIGHT + 0.32 + 0.85;
    expect(SIGNAL_HEAD_HEIGHT - SIGNAL_HEAD_HALF_HEIGHT).toBeGreaterThan(highestSpanCable + 0.5);
    expect(SIGNAL_ARM_HEIGHT - 0.07).toBeGreaterThan(SIGNAL_HEAD_HEIGHT + SIGNAL_HEAD_HALF_HEIGHT);
    expect(SIGNAL_POLE_HEIGHT).toBeGreaterThan(SIGNAL_ARM_HEIGHT);
  });

  it("keeps all four poles outside the road with through heads over the correct travel half", () => {
    expect(SIGNAL_HEAD_HEIGHT - 0.95).toBeGreaterThan(5);
    for (const a of NAMED_AVENUES)
      for (const st of NAMED_STREETS) {
        const poles = new Set<string>();
        for (let h = 0; h < 4; h++) {
          const p = signalPolePosition(a, st, h);
          poles.add(`${p.x}:${p.z}`);
          expect(Math.abs(p.x - a.c)).toBeGreaterThan(a.w / 2);
          expect(Math.abs(p.z - st.c)).toBeGreaterThan(st.w / 2);
          const dx = h === 1 ? 1 : h === 3 ? -1 : 0;
          const dz = h === 0 ? 1 : h === 2 ? -1 : 0;
          const right =
            dx === 0
              ? -(p.x - dz * p.throughShift - a.c) * dz
              : (p.z + dx * p.throughShift - st.c) * dx;
          expect(right).toBeCloseTo((dx === 0 ? a.w : st.w) / 4);
        }
        expect(poles.size).toBe(4);
      }
  });

  it("uses the lamp windows at every phase boundary, including after priority shifts and a new trip", () => {
    const [a, st] = NAMED_AVENUES.flatMap((a) => NAMED_STREETS.map((st) => [a, st] as const)).find(
      ([a, st]) => protectedAt(a.c, st.c),
    )!;
    const priority = createTransitPriority();
    const clock = SIGNAL_CYCLE - signalOffset(a.c, st.c) + 10;
    requestTransitPriority(priority, clock, a.c, st.c, false);
    stepTransitPriority(priority, clock + 20);
    const within = (t: number, w: readonly [number, number]) => t >= w[0] && t < w[1];
    for (const p of [priority, createTransitPriority()]) {
      const offset = signalOffset(a.c, st.c, p);
      for (const boundary of [
        0,
        ...Object.values(SIGNAL_WINDOWS).flat(),
        VEHICLE_HALF,
        SIGNAL_CYCLE,
      ]) {
        for (const delta of [-0.001, 0, 0.001]) {
          const t = (((boundary + delta) % SIGNAL_CYCLE) + SIGNAL_CYCLE) % SIGNAL_CYCLE;
          for (const axis of [true, false]) {
            const local = t - (axis ? 0 : VEHICLE_HALF);
            const expected = within(local, SIGNAL_WINDOWS.green)
              ? GREEN
              : within(local, SIGNAL_WINDOWS.yellow)
                ? YELLOW
                : RED;
            expect(signalState(t - offset, offset, axis)).toBe(expected);
            expect(movementState(t - offset, a.c, st.c, axis, true, p)).toBe(
              within(local, SIGNAL_WINDOWS.left) ? GREEN : RED,
            );
          }
          expect(pedestrianState(t - offset, offset)).toBe(
            within(t, SIGNAL_WINDOWS.walk) ? GREEN : RED,
          );
        }
      }
    }
  });
});
