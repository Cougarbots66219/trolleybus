import { describe, expect, it } from "vitest";

import { type BusInput, createBus, placeOnWire, selectGear, stepBus } from "@/game/sim/bus";
import { DEWIRE_PENALTY, TOW_PENALTY, actionDewire, actionTow, buildWireNetwork, createGame, startShift, stepGame, turnBack } from "@/game/sim/game";
import { dewire } from "@/game/sim/bus";
import { AVENUES, STREETS, WIRED_AVENUES, WIRED_STREETS, TILES_X, TILES_Z, TILE_W, TILE_H, BOUNDS, tileX, tileZ } from "@/game/sim/world";
import { KERB_MARGIN } from "@/game/sim/network";
import { NAMED_AVENUES, NAMED_STREETS } from "@/game/sim/streets";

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
  it("stays sparse: the first version wired 60% of the roads, and at least 40% of that had to go", () => {
    const share = roadLength(true) / roadLength(false);
    expect(share).toBeLessThan(0.36);
    expect(share).toBeGreaterThan(0.06);
  });
  it("halves the wired roads while keeping all three bus lines connected", () => {
    expect(WIRED_AVENUES).toHaveLength(8);
    expect(WIRED_STREETS).toHaveLength(5);
    const g = createGame();
    expect(g.lines).toHaveLength(3);
    for (const line of g.lines) {
      expect(line.path.length).toBeGreaterThan(0);
      line.path.forEach((id, i) => {
        const edge = g.net.edges[id];
        const next = g.net.edges[line.path[(i + 1) % line.path.length] ?? -1];
        expect(edge).toBeDefined();
        expect(next).toBeDefined();
        expect(edge?.to).toBe(next?.from);
      });
    }
  });
  it("builds corners from straight pieces joined by short curve pieces", () => {
    for (const e of net.edges) {
      if (e.kind !== "left" && e.kind !== "right") continue;
      expect(e.joints.length).toBeGreaterThanOrEqual(3);
      // between two joints the wire runs dead straight for a good stretch
      let longest = 0;
      for (let i = 1; i < e.pts.length; i++) {
        const p = e.pts[i - 1];
        const q = e.pts[i];
        if (p && q && i > 1 && i < e.pts.length - 1) longest = Math.max(longest, Math.hypot(q.x - p.x, q.z - p.z));
      }
      expect(longest).toBeGreaterThan(2);
    }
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

describe("bus lines", () => {
  it("covers a tenfold mirrored city with joined roads and a full-width crosstown line", () => {
    expect(TILES_X.length * TILES_Z.length).toBe(12 * 10);
    expect((BOUNDS.maxX - BOUNDS.minX - 16) * (BOUNDS.maxZ - BOUNDS.minZ - 16)).toBeCloseTo(10 * (4 * TILE_W) * (3 * TILE_H));
    for (const tiles of [TILES_X, TILES_Z]) {
      const place = tiles === TILES_X ? tileX : tileZ;
      const half = tiles === TILES_X ? TILE_W / 2 : TILE_H / 2;
      for (const i of tiles.slice(0, -1)) {
        const edge = i % 2 !== 0 ? -half : half;
        expect(place(i, edge)).toBeCloseTo(place(i + 1, edge));
      }
    }
    const line = createGame(0).lines[0];
    if (!line) throw new Error("no crosstown line");
    const xs = line.stops.map((s) => s.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(4800);
  });
  it("run terminal to terminal across the city, not round one neighbourhood", () => {
    const g = createGame(0);
    const line = g.lines[0];
    if (!line) throw new Error("no line");
    const xs = line.stops.map((s) => s.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(1200);
    expect(g.lines.length).toBeGreaterThanOrEqual(3);
    for (const l of g.lines) {
      expect(l.stops.length).toBeGreaterThanOrEqual(8);
      expect(l.stops[l.tripEnd[0]]?.name).toBe(l.def.termini[1]);
      expect(l.stops[l.tripEnd[1]]?.name).toBe(l.def.termini[0]);
    }
  });

  it("serve the stops in the line's fixed order and end the trip at the far terminal", () => {
    const g = createGame(1);
    // This checks ordered service, not random cars pushing a parked bus away.
    g.traffic.cars = [];
    startShift(g);
    const line = g.lines[1];
    if (!line) throw new Error("no line");
    expect(g.activeStop).toBe(0);
    expect(g.tripStops).toBe(line.tripEnd[0] + 1);
    const order: number[] = [];
    while (g.phase === "driving" && order.length < line.stops.length) {
      const st = g.stops[g.activeStop];
      if (!st) break;
      order.push(g.activeStop);
      // the way to the next stop follows the line's own route
      expect(g.nav.path).not.toBeNull();
      for (const id of g.nav.path?.edges ?? []) expect(line.index.has(id)).toBe(true);
      // pull up at the stop, open the doors, load, close the doors
      placeOnWire(g.bus, g.net, st.edge, st.s - 12);
      g.bus.doorsOpen = true;
      for (let t = 0; t < 30 && g.service.state !== "done"; t += DT) stepGame(g, { ...idle, handbrake: true }, DT);
      g.bus.doorsOpen = false;
      for (let t = 0; t < 5 && g.activeStop === st.id && g.phase === "driving"; t += DT) stepGame(g, { ...idle, handbrake: true }, DT);
    }
    expect(order).toEqual(Array.from({ length: line.tripEnd[0] + 1 }, (_, i) => i));
    expect(g.phase).toBe("summary");
    // the trip back starts where this one ended and finishes at the home terminal
    turnBack(g);
    startShift(g);
    expect(g.activeStop).toBe(line.tripEnd[0] + 1);
    expect(g.tripEnd).toBe(line.stops.length - 1);
  });
});

describe("street names", () => {
  it("give every road its own name", () => {
    const names = [...NAMED_AVENUES, ...NAMED_STREETS].map((r) => r.name);
    expect(names.every((n) => n.length > 0)).toBe(true);
    expect(new Set(names).size).toBe(names.length);
  });
  it("name each stop after the road it is on and the nearest cross street", () => {
    for (const line of createGame(0).lines) {
      line.stops.forEach((st, i) => {
        const [on = "", cross = ""] = st.name.split(" & ");
        const alongAvenue = Math.abs(st.dirZ) > Math.abs(st.dirX);
        const own = (alongAvenue ? NAMED_AVENUES : NAMED_STREETS).find((r) => r.name === on);
        const crossing = (alongAvenue ? NAMED_STREETS : NAMED_AVENUES).find((r) => r.name === cross);
        if (!own || !crossing) throw new Error(`stop "${st.name}" is not named after two roads`);
        // the bus stands on the first road, and no other cross street is nearer than the second
        expect(Math.abs(own.c - (alongAvenue ? st.x : st.z))).toBeLessThan(own.w / 2);
        const at = alongAvenue ? st.z : st.x;
        const nearest = Math.min(...(alongAvenue ? NAMED_STREETS : NAMED_AVENUES).map((r) => Math.abs(r.c - at)));
        expect(Math.abs(crossing.c - at)).toBeCloseTo(nearest);
        // two stops in a row are never announced with the same name
        expect(line.stops[i + 1]?.name).not.toBe(st.name);
      });
    }
  });
});
