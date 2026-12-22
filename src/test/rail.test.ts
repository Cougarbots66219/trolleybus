import { describe, it, expect } from "vitest";
import {
  createRail,
  continueTrain,
  driveTrain,
  inCrossing,
  railHeight,
  railPoint,
  railOffset,
  railContactPoint,
  railCurve,
  railCurveSuspension,
  railDestination,
  railPortals,
  railStationAt,
  railWireSupports,
  RAIL_MAST_CLEARANCE,
  RAIL_OFFSET,
  RAIL_PLATFORM_EDGE,
  railTunnelEnclosed,
  RAIL_BOARDING_HEIGHT,
  RAIL_CONTACT_HEIGHT,
  railBodyPose,
  TRAIN_LENGTH,
  TRAM_SECTIONS,
  TRAM_SECTION_SPANS,
  TRAM_BODY_LIFT,
  RAIL_STREET_PLATFORM,
  RAIL_TRANSIT_LANE_RUN,
  RAIL_SURFACE,
  stepRail,
  trainDoors,
  selectTrainGear,
} from "@/game/sim/rail";
import { AVENUES, SECOND_TERMINAL_SITE, STREETS, TERMINAL_SITE } from "@/game/sim/world";
import { NAMED_AVENUES, NAMED_STREETS } from "@/game/sim/streets";
const idle = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const turn = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
describe("mixed rail service", () => {
  it("makes each line one continuous loop that turns round at both ends", () => {
    for (const l of createRail().lines) {
      let total = 0;
      for (let s = 0; s < l.length; s += 1) {
        const a = railPoint(l, s),
          b = railPoint(l, s + 1);
        // No gaps or kinks anywhere, including where the loop closes.
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(1.01);
        expect(Math.abs(turn(a.heading, b.heading))).toBeLessThan(0.07);
        total += turn(a.heading, b.heading);
      }
      expect(Math.abs(Math.abs(total) - 2 * Math.PI)).toBeLessThan(0.01);
      const terminals = l.stations.filter((s) => s.terminal);
      expect(terminals).toHaveLength(2);
      expect(terminals.filter((s) => s.underground)).toHaveLength(l.id === "K" ? 1 : 0);
    }
  });
  it("keeps line K's long Bleecker St turning loop on its transit-center route", () => {
    const k = createRail().lines[1]!;
    const columbus = NAMED_AVENUES.find((r) => r.name === "Columbus Av")!.c;
    const bleecker = NAMED_STREETS.find((r) => r.name === "Bleecker St")!.c;
    let onAvenue = 0,
      onStreet = 0;
    for (let s = 0; s < k.length; s += 1) {
      const p = railPoint(k, s);
      if (Math.abs(p.x - columbus) < 3) onAvenue++;
      else if (Math.abs(p.z - bleecker) < 3) onStreet++;
    }
    // The old straight line was 2,552 m of track each way.
    expect(k.length / 2).toBeGreaterThan(2552 + 800);
    expect(onAvenue).toBeGreaterThan(2500);
    expect(onStreet).toBeGreaterThan(900);
    expect(k.stations.some((s) => s.name.startsWith("Bleecker St"))).toBe(true);
  });
  it("connects both transit centers in both directions and makes them the trip terminals", () => {
    const r = createRail();
    const k = r.lines[1]!;
    for (const [name, site] of [
      ["Market Transit Center", SECOND_TERMINAL_SITE],
      ["Chambers Transit Center", TERMINAL_SITE],
    ] as const) {
      const stops = k.stations.filter((s) => s.name === name);
      expect(stops).toHaveLength(2);
      expect(new Set(stops.map((s) => Math.sign(Math.sin(railPoint(k, s.s).heading))))).toEqual(
        new Set([-1, 1]),
      );
      expect(stops.filter((s) => s.terminal)).toHaveLength(1);
      for (const stop of stops) {
        const p = railPoint(k, stop.s);
        expect(stop.underground).toBe(name === "Chambers Transit Center");
        if (name === "Chambers Transit Center")
          expect(Math.hypot(p.x - (site.minX + site.maxX) / 2, p.z - site.maxZ)).toBeLessThan(90);
        else expect(Math.abs(p.z - site.maxZ)).toBeLessThan(20);
      }
      const terminalStop = stops.find((s) => s.terminal)!;
      if (!terminalStop.underground) {
        // Both Market platforms and their transit-only approaches are outside the bus driveways.
        const half = RAIL_STREET_PLATFORM / 2 + RAIL_TRANSIT_LANE_RUN;
        const terminal = railPoint(k, terminalStop.s);
        expect(terminal.x - half).toBeGreaterThan(site.maxX);
        const westbound = railPoint(k, stops.find((s) => !s.terminal)!.s);
        expect(westbound.x + half).toBeLessThan(site.minX);
        expect(westbound.x).toBeCloseTo(
          (NAMED_AVENUES.find((r) => r.name === "14th Av")!.c +
            NAMED_AVENUES.find((r) => r.name === "Park Av")!.c) / 2,
        );
      }
    }
    driveTrain(r, 1);
    const t = r.trains[r.player!]!;
    expect(railDestination(k, t)).toBe("Market Transit Center");
    t.next = k.stations.findIndex((s) => s.name === "Market Transit Center" && s.terminal) + 1;
    expect(railDestination(k, t)).toBe("Chambers Transit Center");
    t.next = k.stations.findIndex((s) => s.name === "Chambers Transit Center" && s.terminal) + 1;
    expect(railDestination(k, t)).toBe("Market Transit Center");
  });
  it("starts K at its northwest loop and follows the stops toward Market", () => {
    const r = createRail(), k = r.lines[1]!;
    const initial = r.trains.find((t) => t.line === 1)!;
    driveTrain(r, 1);
    const t = r.trains[r.player!]!, p = railPoint(k, t.s);
    expect(initial.s).toBe(t.s);
    expect(p.z).toBeCloseTo(NAMED_STREETS.find((s) => s.name === "Canal St")!.c - RAIL_OFFSET);
    expect(p.x).toBeLessThan(NAMED_AVENUES.find((s) => s.name === "Lexington Av")!.c);
    expect(p.x).toBeGreaterThan(NAMED_AVENUES.find((s) => s.name === "Broadway")!.c);
    expect(Math.sin(p.heading)).toBeCloseTo(-1);
    expect(k.stations[t.next]!.name).toBe("Broadway & Houston St");
    expect(railDestination(k, t)).toBe("Market Transit Center");
    const market = k.stations.findIndex((s) => s.name === "Market Transit Center" && s.terminal);
    expect(t.goal).toBe((market - t.next + k.stations.length) % k.stations.length + 1);
  });
  it("moves both Columbus platforms from 16th to 15th Street", () => {
    const k = createRail().lines[1]!;
    expect(k.stations.filter((s) => s.name === "Columbus Av & 16th St")).toHaveLength(0);
    const stops = k.stations.filter((s) => s.name === "Columbus Av & 15th St");
    expect(stops).toHaveLength(2);
    for (const st of stops) {
      expect(railPoint(k, st.s).z).toBeCloseTo(NAMED_STREETS.find((s) => s.name === "15th St")!.c);
      expect(st.underground).toBe(true);
    }
    expect(new Set(stops.map((st) => Math.sign(Math.cos(railPoint(k, st.s).heading))))).toEqual(new Set([-1, 1]));
  });
  it("never lets a street cross an open ramp, and only cuts the street where the ramp is open", () => {
    const r = createRail();
    const portals = railPortals(r.lines);
    expect(portals).toHaveLength(6);
    for (const box of portals)
      for (let x = box.minX; x <= box.maxX; x += 1)
        for (let z = box.minZ; z <= box.maxZ; z += 1) expect(inCrossing(x, z, 1)).toBe(false);
    for (const l of r.lines)
      for (let s = 0; s < l.length; s += 1) {
        const p = railPoint(l, s);
        const cut = portals.some(
          (b) => p.x > b.minX && p.x < b.maxX && p.z > b.minZ && p.z < b.maxZ,
        );
        // Below the street but not yet roofed: the street must be open above the track.
        if (p.y < -0.3 && !railTunnelEnclosed(l, s)) expect(cut).toBe(true);
        if (railTunnelEnclosed(l, s)) {
          expect(cut).toBe(false);
          expect(p.y + 5.95).toBeLessThan(-0.05);
        }
        if (p.y < -0.2 && inCrossing(p.x, p.z)) expect(railTunnelEnclosed(l, s)).toBe(true);
      }
  });
  it("has surface, ramp and underground track on both lines, at separate depths where they cross", () => {
    const r = createRail();
    expect(r.lines).toHaveLength(2);
    const depth = (i: number) =>
      Math.min(
        ...Array.from({ length: Math.ceil(r.lines[i]!.length / 5) }, (_, k) =>
          railHeight(r.lines[i]!, k * 5),
        ),
      );
    expect(depth(0)).toBeLessThan(-9);
    expect(Math.abs(depth(0) - depth(1))).toBeGreaterThan(5);
    for (const l of r.lines) {
      expect(Number.isFinite(railHeight(l, 20))).toBe(true);
      expect(l.stations.filter((s) => s.underground).length).toBeGreaterThanOrEqual(4);
      expect(l.stations.filter((s) => !s.underground).length).toBeGreaterThanOrEqual(6);
    }
  });
  it("puts every platform on the tram's right at door height, on level straight track", () => {
    // The model's door sills are 0.31 m above its wheels; its body is 2.65 m wide.
    expect(RAIL_BOARDING_HEIGHT).toBeCloseTo(TRAM_BODY_LIFT + 0.31, 1);
    expect(RAIL_PLATFORM_EDGE - 2.65 / 2).toBeGreaterThan(0.05);
    expect(RAIL_PLATFORM_EDGE - 2.65 / 2).toBeLessThan(0.2);
    for (const l of createRail().lines)
      for (const stop of l.stations) {
        const track = railPoint(l, stop.s),
          edge = railOffset(l, stop.s, RAIL_PLATFORM_EDGE);
        // Right of travel: forward x up.
        const right =
          -(edge.x - track.x) * Math.cos(track.heading) +
          (edge.z - track.z) * Math.sin(track.heading);
        expect(right).toBeCloseTo(RAIL_PLATFORM_EDGE);
        for (let d = -TRAIN_LENGTH / 2; d <= TRAIN_LENGTH / 2; d += 2) {
          expect(railHeight(l, stop.s + d)).toBe(track.y);
          expect(railCurve(l, stop.s + d)).toBe(0);
        }
        expect(stop.underground).toBe(track.y < -0.2);
        expect(!!railStationAt(l, stop.s)).toBe(stop.underground);
        if (stop.terminal) continue;
        if (!stop.underground) continue;
        // Underground the opposite platform faces this one: outer sides, never a shared island.
        const twin = l.stations.find((o) => {
          const p = railPoint(l, o.s);
          return o !== stop && Math.hypot(p.x - track.x, p.z - track.z) < 2 * RAIL_OFFSET + 0.1;
        })!;
        expect(twin).toBeDefined();
        const other = railOffset(l, twin.s, RAIL_PLATFORM_EDGE);
        expect(Math.hypot(other.x - edge.x, other.z - edge.z)).toBeCloseTo(
          2 * (RAIL_OFFSET + RAIL_PLATFORM_EDGE),
        );
      }
  });
  it("keeps street platforms clear of intersecting traffic streets", () => {
    for (const l of createRail().lines)
      for (const stop of l.stations) {
        if (stop.underground) continue;
        for (let d = -RAIL_STREET_PLATFORM / 2; d <= RAIL_STREET_PLATFORM / 2; d += 1) {
          const p = railOffset(l, stop.s + d, RAIL_PLATFORM_EDGE + 0.4);
          expect(inCrossing(p.x, p.z, 1)).toBe(false);
        }
      }
  });
  it("keeps wire masts out of every crossing street and supports the wire all the way round", () => {
    for (const l of createRail().lines) {
      const supports = railWireSupports(l);
      const masts = supports.filter((p) => p.kind === "mast");
      expect(masts.length).toBeGreaterThan(40);
      for (const p of masts) {
        // Masts in the open ramp stand on the trench floor, which no street crosses.
        if (railHeight(l, p.s) < -0.2) continue;
        const base = railOffset(l, p.s, -RAIL_OFFSET);
        expect(inCrossing(base.x, base.z, RAIL_MAST_CLEARANCE - 0.01)).toBe(false);
      }
      for (const p of supports) {
        if (p.kind === "ceiling") expect(railStationAt(l, p.s)).toBeDefined();
        // Wall hangers need a wall that reaches them.
        if (p.kind === "wall") expect(railHeight(l, p.s)).toBeLessThan(-4.5);
      }
      for (let i = 1; i < supports.length; i++)
        expect(supports[i]!.s - supports[i - 1]!.s).toBeLessThanOrEqual(90);
    }
  });
  it("keeps the overhead contact wire above the track on the street, ramps, curves and underground", () => {
    // Just above the model's raised pantograph head (4.55 m above its wheels).
    expect(RAIL_CONTACT_HEIGHT - (TRAM_BODY_LIFT + 4.547)).toBeGreaterThan(0.02);
    expect(RAIL_CONTACT_HEIGHT - (TRAM_BODY_LIFT + 4.547)).toBeLessThan(0.08);
    for (const l of createRail().lines)
      for (let s = 0; s < l.length; s += 37) {
        const track = railPoint(l, s),
          wire = railContactPoint(l, s);
        expect(wire.x).toBe(track.x);
        expect(wire.z).toBe(track.z);
        expect(wire.y - track.y).toBeCloseTo(RAIL_CONTACT_HEIGHT);
      }
  });
  it("hangs every curve from corner poles on the outside of the bend, never in the road", () => {
    for (const l of createRail().lines) {
      const { poles, cables } = railCurveSuspension(l);
      let curves = 0;
      for (let s = 1; s < l.length; s += 1) if (railCurve(l, s) && !railCurve(l, s - 1)) curves++;
      expect(curves).toBeGreaterThanOrEqual(8);
      expect(poles).toHaveLength(curves * 4);
      // A square of four spans and five pull-offs per curve.
      expect(cables).toHaveLength(curves * 9);
      for (const p of poles) {
        expect(AVENUES.some((r) => Math.abs(p.x - r.c) < r.w / 2 + 1)).toBe(false);
        expect(STREETS.some((r) => Math.abs(p.z - r.c) < r.w / 2 + 1)).toBe(false);
      }
      for (const [a, b] of cables) {
        // Above the trams' roofs and pantographs all the way.
        const nearest = l.pieces
          .filter((p) => p.k)
          .reduce((best, p) => {
            const mid = railPoint(l, p.s0 + p.len / 2),
              prior = railPoint(l, best.s0 + best.len / 2);
            return Math.hypot(mid.x - a.x, mid.z - a.z) < Math.hypot(prior.x - a.x, prior.z - a.z)
              ? p
              : best;
          });
        const floor = Math.min(railHeight(l, nearest.s0), railHeight(l, nearest.s0 + nearest.len));
        expect(Math.min(a.y, b.y)).toBeGreaterThan(floor + RAIL_CONTACT_HEIGHT);
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(45);
      }
    }
  });
  it("keeps the tram's five bodies end to end in line on straight level track", () => {
    expect(TRAM_SECTION_SPANS).toHaveLength(5);
    expect(TRAM_SECTIONS).toBe(5);
    // Joint to joint without gaps, and together exactly the tram's length.
    const first = TRAM_SECTION_SPANS[0]!,
      last = TRAM_SECTION_SPANS[4]!;
    expect(last[0] + last[1] / 2 - (first[0] - first[1] / 2)).toBeCloseTo(TRAIN_LENGTH, 1);
    for (let i = 1; i < 5; i++) {
      const a = TRAM_SECTION_SPANS[i - 1]!,
        b = TRAM_SECTION_SPANS[i]!;
      expect(b[0] - b[1] / 2).toBeCloseTo(a[0] + a[1] / 2, 1);
    }
    for (const l of createRail().lines) {
      const s = l.stations[0]!.s;
      for (const [offset, length] of TRAM_SECTION_SPANS) {
        const body = railBodyPose(l, s, offset, length),
          expected = railPoint(l, s + offset);
        expect(body.x).toBeCloseTo(expected.x);
        expect(body.z).toBeCloseTo(expected.z);
        expect(body.pitch).toBeCloseTo(0);
        expect(turn(body.heading, expected.heading)).toBeCloseTo(0);
      }
    }
  });
  it("bends at every joint on tunnel ramps and round the turning curves", () => {
    for (const l of createRail().lines) {
      let ramp = 0;
      while (railHeight(l, ramp) > 0.1) ramp += 1;
      const pose = (s: number) => TRAM_SECTION_SPANS.map(([o, len]) => railBodyPose(l, s, o, len));
      const onRamp = pose(ramp);
      expect(Math.abs(onRamp[4]!.pitch - onRamp[0]!.pitch)).toBeGreaterThan(0.04);
      let curve = 0;
      // Some corners share a tunnel ramp; use a level curve to isolate articulation in plan.
      while (
        !railCurve(l, curve) ||
        TRAM_SECTION_SPANS.some(([offset]) => railHeight(l, curve + 14 + offset) !== RAIL_SURFACE)
      )
        curve += 1;
      const onCurve = pose(curve + 14);
      for (let i = 1; i < 5; i++) {
        // Every neighbouring pair of bodies stands at a different angle: the joint between them bends.
        expect(Math.abs(turn(onCurve[i]!.heading, onCurve[i - 1]!.heading))).toBeGreaterThan(0.1);
        expect(onCurve[i]!.pitch).toBeCloseTo(0);
      }
    }
  });
  it("leaves curve braking to the player and carries on round them", () => {
    const r = createRail();
    driveTrain(r, 0);
    const t = r.trains[0]!,
      l = r.lines[0]!;
    let curve = 0;
    while (!railCurve(l, curve)) curve += 1;
    t.s = curve - 120;
    t.next = l.stations.findIndex((s) => s.terminal);
    const before = railPoint(l, t.s).heading;
    let fastest = 0;
    for (let n = 0; n < 60 * 240; n++) {
      stepRail(r, { ...idle, throttle: 1 }, 1 / 60, n / 60);
      if (railCurve(l, t.s)) fastest = Math.max(fastest, t.v);
    }
    expect(fastest).toBeGreaterThan(3);
    expect(fastest).toBeGreaterThan(6.01);
    expect(fastest).toBeLessThanOrEqual(18);
    // It has turned onto the loop towards the turning-loop stop.
    expect(Math.abs(turn(before, railPoint(l, t.s).heading))).toBeGreaterThan(1);
  });
  it("reverses on the same track with a manual selector and never reverses from braking", () => {
    const r = createRail();
    driveTrain(r, 0);
    const t = r.trains[0]!,
      l = r.lines[0]!;
    // Exercise gears on elevated track, independent of street signal phases or stop ordering.
    const station = l.stations.findIndex((st) => st.name === "Lexington Av & Fulton St");
    t.s = l.stations[station]!.s + 100;
    t.next = station + 1;
    const start = t.s,
      position = railPoint(l, t.s);
    expect(selectTrainGear(r, -1)).toBe(true);
    for (let n = 0; n < 120; n++) stepRail(r, { ...idle, throttle: 1 }, 1 / 60, n / 60);
    expect(t.s).toBeLessThan(start);
    expect(t.v).toBeLessThan(0);
    expect(
      Math.hypot(railPoint(l, t.s).x - position.x, railPoint(l, t.s).z - position.z),
    ).toBeGreaterThan(0);
    expect(selectTrainGear(r, 1)).toBe(false);
    expect(trainDoors(r)).toBe(false);
    for (let n = 0; n < 240; n++) stepRail(r, { ...idle, brake: 1 }, 1 / 60, n / 60);
    expect(t.v).toBe(0);
    const stopped = t.s;
    stepRail(r, { ...idle, brake: 1 }, 1, 0);
    expect(t.s).toBe(stopped);
    expect(selectTrainGear(r, 0)).toBe(true);
    stepRail(r, { ...idle, throttle: 1 }, 1, 0);
    expect(t.v).toBe(0);
    expect(selectTrainGear(r, 1)).toBe(true);
    stepRail(r, { ...idle, throttle: 1 }, 1, 0);
    expect(t.s).toBeGreaterThan(stopped);
  });
  it("leaves braking for hazards behind the reversing tram to the player", () => {
    const r = createRail();
    driveTrain(r, 0);
    const t = r.trains[0]!,
      l = r.lines[0]!;
    t.s = l.stations.find((st) => !st.underground && railHeight(l, st.s) === RAIL_SURFACE)!.s;
    selectTrainGear(r, -1);
    const p = railPoint(l, t.s),
      start = t.s;
    stepRail(r, { ...idle, throttle: 1 }, 1, 0, undefined, [
      { x: p.x - Math.sin(p.heading) * 22, z: p.z - Math.cos(p.heading) * 22, r: 2 },
    ]);
    expect(t.s).toBeLessThan(start);
    stepRail(r, { ...idle, throttle: 1 }, 1, 0);
    expect(t.s).toBeLessThan(start);
  });
  it("runs automatic trams round a turning loop alongside a player-operated tram", () => {
    const r = createRail();
    driveTrain(r, 0);
    const l = r.lines[0]!;
    const t = r.trains[r.player!]!;
    const other = r.trains.find((x, i) => x.line === 0 && i !== r.player)!;
    const far = l.stations.findIndex((x) => x.terminal);
    let curve = 0;
    while (!railCurve(l, curve)) curve += 1;
    other.s = l.stations[far]!.s - 120;
    other.next = far;
    const s = t.s,
      before = railPoint(l, other.s).heading;
    for (let n = 0; n < 60 * 600; n++)
      stepRail(r, { ...idle, throttle: n < 600 ? 1 : 0, brake: n < 600 ? 0 : 1 }, 1 / 60, n / 60);
    expect(t.s).toBeGreaterThan(s);
    // It served the loop stop by itself and carried on back towards the other end.
    expect(other.served).toBeGreaterThanOrEqual(1);
    expect(other.s).toBeGreaterThan(l.stations[far]!.s);
    expect(Math.abs(turn(before, railPoint(l, other.s).heading))).toBeGreaterThan(1.5);
    expect(other.complete).toBe(false);
  });
  it("keeps doors locked while moving and requires station service before advancing", () => {
    const r = createRail();
    driveTrain(r, 0);
    const t = r.trains[0]!;
    const l = r.lines[0]!;
    t.s = l.stations[t.next]!.s;
    t.v = 2;
    expect(trainDoors(r)).toBe(false);
    t.v = 0;
    expect(trainDoors(r)).toBe(true);
    expect(trainDoors(r)).toBe(false);
    stepRail(r, idle, 5, 0);
    expect(trainDoors(r)).toBe(true);
    expect(t.served).toBe(1);
  });
  it("leaves braking for occupied surface tracks to the player", () => {
    const r = createRail();
    driveTrain(r, 0);
    const t = r.trains[0]!, l = r.lines[0]!;
    t.s = l.stations.find((st) => !st.underground && railHeight(l, st.s) === RAIL_SURFACE)!.s;
    t.next = l.stations.findIndex((st) => st.s > t.s + 50);
    const p = railPoint(l, t.s), start = t.s;
    stepRail(r, { ...idle, throttle: 1 }, 1, 0, undefined, [
      { x: p.x + Math.sin(p.heading) * 22, z: p.z + Math.cos(p.heading) * 22, r: 2 },
    ]);
    expect(t.s).toBeGreaterThan(start);
    stepRail(r, { ...idle, throttle: 1 }, 1, 0);
    expect(t.s).toBeGreaterThan(start);
  });
  it("ends the player's trip at the turning-loop stop, then continues round to the other end", () => {
    const r = createRail();
    driveTrain(r, 0);
    const t = r.trains[0]!,
      l = r.lines[0]!;
    const s = t.s;
    stepRail(r, idle, 1, 0);
    expect(t.s).toBe(s);
    const far = l.stations.findIndex((x) => x.terminal);
    expect(t.goal).toBe(far);
    expect(railDestination(l, t)).toBe(l.stations[far]!.name);
    t.served = t.goal - 1;
    t.next = far;
    t.s = l.stations[far]!.s;
    trainDoors(r);
    stepRail(r, idle, 5, 0);
    trainDoors(r);
    expect(t.complete).toBe(true);
    stepRail(r, { ...idle, throttle: 1 }, 1, 0);
    expect(t.v).toBe(0);
    continueTrain(r);
    expect(t.complete).toBe(false);
    expect(t.goal).toBe(l.stations.length - far - 1);
    expect(railDestination(l, t)).toBe(l.stations.find((st, i) => i > far && st.terminal)!.name);
    stepRail(r, { ...idle, throttle: 1 }, 1, 0);
    expect(t.s).toBeGreaterThan(l.stations[far]!.s);
  });
  it("uses the wide roads for the tracks", () => {
    for (const l of createRail().lines)
      for (let s = 0; s < l.length; s += 10) {
        const p = railPoint(l, s);
        expect(
          AVENUES.some((r) => r.w >= 24 && Math.abs(p.x - r.c) < 12) ||
            STREETS.some((r) => r.w >= 24 && Math.abs(p.z - r.c) < 12),
        ).toBe(true);
      }
  });
});
