import { createRail, railPoint } from "@/game/sim/rail";
import { onRailRoute } from "@/game/sim/rail-plan";
import { describe, expect, it } from "vitest";
import {
  CLEAR_TIME,
  GREEN,
  LEFT_TIME,
  SIGNAL_CYCLE,
  VEHICLE_HALF,
  WALK_TIME,
  movementState,
  pedestrianMayStart,
  pedestrianState,
  protectedAt,
  signalOffset,
} from "@/game/sim/signals";
import { AVENUES, STREETS } from "@/game/sim/world";
import { roadMarkings } from "@/game/sim/roadmarkings";

const [av, st] = AVENUES.flatMap((a) => STREETS.map((st) => [a, st] as const)).find(([a, st]) =>
  protectedAt(a.c, st.c),
)!;
describe("protected turns and citywide crossings", () => {
  it("points road arrows along traffic on the right-hand side in all four directions", () => {
    const marks = roadMarkings().filter((m) => m.arrowHeading !== undefined);
    expect(new Set(marks.map((m) => m.arrowHeading))).toEqual(new Set([0, 1, 2, 3]));
    for (const m of marks) {
      const heading = m.arrowHeading ?? 0;
      const road = (heading % 2 === 0 ? AVENUES : STREETS).find(
        (r) => Math.abs(r.c - (heading % 2 === 0 ? m.x : m.z)) < r.w / 2,
      );
      if (!road) throw new Error("Arrow outside its road");
      const off = (heading % 2 === 0 ? m.x : m.z) - road.c;
      expect(Math.sign(off)).toBe(heading === 0 || heading === 3 ? -1 : 1);
    }
  });
  it("provides protected left turns at selected trunk crossings, not everywhere", () => {
    expect(protectedAt(av.c, st.c)).toBe(true);
    const narrow = AVENUES.find((a) => a.w < 24)!;
    expect(protectedAt(narrow.c, st.c)).toBe(false);
    const offset = signalOffset(av.c, st.c);
    expect(movementState(1 - offset, av.c, st.c, true, true)).toBe(GREEN);
    expect(movementState(LEFT_TIME + CLEAR_TIME + 1 - offset, av.c, st.c, true, true)).not.toBe(
      GREEN,
    );
  });
  it("has no protected left turns at any crossing on the tram routes, but keeps them elsewhere", () => {
    const wideA = AVENUES.filter((a) => a.w >= 24),
      wideS = STREETS.filter((s) => s.w >= 24);
    let onRoute = 0,
      elsewhere = 0;
    for (const l of createRail().lines)
      for (let s = 0; s < l.length; s += 2) {
        const p = railPoint(l, s);
        const a = wideA.find((r) => Math.abs(r.c - p.x) < r.w / 2),
          c = wideS.find((r) => Math.abs(r.c - p.z) < r.w / 2);
        if (!a || !c) continue;
        onRoute++;
        expect(protectedAt(a.c, c.c)).toBe(false);
        expect(onRailRoute(a.c, c.c)).toBe(true);
      }
    for (const a of wideA) for (const c of wideS) if (protectedAt(a.c, c.c)) elsewhere++;
    expect(onRoute).toBeGreaterThan(100);
    expect(elsewhere).toBeGreaterThan(40);
  });
  it("keeps straight traffic and pedestrians red during a protected left turn", () => {
    const off = signalOffset(av.c, st.c);
    for (let t = 0; t < SIGNAL_CYCLE; t += 0.25) {
      for (const axis of [true, false]) {
        if (movementState(t - off, av.c, st.c, axis, true) !== GREEN) continue;
        expect(movementState(t - off, av.c, st.c, true)).not.toBe(GREEN);
        expect(movementState(t - off, av.c, st.c, false)).not.toBe(GREEN);
        expect(pedestrianState(t - off, off)).not.toBe(GREEN);
      }
    }
  });
  it("gives pedestrians an exclusive walk phase with no vehicle green", () => {
    const off = signalOffset(av.c, st.c);
    for (let t = 0; t < SIGNAL_CYCLE; t += 0.25) {
      if (pedestrianState(t - off, off) !== GREEN) continue;
      for (const axis of [true, false])
        for (const left of [true, false])
          expect(movementState(t - off, av.c, st.c, axis, left)).not.toBe(GREEN);
    }
    expect(pedestrianState(2 * VEHICLE_HALF - off + 1, off)).toBe(GREEN);
    expect(pedestrianMayStart(2 * VEHICLE_HALF - off, off, 20)).toBe(true);
    expect(pedestrianMayStart(2 * VEHICLE_HALF + WALK_TIME - off - 2, off, 20)).toBe(false);
  });
  it("marks crosswalks on both sides of narrow as well as wide roads", () => {
    const narrow = AVENUES.find((a) => a.w < 16)!;
    const street = STREETS.find((s) => s.w < 16)!;
    const marks = roadMarkings();
    for (const side of [-1, 1])
      expect(
        marks.some(
          (m) =>
            Math.abs(m.z - (street.c + side * (street.w / 2 + 1.75))) < 0.01 &&
            Math.abs(m.x - narrow.c) < narrow.w / 2 &&
            m.d === 2.5,
        ),
      ).toBe(true);
  });
});
