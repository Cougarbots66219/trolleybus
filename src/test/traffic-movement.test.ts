import { describe, expect, it, vi } from "vitest";
import { createGame } from "@/game/sim/game";
import { BUS_LANE_HALF_WIDTH, isBusLane } from "@/game/sim/buslanes";
import { pointAt } from "@/game/sim/network";
import { stepTraffic, recycleTraffic, keepOutShift } from "@/game/sim/traffic";
import { createStreetLife, stepStreetLife } from "@/game/sim/streetlife";

describe("street movement", () => {
  it("keeps right-turning cars' bodies clear of bus-only paint in every direction", () => {
    const g = createGame(0),
      t = g.traffic;
    const car = t.cars.find((c) => c.kind === "car");
    if (!car) throw new Error("No car");
    t.cars = [car];
    const seen = new Set<number>();
    for (const p of g.net.edges.filter(isBusLane)) {
      if (seen.has(p.heading)) continue;
      const a = p.pts[0];
      if (!a) continue;
      const lane = t.net.edges.find(
        (e) =>
          e.kind === "lane" &&
          e.heading === p.heading &&
          (t.rightClearance[e.id] ?? 3) < 3 &&
          e.len > 60 &&
          Math.hypot((e.pts[0]?.x ?? 0) - a.x, (e.pts[0]?.z ?? 0) - a.z) < 15 &&
          t.net.nodes[e.to]?.out.some((id) => t.net.edges[id]?.kind === "right"),
      );
      if (!lane) continue;
      const next = t.net.nodes[lane.to]?.out.find((id) => t.net.edges[id]?.kind === "right");
      if (next === undefined) continue;
      Object.assign(car, { edge: lane.id, s: lane.len - 40, v: 8, next, lat: 0 });
      const alongX = lane.heading % 2 === 1;
      const gap = Math.abs(alongX ? a.z - (lane.pts[0]?.z ?? 0) : a.x - (lane.pts[0]?.x ?? 0));
      for (let i = 0; i < 900 && car.edge === lane.id; i++) {
        stepTraffic(t, 1 / 60, [], i / 60);
        if (car.edge !== lane.id) break;
        const sample = pointAt(lane, car.s, { x: 0, z: 0, tx: 0, tz: 0 });
        const drift = (car.x - sample.x) * -sample.tz + (car.z - sample.z) * sample.tx;
        expect(gap - drift - 1.2).toBeGreaterThanOrEqual(BUS_LANE_HALF_WIDTH - 0.0001);
        expect(car.lat).toBeLessThanOrEqual(t.rightClearance[lane.id] ?? 3);
      }
      seen.add(p.heading);
    }
    expect(seen.size).toBe(4);
  });

  it("resets lateral movement when traffic is recycled", () => {
    const g = createGame(0),
      car = g.traffic.cars.find((c) => c.kind === "car");
    if (!car) throw new Error("No car");
    Object.assign(car, { x: 100000, z: 100000, lat: 3 });
    g.traffic.cars = [car];
    const random = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      recycleTraffic(g.traffic, g.bus.x, g.bus.z);
    } finally {
      random.mockRestore();
    }
    expect(car.x).toBeLessThan(100000);
    // Recycling resets to this lane's legal offset, which may avoid a tram-only platform lane.
    expect(car.lat).toBe(keepOutShift(g.traffic.net.edges[car.edge]!, car.s));
  });

  it("walkers slow down and pause before turning around, without a heading snap", () => {
    const g = createGame(0),
      life = createStreetLife(g.traffic.net, g.bus.x, g.bus.z);
    const p = life.walkers.find((w) => !w.crossing);
    if (!p) throw new Error("No sidewalk walker");
    life.walkers = [p];
    p.s = p.len - 0.03;
    p.speed = 0.2;
    const heading = p.heading;
    for (let i = 0; i < 100 && p.pause === 0; i++) stepStreetLife(life, 1 / 60, i / 60);
    expect(p.pause).toBeGreaterThan(0);
    expect(p.direction).toBe(-1);
    expect(p.speed).toBe(0);
    const at = p.s;
    stepStreetLife(life, 1 / 60, 2);
    expect(p.s).toBe(at);
    expect(
      Math.abs(Math.atan2(Math.sin(p.heading - heading), Math.cos(p.heading - heading))),
    ).toBeLessThan(0.5);
  });

  it("bike wheel distance remains continuous when it enters the next road segment", () => {
    const g = createGame(0),
      t = g.traffic,
      bike = t.cars.find((c) => c.kind === "bike");
    if (!bike) throw new Error("No bike");
    const edge = t.net.edges.find(
      (e) => e.kind === "straight" && (t.net.nodes[e.to]?.out.length ?? 0) > 0,
    );
    if (!edge) throw new Error("No straight crossing");
    t.cars = [bike];
    Object.assign(bike, { edge: edge.id, s: edge.len - 0.01, v: 3, next: -1, distance: 50 });
    stepTraffic(t, 1 / 60, [], 0);
    expect(bike.edge).not.toBe(edge.id);
    expect(bike.distance).toBeGreaterThan(50);
    expect(bike.distance).toBeLessThan(50.1);
  });
});
