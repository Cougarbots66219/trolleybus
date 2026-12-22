import { describe, expect, it } from "vitest";
import { BROADWAY_RAIL_RESERVE, LEXINGTON_RAIL_RESERVE, roadConnectionOpen } from "@/game/sim/road-closures";
import { NAMED_STREETS } from "@/game/sim/streets";
import { keepOutShift, trafficPosition } from "@/game/sim/traffic";
import { createGame } from "@/game/sim/game";
import { createBus, stepBus } from "@/game/sim/bus";

describe.each([
  ["Broadway", BROADWAY_RAIL_RESERVE],
  ["Lexington", LEXINGTON_RAIL_RESERVE],
] as const)("%s railway reserve", (_name, b) => {
  it("closes both 18th and Liberty through Broadway and the road below the tracks", () => {
    const x = (b.minX + b.maxX) / 2;
    const eighteenth = NAMED_STREETS.find((s) => s.name === "18th St")!;
    const liberty = NAMED_STREETS.find((s) => s.name === "Liberty St")!;
    expect(roadConnectionOpen(x - 50, eighteenth.c, x + 50, eighteenth.c)).toBe(false);
    expect(roadConnectionOpen(x, liberty.c, x, eighteenth.c + 50)).toBe(false);
    expect(roadConnectionOpen(x - 50, liberty.c, x + 50, liberty.c)).toBe(false);
    expect(roadConnectionOpen(x + 50, liberty.c, x + 100, liberty.c)).toBe(true);
  });
  it("keeps all bus routes continuous and removes road traffic links through the reserve", () => {
    const g = createGame();
    expect(g.lines).toHaveLength(4);
    for (const l of g.lines) for (const id of l.path) expect(g.net.edges[id]).toBeDefined();
    const inside = (p: { x: number; z: number }) =>
      p.x > b.minX && p.x < b.maxX && p.z > b.minZ && p.z < b.maxZ;
    const beside = g.traffic.net.edges.filter((e) => e.kind === "lane" &&
      e.pts.some((p) => p.z > b.minZ && p.z < b.maxZ && Math.abs(p.x - (b.minX + b.maxX) / 2) < 12));
    expect(beside.length).toBeGreaterThan(0);
    expect(g.traffic.net.edges.some((e) => e.kind === "straight" && e.heading % 2 === 0 &&
      Math.abs((e.pts[0]?.x ?? 0) - (b.minX + b.maxX) / 2) < 12 &&
      e.pts.some((p) => p.z <= b.minZ) && e.pts.some((p) => p.z >= b.minZ))).toBe(true);
    for (const e of beside) {
      const car = g.traffic.cars.find((c) => c.kind === "car")!;
      Object.assign(car, { edge: e.id, s: e.len / 2, lat: keepOutShift(e, e.len / 2) });
      expect(inside(trafficPosition(g.traffic, car))).toBe(false);
    }
    for (const c of g.traffic.cars) expect(inside(c)).toBe(false);
  });
  it("reserves just the track-width lane and leaves adjacent lanes driveable", () => {
    expect(b.maxX - b.minX).toBeCloseTo(3.2);
    const x = (b.minX + b.maxX) / 2;
    for (const lane of [x - 6, x + 6]) {
      expect(roadConnectionOpen(lane, b.minZ - 30, lane, b.maxZ + 30)).toBe(true);
      const bus = createBus(lane, b.minZ - 12, 0);
      const net = createGame().net;
      for (let i = 0; i < 450; i++)
        stepBus(bus, net, { throttle: 1, brake: 0, steer: 0, handbrake: false }, 1 / 30);
      expect(bus.z).toBeGreaterThan(b.minZ + 10);
    }
  });
  it("physically stops the trolleybus before the closed ground", () => {
    const g = createGame();
    const x = (b.minX + b.maxX) / 2;
    const bus = createBus(x, b.minZ - 12, 0);
    for (let i = 0; i < 300; i++)
      stepBus(bus, g.net, { throttle: 1, brake: 0, steer: 0, handbrake: false }, 1 / 30);
    expect(bus.z).toBeLessThan(b.minZ - 9);
    expect(bus.z).toBeGreaterThan(b.minZ - 12);
    expect(Math.abs(bus.v)).toBeLessThan(0.5);
  });
});
