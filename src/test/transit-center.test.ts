import { describe, expect, it } from "vitest";
import { createGame, startShift, stepGame, stopNeeded, mayPassStop } from "@/game/sim/game";
import { placeOnWire } from "@/game/sim/bus";
import { findPath, pointAt } from "@/game/sim/network";
import { roadMarkings } from "@/game/sim/roadmarkings";
import { GREEN, RED, signalState, pedestrianState } from "@/game/sim/signals";
import { createStreetLife, stepStreetLife } from "@/game/sim/streetlife";
import { createTraffic, recycleTraffic, stepTraffic } from "@/game/sim/traffic";
import {
  AVENUES,
  STREETS,
  OBSTACLES,
  TERMINAL_SITE,
  TERMINAL_WALLS,
  overlapsTerminal,
} from "@/game/sim/world";
import { HALF_WIDTH } from "@/game/sim/bus";
import { TERMINAL_CEILING, terminalAccessAreas } from "@/game/sim/terminal";
import { WIRE_HEIGHT } from "@/game/sim/bus";
import { isBusLane } from "@/game/sim/buslanes";
import { railTransitLanes } from "@/game/sim/rail";

describe("off-street terminal", () => {
  it("provides exactly two centers with a wired bay for every line", () => {
    const g = createGame();
    expect(g.terminals).toHaveLength(2);
    expect(g.terminals[1]?.bays.map((b) => b.line)).toEqual(["1", "22"]);
    expect(g.terminals.flatMap((t) => t.bays.map((b) => b.line)).sort()).toEqual(
      g.lines.map((l) => l.def.id).sort(),
    );
    for (const line of g.lines) {
      expect(line.stops.some((s) => !!s.transitCenter)).toBe(true);
      for (let i = 0; i < line.path.length; i++)
        expect(g.net.edges[line.path[i] ?? -1]?.to).toBe(
          g.net.edges[line.path[(i + 1) % line.path.length] ?? -1]?.from,
        );
      for (const stop of line.stops) expect(line.path).toContain(stop.edge);
    }
  });
  it("guides line 1 into and back out of its new center along its connected route", () => {
    const g = createGame(0, 1);
    g.traffic.cars = [];
    g.streetLife.walkers = [];
    startShift(g);
    const stop = g.stops.find((s) => s.transitCenter === "Market Transit Center");
    if (!stop) throw new Error("Missing Market bay");
    g.activeStop = g.stops.indexOf(stop);
    const bay = g.terminals[1]?.bays.find((b) => b.line === "1");
    if (!bay) throw new Error("Missing line 1 loop");
    const call = g.activeStop;
    const served = bay.path.indexOf(stop.edge);
    for (const [k, id] of bay.path.entries()) {
      // once the bay is behind the bus, the way out is the way to the next stop
      g.activeStop = k > served ? call + 1 : call;
      placeOnWire(g.bus, g.net, id, 1);
      stepGame(g, { throttle: 0, brake: 0, steer: 0, handbrake: true }, 0.3);
      expect(g.nav.path).not.toBeNull();
      for (const e of g.nav.path?.edges ?? []) expect(g.lines[0]?.path).toContain(e);
    }
  });
  it("provides separate wired bays for 14 and 30, connected to each line", () => {
    const g = createGame();
    expect(g.terminal.bays.map((b) => b.line)).toEqual(["14", "30"]);
    expect(new Set(g.terminal.bays.map((b) => b.stop.edge)).size).toBe(2);
    for (const bay of g.terminal.bays) {
      const line = g.lines.find((l) => l.def.id === bay.line);
      if (!line) throw new Error("Missing terminal route");
      expect(bay.stop.z).toBeLessThan(TERMINAL_SITE.maxZ - 10);
      expect(line.stops).toContain(bay.stop);
      for (const id of bay.path) expect(line.index.has(id)).toBe(true);
      const entry = bay.path[0],
        exit = bay.path[bay.path.length - 1];
      if (entry === undefined || exit === undefined) throw new Error("Missing terminal driveway");
      expect(findPath(g.net, entry, 0, bay.stop.edge, bay.stop.s)).not.toBeNull();
      expect(findPath(g.net, bay.stop.edge, bay.stop.s, exit, 1)).not.toBeNull();
      expect(g.net.edges[entry]?.kind).toBe("right");
      expect(g.net.edges[exit]?.kind).toBe("right");
    }
    expect(OBSTACLES.filter((o) => !TERMINAL_WALLS.includes(o)).some(overlapsTerminal)).toBe(false);
  });
  it("boards passengers in each bay without colliding with former buildings", () => {
    for (const index of [0, 1, 2, 3]) {
      const g = createGame(index, index === 1 ? 1 : 0);
      g.traffic.cars = [];
      g.streetLife.walkers = [];
      startShift(g);
      g.activeStop = g.stops.findIndex((s) => !!s.transitBay);
      const st = g.stops[g.activeStop];
      if (!st) throw new Error("Missing bay");
      st.waiting = 2;
      g.request.will = false;
      placeOnWire(g.bus, g.net, st.edge, st.s - 12);
      g.bus.doorsOpen = true;
      for (let t = 0; t < 8; t += 1 / 60)
        stepGame(g, { throttle: 0, brake: 0, steer: 0, handbrake: true }, 1 / 60);
      expect(g.inZone).toBe(true);
      expect(g.service.state).toBe("done");
      expect(g.passengers).toBe(2);
      expect(g.crashes).toBe(0);
      expect(g.bus.pole.state).toBe("wire");
    }
  });
});

