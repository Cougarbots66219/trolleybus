// Background traffic: cars follow the inner lanes, queue behind each other and the bus,
// and take turns at junctions. Pure TypeScript.
import { buildLines, type Line } from "./lines";
import {
  ORIGIN_AHEAD,
  POLE_BASE_AHEAD,
  POLE_BASE_HEIGHT,
  POLE_LENGTH,
  POLE_SPACING,
  WIRE_HEIGHT,
} from "./bus";
import { BUS_LANE_HALF_WIDTH, isBusLane } from "./buslanes";
import { type Network, type Sample, buildNetwork, pointAt } from "./network";
import { railKeepOut } from "./rail";
import { GRID_AVENUES, GRID_STREETS } from "./routes";
import { BIKE_KERB_GAP, BIKE_LANE_HALF_WIDTH, bikeLaneOffset } from "./bikelanes";
import {
  type Control,
  RED,
  GREEN,
  YELLOW,
  controlAt,
  mustStop,
  signalOffset,
  movementState,
  pedestrianState,
  pedestrianMayStart,
  lightAhead,
  signalOffset as effectiveOffset,
  type TransitPriority,
} from "./signals";

export interface Car {
  edge: number;
  s: number;
  v: number;
  next: number;
  x: number;
  z: number;
  heading: number;
  look: number;
  kind: "car" | "bike" | "bus";
  route: string;
  routePath: number[];
  routeIndex: number;
  /** at a stop sign: the car has come to a halt and may go when the way is clear */
  waited: boolean;
  /** turn signal: -1 left, 1 right, 0 off */
  signal: -1 | 0 | 1;
  /** metres the car has moved over to the right of its lane line, to turn right from the kerb-side lane */
  lat: number;
  /** Continuous travelled distance, for wheel animation across edge changes. */
  distance: number;
  turnStartLat?: number;
  turnEndLat?: number;
  /** Spawn occurrences permitted while the player drives this line. */
  allowedRouteIndices?: number[];
}

export interface Traffic {
  net: Network;
  cars: Car[];
  locks: { h: number; n: number }[];
  /** when each crossing's stoplight starts its cycle */
  offsets: number[];
  /** stoplight or two-way stop, for each crossing */
  controls: Control[];
  /** Maximum rightward drift before a car's body would enter red bus-only paint. */
  rightClearance: number[];
  /** Added wire edges are reserved for the trolleybus fleet, never random car turns. */
  wireEdgeOffset?: number;
  bikeEdgeOffset: number;
}

const CRUISE = 10;
const TURN_SPEED = 5.5;
const CAR_GAP = 7;
/** Cars signal a turn from this far before the crossing. */
export const SIGNAL_AHEAD = 55;
/** A car turning right moves this far over to the kerb-side lane, starting this far before the crossing. */
export const RIGHT_LANE_SHIFT = 3;
const RIGHT_LANE_AHEAD = 45;
const tmp: Sample = { x: 0, z: 0, tx: 0, tz: 1 };

export interface TrafficHazard {
  x: number;
  z: number;
  r?: number;
  /** Motion of a tram body point, used to yield before crossing its path. */
  vx?: number;
  vz?: number;
}
const AVOID_MARGIN = 0.6;
const PATH_SAMPLE = 0.5;
const REACTION_TIME = 1;
const COMFORT_BRAKE = 2.5;

/** Prediction and movement must enter precisely the same chosen turn and exit lane. */
function enterTrafficEdge(t: Traffic, c: Car, before: Network["edges"][number], after: Network["edges"][number]) {
  c.s -= before.len;
  c.edge = after.id;
  if (c.kind !== "car") return;
  if (before.kind === "lane") {
    c.turnStartLat = c.lat;
    const exit = t.net.edges[t.net.nodes[after.to]?.out[0] ?? -1];
    c.turnEndLat = Math.max(exit ? keepOutShift(exit, 0) : 0,
      after.kind === "right" && exit ? (t.rightClearance[exit.id] ?? 0) : 0);
  }
  if (after.kind === "lane") c.lat = c.turnEndLat ?? c.lat;
}

