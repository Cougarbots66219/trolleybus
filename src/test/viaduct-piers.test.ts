import { describe, expect, it } from "vitest";
import { createRail, railViaductSupports, railViaductPiers, inCrossing } from "@/game/sim/rail";
import { AVENUES, STREETS } from "@/game/sim/world";
import { createBus, stepBus } from "@/game/sim/bus";
import { createGame } from "@/game/sim/game";

describe("elevated railway piers", () => {
  it("keeps every pier on a road median and clear of crossings and crosswalks", () => {
    const piers = createRail().lines.flatMap(railViaductSupports);
    expect(piers.length).toBeGreaterThan(30);
    expect(railViaductPiers()).toEqual(piers.map((p) => p.box));
    for (const { box } of piers) {
      const x = (box.minX + box.maxX) / 2,
        z = (box.minZ + box.maxZ) / 2;
      expect(
        AVENUES.some((r) => Math.abs(x - r.c) < 0.1) ||
          STREETS.some((r) => Math.abs(z - r.c) < 0.1),
      ).toBe(true);
      for (const px of [box.minX, box.maxX])
        for (const pz of [box.minZ, box.maxZ]) expect(inCrossing(px, pz, 2)).toBe(false);
    }
  });
  it.each([0, Math.PI / 2, Math.PI, -Math.PI / 2])(
    "stops a bus driving into a pier at heading %s",
    (heading) => {
      const net = createGame().net;
      const box = railViaductPiers()[10]!;
      const x = (box.minX + box.maxX) / 2,
        z = (box.minZ + box.maxZ) / 2;
      const fx = Math.sin(heading),
        fz = Math.cos(heading);
      const b = createBus(x - fx * 11, z - fz * 11, heading);
      let closest = -11;
      for (let i = 0; i < 600; i++) {
        stepBus(b, net, { throttle: 1, brake: 0, steer: 0, handbrake: false }, 1 / 30);
        closest = Math.max(closest, (b.x - x) * fx + (b.z - z) * fz);
      }
      expect(closest).toBeGreaterThan(-11);
      expect(closest).toBeLessThan(-9);
      expect(Math.abs(b.v)).toBeLessThan(0.5);
    },
  );
  it("leaves the driving lane alongside a median pier open", () => {
    const net = createGame().net;
    const box = railViaductPiers()[10]!;
    const x = (box.minX + box.maxX) / 2,
      z = (box.minZ + box.maxZ) / 2;
    const alongAvenue = box.maxX - box.minX < box.maxZ - box.minZ;
    const heading = alongAvenue ? 0 : Math.PI / 2;
    const fx = Math.sin(heading),
      fz = Math.cos(heading);
    // The model's median streetlights sit 2 m off centre; use the clear lane outside them.
    const b = createBus(x - fx * 11 + fz * 4, z - fz * 11 - fx * 4, heading);
    for (let i = 0; i < 300; i++)
      stepBus(b, net, { throttle: 1, brake: 0, steer: 0, handbrake: false }, 1 / 30);
    expect((b.x - x) * fx + (b.z - z) * fz).toBeGreaterThan(10);
  });
});
