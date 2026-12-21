import { describe, expect, it, vi } from "vitest";
import { createGame } from "@/game/sim/game";
import { pointAt } from "@/game/sim/network";
import { stepTraffic, trafficPosition, recycleTraffic } from "@/game/sim/traffic";
import { BIKE_KERB_GAP, BIKE_LANE_HALF_WIDTH, bikeLaneOffset } from "@/game/sim/bikelanes";
import {
  GREEN,
  RED,
  pedestrianState,
  pedestrianMayStart,
  movementState,
  signalOffset,
  createTransitPriority,
  requestTransitPriority,
  stepTransitPriority,
} from "@/game/sim/signals";

describe("correct turning lanes", () => {
  it("joins the selected right/left approach and exit lanes continuously in all four directions", () => {
    const g = createGame(),
      t = g.traffic,
      car = t.cars.find((c) => c.kind === "car");
    if (!car) throw new Error("Missing car");
    for (const heading of [0, 1, 2, 3])
      for (const kind of ["left", "right"] as const) {
        const e = t.net.edges.find(
          (e) =>
            e.id < (t.wireEdgeOffset ?? t.bikeEdgeOffset) &&
            e.kind === kind &&
            e.heading === heading,
        );
        if (!e) throw new Error("Missing turn");
        const approach = t.net.edges[t.net.nodes[e.from]?.inn[0] ?? -1];
        const exit = t.net.edges[t.net.nodes[e.to]?.out[0] ?? -1];
        if (!approach || !exit) throw new Error("Missing lanes");
        const start = kind === "right" ? (t.rightClearance[approach.id] ?? 0) : 0;
        const end = kind === "right" ? (t.rightClearance[exit.id] ?? 0) : 0;
        Object.assign(car, { edge: e.id, turnStartLat: start, turnEndLat: end, s: 0 });
        const a = pointAt(approach, approach.len, { x: 0, z: 0, tx: 0, tz: 0 });
        const b = pointAt(exit, 0, { x: 0, z: 0, tx: 0, tz: 0 });
        const first = trafficPosition(t, car);
        expect(first.x).toBeCloseTo(a.x - a.tz * start, 6);
        expect(first.z).toBeCloseTo(a.z + a.tx * start, 6);
        expect(first.tx * a.tx + first.tz * a.tz).toBeGreaterThan(0.999);
        let previous = first;
        for (let s = 1; s <= 100; s++) {
          car.s = (e.len * s) / 100;
          const p = trafficPosition(t, car);
          expect(Math.hypot(p.x - previous.x, p.z - previous.z)).toBeLessThan(2);
          previous = p;
        }
        expect(previous.x).toBeCloseTo(b.x - b.tz * end, 6);
        expect(previous.z).toBeCloseTo(b.z + b.tx * end, 6);
        expect(previous.tx * b.tx + previous.tz * b.tz).toBeGreaterThan(0.999);
      }
  });
  it("keeps car bodies outside cycle lanes while preparing right turns", () => {
    const g = createGame(),
      t = g.traffic;
    for (const e of t.net.edges.filter(
      (e) => e.id < (t.wireEdgeOffset ?? t.bikeEdgeOffset) && e.kind === "lane",
    ))
      expect((t.rightClearance[e.id] ?? 0) + 1.2 + 2 * BIKE_LANE_HALF_WIDTH).toBeLessThanOrEqual(
        e.curb - BIKE_KERB_GAP + 0.001,
      );
  });
});