/** The intended lateral motion, shared by the braking probe and actual lane movement. */
function laneLateral(t: Traffic, c: Car, distance: number) {
  const e = t.net.edges[c.edge];
  if (!e || e.kind !== "lane") return c.lat;
  const turn = t.net.edges[c.next]?.kind;
  const clearance = c.kind === "bus" ? RIGHT_LANE_SHIFT : (t.rightClearance[e.id] ?? RIGHT_LANE_SHIFT);
  const around = keepOutShift(e, c.s);
  const kerbLane = turn === "right" && c.kind === "car" && e.len - c.s < RIGHT_LANE_AHEAD;
  const target = Math.max(around, kerbLane ? clearance : e.len - c.s < SIGNAL_AHEAD ? 0 : c.lat);
  const drift = distance * 0.25;
  return Math.min(c.lat + Math.max(-drift, Math.min(drift, target - c.lat)), Math.max(clearance, around));
}

/** Look along the actual planned curve, including the next road, rather than a straight sightline.
 * The clearance is measured for the whole vehicle, not just its centre. */
export function trafficClearance(t: Traffic, c: Car, hazards: readonly TrafficHazard[]): number {
  const horizon = Math.max(30, c.v * REACTION_TIME + (c.v * c.v) / (2 * COMFORT_BRAKE) + 10);
  const nearby = hazards.filter((p) => Math.hypot(p.x - c.x, p.z - c.z) <
    horizon + 16 + Math.hypot(p.vx ?? 0, p.vz ?? 0) * 3);
  if (!nearby.length) return Infinity;
  const half = c.kind === "bus" ? 4.5 : c.kind === "bike" ? 0.5 : 1.6;
  const radius = c.kind === "bike" ? 0.45 : c.kind === "bus" ? 1.3 : 1.05;
  const probe = { ...c };
  // A vehicle already inside the comfort buffer may move away from a vehicle behind it,
  // but never deepen the overlap or ignore an actual body collision.
  const separating = new Map<TrafficHazard, number>();
  let routeIndex = c.routeIndex;
  let next = c.next;
  for (let distance = 0; distance <= horizon; distance += PATH_SAMPLE) {
    const e = t.net.edges[probe.edge];
    if (!e) break;
    while (probe.s >= (t.net.edges[probe.edge]?.len ?? Infinity)) {
      const before = t.net.edges[probe.edge];
      const after = t.net.edges[next];
      if (!before || !after) return Infinity;
      enterTrafficEdge(t, probe, before, after);
      routeIndex++;
      next = c.routePath.length
        ? (c.routePath[(routeIndex + 1) % c.routePath.length] ?? -1)
        : (t.net.nodes[after.to]?.out[0] ?? -1);
    }
    const position = trafficPosition(t, probe);
    const arrival = Math.min(3, distance / Math.max(2, c.v));
    for (const p of nearby) {
      // Check the tram's swept approach up to the time this driver reaches the point.
      // A stationary body is still checked, so a car never merges through a stopped tram.
      const vx = p.vx ?? 0, vz = p.vz ?? 0;
      const time = vx || vz ? Math.max(0, Math.min(arrival,
        ((position.x - p.x) * vx + (position.z - p.z) * vz) / (vx * vx + vz * vz))) : 0;
      const dx = p.x + vx * time - position.x,
        dz = p.z + vz * time - position.z;
      const along = dx * position.tx + dz * position.tz;
      const side = dx * -position.tz + dz * position.tx;
      const endGap = Math.max(0, Math.abs(along) - half);
      const bodyRadius = radius + (p.r ?? 1.45);
      const safeRadius = bodyRadius + AVOID_MARGIN;
      const separation = Math.hypot(endGap, side);
      if (separation >= safeRadius) {
        separating.delete(p);
        continue;
      }
      const previous = separating.get(p);
      if (distance === 0 && along < -half && separation >= bodyRadius) {
        separating.set(p, separation);
        continue;
      }
      if (previous !== undefined && separation > previous + 0.000001 && separation >= bodyRadius) {
        separating.set(p, separation);
        continue;
      }
      return Math.max(0, distance - PATH_SAMPLE);
    }
    probe.s += PATH_SAMPLE;
    probe.next = next;
    probe.lat = laneLateral(t, probe, PATH_SAMPLE);
  }
  return Infinity;
}

/** Half a car plus room to spare beside the ramp wall. */
const CAR_HALF_WIDTH = 1.45;
const edgeKeepOut = new WeakMap<Network["edges"][number], ReturnType<typeof railKeepOut>>();
/**
 * How far right of its lane a vehicle must keep to pass an open tram ramp or a transit-only
 * tram stop lane in the middle of the road.
 * Looks a little behind and well ahead so the whole body is clear before it arrives.
 */