describe("transit center halls", () => {
  it("clears the full width of every entry and exit across the sidewalk and street median", () => {
    const g = createGame();
    for (const t of g.terminals) {
      const areas = terminalAccessAreas(t, g.net);
      expect(areas.length).toBeGreaterThanOrEqual(2);
      for (const id of t.edges) {
        const e = g.net.edges[id]!;
        if (e.kind !== "left" && e.kind !== "right") continue;
        for (const p of e.pts.filter((p) => p.z >= t.site.maxZ)) {
          for (const side of [-3.4, 0, 3.4]) {
            const x = p.x + side;
            expect(
              areas.some((a) => x >= a.minX && x <= a.maxX && p.z >= a.minZ && p.z <= a.maxZ),
            ).toBe(true);
          }
        }
      }
    }
  });
  it("are walled buildings whose wired roads stay clear of the walls and pass through the doors", () => {
    const g = createGame();
    expect(TERMINAL_CEILING).toBeGreaterThan(WIRE_HEIGHT + 0.5);
    for (const t of g.terminals) {
      const walls = TERMINAL_WALLS.filter(overlapsTerminal).filter(
        (w) => w.minX >= t.site.minX && w.maxX <= t.site.maxX,
      );
      expect(walls.length).toBeGreaterThanOrEqual(6);
      for (const w of walls) expect(OBSTACLES).toContain(w);
      const at = { x: 0, z: 0, tx: 0, tz: 0 };
      for (const id of t.edges) {
        const e = g.net.edges[id];
        if (!e) throw new Error("Missing terminal edge");
        for (let s = 0; s <= e.len; s += 0.5) {
          pointAt(e, s, at);
          for (const w of walls) {
            const dx = Math.max(w.minX - at.x, 0, at.x - w.maxX),
              dz = Math.max(w.minZ - at.z, 0, at.z - w.maxZ);
            expect(Math.hypot(dx, dz)).toBeGreaterThan(HALF_WIDTH + 2);
          }
        }
      }
    }
  });
  it("leaves each bay without an S-bend: a long straight, one wide right curve, then room before the crossing", () => {
    const g = createGame();
    for (const t of g.terminals)
      for (const bay of t.bays) {
        const edges = bay.path.map((id) => g.net.edges[id]);
        const out = edges.slice(edges.findIndex((e) => e?.id === bay.stop.edge) + 1);
        const exit = out[out.length - 1];
        expect(exit?.kind).toBe("right");
        // a quarter turn of 10 m radius, where the first layout had 8 m
        expect(exit?.len).toBeGreaterThan(((10 * Math.PI) / 2) * 0.97);
        // straight road between the last left curve (if any) and the turn onto the street
        const before = out.slice(0, -1).reverse();
        const k = before.findIndex((e) => e?.kind !== "lane");
        const run = before
          .slice(0, k < 0 ? before.length : k)
          .reduce((n, e) => n + (e?.len ?? 0), 0);
        const stopRun = k < 0 ? (g.net.edges[bay.stop.edge]?.len ?? 0) - bay.stop.s : 0;
        expect(run + stopRun).toBeGreaterThanOrEqual(17);
        // and the street lane it joins runs on before the next crossing
        const street =
          g.net.edges[
            g.net.nodes[exit?.to ?? -1]?.out.find((id) => g.net.edges[id]?.kind === "lane") ?? -1
          ];
        expect(street?.len).toBeGreaterThanOrEqual(10);
      }
  });
});

