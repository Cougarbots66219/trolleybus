import { describe, expect, it } from "vitest";
import {
  createRail,
  continueTrain,
  driveTrain,
  RAIL_ARRIVAL_EVERY,
  RAIL_PLATFORM_CROWD,
  stepRail,
  trainDoors,
  tramBoarding,
  TRAM_CAPACITY,
} from "@/game/sim/rail";
import { createGame, FARE, stepGame } from "@/game/sim/game";

const idle = { throttle: 0, brake: 1, steer: 0, handbrake: false };
const run = (r: ReturnType<typeof createRail>, seconds: number) => {
  for (let n = 0; n < seconds * 20; n++) stepRail(r, idle, 1 / 20, n / 20);
};
/** The player's tram, standing at its next station. */
function atNextStation(line = 0) {
  const r = createRail();
  driveTrain(r, line);
  const t = r.trains[r.player!]!,
    l = r.lines[line]!,
    st = l.stations[t.next]!;
  t.s = st.s;
  t.v = 0;
  return { r, t, l, st };
}
describe("tram passengers", () => {
  it("emits the bus fare event only when a passenger actually boards the player's tram", () => {
    const g = createGame();
    driveTrain(g.rail, 0);
    g.mode = "train";
    g.phase = "driving";
    g.traffic.cars = [];
    const t = g.rail.trains[g.rail.player!]!;
    const st = g.rail.lines[t.line]!.stations[t.next]!;
    t.s = st.s;
    st.waiting = 2;
    trainDoors(g.rail);
    g.fx = [];
    stepGame(g, idle, 0.31);
    expect(t.earnings).toBe(2.9);
    expect(g.fx.filter((fx) => fx === "fare")).toHaveLength(1);
    g.fx = [];
    stepGame(g, idle, 0.31);
    expect(t.earnings).toBe(5.8);
    expect(g.fx.filter((fx) => fx === "fare")).toHaveLength(1);
    g.fx = [];
    stepGame(g, idle, 0.31);
    expect(g.fx.filter((fx) => fx === "fare")).toHaveLength(0);
  });
  it("collects the bus fare once for each passenger who boards, not when doors open or riders alight", () => {
    const { r, t, st } = atNextStation();
    t.passengers = 20;
    st.waiting = 6;
    expect(FARE).toBe(2.9);
    expect(t.earnings).toBe(0);
    trainDoors(r);
    expect(t.earnings).toBe(0);
    run(r, 1);
    expect(t.earnings).toBe(0); // Still alighting.
    run(r, 6);
    expect(t.carried).toBe(6);
    expect(t.earnings).toBe(17.4);
    run(r, 1);
    expect(t.earnings).toBe(17.4); // No double charge with open doors.
    trainDoors(r);
    t.complete = true;
    continueTrain(r);
    expect(t.earnings).toBe(17.4);
    driveTrain(r, 0);
    expect(r.trains[r.player!]!.earnings).toBe(0);
  });
  it("has people waiting on every platform, and more keep arriving up to a full platform", () => {
    const r = createRail();
    for (const l of r.lines) for (const st of l.stations) expect(st.waiting).toBeGreaterThan(0);
    const st = r.lines[0]!.stations[3]!;
    st.waiting = 0;
    r.trains.forEach((t) => (t.complete = true));
    run(r, RAIL_ARRIVAL_EVERY * 2 + 1);
    expect(st.waiting).toBe(2);
    run(r, RAIL_ARRIVAL_EVERY * 30);
    expect(st.waiting).toBe(RAIL_PLATFORM_CROWD);
  });
  it("boards the people waiting when the doors open, and keeps the doors open until they are on", () => {
    const { r, t, st } = atNextStation();
    st.waiting = 6;
    expect(trainDoors(r)).toBe(true);
    run(r, 0.5);
    expect(tramBoarding(t)).toBe(true);
    // Not while people are still stepping in.
    t.dwell = 10;
    expect(trainDoors(r)).toBe(false);
    run(r, 6);
    expect(t.passengers).toBe(6);
    expect(t.carried).toBe(6);
    expect(st.waiting).toBeLessThanOrEqual(1);
    expect(tramBoarding(t)).toBe(false);
    expect(trainDoors(r)).toBe(true);
    expect(t.doors).toBe(false);
  });
  it("lets some riders off at an ordinary stop before others get on", () => {
    const { r, t, st } = atNextStation();
    expect(st.terminal).toBe(false);
    t.passengers = 20;
    st.waiting = 3;
    trainDoors(r);
    expect(t.toAlight).toBe(7);
    run(r, 1);
    // Getting off comes first.
    expect(t.passengers).toBeLessThan(20);
    expect(st.waiting).toBeGreaterThanOrEqual(3);
    run(r, 6);
    expect(t.passengers).toBe(20 - 7 + 3);
  });
  it("empties the tram at the end of the line", () => {
    const { r, t, l } = atNextStation();
    t.next = l.stations.findIndex((s) => s.terminal);
    const st = l.stations[t.next]!;
    t.s = st.s;
    t.passengers = 30;
    st.waiting = 0;
    trainDoors(r);
    expect(t.toAlight).toBe(30);
    run(r, 12);
    expect(t.passengers).toBe(0);
  });
  it("never takes on more people than the tram holds", () => {
    const { r, t, st } = atNextStation();
    t.passengers = TRAM_CAPACITY;
    st.waiting = 12;
    trainDoors(r);
    run(r, 30);
    expect(t.passengers).toBeLessThanOrEqual(TRAM_CAPACITY);
    expect(t.passengers).toBeGreaterThan(TRAM_CAPACITY - 53);
  });
  it("automatic trams pick people up as they go round", () => {
    const r = createRail();
    for (let n = 0; n < 20 * 900; n++) stepRail(r, idle, 1 / 20, n / 20);
    expect(r.trains.every((t) => t.carried > 0)).toBe(true);
    for (const t of r.trains) expect(t.earnings).toBe(Math.round(t.carried * FARE * 100) / 100);
  });
});