export function keepOutShift(e: Network["edges"][number], s: number): number {
  let boxes = edgeKeepOut.get(e);
  if (!boxes) {
    const xs = e.pts.map((p) => p.x), zs = e.pts.map((p) => p.z);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
    boxes = railKeepOut().filter((b) => b.maxX + 12 >= minX && b.minX - 12 <= maxX &&
      b.maxZ + 12 >= minZ && b.minZ - 12 <= maxZ);
    edgeKeepOut.set(e, boxes);
  }
  if (!boxes.length) return 0;
  let need = 0;
  for (const ahead of [-10, 0, 15, 30]) {
    const p = pointAt(e, Math.max(0, Math.min(e.len, s + ahead)), { x: 0, z: 0, tx: 0, tz: 1 });
    for (const b of boxes) {
      const alongX = b.maxX - b.minX > b.maxZ - b.minZ;
      const along = alongX ? p.x : p.z,
        across = alongX ? p.z : p.x;
      if (along < (alongX ? b.minX : b.minZ) - 2 || along > (alongX ? b.maxX : b.maxZ) + 2)
        continue;
      const centre = alongX ? (b.minZ + b.maxZ) / 2 : (b.minX + b.maxX) / 2,
        half = alongX ? (b.maxZ - b.minZ) / 2 : (b.maxX - b.minX) / 2;
      need = Math.max(need, half + CAR_HALF_WIDTH - Math.abs(across - centre));
    }
  }
  return need;
}
/** Turn between the chosen approach and departure lanes, not a shifting offset around a tight arc. */
export function trafficPosition(t: Traffic, c: Car): Sample {
  const e = t.net.edges[c.edge];
  if (!e) return { x: c.x, z: c.z, tx: Math.sin(c.heading), tz: Math.cos(c.heading) };
  const p = pointAt(e, c.s, { x: 0, z: 0, tx: 0, tz: 1 });
  if (c.kind !== "car" || (e.kind !== "left" && e.kind !== "right"))
    return { ...p, x: p.x - p.tz * c.lat, z: p.z + p.tx * c.lat };
  const before = t.net.edges[t.net.nodes[e.from]?.inn[0] ?? -1];
  const after = t.net.edges[t.net.nodes[e.to]?.out[0] ?? -1];
  if (!before || !after) return p;
  const a = pointAt(before, before.len, { x: 0, z: 0, tx: 0, tz: 1 });
  const b = pointAt(after, 0, { x: 0, z: 0, tx: 0, tz: 1 });
  const start = c.turnStartLat ?? c.lat,
    end = c.turnEndLat ?? 0;
  a.x -= a.tz * start;
  a.z += a.tx * start;
  b.x -= b.tz * end;
  b.z += b.tx * end;
  const da = Math.abs((b.x - a.x) * a.tx + (b.z - a.z) * a.tz) * 0.552;
  const db = Math.abs((b.x - a.x) * b.tx + (b.z - a.z) * b.tz) * 0.552;
  const ax = a.x + a.tx * da,
    az = a.z + a.tz * da;
  const bx = b.x - b.tx * db,
    bz = b.z - b.tz * db;
  const u = Math.max(0, Math.min(1, c.s / e.len)),
    v = 1 - u;
  const tx = 3 * v * v * (ax - a.x) + 6 * v * u * (bx - ax) + 3 * u * u * (b.x - bx);
  const tz = 3 * v * v * (az - a.z) + 6 * v * u * (bz - az) + 3 * u * u * (b.z - bz);
  const len = Math.hypot(tx, tz) || 1;
  return {
    x: v ** 3 * a.x + 3 * v * v * u * ax + 3 * v * u * u * bx + u ** 3 * b.x,
    z: v ** 3 * a.z + 3 * v * v * u * az + 3 * v * u * u * bz + u ** 3 * b.z,
    tx: tx / len,
    tz: tz / len,
  };
}

