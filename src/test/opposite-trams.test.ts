import { describe, expect, it } from "vitest";
import { createRail, driveTrain, stepRail, railDirection, railPoint, OPPOSITE_TRAMS, TRAIN_LENGTH } from "@/game/sim/rail";

const idle = { throttle: 0, brake: 0, steer: 0, handbrake: false };
describe("opposite-direction tram fleet", () => {
  for (const line of [0, 1]) {
    it(`adds six opposing services and none in the player's direction on ${line === 0 ? "J" : "K"}`, () => {
      const r = createRail();
      driveTrain(r, line);
      const player = r.trains[r.player!]!, l = r.lines[line]!;
      const others = r.trains.filter((t, i) => t.line === line && i !== r.player);
      expect(others).toHaveLength(OPPOSITE_TRAMS);
      expect(others.length).toBeGreaterThan(1);
      for (const t of others) expect(railDirection(l, t.s)).not.toBe(railDirection(l, player.s));
      for (const t of others) for (const other of others) {
        if (t === other) continue;
        const d = Math.abs(t.s - other.s);
        expect(Math.min(d, l.length - d)).toBeGreaterThan(TRAIN_LENGTH + 10);
      }
      // At each paired station the opposing service really faces the other way.
      const at = l.stations.find((st) => railDirection(l, st.s) === railDirection(l, player.s) &&
        l.stations.some((other) => railDirection(l, other.s) !== railDirection(l, st.s) &&
          Math.hypot(railPoint(l, st.s).x - railPoint(l, other.s).x,
            railPoint(l, st.s).z - railPoint(l, other.s).z) < 12))!;
      const p = railPoint(l, at.s);
      const twin = l.stations.find((st) => railDirection(l, st.s) !== railDirection(l, at.s) &&
        Math.hypot(railPoint(l, st.s).x - p.x, railPoint(l, st.s).z - p.z) < 12)!;
      expect(Math.cos(railPoint(l, twin.s).heading - p.heading)).toBeLessThan(-0.99);
    });
    it(`keeps services opposite after loops, reversing and changing the player's direction on line ${line}`, () => {
      const r = createRail();
      driveTrain(r, line);
      const player = r.trains[r.player!]!, l = r.lines[line]!;
      const others = r.trains.filter((t, i) => t.line === line && i !== r.player);
      const other = others[0]!;
      other.s = player.s;
      other.doors = true;
      stepRail(r, idle, 1 / 60, 0);
      expect(railDirection(l, other.s)).not.toBe(railDirection(l, player.s));
      expect(other.doors).toBe(false);
      const start = other.s;
      for (let n = 0; n < 600; n++) stepRail(r, idle, 1 / 60, n / 60);
      expect(other.s).not.toBe(start);
      player.gear = -1;
      stepRail(r, idle, 1 / 60, 10);
      for (const t of others) expect(railDirection(l, t.s)).not.toBe(railDirection(l, player.s));
      player.s = other.s;
      stepRail(r, idle, 1 / 60, 11);
      for (const t of others) expect(railDirection(l, t.s)).not.toBe(railDirection(l, player.s));
      // A service finishing its opposite run is recycled before its body crosses the boundary.
      const direction = railDirection(l, other.s);
      other.s = ((direction === 0 ? l.directionEnds[1]! : l.directionEnds[0]!) - 20 + l.length) % l.length;
      stepRail(r, idle, 1 / 60, 12);
      expect(railDirection(l, other.s)).not.toBe(railDirection(l, player.s));
      expect(other.s).not.toBe(((direction === 0 ? l.directionEnds[1]! : l.directionEnds[0]!) - 20 + l.length) % l.length);
      for (let n = 0; n < 600; n++) {
        stepRail(r, idle, 1, n + 13);
        for (const t of others) expect(railDirection(l, t.s)).not.toBe(railDirection(l, player.s));
      }
    });
  }
});