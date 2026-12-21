import { describe, expect, it } from "vitest";
import { createGame, stepGame } from "@/game/sim/game";
import { driveTrain, railHeight, railPoint, railTrenches } from "@/game/sim/rail";
import { keepOutShift, trafficPosition } from "@/game/sim/traffic";

const idle = { throttle: 0, brake: 1, steer: 0, handbrake: true };
const inside = (x: number, z: number, margin: number) =>
  railTrenches().some(
    (b) => x > b.minX - margin && x < b.maxX + margin && z > b.minZ - margin && z < b.maxZ + margin,
  );
describe("road traffic and the open tram ramps", () => {
  it("has lanes that would otherwise run over each of the four ramps", () => {
    const g = createGame(0);
    const passing = g.traffic.net.edges.filter(
      (e) => e.kind === "lane" && [0.25, 0.5, 0.75].some((f) => keepOutShift(e, e.len * f) > 0.5),
    );
    expect(railTrenches()).toHaveLength(4);
    expect(passing.length).toBeGreaterThanOrEqual(4);
  });
  it.each([0, 1])(
    "never lets a car's body hang over an open ramp while the player's tram is there (line %i)",
    (line) => {
      const g = createGame(0);
      g.mode = "train";
      g.phase = "driving";
      driveTrain(g.rail, line);
      const l = g.rail.lines[line]!,
        t = g.rail.trains[g.rail.player!]!;
      let ramp = 0;
      while (railHeight(l, ramp) > 0.1) ramp += 1;
      // Traffic gathers round the player: hold the tram just before the ramp.
      t.s = ramp - 40;
      // Put cars in the lanes that pass this ramp, the way newly arriving traffic is placed.
      const here = railPoint(l, ramp + 20);
      const lanes = g.traffic.net.edges.filter((e) => {
        if (e.kind !== "lane" || keepOutShift(e, e.len / 2) < 0.5) return false;
        const p = e.pts[Math.floor(e.pts.length / 2)]!;
        return Math.hypot(p.x - here.x, p.z - here.z) < 120;
      });
      expect(lanes.length).toBeGreaterThanOrEqual(1);
      const cars = g.traffic.cars.filter((c) => c.kind === "car");
      lanes.forEach((e, i) => {
        const c = cars[i]!;
        c.edge = e.id;
        c.s = 1;
        c.v = 6;
        c.next = -1;
        c.routePath = [];
        c.lat = keepOutShift(e, c.s);
      });
      let near = 0;
      for (let n = 0; n < 30 * 150; n++) {
        stepGame(g, idle, 1 / 30);
        for (const c of g.traffic.cars) {
          if (c.kind !== "car") continue;
          const p = trafficPosition(g.traffic, c);
          if (inside(p.x, p.z, 4)) near++;
          // Half a car's width beyond the trench wall must stay clear.
          expect(inside(p.x, p.z, 1)).toBe(false);
        }
      }
      expect(near).toBeGreaterThan(100);
    },
    120000,
  );
});