export function createTraffic(
  net: Network,
  count: number,
  bikes = 0,
  buses = 0,
  wired?: Network,
  routeLines?: Line[],
): Traffic {
  const roadNet = net;
  const lines = buses > 0 ? (routeLines ?? buildLines(wired ?? net).lines) : [];
  const wireEdgeOffset = wired && buses > 0 ? net.edges.length : undefined;
  if (wired && wireEdgeOffset !== undefined) {
    const nodeOffset = net.nodes.length;
    const junctions = [...net.junctions];
    const junctionMap = wired.junctions.map((j) => {
      let i = junctions.findIndex((p) => p.x === j.x && p.z === j.z);
      if (i < 0) {
        i = junctions.length;
        junctions.push(j);
      }
      return i;
    });
    net = {
      junctions,
      nodes: [
        ...net.nodes,
        ...wired.nodes.map((n) => ({
          ...n,
          id: n.id + nodeOffset,
          out: n.out.map((id) => id + wireEdgeOffset),
          inn: n.inn.map((id) => id + wireEdgeOffset),
        })),
      ],
      edges: [
        ...net.edges,
        ...wired.edges.map((e) => ({
          ...e,
          id: e.id + wireEdgeOffset,
          from: e.from + nodeOffset,
          to: e.to + nodeOffset,
          junction: junctionMap[e.junction] ?? -1,
        })),
      ],
    };
  }
  const bikeEdgeOffset = net.edges.length;
  const bikeNet = buildNetwork(GRID_AVENUES, GRID_STREETS, bikeLaneOffset, 5);
  const bikeNodeOffset = net.nodes.length;
  net = {
    junctions: net.junctions,
    nodes: [
      ...net.nodes,
      ...bikeNet.nodes.map((n) => ({
        ...n,
        id: n.id + bikeNodeOffset,
        out: n.out.map((id) => id + bikeEdgeOffset),
        inn: n.inn.map((id) => id + bikeEdgeOffset),
      })),
    ],
    edges: [
      ...net.edges,
      ...bikeNet.edges.map((e) => ({
        ...e,
        id: e.id + bikeEdgeOffset,
        from: e.from + bikeNodeOffset,
        to: e.to + bikeNodeOffset,
        junction:
          e.junction < 0
            ? -1
            : net.junctions.findIndex(
                (j) =>
                  j.x === bikeNet.junctions[e.junction]?.x &&
                  j.z === bikeNet.junctions[e.junction]?.z,
              ),
      })),
    ],
  };
  const painted = wired?.edges.filter(isBusLane) ?? [];
  const rightClearance = net.edges.map((e) => {
    const a = e.pts[0],
      b = e.pts[e.pts.length - 1];
    if (e.kind !== "lane" || !a || !b) return RIGHT_LANE_SHIFT;
    const alongX = e.heading % 2 === 1;
    // The outer cycle lane is reserved too: a car body must not swing into it on approach/exit.
    let limit = Math.min(
      RIGHT_LANE_SHIFT,
      Math.max(0, e.curb - BIKE_KERB_GAP - 2 * BIKE_LANE_HALF_WIDTH - 1.2),
    );
    for (const p of painted) {
      const pa = p.pts[0],
        pb = p.pts[p.pts.length - 1];
      if (p.heading !== e.heading || !pa || !pb) continue;
      const start = alongX ? a.x : a.z,
        end = alongX ? b.x : b.z;
      const pstart = alongX ? pa.x : pa.z,
        pend = alongX ? pb.x : pb.z;
      if (
        Math.max(start, end) <= Math.min(pstart, pend) ||
        Math.min(start, end) >= Math.max(pstart, pend)
      )
        continue;
      const gap = Math.abs(alongX ? pa.z - a.z : pa.x - a.x);
      if (gap < 8) limit = Math.min(limit, Math.max(0, gap - BUS_LANE_HALF_WIDTH - 1.2));
    }
    return limit;
  });
  const lanes = roadNet.edges.filter((e) => e.kind === "lane" && e.len > 30);
  const cars: Car[] = [];
  for (let i = 0; i < count && lanes.length > 0; i++) {
    const e = lanes[(i * 7 + 3) % lanes.length];
    if (!e) continue;
    const s = 6 + ((i * 37) % Math.max(1, Math.floor(e.len - 20)));
    pointAt(e, s, tmp);
    cars.push({
      edge: e.id,
      s,
      v: 0,
      next: -1,
      x: tmp.x,
      z: tmp.z,
      heading: Math.atan2(tmp.tx, tmp.tz),
      look: i,
      kind: i >= count - bikes ? "bike" : i >= count - bikes - buses ? "bus" : "car",
      route: "",
      routePath: [],
      routeIndex: 0,
      waited: false,
      signal: 0,
      lat: 0,
      distance: 0,
    });
  }
  for (const [i, c] of cars.filter((c) => c.kind === "bus").entries()) {
    const line = lines[i % lines.length];
    if (!line) continue;
    c.route = line.def.id;
    c.routePath = line.path.map((id) => id + (wireEdgeOffset ?? 0));
    c.routeIndex = Math.floor((i * line.path.length) / Math.max(1, buses));
    c.edge = c.routePath[c.routeIndex] ?? c.edge;
    c.s = 1;
    pointAt(net.edges[c.edge]!, c.s, tmp);
    c.x = tmp.x;
    c.z = tmp.z;
    c.heading = Math.atan2(tmp.tx, tmp.tz);
  }
  const cycleLanes = net.edges.filter(
    (e) => e.id >= bikeEdgeOffset && e.kind === "lane" && e.len > 30,
  );
  for (const [i, c] of cars.filter((c) => c.kind === "bike").entries()) {
    const e = cycleLanes[(i * 7 + 3) % cycleLanes.length];
    if (!e) continue;
    c.edge = e.id;
    c.s = Math.min(e.len - 10, 6 + i * 7);
    c.next = -1;
    pointAt(e, c.s, tmp);
    c.x = tmp.x;
    c.z = tmp.z;
    c.heading = Math.atan2(tmp.tx, tmp.tz);
  }
  return {
    net,
    cars,
    locks: net.junctions.map(() => ({ h: -1, n: 0 })),
    offsets: net.junctions.map((j) => signalOffset(j.x, j.z)),
    controls: net.junctions.map((j) => controlAt(j.x, j.z)),
    rightClearance,
    bikeEdgeOffset,
    ...(wireEdgeOffset === undefined ? {} : { wireEdgeOffset }),
  };
}

