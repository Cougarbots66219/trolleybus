import { describe, expect, it } from "vitest";
import {
  createRail,
  railPoint,
  railHeight,
  railCurve,
  railContactPoint,
  requestRailPriority,
  driveTrain,
  stepRail,
  railElevatedApproaches,
  railKeepOut,
  RAIL_SURFACE,
  RAIL_CONTACT_HEIGHT,
} from "@/game/sim/rail";
import { BOUNDS } from "@/game/sim/world";
import { createTransitPriority } from "@/game/sim/signals";

const idle = { throttle: 0, brake: 0, steer: 0, handbrake: false };
describe("corner rail extensions and San Francisco Central", () => {
  it("adds two elevated Mission Street stops with straight, level boarding", () => {
    const l = createRail().lines[0]!;
    expect(l.stations.filter((st) => railHeight(l, st.s) > 5)).toHaveLength(5);
    for (const name of ["Van Ness Av & Mission St", "Broadway & Mission St"]) {
      const st = l.stations.find((s) => s.name === name)!;
      expect(st).toBeDefined();
      expect(st.terminal).toBe(false);
      expect(st.underground).toBe(false);
      for (let d = -22; d <= 22; d++) {
        expect(railHeight(l, st.s + d)).toBeCloseTo(14.12);
        expect(railCurve(l, st.s + d)).toBe(0);
      }
    }
  });
  it("takes K northwest and J southwest and northeast on the north-up map", () => {
    const r = createRail();
    const points = (line: number) =>
      Array.from({ length: Math.ceil(r.lines[line]!.length / 5) }, (_, i) =>
        railPoint(r.lines[line]!, i * 5),
      );
    const j = points(0),
      k = points(1);
    expect(k.some((p) => p.x < BOUNDS.minX + 350 && p.z < BOUNDS.minZ + 200)).toBe(true);
    expect(j.some((p) => p.x < BOUNDS.minX + 350 && p.z > BOUNDS.maxZ - 250)).toBe(true);
    expect(j.some((p) => p.x > BOUNDS.maxX - 350 && p.z < BOUNDS.minZ + 200)).toBe(true);
    for (const p of [...j, ...k]) {
      expect(p.x).toBeGreaterThan(BOUNDS.minX);
      expect(p.x).toBeLessThan(BOUNDS.maxX);
      expect(p.z).toBeGreaterThan(BOUNDS.minZ);
      expect(p.z).toBeLessThan(BOUNDS.maxZ);
    }
  });
  it("raises southwest J above roads with continuous grades and level terminal boarding", () => {
    const l = createRail().lines[0]!;
    const terminal = l.stations.find((st) => st.terminal && railHeight(l, st.s) > 5)!;
    expect(terminal).toBeDefined();
    expect(railPoint(l, terminal.s).x).toBeLessThan(-4400);
    expect(railPoint(l, terminal.s).z).toBeGreaterThan(1300);
    for (let d = -22; d <= 22; d++) {
      expect(railHeight(l, terminal.s + d)).toBeCloseTo(14.12);
      expect(railCurve(l, terminal.s + d)).toBe(0);
    }
    let raised = 0;
    for (let s = 0; s < l.length; s++) {
      const a = railHeight(l, s),
        b = railHeight(l, s + 1);
      if (a > RAIL_SURFACE) {
        raised++;
        expect(Math.abs(a - b)).toBeLessThan(0.05);
        expect(railContactPoint(l, s).y - a).toBeCloseTo(RAIL_CONTACT_HEIGHT);
      }
    }
    expect(raised).toBeGreaterThan(2000);
    expect(railHeight(l, 0)).toBeCloseTo(railHeight(l, l.length));
  });
  it("keeps San Francisco Central underground for both lines in both directions with separated levels", () => {
    const r = createRail();
    const centerX = (BOUNDS.minX + BOUNDS.maxX) / 2;
    const centerZ = (BOUNDS.minZ + BOUNDS.maxZ) / 2;
    for (const l of r.lines) {
      const stops = l.stations.filter((st) => st.name === "San Francisco Central");
      expect(stops).toHaveLength(2);
      for (const st of stops) {
        const p = railPoint(l, st.s);
        expect(st.underground).toBe(true);
        expect(st.terminal).toBe(false);
        expect(Math.hypot(p.x - centerX, p.z - centerZ)).toBeLessThan(400);
        for (let d = -22; d <= 22; d++) {
          expect(railHeight(l, st.s + d)).toBe(p.y);
          expect(railCurve(l, st.s + d)).toBe(0);
          expect(railHeight(l, st.s + d) + 5.95).toBeLessThan(0);
        }
      }
    }
    const upper = railPoint(
      r.lines[0]!,
      r.lines[0]!.stations.find((s) => s.name === "San Francisco Central")!.s,
    );
    const lower = railPoint(
      r.lines[1]!,
      r.lines[1]!.stations.find((s) => s.name === "San Francisco Central")!.s,
    );
    expect(Math.hypot(upper.x - lower.x, upper.z - lower.z)).toBeLessThan(4);
    expect(upper.y - lower.y).toBeGreaterThan(6.6);
  });
  it("reserves low elevated approaches while leaving the high viaduct free for roads underneath", () => {
    const l = createRail().lines[0]!,
      approaches = railElevatedApproaches();
    expect(approaches).toHaveLength(2);
    const inside = (
      p: { x: number; z: number },
      b: { minX: number; maxX: number; minZ: number; maxZ: number },
    ) => p.x > b.minX && p.x < b.maxX && p.z > b.minZ && p.z < b.maxZ;
    for (const e of l.elevated) {
      for (const s of [e.a + 10, e.b - 10]) {
        const p = railPoint(l, s);
        expect(approaches.some((b) => inside(p, b))).toBe(true);
        expect(railKeepOut().some((b) => inside(p, b))).toBe(true);
      }
      const high = railPoint(l, (e.a + e.b) / 2);
      expect(high.y).toBeGreaterThan(8);
      expect(approaches.some((b) => inside(high, b))).toBe(false);
    }
  });
  it("does not make elevated trams stop for street traffic below or ask for its signals", () => {
    const r = createRail();
    driveTrain(r, 0);
    const t = r.trains[r.player!]!,
      l = r.lines[0]!;
    const st = l.stations.find((s) => s.terminal && railHeight(l, s.s) > 5)!;
    t.s = st.s - 90;
    t.next = l.stations.indexOf(st);
    const p = railPoint(l, t.s),
      start = t.s;
    stepRail(r, { ...idle, throttle: 1 }, 1, 0, undefined, [
      { x: p.x + Math.sin(p.heading) * 22, z: p.z + Math.cos(p.heading) * 22, r: 2 },
    ]);
    expect(t.s).toBeGreaterThan(start);
    const priority = createTransitPriority();
    // Limit the request to the elevated player, leaving no surface automatic train in the check.
    const only = { ...r, trains: [t], player: 0 };
    requestRailPriority(only, priority, 0);
    expect(priority.entries.size).toBe(0);
  });
});
