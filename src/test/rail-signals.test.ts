import { describe, expect, it } from "vitest";
import {
  createRail,
  driveTrain,
  railCurve,
  railPoint,
  stepRail,
} from "@/game/sim/rail";
import {
  GREEN,
  lightAhead,
  RED,
  SIGNAL_WINDOWS,
  signalOffset,
  VEHICLE_HALF,
  YELLOW,
} from "@/game/sim/signals";

const idle = { throttle: 1, brake: 0, steer: 0, handbrake: false };

describe("tram stoplights", () => {
  it("lets the player proceed on yellow, green or red without automatic braking", () => {
    const r = createRail();
    driveTrain(r, 1);
    const t = r.trains[r.player!]!;
    const l = r.lines[t.line]!;
    r.trains = [t];
    r.player = 0;

    let found:
      | { s: number; dist: number; crossing: { x: number; z: number }; alongAvenue: boolean }
      | undefined;
    for (let s = 0; s < l.length && !found; s += 5) {
      const p = railPoint(l, s);
      if (p.y < -0.2 || railCurve(l, s) || railCurve(l, s + 35)) continue;
      const alongAvenue = Math.abs(Math.cos(p.heading)) > Math.abs(Math.sin(p.heading));
      const light = lightAhead(p.x, p.z, Math.sin(p.heading), Math.cos(p.heading), 0, false);
      if (light?.crossing && light.dist >= 45 && light.dist <= 65)
        found = { s, dist: light.dist, crossing: light.crossing, alongAvenue };
    }
    expect(found).toBeDefined();
    const spot = found!;
    const p = railPoint(l, spot.s);
    const fx = Math.sin(p.heading),
      fz = Math.cos(p.heading);
    t.next = l.stations.findIndex((st) => {
      const gap = ((st.s - spot.s + l.length * 1.5) % l.length) - l.length / 2;
      return gap > 150;
    });
    expect(t.next).toBeGreaterThanOrEqual(0);

    const offset = signalOffset(spot.crossing.x, spot.crossing.z);
    const phaseShift = spot.alongAvenue ? 0 : VEHICLE_HALF;
    const yellowClock = SIGNAL_WINDOWS.yellow[0] + 0.5 + phaseShift - offset;
    const greenClock = SIGNAL_WINDOWS.green[0] + 0.5 + phaseShift - offset;
    const redClock = SIGNAL_WINDOWS.yellow[1] + 0.1 + phaseShift - offset;
    expect(lightAhead(p.x, p.z, fx, fz, yellowClock, false)?.state).toBe(YELLOW);
    expect(lightAhead(p.x, p.z, fx, fz, greenClock, false)?.state).toBe(GREEN);
    expect(lightAhead(p.x, p.z, fx, fz, redClock, false)?.state).toBe(RED);

    const run = (clock: number, advanceClock: boolean, steps = 80) => {
      t.s = spot.s;
      t.v = 0;
      t.gear = 1;
      t.doors = false;
      t.complete = false;
      for (let n = 0; n < steps; n++)
        stepRail(r, idle, 0.1, clock + (advanceClock ? n * 0.1 : 0));
      return { speed: t.v, travelled: t.s - spot.s };
    };
    const yellow = run(yellowClock, false);
    const green = run(greenClock, false);
    // Holding the phase still isolates the vehicle rule from the signal timer.
    expect(yellow.speed).toBeGreaterThan(0);
    expect(yellow.speed).toBeCloseTo(green.speed, 8);
    expect(yellow.travelled).toBeCloseTo(green.travelled, 8);

    const red = run(redClock, true, 150);
    expect(red.speed).toBeGreaterThan(0);
    expect(red.travelled).toBeGreaterThan(spot.dist);
  });
});