const FAR = 430;
const SPAWN_MIN = 170;
const SPAWN_MAX = 360;

/** Keep the player's line/direction free, including when fleet buses finish the opposite trip. */
export function excludePlayerTrip(t: Traffic, lines: Line[], lineId: string, trip: 0 | 1) {
  for (const c of t.cars) {
    if (c.kind !== "bus") continue;
    const line = lines.find((l) => l.def.id === c.route);
    if (!line) continue;
    const end = line.stopIndex.get(line.stops[line.tripEnd[0]]?.id ?? -1) ?? 0;
    c.allowedRouteIndices = c.routePath.flatMap((_, i) =>
      c.route !== lineId || (i <= end ? 0 : 1) !== trip ? [i] : [],
    );
    keepFleetOnAllowedTrip(t, c);
  }
}

function keepFleetOnAllowedTrip(t: Traffic, c: Car) {
  const allowed = c.allowedRouteIndices;
  if (!allowed || allowed.includes(c.routeIndex)) return;
  const index = allowed.find((i) => t.net.edges[c.routePath[i] ?? -1]?.kind === "lane");
  const edge = t.net.edges[c.routePath[index ?? -1] ?? -1];
  if (index === undefined || !edge) return;
  c.routeIndex = index;
  c.edge = edge.id;
  c.s = 1;
  c.next = -1;
  c.v = 0;
  c.lat = keepOutShift(edge, c.s);
  c.signal = 0;
  c.waited = false;
  pointAt(edge, c.s, tmp);
  c.x = tmp.x;
  c.z = tmp.z;
  c.heading = Math.atan2(tmp.tx, tmp.tz);
}

/**
 * The city is far bigger than the traffic: cars that have fallen far behind the bus are moved to a
 * lane a few blocks from it, out of close view, so there is always traffic around.
 */
