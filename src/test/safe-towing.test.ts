import { describe, expect, it } from "vitest";
import { BUS_BODY_OFFSETS, BUS_BODY_RADIUS, placeOnWire } from "@/game/sim/bus";
import { actionTow, createGame, startShift, TOW_PENALTY } from "@/game/sim/game";

describe("safe towing", () => {
  it("finds clear wires instead of landing inside a bus or car in all four directions", () => {
    for (const heading of [0, 1, 2, 3])
      for (const kind of ["bus", "car"] as const) {
        const g = createGame();
        startShift(g);
        g.streetLife.walkers = [];
        const lane = g.net.edges.find(
          (e) => e.kind === "lane" && e.heading === heading && e.len > 90,
        )!;
        placeOnWire(g.bus, g.net, lane.id, 40);
        const fx = Math.sin(g.bus.heading),
          fz = Math.cos(g.bus.heading);
        const other = g.traffic.cars[0]!;
        Object.assign(other, {
          kind,
          x: g.bus.x + fx * 3.35,
          z: g.bus.z + fz * 3.35,
          heading: g.bus.heading,
          v: 0,
        });
        g.traffic.cars = [other];
        g.earnings = 50;
        actionTow(g);
        expect(g.earnings).toBe(50 - TOW_PENALTY);
        expect(g.bus.pole.state).toBe("wire");
        const tx = Math.sin(other.heading),
          tz = Math.cos(other.heading);
        for (const off of BUS_BODY_OFFSETS) {
          const dx = g.bus.x + Math.sin(g.bus.heading) * off - other.x;
          const dz = g.bus.z + Math.cos(g.bus.heading) * off - other.z;
          const along = dx * tx + dz * tz,
            side = -dx * tz + dz * tx;
          expect(
            Math.hypot(Math.max(0, Math.abs(along) - (kind === "bus" ? 4.5 : 1.6)), side),
          ).toBeGreaterThanOrEqual(BUS_BODY_RADIUS + (kind === "bus" ? 1.3 : 1.05) + 0.6);
        }
      }
  });

  it("leaves the bus and money unchanged when nearby wires have no clear landing spot", () => {
    const g = createGame();
    startShift(g);
    g.streetLife.walkers = [];
    const lane = g.net.edges.find((e) => e.kind === "lane" && e.len > 120)!;
    g.net = {
      ...g.net,
      edges: g.net.edges.map((e) => (e.id === lane.id ? e : { ...e, kind: "left" })),
    };
    placeOnWire(g.bus, g.net, lane.id, 40);
    const other = g.traffic.cars[0]!;
    const fx = Math.sin(g.bus.heading),
      fz = Math.cos(g.bus.heading);
    g.traffic.cars = Array.from({ length: Math.ceil(lane.len / 4) }, (_, i) => ({
      ...other,
      kind: "bus",
      x: lane.pts[0]!.x + fx * i * 4,
      z: lane.pts[0]!.z + fz * i * 4,
      heading: g.bus.heading,
    }));
    const before = { x: g.bus.x, z: g.bus.z };
    g.earnings = 50;
    actionTow(g);
    expect({ x: g.bus.x, z: g.bus.z }).toEqual(before);
    expect(g.earnings).toBe(50);
    expect(g.toast?.text).toContain("No clear towing spot");
  });
});