describe("cyclists in dedicated lanes", () => {
  it("places every painted bike lane at the far-right kerb in all four directions", () => {
    const t = createGame().traffic;
    const headings = new Set<number>();
    for (const e of t.net.edges) {
      if (e.id < t.bikeEdgeOffset || e.kind !== "lane") continue;
      headings.add(e.heading);
      expect(e.curb - BIKE_LANE_HALF_WIDTH).toBeCloseTo(BIKE_KERB_GAP, 6);
    }
    expect([...headings].sort()).toEqual([0, 1, 2, 3]);
  });
  it("spawns and recycles cyclists only onto kerb-side bike lanes", () => {
    const g = createGame(),
      t = g.traffic;
    for (const bike of t.cars.filter((c) => c.kind === "bike")) {
      const e = t.net.edges[bike.edge];
      if (!e) throw new Error("Missing bicycle edge");
      expect(e.id).toBeGreaterThanOrEqual(t.bikeEdgeOffset);
      expect(e.curb).toBeCloseTo(BIKE_LANE_HALF_WIDTH + BIKE_KERB_GAP, 6);
      const p = pointAt(e, bike.s, { x: 0, z: 0, tx: 0, tz: 0 });
      expect(Math.hypot(p.x - bike.x, p.z - bike.z)).toBeLessThan(0.001);
    }
    const bike = t.cars.find((c) => c.kind === "bike");
    if (!bike) throw new Error("Missing cyclist");
    t.cars = [bike];
    bike.x = bike.z = 100000;
    const random = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      recycleTraffic(t, g.bus.x, g.bus.z);
    } finally {
      random.mockRestore();
    }
    expect(bike.x).toBeLessThan(100000);
    expect(bike.edge).toBeGreaterThanOrEqual(t.bikeEdgeOffset);
    expect(bike.lat).toBe(0);
    expect(bikeLaneOffset(24)).toBe(11);
  });

  it("rides on WALK despite red vehicle lights, waits on DON'T WALK and clears a committed crossing", () => {
    const g = createGame(),
      t = g.traffic,
      bike = t.cars.find((c) => c.kind === "bike");
    if (!bike) throw new Error("Missing cyclist");
    const e = t.net.edges.find(
      (e) =>
        e.id >= t.bikeEdgeOffset &&
        e.kind === "lane" &&
        e.len > 80 &&
        t.net.nodes[e.to]?.out.some((id) => t.net.edges[id]?.kind === "straight"),
    );
    if (!e) throw new Error("Missing bike approach");
    const next = t.net.nodes[e.to]?.out.find((id) => t.net.edges[id]?.kind === "straight");
    const cross = t.net.edges[next ?? -1],
      j = t.net.junctions[cross?.junction ?? -1];
    if (!cross || !j) throw new Error("Missing crossing");
    t.cars = [bike];
    const off = signalOffset(j.x, j.z);
    let walk = 0;
    while (!pedestrianMayStart(walk, off, cross.len / 3 + 2)) walk += 0.1;
    expect(pedestrianState(walk, off)).toBe(GREEN);
    expect(movementState(walk, j.x, j.z, e.heading % 2 === 0)).toBe(RED);
    Object.assign(bike, { edge: e.id, s: e.len - 0.01, next: cross.id, v: 2 });
    stepTraffic(t, 1 / 60, [], walk);
    expect(bike.edge).toBe(cross.id);
    const before = bike.s;
    let red = walk;
    while (pedestrianState(red, off) === GREEN) red += 0.1;
    stepTraffic(t, 1 / 60, [], red);
    expect(bike.s).toBeGreaterThan(before);
    Object.assign(bike, { edge: e.id, s: e.len - 0.8, next: cross.id, v: 0 });
    for (let i = 0; i < 60; i++) stepTraffic(t, 1 / 60, [], red);
    expect(bike.edge).toBe(e.id);
    expect(bike.v).toBe(0);
  });
  it("uses the same pedestrian phase after transit priority changes a crossing", () => {
    const g = createGame(),
      t = g.traffic,
      bike = t.cars.find((c) => c.kind === "bike");
    if (!bike) throw new Error("Missing cyclist");
    const e = t.net.edges.find(
      (e) =>
        e.id >= t.bikeEdgeOffset &&
        e.kind === "lane" &&
        e.len > 80 &&
        t.net.nodes[e.to]?.out.some(
          (id) => t.controls[t.net.edges[id]?.junction ?? -1] === "signal",
        ),
    );
    if (!e) throw new Error("Missing signal approach");
    const next = t.net.nodes[e.to]?.out.find((id) => t.net.edges[id]?.kind === "straight");
    const cross = t.net.edges[next ?? -1],
      j = t.net.junctions[cross?.junction ?? -1];
    if (!cross || !j) throw new Error("Missing crossing");
    const p = createTransitPriority();
    requestTransitPriority(p, 0, j.x, j.z, e.heading % 2 === 0);
    stepTransitPriority(p, 100);
    let clock = 100;
    while (!pedestrianMayStart(clock, signalOffset(j.x, j.z, p), cross.len / 3 + 2)) clock += 0.1;
    t.cars = [bike];
    Object.assign(bike, { edge: e.id, s: e.len - 0.01, next: cross.id, v: 2 });
    stepTraffic(t, 1 / 60, [], clock, p);
    expect(bike.edge).toBe(cross.id);
  });
});