export function recycleTraffic(t: Traffic, bx: number, bz: number) {
  const { net, cars } = t;
  const far = cars.filter(
    (c) => Math.hypot(c.x - bx, c.z - bz) > FAR && net.edges[c.edge]?.kind === "lane",
  );
  if (far.length === 0) return;
  const near = net.edges.filter((e) => {
    if (e.kind !== "lane" || e.len < 30) return false;
    pointAt(e, e.len / 2, tmp);
    const d = Math.hypot(tmp.x - bx, tmp.z - bz);
    return d > SPAWN_MIN && d < SPAWN_MAX;
  });
  if (near.length === 0) return;
  for (const c of far) {
    const choices = c.routePath.length
      ? near.filter((e) =>
          c.routePath.some(
            (id, i) => id === e.id && (!c.allowedRouteIndices || c.allowedRouteIndices.includes(i)),
          ),
        )
      : near.filter((e) =>
          c.kind === "bike"
            ? e.id >= t.bikeEdgeOffset
            : e.id < (t.wireEdgeOffset ?? t.bikeEdgeOffset),
        );
    const e = choices[Math.floor(Math.random() * choices.length)];
    if (!e) continue;
    const s = 8 + Math.random() * (e.len - 20);
    pointAt(e, s, tmp);
    if (Math.hypot(tmp.x - bx, tmp.z - bz) < SPAWN_MIN - 30) continue;
    if (cars.some((o) => o !== c && o.edge === e.id && Math.abs(o.s - s) < 14)) continue;
    c.edge = e.id;
    if (c.routePath.length)
      c.routeIndex = c.routePath.findIndex(
        (id, i) => id === e.id && (!c.allowedRouteIndices || c.allowedRouteIndices.includes(i)),
      );
    c.s = s;
    c.v = (c.kind === "bike" ? 4.5 : CRUISE) * 0.6;
    c.next = -1;
    c.waited = false;
    c.signal = 0;
    c.lat = keepOutShift(e, s);
    delete c.turnStartLat;
    delete c.turnEndLat;
    c.x = tmp.x;
    c.z = tmp.z;
    c.heading = Math.atan2(tmp.tx, tmp.tz);
  }
}

/** Roof pivots and contact shoes on the actual wire behind a fleet bus, including across corners. */
export function fleetPoleContacts(t: Traffic, c: Car) {
  const fx = Math.sin(c.heading),
    fz = Math.cos(c.heading);
  const ahead = POLE_BASE_AHEAD - ORIGIN_AHEAD;
  const base = { x: c.x + fx * ahead, z: c.z + fz * ahead };
  const sample = (back: number) => {
    let i = c.routeIndex,
      s = c.s - back;
    for (let guard = 0; s < 0 && guard < c.routePath.length; guard++) {
      i = (i - 1 + c.routePath.length) % c.routePath.length;
      s += t.net.edges[c.routePath[i] ?? -1]?.len ?? 0;
    }
    const e = t.net.edges[c.routePath[i] ?? c.edge];
    return e
      ? pointAt(e, Math.max(0, s), { x: 0, z: 0, tx: 0, tz: 1 })
      : { ...base, tx: fx, tz: fz };
  };
  return [1, -1].map((side) => {
    const pivot = {
      x: base.x + fz * side * POLE_SPACING,
      y: POLE_BASE_HEIGHT,
      z: base.z - fx * side * POLE_SPACING,
    };
    const tipAt = (back: number) => {
      const p = sample(back);
      return {
        x: p.x + p.tz * side * POLE_SPACING,
        y: WIRE_HEIGHT,
        z: p.z - p.tx * side * POLE_SPACING,
      };
    };
    let lo = 0,
      hi = POLE_LENGTH * 2;
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2,
        p = tipAt(mid);
      if (Math.hypot(p.x - pivot.x, p.y - pivot.y, p.z - pivot.z) < POLE_LENGTH) lo = mid;
      else hi = mid;
    }
    return { base: pivot, tip: tipAt((lo + hi) / 2) };
  });
}

/** A waiting car gives way to anything on the through road this close to the crossing. */
const GIVE_WAY = 30;

/** Whether a car waiting at a stop sign may pull out: nothing is coming along the road that goes through. */
function wayClear(
  t: Traffic,
  junction: number,
  alongAvenue: boolean,
  busPts: readonly TrafficHazard[],
): boolean {
  const { net, cars } = t;
  const j = net.junctions[junction];
  if (!j) return true;
  for (const p of busPts) if (Math.hypot(p.x - j.x, p.z - j.z) < GIVE_WAY) return false;
  for (const o of cars) {
    const e = net.edges[o.edge];
    if (!e || e.kind !== "lane" || (e.heading % 2 === 0) === alongAvenue || o.v < 1.5) continue;
    if (e.len - o.s < GIVE_WAY && net.edges[net.nodes[e.to]?.out[0] ?? -1]?.junction === junction)
      return false;
  }
  return true;
}

