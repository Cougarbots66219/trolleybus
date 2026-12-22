import { describe, expect, it } from "vitest";
import { createGame } from "@/game/sim/game";
import { createBus, stepBus } from "@/game/sim/bus";
import { AVENUES, STREETS, LAMPS, tileX } from "@/game/sim/world";
import { nearbyLightPosts, signalPolePosition } from "@/game/sim/signal-fixtures";
import { railLampMoves } from "@/game/sim/rail";

describe("solid streetlights", () => {
  it.each([0, -1])("does not block the bus with an invisible legacy median shaft in column %s", (column) => {
    const net = createGame().net;
    const bus = createBus(tileX(column, -45.4), 35.57 - 11, 0);
    for (let i = 0; i < 300; i++)
      stepBus(bus, net, { throttle: 1, brake: 0, steer: 0, handbrake: false }, 1 / 30);
    expect(bus.z).toBeGreaterThan(45);
    expect(bus.v).toBeGreaterThan(1);
  });
  it("does not create invisible posts at relocated legacy lamp-head points", () => {
    const moves = railLampMoves();
    expect(moves.length).toBeGreaterThan(0);
    for (const m of moves) {
      const x = m.x + m.dx, z = m.z + m.dz;
      expect(nearbyLightPosts(x, z).some((b) =>
        Math.abs((b.minX + b.maxX) / 2 - x) < 0.001 &&
        Math.abs((b.minZ + b.maxZ) / 2 - z) < 0.001,
      )).toBe(false);
    }
  });

  it("does not treat original overhead lamp-head points as ground posts", () => {
    const lamps = LAMPS.filter((p) => Math.abs(p.x) < 221 && Math.abs(p.z) < 135);
    expect(lamps.length).toBeGreaterThan(20);
    for (const p of lamps)
      expect(nearbyLightPosts(p.x, p.z).some((b) =>
        Math.abs((b.minX + b.maxX) / 2 - p.x) < 0.001 &&
        Math.abs((b.minZ + b.maxZ) / 2 - p.z) < 0.001,
      )).toBe(false);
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