describe("transit center calls", () => {
  it("requires a stopped, completed door service at every transit center, even when empty", () => {
    for (const index of [0, 1, 2, 3]) {
      const g = createGame(index, index === 3 ? 0 : 1);
      g.traffic.cars = [];
      g.streetLife.walkers = [];
      startShift(g);
      g.activeStop = g.stops.findIndex((s) => !!s.transitBay);
      const st = g.stops[g.activeStop];
      if (!st) throw new Error("Missing transit center bay");
      const active = g.activeStop;
      st.waiting = 0;
      g.passengers = 0;
      g.request.will = false;
      const input = { throttle: 0, brake: 0, steer: 0, handbrake: true };
      const tick = (seconds: number) => {
        for (let t = 0; t < seconds; t += 1 / 60) stepGame(g, input, 1 / 60);
      };
      placeOnWire(g.bus, g.net, st.edge, st.s + 10);
      tick(0.1);
      expect(mayPassStop(g)).toBe(false);
      expect(g.activeStop).toBe(active);
      placeOnWire(g.bus, g.net, st.edge, st.s - 12);
      g.bus.v = 2;
      g.bus.doorsOpen = true;
      g.bus.doors = 1;
      tick(1 / 60);
      expect(g.inZone).toBe(true);
      expect(g.service.state).toBe("idle");
      placeOnWire(g.bus, g.net, st.edge, st.s + 10);
      // Starting service then leaving early must not count as a TC call.
      g.service = { state: "alighting", timer: 0, toAlight: 0, toBoard: 0 };
      g.bus.doorsOpen = false;
      g.bus.doors = 0;
      tick(0.1);
      expect(g.activeStop).toBe(active);
      expect(g.served).toBe(0);
      // Return to the bay and finish service, even with nobody aboard or waiting.
      placeOnWire(g.bus, g.net, st.edge, st.s - 12);
      g.bus.doorsOpen = true;
      tick(3);
      expect(g.inZone).toBe(true);
      expect(g.service.state).toBe("done");
      expect(g.activeStop).toBe(active);
      g.bus.doorsOpen = false;
      tick(2);
      expect(g.served).toBe(1);
      expect(g.activeStop).not.toBe(active);
    }
  });
  it("keeps every line on its own corridor: no long detour between two stops, a center included", () => {
    const g = createGame();
    for (const line of g.lines) {
      const from: number[] = [0];
      for (const id of line.path)
        from.push((from[from.length - 1] ?? 0) + (g.net.edges[id]?.len ?? 0));
      let last: number | undefined;
      for (const st of line.stops) {
        const at = (from[line.stopIndex.get(st.id) ?? -1] ?? NaN) + st.s;
        if (last !== undefined) {
          expect(at - last).toBeGreaterThan(0);
          expect(at - last).toBeLessThan(700);
        }
        last = at;
      }
    }
  });
  it("turns line 22 into and out of Market outbound through the doorways, clear of the walls", () => {
    const g = createGame(2, 0);
    const line = g.lines[2];
    const st = g.stops.find((s) => s.trip === 0 && s.transitCenter === "Market Transit Center");
    const goal = line?.stopIndex.get(st?.id ?? -1);
    if (!line || !st || goal === undefined) throw new Error("Missing line 22 outbound bay");
    const p = { x: 0, z: 0, tx: 0, tz: 0 };
    const kinds: string[] = [];
    for (let i = goal - 6; i <= goal + 3; i++) {
      const e = g.net.edges[line.path[i] ?? -1];
      if (!e) throw new Error("Missing hall wire");
      if (e.kind !== "lane" && e.kind !== "straight") kinds.push(e.kind);
      for (let s = 0; s <= e.len; s += 0.5) {
        pointAt(e, s, p);
        for (const w of TERMINAL_WALLS)
          expect(
            p.x > w.minX - 1.6 && p.x < w.maxX + 1.6 && p.z > w.minZ - 1.6 && p.z < w.maxZ + 1.6,
          ).toBe(false);
      }
    }
    // left in across the street, two lefts round the back of the hall, left out onto the same lane
    expect(kinds).toEqual(["left", "left", "left", "left"]);
  });
  it("keeps Market's bus entry and exit clear of every tram-only platform lane", () => {
    const g = createGame();
    const market = g.terminals.find((t) => t.name === "Market Transit Center")!;
    const approaches = terminalAccessAreas(market, g.net);
    expect(approaches.length).toBeGreaterThanOrEqual(2);
    for (const approach of approaches)
      for (const lane of railTransitLanes(g.rail.lines))
        expect(
          approach.minX < lane.maxX && approach.maxX > lane.minX &&
            approach.minZ < lane.maxZ && approach.maxZ > lane.minZ,
        ).toBe(false);
  });
  it("has lines 1 and 22 serve Market outbound and return, with connected guidance and boarding", () => {
    for (const index of [0, 2])
      for (const trip of [0, 1] as const) {
        const g = createGame(index, trip);
        g.traffic.cars = [];
        g.streetLife.walkers = [];
        startShift(g);
        const st = g.stops.find(
          (s) => s.trip === trip && s.transitCenter === "Market Transit Center",
        );
        if (!st) throw new Error("Missing outbound or return bay call");
        g.activeStop = g.stops.indexOf(st);
        expect(g.activeStop).toBeLessThanOrEqual(g.tripEnd);
        st.waiting = 0;
        g.request.will = false;
        expect(stopNeeded(g)).toBe(true);
        const line = g.lines[g.line];
        const goal = line?.stopIndex.get(st.id);
        if (!line || goal === undefined) throw new Error("Missing bay occurrence");
        const previous = line.path[goal - 1];
        if (previous === undefined) throw new Error("Missing bay approach");
        placeOnWire(g.bus, g.net, previous, 0);
        stepGame(g, { throttle: 0, brake: 0, steer: 0, handbrake: true }, 0.3);
        expect(g.nav.path?.edges).toEqual([previous, st.edge]);
        st.waiting = 2;
        placeOnWire(g.bus, g.net, st.edge, st.s - 12);
        g.bus.doorsOpen = true;
        for (let t = 0; t < 8; t += 1 / 60)
          stepGame(g, { throttle: 0, brake: 0, steer: 0, handbrake: true }, 1 / 60);
        expect(g.service.state).toBe("done");
        expect(g.passengers).toBe(2);
        expect(g.crashes).toBe(0);
      }
  });
  it("always has every line call at its transit center bay, even with nobody waiting or asking", () => {
    for (const index of [0, 1, 2, 3]) {
      const g = createGame(index, index === 3 ? 0 : 1);
      startShift(g);
      g.activeStop = g.stops.findIndex((s) => !!s.transitBay);
      const st = g.stops[g.activeStop];
      if (!st) throw new Error("Line has no transit center stop");
      st.waiting = 0;
      g.request.will = false;
      expect(stopNeeded(g)).toBe(true);
    }
  });
});

