import { describe, expect, it } from "vitest";
import { createGame, stepGame } from "@/game/sim/game";
import { driveTrain, railHeight, railPoint, railTransitLanes, railTrenches } from "@/game/sim/rail";
import { keepOutShift, trafficPosition } from "@/game/sim/traffic";

const idle = { throttle: 0, brake: 1, steer: 0, handbrake: true };
const inside = (x: number, z: number, margin: number) =>
  railTrenches().some(
    (b) => x > b.minX - margin && x < b.maxX + margin && z > b.minZ - margin && z < b.maxZ + margin,
  );
describe("road traffic and the open tram ramps", () => {
  it("has lanes that would otherwise run over each of the six ramps", () => {
    const g = createGame(0);
    const passing = g.traffic.net.edges.filter(
      (e) => e.kind === "lane" && [0.25, 0.5, 0.75].some((f) => keepOutShift(e, e.len * f) > 0.5),
    );
    expect(railTrenches()).toHaveLength(6);
    expect(passing.length).toBeGreaterThanOrEqual(6);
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
  it("reserves the lane at every street tram stop for trams: cars keep right of it and stay on the road", () => {
    const g = createGame(0);
    const lanes = railTransitLanes(g.rail.lines);
    const stops = g.rail.lines.flatMap((l) => l.stations.filter((s) => !s.underground && railHeight(l, s.s) <= 0.42));
    expect(lanes).toHaveLength(stops.length);
    expect(stops.length).toBeGreaterThan(6);
    let passing = 0;
    for (const e of g.traffic.net.edges) {
      const a = e.pts[0]!,
        z = e.pts[e.pts.length - 1]!;
      const near = lanes.some(
        (b) =>
          Math.max(a.x, z.x) > b.minX - 12 &&
          Math.min(a.x, z.x) < b.maxX + 12 &&
          Math.max(a.z, z.z) > b.minZ - 12 &&
          Math.min(a.z, z.z) < b.maxZ + 12,
      );
      if (e.kind !== "lane" || !near) continue;
      for (let s = 0; s <= e.len; s += 2) {
        const shift = keepOutShift(e, s);
        const p = trafficPosition(g.traffic, {
          ...g.traffic.cars.find((c) => c.kind === "car")!,
          edge: e.id,
          s,
          lat: shift,
        });
        for (const b of lanes) {
          // The car's body (half width 1) stays outside the reserved lane.
          const hit = p.x > b.minX - 1 && p.x < b.maxX + 1 && p.z > b.minZ - 1 && p.z < b.maxZ + 1;
          expect(hit).toBe(false);
        }
        if (
          shift > 0.5 &&
          !railTrenches().some(
            (b) => p.x > b.minX - 40 && p.x < b.maxX + 40 && p.z > b.minZ - 40 && p.z < b.maxZ + 40,
          )
        ) {
          passing++;
          // Steering round the stop must not push the car past its own kerb.
          expect(shift + 1).toBeLessThan(e.curb);
        }
      }
    }
    expect(passing).toBeGreaterThan(20);
  }, 60000);
});