export function stepTraffic(
  t: Traffic,
  dt: number,
  busPts: readonly TrafficHazard[],
  clock = 0,
  priority?: TransitPriority,
) {
  const { net, cars, locks } = t;
  for (const c of cars) {
    keepFleetOnAllowedTrip(t, c);
    const e = net.edges[c.edge];
    if (!e) continue;
    if (c.next < 0) {
      const outs = net.nodes[e.to]?.out ?? [];
      c.next = c.routePath.length
        ? (c.routePath[(c.routeIndex + 1) % c.routePath.length] ?? -1)
        : (outs[Math.floor(Math.random() * outs.length)] ?? -1);
    }
    let gap = Infinity;
    for (const o of cars) {
      if (o === c) continue;
      const spacing = CAR_GAP + (c.kind === "bus" ? 4 : 0) + (o.kind === "bus" ? 4 : 0);
      if (o.edge === c.edge && o.s > c.s) gap = Math.min(gap, o.s - c.s - spacing);
      else if (o.edge === c.next) gap = Math.min(gap, e.len - c.s + o.s - spacing);
    }
    const tx = Math.sin(c.heading);
    const tz = Math.cos(c.heading);
    for (const p of busPts) {
      const dx = p.x - c.x;
      const dz = p.z - c.z;
      const ahead = dx * tx + dz * tz;
      const lat = dx * -tz + dz * tx;
      if (ahead > 0 && ahead < 24 && Math.abs(lat) < 2.9) gap = Math.min(gap, ahead - 5.5);
    }
    const hazards: TrafficHazard[] = [...busPts];
    for (const o of cars) {
      if (o === c || Math.hypot(o.x - c.x, o.z - c.z) > 65) continue;
      const half = o.kind === "bus" ? 4.5 : o.kind === "bike" ? 0 : 1.1;
      const r = o.kind === "bus" ? 1.3 : o.kind === "bike" ? 0.4 : 1.05;
      for (const along of half === 0 ? [0] : [-half, 0, half])
        hazards.push({
          x: o.x + Math.sin(o.heading) * along,
          z: o.z + Math.cos(o.heading) * along,
          r,
        });
    }
    const clearance = trafficClearance(t, c, hazards);
    gap = Math.min(gap, clearance);
    const nextEdge = net.edges[c.next];
    let signalClearance = Infinity;
    // The traffic graph spans only wide-road junctions. Narrow streets between those junctions
    // now have signals too: stop the vehicle's front at their near kerb without changing its route.
    if (e.kind === "lane") {
      pointAt(e, c.s, tmp);
      const front = c.kind === "bus" ? 4.5 : c.kind === "bike" ? 0.5 : 1.6;
      const ahead = lightAhead(
        tmp.x + tmp.tx * front,
        tmp.z + tmp.tz * front,
        tmp.tx,
        tmp.tz,
        clock,
        false,
        priority,
      );
      const end = net.junctions[nextEdge?.junction ?? -1];
      const crossing = ahead?.crossing;
      const intermediate =
        crossing && (!end || Math.hypot(crossing.x - end.x, crossing.z - end.z) > 0.1);
      if (ahead && crossing && intermediate && ahead.dist < e.len - c.s - front - 0.1) {
        const offset = signalOffset(crossing.x, crossing.z, priority);
        const held =
          c.kind === "bike"
            ? !pedestrianMayStart(clock, offset, 10)
            : ahead.state === RED || (ahead.state === YELLOW && ahead.dist > 2 + (c.v * c.v) / 8);
        if (held) {
          signalClearance = Math.max(0, ahead.dist - 0.6);
          gap = Math.min(gap, signalClearance);
        }
      }
    }
    const lock = e.kind === "lane" && nextEdge ? locks[nextEdge.junction] : undefined;
    const mayEnter = c.kind === "bike" || !lock || lock.n === 0 || lock.h === e.heading;
    if (!mayEnter) gap = Math.min(gap, e.len - c.s - 0.6);
    const control = e.kind === "lane" && nextEdge ? t.controls[nextEdge.junction] : undefined;
    const alongAvenue = e.heading % 2 === 0;
    // wait at a red light, and at a yellow one when there is still room to stop
    const light =
      c.kind !== "bike" && control === "signal" && nextEdge
        ? movementState(
            clock,
            net.junctions[nextEdge.junction]?.x ?? 0,
            net.junctions[nextEdge.junction]?.z ?? 0,
            alongAvenue,
            nextEdge.kind === "left",
            priority,
          )
        : undefined;
    const toLine = e.len - c.s;
    if (light === RED || (light === YELLOW && toLine > 2 + (c.v * c.v) / 8))
      gap = Math.min(gap, toLine - 0.6);
    const walk =
      e.kind === "lane" &&
      nextEdge &&
      pedestrianState(
        clock,
        priority && net.junctions[nextEdge.junction]
          ? effectiveOffset(
              net.junctions[nextEdge.junction]!.x,
              net.junctions[nextEdge.junction]!.z,
              priority,
            )
          : (t.offsets[nextEdge.junction] ?? 0),
      ) === GREEN;
    const j = net.junctions[nextEdge?.junction ?? -1];
    const offset = j ? effectiveOffset(j.x, j.z, priority) : 0;
    const bikeHeld =
      c.kind === "bike" &&
      e.kind === "lane" &&
      nextEdge &&
      !pedestrianMayStart(clock, offset, nextEdge.len / 3 + 2);
    if ((c.kind !== "bike" && walk) || bikeHeld) gap = Math.min(gap, toLine - 0.6);
    // at a stop sign: halt at the line, then go once nothing is coming on the through road
    let held = false;
    if (c.kind !== "bike" && control && nextEdge && mustStop(control, alongAvenue)) {
      if (!c.waited && c.v < 0.3 && toLine < 3) c.waited = true;
      held = !c.waited || !wayClear(t, nextEdge.junction, alongAvenue, busPts);
      if (held) gap = Math.min(gap, toLine - 0.6);
    }
    const limit =
      c.kind === "bike" ? (e.kind === "lane" ? 4.5 : 3) : e.kind === "lane" ? CRUISE : TURN_SPEED;
    const want = gap <= 0 ? 0 : Math.min(limit, Math.sqrt(2 * 2.5 * gap));
    c.v += Math.max(-7 * dt, Math.min(2.2 * dt, want - c.v));
    if (c.v < 0) c.v = 0;
    // A suddenly stopped bus must not be penetrated while the driver's brakes catch up.
    const advance = Math.min(c.v * dt, clearance, signalClearance);
    if (advance < c.v * dt) c.v = advance / dt;
    c.s += advance;
    c.distance += advance;
    if (c.s >= e.len) {
      if (
        !nextEdge ||
        !mayEnter ||
        light === RED ||
        held ||
        (c.kind !== "bike" && walk) ||
        bikeHeld
      ) {
        c.s = e.len - 0.01;
        c.v = 0;
      } else {
        if (c.kind !== "bike" && e.kind === "lane") {
          const l = locks[nextEdge.junction];
          if (l) {
            l.n++;
            l.h = e.heading;
          }
        } else if (c.kind !== "bike") {
          const l = locks[e.junction];
          if (l) l.n = Math.max(0, l.n - 1);
        }
        enterTrafficEdge(t, c, e, nextEdge);
        c.waited = false;
        if (c.routePath.length) c.routeIndex = (c.routeIndex + 1) % c.routePath.length;
        c.next = -1;
      }
    }
    keepFleetOnAllowedTrip(t, c);
    const cur = net.edges[c.edge];
    if (cur) {
      if (c.next < 0) {
        const outs = net.nodes[cur.to]?.out ?? [];
        c.next = c.routePath.length
          ? (c.routePath[(c.routeIndex + 1) % c.routePath.length] ?? -1)
          : (outs[Math.floor(Math.random() * outs.length)] ?? -1);
      }
      // blinkers: on before the turn and through it
      const turn = cur.kind === "lane" ? net.edges[c.next]?.kind : cur.kind;
      const close = cur.kind !== "lane" || cur.len - c.s < SIGNAL_AHEAD;
      c.signal = close && turn === "left" ? -1 : close && turn === "right" ? 1 : 0;
      // a right turn is made from the kerb-side lane, where the corner has no bulge-out in the way
      if (cur.kind === "lane") {
        c.lat = laneLateral(t, c, advance);
      } else if (c.kind === "car") {
        const u = Math.max(0, Math.min(1, c.s / cur.len));
        c.lat = (c.turnStartLat ?? 0) * (1 - u) + (c.turnEndLat ?? 0) * u;
      } else c.lat = 0;
      pointAt(cur, c.s, tmp);
      // the driver's right is (-tz, tx)
      const position = trafficPosition(t, c);
      c.x = position.x;
      c.z = position.z;
      const heading = Math.atan2(position.tx, position.tz);
      c.heading +=
        Math.atan2(Math.sin(heading - c.heading), Math.cos(heading - c.heading)) *
        (1 - Math.exp(-8 * dt));
    }
  }
}
