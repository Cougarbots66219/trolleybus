import { describe, expect, it } from "vitest";

import { type BusInput, createBus, placeOnWire, selectGear, stepBus } from "@/game/sim/bus";
import {
  DEWIRE_PENALTY,
  TOW_PENALTY,
  actionDewire,
  actionTow,
  buildWireNetwork,
  createGame,
  startShift,
  stepGame,
  turnBack,
} from "@/game/sim/game";
import { dewire } from "@/game/sim/bus";
import {
  AVENUES,
  STREETS,
  TILES_X,
  TILES_Z,
  TILE_W,
  TILE_H,
  BOUNDS,
  tileX,
  tileZ,
} from "@/game/sim/world";
import { KERB_MARGIN } from "@/game/sim/network";
import {
  GREEN,
  RED,
  SIGNAL_CYCLE,
  YELLOW,
  lightAhead,
  signalOffset,
  signalState,
} from "@/game/sim/signals";
import { createTraffic, stepTraffic } from "@/game/sim/traffic";
import { BUS_LANE_HALF_WIDTH, isBusLane } from "@/game/sim/buslanes";
import { buildTrafficNetwork } from "@/game/sim/game";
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
    // Isolate braking and lateness from unrelated traffic collision penalties.
    g.traffic.cars = [];
    g.streetLife.walkers = [];
    startShift(g);
    g.earnings = 50;
    g.passengers = 30;
    for (let t = 0; t < 6; t += DT) stepGame(g, { ...idle, throttle: 1 }, DT);
    for (let t = 0; t < 600; t += DT * 4)
      stepGame(g, { ...idle, brake: 1, handbrake: true }, DT * 4);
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
  it("stays sparse: the first version wired 60% of the roads, and at least 40% of that had to go", () => {
    const span = (r: typeof AVENUES) => (r[r.length - 1]?.c ?? 0) - (r[0]?.c ?? 0);
    const allRoads = AVENUES.length * span(STREETS) + STREETS.length * span(AVENUES);
    // every wired road carries a wire each way
    const wiredRoads =
      net.edges
        .filter((e) => e.kind === "lane" || e.kind === "straight")
        .reduce((sum, e) => sum + e.len, 0) / 2;
    expect(wiredRoads / allRoads).toBeLessThan(0.36);
    expect(wiredRoads).toBeGreaterThan(10000);
  });
  it("wires only the roads the lines run along, and keeps every line connected", () => {
    const g = createGame();
    expect(g.lines).toHaveLength(4);
    const used = new Set(g.lines.flatMap((l) => l.path));
    for (const e of g.net.edges) if (e.kind === "lane") expect(used.has(e.id)).toBe(true);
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
        if (p && q && i > 1 && i < e.pts.length - 1)
          longest = Math.max(longest, Math.hypot(q.x - p.x, q.z - p.z));
      }
      expect(longest).toBeGreaterThan(2);
    }
  });
  it("keeps every right-turn wire over the road, clear of the kerb corner", () => {
    const roads = (list: typeof AVENUES) => list;
    let turns = 0;
    for (const e of net.edges) {
      if (e.kind !== "right") continue;
      if (e.junction === -1) {
        const terminal = createGame().terminals.find((t) => t.edges.includes(e.id));
        if (!terminal) throw new Error("Terminal wire missing its plaza");
        expect(terminal.edges).toContain(e.id);
        for (const p of e.pts) {
          expect(p.x).toBeGreaterThanOrEqual(terminal.site.minX);
          expect(p.x).toBeLessThanOrEqual(terminal.site.maxX);
          expect(p.z).toBeGreaterThanOrEqual(terminal.site.minZ);
          expect(p.z).toBeLessThanOrEqual(812.3);
        }
        continue;
      }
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
    expect((BOUNDS.maxX - BOUNDS.minX - 16) * (BOUNDS.maxZ - BOUNDS.minZ - 16)).toBeCloseTo(
      10 * (4 * TILE_W) * (3 * TILE_H),
    );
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
      for (let t = 0; t < 30 && g.service.state !== "done"; t += DT)
        stepGame(g, { ...idle, handbrake: true }, DT);
      g.bus.doorsOpen = false;
      for (let t = 0; t < 5 && g.activeStop === st.id && g.phase === "driving"; t += DT)
        stepGame(g, { ...idle, handbrake: true }, DT);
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

describe("Muni-style lines", () => {
  it("are long and thin: out along one main road and back along the same road", () => {
    for (const line of createGame(0).lines) {
      const xs = line.stops.map((s) => s.x);
      const zs = line.stops.map((s) => s.z);
      const w = Math.max(...xs) - Math.min(...xs);
      const h = Math.max(...zs) - Math.min(...zs);
      expect(Math.max(w, h)).toBeGreaterThan(2000);
      expect(Math.min(w, h)).toBeLessThan(400);
      expect(Math.max(w, h) / Math.max(1, Math.min(w, h))).toBeGreaterThan(5);
      // the trip back runs along the same corridor as the trip out
      const out = line.stops.filter((s) => s.trip === 0);
      for (const s of line.stops.filter((s) => s.trip === 1))
        expect(Math.min(...out.map((o) => Math.hypot(o.x - s.x, o.z - s.z)))).toBeLessThan(450);
      expect(line.stops.filter((s) => s.trip === 0).length).toBeGreaterThanOrEqual(8);
    }
  });
  it("turn several times on the way instead of running dead straight", () => {
    const g = createGame(0);
    for (const line of g.lines) {
      const out = line.path.slice(0, line.index.get(line.stops[line.tripEnd[0]]?.edge ?? -1) ?? 0);
      const turns = out.filter((id) =>
        ["left", "right"].includes(g.net.edges[id]?.kind ?? ""),
      ).length;
      expect(turns).toBeGreaterThanOrEqual(8);
    }
  });
  it("are called after the main road they run along", () => {
    for (const line of createGame(0).lines)
      expect(line.stops[0]?.name.startsWith(line.def.name)).toBe(true);
  });
});

describe("painted bus lanes", () => {
  it("are painted on some of the wired main streets, not all, and never where cars drive", () => {
    const lanes = net.edges.filter((e) => e.kind === "lane");
    const painted = lanes.filter(isBusLane);
    expect(painted.length).toBeGreaterThan(10);
    expect(painted.length).toBeLessThan(lanes.length * 0.6);
    const tnet = buildTrafficNetwork();
    for (const e of painted.slice(0, 20)) {
      const a = e.pts[0];
      if (!a) continue;
      // the nearest car lane running the same way keeps clear of the paint
      const alongX = e.heading % 2 === 1;
      const gaps = tnet.edges
        .filter((t) => t.kind === "lane" && t.heading === e.heading)
        .map((t) => Math.abs(alongX ? (t.pts[0]?.z ?? 0) - a.z : (t.pts[0]?.x ?? 0) - a.x));
      expect(Math.min(...gaps)).toBeGreaterThan(BUS_LANE_HALF_WIDTH + 1);
    }
  });
});

describe("stoplights", () => {
  it("never show green or yellow both ways at once, and give each way its turn", () => {
    const seen = new Set<number>();
    for (let t = 0; t < SIGNAL_CYCLE; t += 0.1) {
      const avenue = signalState(t, 5, true);
      const street = signalState(t, 5, false);
      expect(avenue === RED || street === RED).toBe(true);
      seen.add(avenue * 10 + street);
    }
    expect(seen.has(GREEN * 10 + RED)).toBe(true);
    expect(seen.has(RED * 10 + GREEN)).toBe(true);
    expect(seen.has(YELLOW * 10 + RED)).toBe(true);
  });
  it("hold cars at a red light and let them go on green", () => {
    const tnet = buildTrafficNetwork();
    const traffic = createTraffic(tnet, 1);
    const car = traffic.cars[0];
    // a lane that leads to a crossing with a stoplight: side-street crossings have stop signs instead
    const lane = tnet.edges.find(
      (e) =>
        e.kind === "lane" &&
        e.heading === 1 &&
        e.len > 60 &&
        traffic.controls[tnet.edges[tnet.nodes[e.to]?.out[0] ?? -1]?.junction ?? -1] === "signal",
    );
    if (!car || !lane) throw new Error("no car or lane");
    const junction = tnet.edges[tnet.nodes[lane.to]?.out[0] ?? -1]?.junction ?? -1;
    const offset = traffic.offsets[junction] ?? 0;
    // a moment when the street's light has just turned red
    let red = 0;
    while (signalState(red, offset, false) !== RED || signalState(red - 0.1, offset, false) === RED)
      red += 0.1;
    car.edge = lane.id;
    car.s = lane.len - 30;
    car.v = 8;
    car.next = -1;
    for (let t = 0; t < 12; t += DT) stepTraffic(traffic, DT, [], red + t);
    expect(car.edge).toBe(lane.id);
    expect(car.v).toBeLessThan(0.1);
    let green = red;
    while (signalState(green, offset, false) !== GREEN) green += 0.1;
    for (let t = 0; t < 8; t += DT) stepTraffic(traffic, DT, [], green + t);
    expect(car.edge).not.toBe(lane.id);
  });
  it("only warn a driver who runs a red light: no money is taken", () => {
    const g = createGame(0);
    g.traffic.cars = [];
    startShift(g);
    g.earnings = 50;
    const lane = g.net.edges.find((e) => e.kind === "lane" && e.heading === 1 && e.len > 80);
    if (!lane) throw new Error("no lane");
    placeOnWire(g.bus, g.net, lane.id, lane.len - 40);
    const ahead = lightAhead(g.bus.x + 8.6, g.bus.z, 1, 0, 0);
    if (!ahead) throw new Error("no stoplight ahead");
    // find the crossing's cycle and start the clock while its street light is red
    const end = lane.pts[lane.pts.length - 1];
    const cross = g.traffic.net.junctions
      .filter((j) => Math.abs(j.z - (end?.z ?? 0)) < 12 && j.x > (end?.x ?? 0))
      .sort((p, q) => p.x - q.x)[0];
    if (!cross) throw new Error("no crossing");
    let t0 = 0;
    while (
      signalState(t0, signalOffset(cross.x, cross.z), false) !== RED ||
      signalState(t0 - 0.1, signalOffset(cross.x, cross.z), false) === RED
    )
      t0 += 0.1;
    g.clock = t0 + 2;
    for (let t = 0; t < 10 && g.redLights === 0; t += DT) stepGame(g, { ...idle, throttle: 1 }, DT);
    expect(g.redLights).toBe(1);
    expect(g.light).not.toBeNull();
    expect(g.earnings).toBe(50);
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
        // an indoor bay keeps the name of the street the hall opens onto, whichever way the bay faces
        const alongAvenue = st.transitBay
          ? NAMED_AVENUES.some((r) => r.name === on)
          : Math.abs(st.dirZ) > Math.abs(st.dirX);
        const own = (alongAvenue ? NAMED_AVENUES : NAMED_STREETS).find((r) => r.name === on);
        const crossing = (alongAvenue ? NAMED_STREETS : NAMED_AVENUES).find(
          (r) => r.name === cross,
        );
        if (!own || !crossing) throw new Error(`stop "${st.name}" is not named after two roads`);
        if (st.transitBay) {
          const terminal = createGame().terminals.find((t) => t.name === st.transitCenter);
          expect(st.name).toBe(terminal?.streetName);
          expect(terminal?.bays.some((b) => b.stop.key === st.key)).toBe(true);
          return;
        }
        // the bus stands on the first road, and no other cross street is nearer than the second
        expect(Math.abs(own.c - (alongAvenue ? st.x : st.z))).toBeLessThan(own.w / 2);
        const at = alongAvenue ? st.z : st.x;
        const nearest = Math.min(
          ...(alongAvenue ? NAMED_STREETS : NAMED_AVENUES).map((r) => Math.abs(r.c - at)),
        );
        expect(Math.abs(crossing.c - at)).toBeCloseTo(nearest);
        // two stops in a row are never announced with the same name
        expect(line.stops[i + 1]?.name).not.toBe(st.name);
      });
    }
  });
});