describe("street improvements", () => {
  it("keeps other buses on fixed connected lines through turns and recycling", () => {
    const g = createGame(),
      t = createTraffic(g.traffic.net, 6, 0, 6);
    expect(new Set(t.cars.map((c) => c.route))).toEqual(new Set(["1", "14", "22", "30"]));
    for (const bus of t.cars) {
      expect(bus.routePath.length).toBeGreaterThan(20);
      const index = bus.routePath.findIndex(
        (id) => t.net.edges[id]?.kind === "left" || t.net.edges[id]?.kind === "right",
      );
      bus.routeIndex = index;
      bus.edge = bus.routePath[index] ?? -1;
      bus.s = (t.net.edges[bus.edge]?.len ?? 0) - 0.01;
      bus.next = -1;
      bus.v = 2;
      const expected = bus.routePath[(index + 1) % bus.routePath.length];
      stepTraffic(t, 1 / 60, [], 0);
      expect(bus.edge).toBe(expected);
    }
    recycleTraffic(t, g.bus.x, g.bus.z);
    for (const bus of t.cars) expect(bus.routePath).toContain(bus.edge);
  });
  it("keeps street stop platforms and the boarding bus clear of every side road", () => {
    for (const st of createGame().allStops) {
      if (st.transitBay) continue;
      const cross = st.dirX ? AVENUES : STREETS;
      const coordinate = st.dirX ? st.x : st.z;
      const direction = st.dirX || st.dirZ;
      for (const r of cross) {
        const along = (r.c - coordinate) * direction;
        expect(along - r.w / 2 >= 8 - 0.001 || along + r.w / 2 <= -19 + 0.001).toBe(true);
      }
    }
  });
  it("expands the painted bus-lane coverage beyond the old downtown rectangle", () => {
    const g = createGame();
    const painted = g.net.edges.filter(isBusLane);
    expect(painted.length).toBeGreaterThan(100);
    expect(painted.length).toBeLessThan(g.net.edges.filter((e) => e.kind === "lane").length);
  });
  it("makes both double-yellow and white road markings, clear of the terminal", () => {
    const marks = roadMarkings();
    expect(marks.filter((m) => m.yellow).length).toBeGreaterThan(100);
    expect(marks.filter((m) => !m.yellow).length).toBeGreaterThan(100);
    for (const m of marks)
      expect(
        overlapsTerminal({
          minX: m.x - m.w / 2,
          maxX: m.x + m.w / 2,
          minZ: m.z - m.d / 2,
          maxZ: m.z + m.d / 2,
        }),
      ).toBe(false);
  });
  it("provides more cars and cyclists sharing the road rules", () => {
    const g = createGame();
    expect(g.traffic.cars.filter((c) => c.kind === "car")).toHaveLength(80);
    expect(g.traffic.cars.filter((c) => c.kind === "bike")).toHaveLength(16);
    expect(g.traffic.cars.filter((c) => c.kind === "bus")).toHaveLength(6);
    const t = createTraffic(g.traffic.net, 1, 1),
      bike = t.cars[0];
    const lane = t.net.edges.find((e) => e.kind === "lane" && e.len > 100);
    if (!bike || !lane) throw new Error("Missing cyclist");
    bike.edge = lane.id;
    bike.s = 1;
    bike.next = -1;
    const at = pointAt(lane, 1, { x: 0, z: 0, tx: 0, tz: 0 });
    bike.x = at.x;
    bike.z = at.z;
    bike.heading = Math.atan2(at.tx, at.tz);
    for (let s = 0; s < 5; s += 1 / 60) stepTraffic(t, 1 / 60, [], s);
    expect(bike.s).toBeGreaterThan(1);
    expect(bike.v).toBeLessThanOrEqual(4.5);
  });
  it("moves the other buses through city traffic", () => {
    const g = createGame(),
      t = createTraffic(g.traffic.net, 1, 0, 1),
      bus = t.cars[0];
    const lane = t.net.edges.find((e) => e.kind === "lane" && e.len > 80);
    if (!bus || !lane) throw new Error("Missing bus lane");
    bus.edge = lane.id;
    bus.s = 5;
    bus.next = -1;
    for (let s = 0; s < 3; s += 1 / 60) stepTraffic(t, 1 / 60, [], s);
    expect(bus.kind).toBe("bus");
    expect(bus.s).toBeGreaterThan(10);
  });
  it("holds cyclists at DON'T WALK pedestrian signs", () => {
    const g = createGame(),
      t = createTraffic(g.traffic.net, 1, 1),
      bike = t.cars[0];
    const lane = t.net.edges.find(
      (e) =>
        e.id >= t.bikeEdgeOffset &&
        e.kind === "lane" &&
        e.len > 80 &&
        t.controls[t.net.edges[t.net.nodes[e.to]?.out[0] ?? -1]?.junction ?? -1] === "signal",
    );
    if (!bike || !lane) throw new Error("Missing signal approach");
    const next = t.net.nodes[lane.to]?.out[0];
    if (next === undefined) throw new Error("Missing next edge");
    const junction = t.net.edges[next]?.junction ?? -1;
    let red = 0;
    while (pedestrianState(red, t.offsets[junction] ?? 0) !== RED) red += 0.1;
    bike.edge = lane.id;
    bike.s = lane.len - 0.8;
    bike.v = 0;
    bike.next = next;
    for (let s = 0; s < 1; s += 1 / 60) stepTraffic(t, 1 / 60, [], red + 0.1);
    expect(bike.edge).toBe(lane.id);
    expect(bike.v).toBeLessThan(0.2);
  });
  it("walks on sidewalks and waits for green before entering crosswalks", () => {
    const g = createGame(),
      life = createStreetLife(g.traffic.net, g.bus.x, g.bus.z);
    expect(life.walkers.filter((p) => !p.crossing).length).toBeGreaterThan(20);
    const crossing = life.walkers.find((p) => p.crossing);
    if (!crossing) throw new Error("Missing crosswalk");
    crossing.s = 0;
    crossing.direction = 1;
    let red = 0;
    while (pedestrianState(red, crossing.offset) !== RED) red += 0.1;
    stepStreetLife({ walkers: [crossing] }, 1, red);
    expect(crossing.s).toBe(0);
    expect(crossing.moving).toBe(false);
    let green = 0;
    while (pedestrianState(green, crossing.offset) !== GREEN) green += 0.1;
    stepStreetLife({ walkers: [crossing] }, 1, green);
    expect(crossing.s).toBeGreaterThan(0);
    const before = crossing.s;
    stepStreetLife({ walkers: [crossing] }, 1, red);
    expect(crossing.s).toBeGreaterThan(before);
  });
  it("holds a car for the walk phase at a signal-controlled crossing", () => {
    const g = createGame(),
      t = createTraffic(g.traffic.net, 1),
      car = t.cars[0];
    const lane = t.net.edges.find((e) => {
      const next = t.net.edges[t.net.nodes[e.to]?.out[0] ?? -1];
      const control = t.controls[next?.junction ?? -1];
      return e.kind === "lane" && e.len > 80 && control === "signal";
    });
    if (!car || !lane) throw new Error("Missing signal approach");
    const next = t.net.nodes[lane.to]?.out[0];
    if (next === undefined) throw new Error("Missing crossing edge");
    const off = t.offsets[t.net.edges[next]?.junction ?? -1] ?? 0;
    let walk = 0;
    while (pedestrianState(walk, off) !== GREEN) walk += 0.1;
    car.edge = lane.id;
    car.next = next;
    car.s = lane.len - 0.8;
    car.v = 0;
    for (let s = 0; s < 1; s += 1 / 60) stepTraffic(t, 1 / 60, [], walk + 0.1);
    expect(car.edge).toBe(lane.id);
    expect(car.v).toBeLessThan(0.2);
  });
});
