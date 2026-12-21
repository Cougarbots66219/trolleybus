import { describe, expect, it } from "vitest";
import { createGame, startShift, stepGame } from "@/game/sim/game";
import { placeOnWire } from "@/game/sim/bus";
import { pointAt } from "@/game/sim/network";
import {
  stepTraffic,
  trafficClearance,
  trafficPosition,
  type TrafficHazard,
} from "@/game/sim/traffic";

describe("drivers give the player bus room", () => {
  it("lets a turning transit-center bus clear a car behind it without moving into the car", () => {
    const g = createGame(),
      t = g.traffic;
    const bus = t.cars.find((c) => c.kind === "bus")!;
    const car = t.cars.find((c) => c.kind === "car")!;
    const terminal = g.terminals[1]!;
    const turn = terminal.edges
      .map((id) => t.net.edges[id + (t.wireEdgeOffset ?? 0)])
      .find((e) => e?.kind === "left" && e.pts[0]!.z > terminal.site.maxZ)!;
    Object.assign(bus, {
      edge: turn.id,
      s: turn.len * 0.7,
      v: 0,
      lat: 0,
      next: t.net.nodes[turn.to]!.out[0],
      routePath: [],
    });
    delete bus.allowedRouteIndices;
    const p = trafficPosition(t, bus);
    Object.assign(bus, { x: p.x, z: p.z, heading: Math.atan2(p.tx, p.tz) });
    const lane = t.net.edges.find(
      (e) =>
        e.kind === "lane" &&
        e.heading === 3 &&
        e.id < (t.wireEdgeOffset ?? t.bikeEdgeOffset) &&
        e.pts[0]!.x > p.x &&
        e.pts.at(-1)!.x < p.x &&
        Math.abs(e.pts[0]!.z - p.z) < 4,
    )!;
    const startX = lane.pts[0]!.x;
    Object.assign(car, {
      edge: lane.id,
      s: startX - p.x + 6.25,
      v: 0,
      lat: 0,
      next: t.net.nodes[lane.to]!.out[0],
    });
    const q = trafficPosition(t, car);
    Object.assign(car, { x: q.x, z: q.z, heading: Math.atan2(q.tx, q.tz) });
    t.cars = [bus, car];
    const before = bus.distance;
    for (let i = 0; i < 900; i++) {
      stepTraffic(t, 1 / 60, [], i / 60);
      expect(Math.hypot(bus.x - car.x, bus.z - car.z)).toBeGreaterThan(5);
    }
    expect(bus.distance - before).toBeGreaterThan(15);
    expect(bus.edge).not.toBe(turn.id);
  });

  it("brakes behind a stopped bus in every road direction, for cars and fleet buses", () => {
    const g = createGame(),
      t = g.traffic;
    const car = t.cars.find((c) => c.kind === "car");
    if (!car) throw new Error("No driver");
    t.cars = [car];
    for (const heading of [0, 1, 2, 3])
      for (const kind of ["car", "bus"] as const) {
        const lane = t.net.edges.find(
          (e) => e.kind === "lane" && e.heading === heading && e.len > 100,
        );
        if (!lane) throw new Error("No lane");
        const p = pointAt(lane, 70, { x: 0, z: 0, tx: 0, tz: 1 });
        Object.assign(car, { edge: lane.id, s: 20, v: 10, next: -1, lat: 0, kind, routePath: [] });
        Object.assign(car, trafficPosition(t, car));
        car.heading = Math.atan2(p.tx, p.tz);
        const hazards = [-5, -2, 1, 4, 5].map((d) => ({
          x: p.x + p.tx * d,
          z: p.z + p.tz * d,
          r: 1.45,
        }));
        for (let i = 0; i < 900; i++) stepTraffic(t, 1 / 60, hazards, i / 60);
        expect(car.s).toBeLessThan(60);
        expect(car.s).toBeGreaterThan(35);
        expect(car.v).toBeLessThan(0.01);
      }
  });

  it("sees a bus across the planned left/right curve, not only straight ahead", () => {
    const t = createGame().traffic;
    const car = t.cars.find((c) => c.kind === "car");
    if (!car) throw new Error("No driver");
    t.cars = [car];
    for (const heading of [0, 1, 2, 3])
      for (const kind of ["left", "right"] as const) {
        const turn = t.net.edges.find(
          (e) =>
            e.id < (t.wireEdgeOffset ?? t.bikeEdgeOffset) &&
            e.kind === kind &&
            e.heading === heading &&
            e.len > 12,
        );
        if (!turn) throw new Error("No turn");
        Object.assign(car, {
          edge: turn.id,
          s: 0,
          v: 4,
          next: -1,
          lat: 0,
          turnStartLat: 0,
          turnEndLat: 0,
        });
        const start = trafficPosition(t, car);
        car.x = start.x;
        car.z = start.z;
        car.heading = Math.atan2(start.tx, start.tz);
        const target = trafficPosition(t, { ...car, s: turn.len * 0.85 });
        const hazards: TrafficHazard[] = [{ x: target.x, z: target.z, r: 1.45 }];
        expect(trafficClearance(t, car, hazards)).toBeLessThan(turn.len);
        for (let i = 0; i < 600; i++) {
          stepTraffic(t, 1 / 60, hazards, i / 60);
          expect(Math.hypot(car.x - target.x, car.z - target.z)).toBeGreaterThan(2.5);
        }
        expect(car.edge).toBe(turn.id);
        expect(car.v).toBeLessThan(0.01);
      }
  });

  it("does not creep through a suddenly stopped obstacle during emergency braking", () => {
    const t = createGame().traffic,
      car = t.cars.find((c) => c.kind === "car");
    if (!car) throw new Error("No driver");
    t.cars = [car];
    const lane = t.net.edges.find((e) => e.kind === "lane" && e.len > 100);
    if (!lane) throw new Error("No lane");
    Object.assign(car, { edge: lane.id, s: 30, v: 10, next: -1, lat: 0 });
    const p = trafficPosition(t, car);
    car.x = p.x;
    car.z = p.z;
    car.heading = Math.atan2(p.tx, p.tz);
    const obstacle = pointAt(lane, 36, { x: 0, z: 0, tx: 0, tz: 1 });
    for (let i = 0; i < 120; i++) stepTraffic(t, 1 / 60, [{ ...obstacle, r: 1.45 }]);
    expect(car.s).toBeLessThan(32);
    expect(car.v).toBe(0);
  });

  it("leaves an unobstructed adjacent lane moving", () => {
    const t = createGame().traffic,
      car = t.cars.find((c) => c.kind === "car");
    if (!car) throw new Error("No driver");
    const lane = t.net.edges.find((e) => e.kind === "lane" && e.len > 100);
    if (!lane) throw new Error("No lane");
    t.cars = [car];
    Object.assign(car, { edge: lane.id, s: 20, v: 5, next: -1, lat: 0 });
    const p = trafficPosition(t, car);
    car.x = p.x;
    car.z = p.z;
    car.heading = Math.atan2(p.tx, p.tz);
    const bus = { x: p.x + p.tx * 20 - p.tz * 5, z: p.z + p.tz * 20 + p.tx * 5, r: 1.45 };
    expect(trafficClearance(t, car, [bus])).toBe(Infinity);
    stepTraffic(t, 1 / 60, [bus]);
    expect(car.v).toBeGreaterThan(5);
  });

  it("keeps a stationary player bus from being nudged by a following driver", () => {
    const g = createGame();
    startShift(g);
    const lane = g.net.edges.find((e) => e.kind === "lane" && e.len > 100);
    const car = g.traffic.cars.find((c) => c.kind === "bus");
    if (!lane || !car) throw new Error("No vehicles");
    placeOnWire(g.bus, g.net, lane.id, 80);
    g.bus.v = 0;
    // The fixed-route fleet uses the same lane as the player's poles.
    const id = lane.id + (g.traffic.wireEdgeOffset ?? 0);
    Object.assign(car, { edge: id, s: 30, v: 10, next: -1, lat: 0, routePath: [], kind: "bus" });
    const p = trafficPosition(g.traffic, car);
    car.x = p.x;
    car.z = p.z;
    car.heading = Math.atan2(p.tx, p.tz);
    g.traffic.cars = [car];
    const x = g.bus.x,
      z = g.bus.z;
    for (let i = 0; i < 6000; i++)
      stepGame(g, { throttle: 0, brake: 0, steer: 0, handbrake: true }, 1 / 60);
    expect(Math.hypot(g.bus.x - x, g.bus.z - z)).toBeLessThan(0.01);
    expect(car.v).toBeLessThan(0.01);
  });
});
