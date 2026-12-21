import { describe, expect, it } from "vitest";
import { createGame } from "@/game/sim/game";
import { createBus, stepBus } from "@/game/sim/bus";
import { AVENUES, STREETS, tileX } from "@/game/sim/world";
import { nearbyLightPosts, signalPolePosition } from "@/game/sim/signal-fixtures";

describe("solid streetlights", () => {
  it.each([0, -1])("stops the bus at a streetlight in mirrored column %s", (column) => {
    const x = tileX(column, -56.26), z = 35.57;
    const bus = createBus(x, z - 11, 0);
    const net = createGame().net;
    let closest = -11;
    for (let i = 0; i < 300; i++) {
      stepBus(bus, net, { throttle: 1, brake: 0, steer: 0, handbrake: false }, 1 / 30);
      closest = Math.max(closest, bus.z - z);
    }
    expect(closest).toBeGreaterThan(-10.5);
    expect(closest).toBeLessThan(-9.8);
    expect(Math.abs(bus.v)).toBeLessThan(0.5);
  });

  it("stops the bus at the same post used by an overhead signal", () => {
    const a = AVENUES.find((r) => r.c === -45.4)!;
    const s = STREETS.find((r) => r.c === -3.9)!;
    const p = signalPolePosition(a, s, 0);
    const bus = createBus(p.x, p.z - 11, 0);
    const net = createGame().net;
    for (let i = 0; i < 300; i++)
      stepBus(bus, net, { throttle: 1, brake: 0, steer: 0, handbrake: false }, 1 / 30);
    expect(bus.z).toBeGreaterThan(p.z - 10.5);
    expect(bus.z).toBeLessThan(p.z - 9.8);
    expect(Math.abs(bus.v)).toBeLessThan(0.5);
  });

  it("leaves the lane underneath the signal arm open", () => {
    const bus = createBus(-51.4, -2, 0);
    const net = createGame().net;
    for (let i = 0; i < 180; i++)
      stepBus(bus, net, { throttle: 1, brake: 0, steer: 0, handbrake: false }, 1 / 30);
    expect(bus.z).toBeGreaterThan(12);
  });

  it("indexes all four signal posts at the crossing without loading the entire city's posts", () => {
    const a = AVENUES.find((r) => r.c === -45.4)!;
    const s = STREETS.find((r) => r.c === -3.9)!;
    const boxes = nearbyLightPosts(a.c, s.c);
    expect(boxes.length).toBeLessThan(1000);
    for (let h = 0; h < 4; h++) {
      const p = signalPolePosition(a, s, h);
      expect(boxes.some((b) => p.x > b.minX && p.x < b.maxX && p.z > b.minZ && p.z < b.maxZ)).toBe(true);
    }
  });
});