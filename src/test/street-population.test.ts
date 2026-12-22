import { describe, expect, it } from "vitest";
import { createGame, actionClearTraffic, stepGame } from "@/game/sim/game";
import {
  createStreetLife,
  createParkedCars,
  parkedCarCircles,
  PARKED_CAR_LIMIT,
} from "@/game/sim/streetlife";
import { AVENUES, STREETS, BOUNDS } from "@/game/sim/world";
import { createBus, stepBus } from "@/game/sim/bus";

describe("busier streets", () => {
  it("provides far more walkers on sidewalks and signal-controlled crossings", () => {
    const g = createGame();
    const life = createStreetLife(g.traffic.net, g.bus.x, g.bus.z);
    expect(life.walkers.filter((w) => !w.crossing).length).toBeGreaterThanOrEqual(150);
    expect(life.walkers.filter((w) => w.crossing)).toHaveLength(32);
    expect(life.walkers.every((w) => Number.isFinite(w.x + w.z))).toBe(true);
  });
  it.each([
    [0, 0],
    [-3500, -580],
    [-4700, -950],
  ])(
    "parks beside side-street curbs at %s,%s, clear of intersections and wide cycle/transit roads",
    (x, z) => {
      const cars = createParkedCars(x, z);
      expect(cars.length).toBeGreaterThan(30);
      expect(cars.length).toBeLessThanOrEqual(PARKED_CAR_LIMIT);
      for (const c of cars) {
        expect(c.x).toBeGreaterThanOrEqual(BOUNDS.minX + 3);
        expect(c.x).toBeLessThanOrEqual(BOUNDS.maxX - 3);
        expect(c.z).toBeGreaterThanOrEqual(BOUNDS.minZ + 3);
        expect(c.z).toBeLessThanOrEqual(BOUNDS.maxZ - 3);
        const alongX = Math.abs(Math.sin(c.heading)) > 0.5;
        const road = (alongX ? STREETS : AVENUES).find(
          (r) => Math.abs(Math.abs((alongX ? c.z : c.x) - r.c) - (r.w / 2 - 1.25)) < 0.01,
        );
        expect(road?.w).toBeLessThan(16);
        for (const cross of alongX ? AVENUES : STREETS)
          expect(Math.abs(cross.c - (alongX ? c.x : c.z))).toBeGreaterThanOrEqual(cross.w / 2 + 9);
      }
    },
  );
  it("keeps parked cars stationary while the game advances", () => {
    const g = createGame();
    const before = g.parkedCars.map((c) => ({ ...c }));
    stepGame(g, { throttle: 0, brake: 1, steer: 0, handbrake: true }, 1 / 60);
    expect(g.parkedCars).toEqual(before);
  });
  it("gives parked cars solid bodies", () => {
    const g = createGame();
    const car = createParkedCars(0, 0).find((c) => Math.abs(c.heading) < 0.01);
    if (!car) throw new Error("No north/south parking fixture");
    const b = createBus(car.x, car.z - 16, 0);
    const hazards = parkedCarCircles([car]);
    for (let i = 0; i < 300; i++)
      stepBus(b, g.net, { throttle: 1, brake: 0, steer: 0, handbrake: false }, 1 / 30, hazards);
    expect(b.z).toBeLessThan(car.z - 9);
    expect(Math.abs(b.v)).toBeLessThan(0.5);
  });
  it("lets emergency removal clear nearby parked cars without a fine", () => {
    const g = createGame();
    g.traffic.cars = [];
    g.parkedCars = [
      { x: g.bus.x + 10, z: g.bus.z, heading: 0, look: 0 },
      { x: g.bus.x + 200, z: g.bus.z, heading: 0, look: 1 },
    ];
    g.earnings = 30;
    expect(actionClearTraffic(g)).toBe(1);
    expect(g.parkedCars).toHaveLength(1);
    expect(g.earnings).toBe(30);
  });
});
