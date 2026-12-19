import { describe, expect, it } from "vitest";
import { createGame, startShift, turnBack } from "@/game/sim/game";
import { fleetPoleContacts, recycleTraffic, stepTraffic } from "@/game/sim/traffic";
import { POLE_LENGTH, WIRE_HEIGHT } from "@/game/sim/bus";
import { pointAt } from "@/game/sim/network";
import { GREEN, SIGNAL_CYCLE, movementState } from "@/game/sim/signals";

describe("other route trolleybuses", () => {
  it("keeps the player's direction clear at spawn, recycling, fleet turnarounds and Drive back", () => {
    for (const lineIndex of [0, 1, 2, 3])
      for (const trip of [0, 1] as const) {
        const g = createGame(lineIndex, trip);
        const check = () => {
          const same = g.traffic.cars.filter(
            (c) => c.kind === "bus" && c.route === g.lines[g.line]?.def.id,
          );
          expect(same.length).toBeGreaterThan(0);
          for (const c of same) {
            const line = g.lines[g.line]!;
            const end = line.stopIndex.get(line.stops[line.tripEnd[0]]!.id)!;
            expect(c.routeIndex <= end ? 0 : 1).not.toBe(g.trip);
            expect(c.allowedRouteIndices).toContain(c.routeIndex);
          }
        };
        check();
        recycleTraffic(g.traffic, g.bus.x, g.bus.z);
        check();
        for (const c of g.traffic.cars.filter((c) => c.kind === "bus")) {
          const forbidden = c.routePath.findIndex((_, i) => !c.allowedRouteIndices?.includes(i));
          if (forbidden >= 0) {
            c.routeIndex = forbidden;
            c.edge = c.routePath[forbidden]!;
          }
        }
        stepTraffic(g.traffic, 1 / 60, [], 0);
        check();
        turnBack(g);
        startShift(g);
        check();
      }
  });
  it("runs all four fleet lines on their real wire paths and keeps ordinary traffic off them", () => {
    const g = createGame();
    const offset = g.traffic.wireEdgeOffset;
    if (offset === undefined) throw new Error("Missing fleet wire graph");
    expect(new Set(g.traffic.cars.filter((c) => c.kind === "bus").map((c) => c.route))).toEqual(
      new Set(["1", "14", "22", "30"]),
    );
    for (const bus of g.traffic.cars.filter((c) => c.kind === "bus")) {
      const line = g.lines.find((l) => l.def.id === bus.route);
      expect(bus.routePath.map((id) => id - offset)).toEqual(line?.path);
      for (const id of bus.routePath)
        expect(g.traffic.net.edges[id]?.pts).toEqual(g.net.edges[id - offset]?.pts);
    }
    recycleTraffic(g.traffic, g.bus.x, g.bus.z);
    for (const car of g.traffic.cars.filter((c) => c.kind === "car"))
      expect(car.edge).toBeLessThan(offset);
    for (const bike of g.traffic.cars.filter((c) => c.kind === "bike"))
      expect(bike.edge).toBeGreaterThanOrEqual(g.traffic.bikeEdgeOffset);
  });

  it("keeps both full-length poles on the wires through straight roads and corners", () => {
    const g = createGame();
    for (const bus of g.traffic.cars.filter((c) => c.kind === "bus")) {
      // This checks collector geometry and edge continuity, not yielding to another vehicle.
      g.traffic.cars = [bus];
      delete bus.allowedRouteIndices;
      for (const kind of ["lane", "left", "right"] as const) {
        const index = bus.routePath.findIndex((id) => g.traffic.net.edges[id]?.kind === kind);
        if (index < 0) throw new Error("Missing fleet turn");
        bus.routeIndex = index;
        bus.edge = bus.routePath[index] ?? -1;
        const edge = g.traffic.net.edges[bus.edge];
        if (!edge) throw new Error("Missing fleet wire");
        for (const fraction of [0.05, 0.5, 0.95]) {
          bus.s = edge.len * fraction;
          const p = pointAt(edge, bus.s, { x: 0, z: 0, tx: 0, tz: 0 });
          bus.x = p.x;
          bus.z = p.z;
          bus.heading = Math.atan2(p.tx, p.tz);
          const contacts = fleetPoleContacts(g.traffic, bus);
          expect(contacts).toHaveLength(2);
          for (const { base, tip } of contacts) {
            expect(tip.y).toBe(WIRE_HEIGHT);
            expect(Math.hypot(tip.x - base.x, tip.y - base.y, tip.z - base.z)).toBeCloseTo(
              POLE_LENGTH,
              3,
            );
          }
          const a = contacts[0]?.tip,
            b = contacts[1]?.tip;
          if (!a || !b) throw new Error("Missing collectors");
          expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.5);
        }
        bus.s = edge.len - 0.01;
        bus.v = 2;
        bus.next = -1;
        const next = bus.routePath[(index + 1) % bus.routePath.length];
        const nextEdge = g.traffic.net.edges[next ?? -1];
        const crossing = g.traffic.net.junctions[nextEdge?.junction ?? -1];
        let clock = 0;
        // Geometry checks must enter on green now that every crossing has a working signal.
        if (edge.kind === "lane" && crossing) {
          while (
            clock < SIGNAL_CYCLE &&
            movementState(
              clock,
              crossing.x,
              crossing.z,
              edge.heading % 2 === 0,
              nextEdge?.kind === "left",
            ) !== GREEN
          )
            clock += 0.25;
        }
        stepTraffic(g.traffic, 1 / 60, [], clock);
        expect(bus.edge).toBe(next);
      }
    }
  });
});
