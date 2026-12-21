import { describe, expect, it } from "vitest";
import { BUS_LANE_HALF_WIDTH, isBusLane, TRANSIT_LANE_GAP } from "@/game/sim/buslanes";
import { createGame } from "@/game/sim/game";
import { railHeight, railTransitLanes } from "@/game/sim/rail";

describe("transit-only lanes", () => {
  it("never puts two transit-only lanes next to each other", () => {
    const g = createGame(0);
    const tram = railTransitLanes(g.rail.lines);
    const stops = g.rail.lines.flatMap((l) => l.stations.filter((s) => !s.underground && railHeight(l, s.s) <= 0.42));
    // Every street tram stop still has its own lane, and the red bus lanes are still there.
    expect(tram).toHaveLength(stops.length);
    const h = BUS_LANE_HALF_WIDTH;
    const bus = g.net.edges.filter(isBusLane).map((e) => {
      const a = e.pts[0]!,
        b = e.pts[e.pts.length - 1]!;
      return Math.abs(b.x - a.x) > Math.abs(b.z - a.z)
        ? { minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minZ: a.z - h, maxZ: a.z + h }
        : { minX: a.x - h, maxX: a.x + h, minZ: Math.min(a.z, b.z), maxZ: Math.max(a.z, b.z) };
    });
    expect(bus.length).toBeGreaterThan(100);
    const all = [...tram, ...bus];
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) {
        const p = all[i]!,
          q = all[j]!;
        const pAlongX = p.maxX - p.minX > p.maxZ - p.minZ,
          qAlongX = q.maxX - q.minX > q.maxZ - q.minZ;
        if (pAlongX !== qAlongX) continue;
        const shared = pAlongX
          ? Math.min(p.maxX, q.maxX) - Math.max(p.minX, q.minX)
          : Math.min(p.maxZ, q.maxZ) - Math.max(p.minZ, q.minZ);
        const gap = pAlongX
          ? Math.max(p.minZ, q.minZ) - Math.min(p.maxZ, q.maxZ)
          : Math.max(p.minX, q.minX) - Math.min(p.maxX, q.maxX);
        // Running alongside each other, they are at least a car lane apart.
        if (shared > 0) expect(gap).toBeGreaterThanOrEqual(TRANSIT_LANE_GAP);
      }
  });
});
