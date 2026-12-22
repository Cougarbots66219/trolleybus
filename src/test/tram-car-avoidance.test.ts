import { describe, expect, it } from "vitest";
import { createGame } from "@/game/sim/game";
import { railTrafficHazards, railPoint, TRAIN_LENGTH } from "@/game/sim/rail";
import { keepOutShift, stepTraffic, trafficClearance, trafficPosition } from "@/game/sim/traffic";

describe("cars give trams room", () => {
  it("predicts the chosen left and right turn identically before and inside the crossing", () => {
    const t = createGame().traffic, car = t.cars.find((c) => c.kind === "car")!;
    t.cars = [car];
    for (const kind of ["left", "right"] as const) {
      const turn = t.net.edges.find((e) => e.kind === kind && e.len > 15 &&
        e.id < (t.wireEdgeOffset ?? t.bikeEdgeOffset))!;
      const before = t.net.edges[t.net.nodes[turn.from]!.inn[0]!]!;
      const after = t.net.edges[t.net.nodes[turn.to]!.out[0]!]!;
      const end = Math.max(keepOutShift(after, 0), kind === "right" ? t.rightClearance[after.id] ?? 0 : 0);
      const body = trafficPosition(t, { ...car, edge: turn.id, s: turn.len * 0.6,
        turnStartLat: 0, turnEndLat: end, lat: 0 });
      for (const inside of [false, true]) {
        Object.assign(car, { edge: inside ? turn.id : before.id, s: inside ? turn.len * 0.1 : before.len - 4,
          v: 4, next: inside ? after.id : turn.id, lat: 0, turnStartLat: 0, turnEndLat: end,
          routePath: [before.id, turn.id, after.id], routeIndex: inside ? 1 : 0 });
        const p = trafficPosition(t, car);
        Object.assign(car, { x: p.x, z: p.z, heading: Math.atan2(p.tx, p.tz) });
        const hazards = [{ x: body.x, z: body.z, r: 1.4 }];
        expect(trafficClearance(t, car, hazards)).toBeLessThan(turn.len);
        for (let n = 0; n < 240; n++) {
          stepTraffic(t, 1 / 60, hazards, n / 60);
          expect(Math.hypot(car.x - body.x, car.z - body.z)).toBeGreaterThan(2.45);
        }
      }
    }
  });
  it("checks the sideways merge before passing a stopped tram in every direction", () => {
    const t = createGame().traffic, car = t.cars.find((c) => c.kind === "car")!;
    t.cars = [car];
    for (const heading of [0, 1, 2, 3]) {
      const lane = t.net.edges.find((e) => e.kind === "lane" && e.heading === heading && e.len > 80 &&
        e.id < (t.wireEdgeOffset ?? t.bikeEdgeOffset) && (t.rightClearance[e.id] ?? 0) >= 3 &&
        keepOutShift(e, e.len - 40) === 0 &&
        t.net.nodes[e.to]?.out.some((id) => t.net.edges[id]?.kind === "right"))!;
      expect(lane).toBeDefined();
      const next = t.net.nodes[lane.to]!.out.find((id) => t.net.edges[id]?.kind === "right")!;
      Object.assign(car, { edge: lane.id, s: lane.len - 40, v: 8, next, lat: 0, routePath: [] });
      const p = trafficPosition(t, car);
      Object.assign(car, { x: p.x, z: p.z, heading: Math.atan2(p.tx, p.tz) });
      const tram = { x: p.x + p.tx * 14 - p.tz * 4, z: p.z + p.tz * 14 + p.tx * 4, r: 1.4 };
      expect(trafficClearance(t, car, [tram])).toBeLessThan(14);
      for (let n = 0; n < 240; n++) {
        stepTraffic(t, 1 / 60, [tram], n / 60);
        const at = trafficPosition(t, car);
        const dx = tram.x - at.x, dz = tram.z - at.z;
        const end = Math.max(0, Math.abs(dx * at.tx + dz * at.tz) - 1.6);
        expect(Math.hypot(end, dx * -at.tz + dz * at.tx)).toBeGreaterThan(2.45);
      }
    }
  });
  it("yields to an approaching tram before crossing, but lets a genuinely clear adjacent lane proceed", () => {
    const t = createGame().traffic, car = t.cars.find((c) => c.kind === "car")!;
    const lane = t.net.edges.find((e) => e.kind === "lane" && e.len > 100 && keepOutShift(e, 30) === 0)!;
    Object.assign(car, { edge: lane.id, s: 30, v: 8, next: -1, lat: 0, routePath: [] });
    const p = trafficPosition(t, car);
    Object.assign(car, { x: p.x, z: p.z, heading: Math.atan2(p.tx, p.tz) });
    const tram = { x: p.x + p.tx * 16 - p.tz * 12, z: p.z + p.tz * 16 + p.tx * 12,
      r: 1.4, vx: p.tz * 6, vz: -p.tx * 6 };
    expect(trafficClearance(t, car, [tram])).toBeLessThan(16);
    expect(trafficClearance(t, car, [{ ...tram, vx: 0, vz: 0 }])).toBe(Infinity);
    const parallel = { x: p.x - p.tz * 5, z: p.z + p.tx * 5, r: 1.4, vx: p.tx * 10, vz: p.tz * 10 };
    expect(trafficClearance(t, car, [parallel])).toBe(Infinity);
    t.cars = [car];
    stepTraffic(t, 1 / 60, [parallel], 0);
    expect(car.v).toBeGreaterThan(8);
  });
  it("includes both cabs and the surface end of a descending tram, but not deep tunnel or elevated trams", () => {
    const r = createGame().rail, t = r.trains[0]!, l = r.lines[0]!;
    r.trains = [t];
    const surface = l.stations.find((st) => railPoint(l, st.s).y > -0.2 && railPoint(l, st.s).y <= 0.42)!;
    t.s = surface.s;
    t.v = -6;
    const points = railTrafficHazards(r);
    expect(points.length).toBeGreaterThan(15);
    for (const offset of [-TRAIN_LENGTH / 2, TRAIN_LENGTH / 2]) {
      const p = railPoint(l, t.s + offset);
      expect(points.some((h) => Math.hypot(h.x - p.x, h.z - p.z) < 0.01)).toBe(true);
    }
    expect(points.some((h) => Math.hypot(h.vx, h.vz) > 5)).toBe(true);
    let ramp = 0;
    while (!(railPoint(l, ramp).y < -2.5 && railPoint(l, ramp - TRAIN_LENGTH / 2).y > -2.5)) ramp++;
    t.s = ramp;
    expect(railTrafficHazards(r).length).toBeGreaterThan(0);
    const deep = l.stations.find((st) => railPoint(l, st.s).y < -8)!;
    t.s = deep.s;
    expect(railTrafficHazards(r)).toHaveLength(0);
    t.s = l.stations.find((st) => railPoint(l, st.s).y > 10)!.s;
    expect(railTrafficHazards(r)).toHaveLength(0);
  });
});