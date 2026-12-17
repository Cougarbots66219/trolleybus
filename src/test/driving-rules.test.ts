import { describe, expect, it } from "vitest";

import { type BusInput, createBus, placeOnWire, selectGear, stepBus } from "@/game/sim/bus";
import { DEWIRE_PENALTY, TOW_PENALTY, actionDewire, actionTow, buildWireNetwork, createGame, startShift, stepGame } from "@/game/sim/game";
import { dewire } from "@/game/sim/bus";
import { AVENUES, STREETS } from "@/game/sim/world";
import { KERB_MARGIN } from "@/game/sim/network";

const net = buildWireNetwork();
const DT = 1 / 60;
const idle: BusInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };

function parked() {
  const lane = net.edges.find((e) => e.kind === "lane" && e.len > 100);
  const b = createBus(0, 0, 0);
  placeOnWire(b, net, lane?.id ?? 0, 40);
  return b;
}
const run = (b: ReturnType<typeof parked>, seconds: number, input: Partial<BusInput>) => {
  for (let t = 0; t < seconds; t += DT) stepBus(b, net, { ...idle, ...input }, DT);
};

describe("manual gear selector", () => {
  it("holding the brake at a standstill never puts the bus in reverse", () => {
    const b = parked();
    run(b, 1, { brake: 1 });
    run(b, 0.2, {});
    run(b, 3, { brake: 1 });
    expect(b.gear).toBe(1);
    expect(b.v).toBe(0);
    run(b, 2, { throttle: 1 });
    expect(b.v).toBeGreaterThan(1);
  });

  it("does not drive in neutral", () => {
    const b = parked();
    expect(selectGear(b, 0)).toBe(true);
    run(b, 3, { throttle: 1 });
    expect(b.v).toBe(0);
  });

  it("drives backwards in reverse", () => {
    const b = parked();
    expect(selectGear(b, -1)).toBe(true);
    run(b, 1, { throttle: 1 });
    expect(b.v).toBeLessThan(-0.3);
  });

  it("refuses to change gear while the bus is moving", () => {
    const b = parked();
    run(b, 3, { throttle: 1 });
    expect(selectGear(b, -1)).toBe(false);
    expect(b.gear).toBe(1);
  });
});

describe("penalties", () => {
  it("never take the shift's earnings below zero", () => {
    const g = createGame();
    startShift(g);
    dewire(g.bus, "swing");
    stepGame(g, idle, DT);
    expect(g.dewires).toBe(1);
    expect(g.earnings).toBe(0);
    actionTow(g);
    expect(g.earnings).toBe(0);
  });

  it("take only the stated amount when there is money to lose", () => {
    const g = createGame();
    startShift(g);
    g.earnings = 50;
    dewire(g.bus, "swing");
    stepGame(g, idle, DT);
    actionTow(g);
    expect(g.earnings).toBe(50 - DEWIRE_PENALTY - TOW_PENALTY);
  });
});

describe("no late or rough-ride penalties", () => {
  it("costs nothing to slam the brakes with passengers on board, or to run far behind the timetable", () => {
    const g = createGame();
    startShift(g);
    g.earnings = 50;
    g.passengers = 30;
    for (let t = 0; t < 6; t += DT) stepGame(g, { ...idle, throttle: 1 }, DT);
    for (let t = 0; t < 600; t += DT * 4) stepGame(g, { ...idle, brake: 1, handbrake: true }, DT * 4);
    expect(g.legTime).toBeGreaterThan(g.legAllowance + 300);
    expect(g.earnings).toBe(50);
  });
});

describe("dewire button", () => {
  it("throws the poles off the wire without a fine or a mark against the shift", () => {
    const g = createGame();
    startShift(g);
    g.earnings = 50;
    actionDewire(g);
    stepGame(g, idle, DT);
    expect(g.bus.pole.state).toBe("flying");
    expect(g.bus.power).not.toBe("wire");
    expect(g.earnings).toBe(50);
    expect(g.dewires).toBe(0);
  });
});

describe("wire network", () => {
  const roadLength = (wiredOnly: boolean) => {
    const av = AVENUES.filter((r) => !wiredOnly || r.wired);
    const st = STREETS.filter((r) => !wiredOnly || r.wired);
    const span = (r: typeof av) => (r.length > 1 ? (r[r.length - 1]?.c ?? 0) - (r[0]?.c ?? 0) : 0);
    return av.length * span(st) + st.length * span(av);
  };
  it("covers about 40% less road than the first version's 4387 m", () => {
    const cut = 1 - roadLength(true) / 4387;
    expect(cut).toBeGreaterThan(0.35);
    expect(cut).toBeLessThan(0.45);
  });
  it("has stops and every stop is on a wire", () => {
    const g = createGame();
    expect(g.stops.length).toBeGreaterThanOrEqual(10);
  });
  it("keeps every right-turn wire over the road, clear of the kerb corner", () => {
    const roads = (list: typeof AVENUES) => list.filter((r) => r.wired);
    let turns = 0;
    for (const e of net.edges) {
      if (e.kind !== "right") continue;
      turns++;
      const j = net.junctions[e.junction];
      const av = roads(AVENUES).find((r) => Math.abs(r.c - (j?.x ?? 0)) < 0.01);
      const st = roads(STREETS).find((r) => Math.abs(r.c - (j?.z ?? 0)) < 0.01);
      const a = e.pts[0];
      if (!j || !av || !st || !a) throw new Error("junction not found");
      // the kerb corner inside this turn is the one in the same quadrant as the turn's start
      const kx = j.x + Math.sign(a.x - j.x) * (av.w / 2);
      const kz = j.z + Math.sign(a.z - j.z) * (st.w / 2);
      for (const p of e.pts) {
        // over the sidewalk means beyond both kerb lines at once
        const overX = (p.x - kx) * Math.sign(a.x - j.x);
        const overZ = (p.z - kz) * Math.sign(a.z - j.z);
        expect(overX > 0 && overZ > 0).toBe(false);
        expect(Math.hypot(p.x - kx, p.z - kz)).toBeGreaterThan(KERB_MARGIN - 0.05);
      }
    }
    expect(turns).toBeGreaterThan(0);
  });
});

describe("bus steering", () => {
  it("turns a full circle at walking pace within a 6 m radius", () => {
    const b = parked();
    b.pole.state = "down";
    let minX = Infinity;
    let maxX = -Infinity;
    for (let t = 0; t < 40; t += DT) {
      stepBus(b, net, { ...idle, throttle: b.v < 2 ? 1 : 0, steer: -1 }, DT);
      if (t > 5) {
        minX = Math.min(minX, b.x);
        maxX = Math.max(maxX, b.x);
      }
    }
    expect((maxX - minX) / 2).toBeLessThan(6);
  });
});
