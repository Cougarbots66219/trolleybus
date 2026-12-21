import { describe, it, expect } from "vitest";
import {
  createRail,
  driveTrain,
  railHeight,
  railPoint,
  railContactPoint,
  railWireSupports,
  RAIL_MAST_CLEARANCE,
  railStationLayout,
  railTunnelEnclosed,
  RAIL_BOARDING_HEIGHT,
  RAIL_CONTACT_HEIGHT,
  railBodyPose,
  TRAIN_LENGTH,
  TRAM_SECTIONS,
  stepRail,
  trainDoors,
  selectTrainGear,
} from "@/game/sim/rail";
import { AVENUES, STREETS } from "@/game/sim/world";
const idle = { throttle: 0, brake: 0, steer: 0, handbrake: false };
describe("mixed rail service", () => {
  it("keeps tunnel roofs below the street at both entrances", () => {
    for (const line of createRail().lines) {
      expect(railTunnelEnclosed(line, line.length * 0.3)).toBe(false);
      expect(railTunnelEnclosed(line, line.length * 0.7)).toBe(false);
      expect(railTunnelEnclosed(line, line.length * 0.5)).toBe(true);
      for (let s = line.length * 0.3; s < line.length * 0.7; s += 5)
        if (railTunnelEnclosed(line, s)) expect(railHeight(line, s) + 5.95).toBeLessThan(-0.05);
    }
  });
  it("puts the shared platform at the right-side door threshold in both directions", () => {
    expect(RAIL_BOARDING_HEIGHT).toBeCloseTo(0.15 + 1.74 - 2.32 / 2);
    for (const line of createRail().lines)
      for (const dir of [1, -1] as const) {
        const track = railPoint(line, line.length / 2, dir);
        const platform = railStationLayout(line, line.length / 2);
        const right =
          (platform.x - track.x) * Math.cos(track.heading) -
          (platform.z - track.z) * Math.sin(track.heading);
        expect(right).toBeGreaterThan(0);
        expect(right - 0.4 - 1.385).toBeCloseTo(0.065);
      }
  });
  it("keeps protected street platforms clear of intersecting traffic streets", () => {
    for (const line of createRail().lines)
      for (const station of line.stations) {
        if (railHeight(line, station.s) < -0.2) continue;
        for (const crossing of line.avenue ? STREETS : AVENUES)
          expect(Math.abs(line.start + station.s - crossing.c) - 13).toBeGreaterThan(
            crossing.w / 2,
          );
      }
  });
  it("keeps street stop signs outside traffic lanes and crossing streets, without raised platforms", () => {
    for (const line of createRail().lines) {
      const road = (line.avenue ? AVENUES : STREETS).find((r) => r.c === line.c)!;
      for (const station of line.stations) {
        const p = railStationLayout(line, station.s);
        if (railHeight(line, station.s) < -0.2) continue;
        expect(p.underground).toBe(false);
        expect(Math.abs((line.avenue ? p.x : p.z) - line.c) - 0.06).toBeGreaterThan(road.w / 2);
        for (const crossing of line.avenue ? STREETS : AVENUES)
          expect(Math.abs((line.avenue ? p.z : p.x) - crossing.c) - 2).toBeGreaterThan(
            crossing.w / 2,
          );
      }
    }
  });
  it("preserves underground station platforms between the tracks", () => {
    for (const line of createRail().lines) {
      const p = railStationLayout(line, line.length / 2);
      expect(p.underground).toBe(true);
      expect(line.avenue ? p.x : p.z).toBe(line.c);
      expect(p.y).toBe(railHeight(line, line.length / 2));
    }
  });
  it("keeps median wire masts out of every crossing street", () => {
    for (const l of createRail().lines) {
      const supports = railWireSupports(l);
      const surface = supports.filter((p) => !p.underground);
      expect(surface.length).toBeGreaterThan(20);
      for (const p of surface)
        for (const crossing of l.avenue ? STREETS : AVENUES)
          expect(Math.abs(l.start + p.s - crossing.c)).toBeGreaterThanOrEqual(
            crossing.w / 2 + RAIL_MAST_CLEARANCE - 1e-6,
          );
      // Wires still get a support at least every 60 m across the widest crossing.
      for (let i = 1; i < supports.length; i++)
        expect(supports[i]!.s - supports[i - 1]!.s).toBeLessThanOrEqual(60);
    }
  });
  it("keeps overhead contact wires over both track lanes on the street, ramps and underground", () => {
    for (const line of createRail().lines)
      for (const dir of [1, -1] as const)
        for (const s of [30, line.length * 0.3 + 95, line.length * 0.5, line.length - 30]) {
          const track = railPoint(line, s, dir),
            wire = railContactPoint(line, s, dir);
          expect(wire.x).toBe(track.x);
          expect(wire.z).toBe(track.z);
          expect(wire.y - track.y).toBeCloseTo(4.66);
          expect(RAIL_CONTACT_HEIGHT).toBeCloseTo(0.15 + 4.48 + 0.03);
          expect(wire.y - track.y).toBeLessThan(5.35);
        }
  });
  it("keeps five articulated bodies on the same track in both directions", () => {
    for (const line of createRail().lines)
      for (const dir of [1, -1] as const) {
        const s = line.length / 2,
          spacing = TRAIN_LENGTH / TRAM_SECTIONS;
        const bodies = Array.from({ length: TRAM_SECTIONS }, (_, i) =>
          railBodyPose(line, s, dir, (2 - i) * spacing, spacing),
        );
        expect(bodies).toHaveLength(5);
        for (let i = 0; i < bodies.length; i++) {
          const body = bodies[i]!;
          const expected = railPoint(line, s + dir * (2 - i) * spacing, dir);
          expect(body.x).toBeCloseTo(expected.x);
          expect(body.z).toBeCloseTo(expected.z);
          expect(body.pitch).toBeCloseTo(0);
          if (i)
            expect(Math.hypot(body.x - bodies[i - 1]!.x, body.z - bodies[i - 1]!.z)).toBeCloseTo(
              spacing,
            );
        }
      }
  });
  it("articulates independently when a tram straddles a tunnel ramp", () => {
    for (const line of createRail().lines)
      for (const dir of [1, -1] as const) {
        const s = line.length * 0.3,
          spacing = TRAIN_LENGTH / TRAM_SECTIONS;
        const front = railBodyPose(line, s, dir, 2 * spacing, spacing);
        const rear = railBodyPose(line, s, dir, -2 * spacing, spacing);
        expect(Math.abs(front.pitch - rear.pitch)).toBeGreaterThan(0.04);
        expect(Number.isFinite(front.pitch)).toBe(true);
        expect(Number.isFinite(rear.pitch)).toBe(true);
        const joint = railBodyPose(line, s, dir, 1.5 * spacing, 0.4);
        expect(joint.y).toBeCloseTo(railHeight(line, s + dir * 1.5 * spacing));
      }
  });
  it("reverses on the same track with a manual selector and never reverses from braking", () => {
    const r = createRail();
    driveTrain(r, 0);
    const t = r.trains[0]!,
      l = r.lines[0]!;
    t.s = l.length / 2;
    t.next = l.stations.findIndex((station) => station.s > t.s + 20);
    const start = t.s,
      position = railPoint(l, t.s, t.dir);
    expect(selectTrainGear(r, -1)).toBe(true);
    for (let n = 0; n < 120; n++) stepRail(r, { ...idle, throttle: 1 }, 1 / 60, n / 60);
    expect(t.s).toBeLessThan(start);
    expect(t.v).toBeLessThan(0);
    expect(railPoint(l, t.s, t.dir).z).toBe(position.z);
    expect(selectTrainGear(r, 1)).toBe(false);
    expect(trainDoors(r)).toBe(false);
    for (let n = 0; n < 240; n++) stepRail(r, { ...idle, brake: 1 }, 1 / 60, n / 60);
    expect(t.v).toBe(0);
    const stopped = t.s;
    stepRail(r, { ...idle, brake: 1 }, 1, 0);
    expect(t.s).toBe(stopped);
    expect(selectTrainGear(r, 0)).toBe(true);
    stepRail(r, { ...idle, throttle: 1 }, 1, 0);
    expect(t.v).toBe(0);
    expect(selectTrainGear(r, 1)).toBe(true);
    stepRail(r, { ...idle, throttle: 1 }, 1, 0);
    expect(t.s).toBeGreaterThan(stopped);
  });
  it("brakes for hazards behind the tram when reversing", () => {
    const r = createRail();
    driveTrain(r, 0);
    const t = r.trains[0]!,
      l = r.lines[0]!;
    t.s = 80;
    selectTrainGear(r, -1);
    const p = railPoint(l, t.s, t.dir),
      start = t.s;
    stepRail(r, { ...idle, throttle: 1 }, 1, 0, undefined, [{ x: p.x - 12, z: p.z, r: 2 }]);
    expect(t.s).toBe(start);
    stepRail(r, { ...idle, throttle: 1 }, 1, 0);
    expect(t.s).toBeLessThan(start);
  });
  it("has two lines each with surface, ramps and underground sections", () => {
    const r = createRail();
    expect(r.lines).toHaveLength(2);
    for (const l of r.lines) {
      expect(railHeight(l, 20)).toBe(0.12);
      expect(railHeight(l, l.length / 2)).toBeLessThan(-9);
      expect(railHeight(l, l.length - 20)).toBe(0.12);
      expect(l.stations.length).toBeGreaterThan(4);
    }
  });
  it("keeps crossing underground tracks at separate heights", () => {
    const r = createRail();
    const a = r.lines[0]!,
      b = r.lines[1]!;
    expect(Math.abs(railHeight(a, b.c - a.start) - railHeight(b, a.c - b.start))).toBeGreaterThan(
      5,
    );
  });
  it("runs automatically alongside a player-operated train", () => {
    const r = createRail();
    driveTrain(r, 0);
    const t = r.trains[r.player!]!;
    const other = r.trains[2]!;
    const s = t.s,
      os = other.s;
    for (let n = 0; n < 2400; n++) stepRail(r, { ...idle, throttle: 1 }, 1 / 60, n / 60);
    expect(t.s).toBeGreaterThan(s);
    expect(other.s).not.toBe(os);
    expect(railPoint(r.lines[0]!, t.s, t.dir).y).toBe(0.12);
  });
  it("keeps doors locked while moving and requires station service before advancing", () => {
    const r = createRail();
    driveTrain(r, 0);
    const t = r.trains[0]!;
    const l = r.lines[0]!;
    t.s = l.stations[t.next]!.s;
    t.v = 2;
    expect(trainDoors(r)).toBe(false);
    t.v = 0;
    expect(trainDoors(r)).toBe(true);
    expect(trainDoors(r)).toBe(false);
    stepRail(r, idle, 5, 0);
    expect(trainDoors(r)).toBe(true);
    expect(t.served).toBe(1);
  });
  it("waits for occupied surface tracks and moves after they clear", () => {
    const r = createRail();
    driveTrain(r, 0);
    const t = r.trains[0]!,
      l = r.lines[0]!,
      p = railPoint(l, t.s, 1),
      start = t.s;
    stepRail(r, { ...idle, throttle: 1 }, 1, 0, undefined, [{ x: p.x + 12, z: p.z, r: 2 }]);
    expect(t.s).toBe(start);
    stepRail(r, { ...idle, throttle: 1 }, 1, 0);
    expect(t.s).toBeGreaterThan(start);
  });
  it("does not propel the player train without power and stops at route completion", () => {
    const r = createRail();
    driveTrain(r, 0);
    const t = r.trains[0]!;
    const s = t.s;
    stepRail(r, idle, 1, 0);
    expect(t.s).toBe(s);
    t.next = r.lines[0]!.stations.length - 1;
    t.s = r.lines[0]!.stations[t.next]!.s;
    trainDoors(r);
    stepRail(r, idle, 5, 0);
    trainDoors(r);
    expect(t.complete).toBe(true);
    stepRail(r, { ...idle, throttle: 1 }, 1, 0);
    expect(t.v).toBe(0);
  });
});
