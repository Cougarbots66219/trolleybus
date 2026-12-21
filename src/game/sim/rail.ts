// Shared track, station and train rules; no rendering dependencies.
import type { BusInput } from "./bus";
import { AVENUES, STREETS, BOUNDS, type Box } from "./world";
import { NAMED_AVENUES, NAMED_STREETS, crossStreets } from "./streets";
import { GREEN, lightAhead, requestTransitPriority, type TransitPriority } from "./signals";

export interface RailLine {
  id: string;
  name: string;
  avenue: boolean;
  c: number;
  start: number;
  length: number;
  stations: { s: number; name: string }[];
}
export interface Train {
  line: number;
  s: number;
  dir: 1 | -1;
  v: number;
  gear: -1 | 0 | 1;
  next: number;
  doors: boolean;
  dwell: number;
  served: number;
  complete: boolean;
}
export interface Rail {
  lines: RailLine[];
  trains: Train[];
  player: number | null;
}
export const TRAIN_LENGTH = 18;
export const TRAM_SECTIONS = 5;
export const RAIL_CONTACT_HEIGHT = 4.66;
export const RAIL_BOARDING_HEIGHT = 0.73;
/** Close the trench only once the full tunnel roof fits below the street. */
export function railTunnelEnclosed(l: RailLine, s: number) {
  return railHeight(l, s) + 5.95 < -0.05;
}
export const RAIL_OFFSET = 1.85;
/** Gap kept between a median wire mast and the kerb line of a crossing street. */
export const RAIL_MAST_CLEARANCE = 2;
export const RAIL_ACCEL = 1.1;
export const RAIL_BRAKE = 1.8;
export function createRail(): Rail {
  const streets = NAMED_STREETS.filter((r) => r.w >= 24);
  const avenues = NAMED_AVENUES.filter((r) => r.w >= 24);
  const lines = [false, true].map((avenue, i): RailLine => {
    const road = avenue ? avenues[5] : streets[4];
    const start = (avenue ? BOUNDS.minZ : BOUNDS.minX) + 90;
    const length = (avenue ? BOUNDS.maxZ : BOUNDS.maxX) - 90 - start;
    const c = road?.c ?? 0;
    const n = Math.max(4, Math.floor(length / 430));
    const line = {
      id: i === 0 ? "J" : "K",
      name: `${road?.name ?? "City"} Rail`,
      avenue,
      c,
      start,
      length,
      stations: [],
    } as RailLine;
    line.stations = Array.from({ length: n + 1 }, (_, k) => {
      let s = 30 + (k * (length - 60)) / n;
      if (railHeight(line, s) >= -0.2) {
        for (const crossing of avenue ? STREETS : AVENUES) {
          const clearance = crossing.w / 2 + 16;
          const along = start + s;
          if (Math.abs(along - crossing.c) < clearance)
            s = crossing.c + (along < crossing.c ? -clearance : clearance) - start;
        }
      }
      const p = railPoint(line, s, 1);
      return { s, name: crossStreets(p.x, p.z, avenue) };
    });
    return line;
  });
  const trains = lines.flatMap((l, line) =>
    ([1, -1] as const).map((dir) => newTrain(l, line, dir)),
  );
  return { lines, trains, player: null };
}
function newTrain(l: RailLine, line: number, dir: 1 | -1): Train {
  const next = dir === 1 ? 1 : l.stations.length - 2;
  return {
    line,
    s: l.stations[dir === 1 ? 0 : l.stations.length - 1]?.s ?? 30,
    dir,
    v: 0,
    gear: 1,
    next,
    doors: false,
    dwell: 0,
    served: 0,
    complete: false,
  };
}
export function railHeight(l: RailLine, s: number): number {
  const a = l.length * 0.3,
    b = l.length * 0.7,
    ramp = 190;
  if (s < a || s > b) return 0.12;
  return 0.12 - (l.avenue ? 16 : 10) * Math.min(1, (s - a) / ramp, (b - s) / ramp);
}
export function railPoint(l: RailLine, s: number, dir: 1 | -1) {
  const along = l.start + s;
  return {
    x: l.avenue ? l.c - dir * RAIL_OFFSET : along,
    z: l.avenue ? along : l.c + dir * RAIL_OFFSET,
    y: railHeight(l, s),
    heading: l.avenue ? (dir === 1 ? 0 : Math.PI) : (dir * Math.PI) / 2,
  };
}
export function railContactPoint(l: RailLine, s: number, dir: 1 | -1) {
  const p = railPoint(l, s, dir);
  return { ...p, y: p.y + RAIL_CONTACT_HEIGHT };
}
/** Where the wire supports stand: about every 25 m, never inside a crossing street. */
export function railWireSupports(l: RailLine): { s: number; underground: boolean }[] {
  const seen = new Set<number>();
  const out: { s: number; underground: boolean }[] = [];
  for (let grid = 0; grid < l.length; grid += 25) {
    let s = grid;
    if (railHeight(l, s) >= -0.2) {
      for (const crossing of l.avenue ? STREETS : AVENUES) {
        const clearance = crossing.w / 2 + RAIL_MAST_CLEARANCE;
        const along = l.start + s;
        if (Math.abs(along - crossing.c) < clearance)
          s = crossing.c + (along < crossing.c ? -clearance : clearance) - l.start;
      }
    }
    const key = Math.round(s * 10);
    if (s < 0 || s > l.length || seen.has(key)) continue;
    seen.add(key);
    out.push({ s, underground: railHeight(l, s) < -0.2 });
  }
  return out;
}
/** Street stops have no raised median: signs belong beyond both road kerbs. */
export function railStationLayout(l: RailLine, s: number) {
  const y = railHeight(l, s);
  const underground = y < -0.2;
  let along = l.start + s;
  let across = l.c;
  if (!underground) {
    const road = (l.avenue ? AVENUES : STREETS).find((r) => Math.abs(r.c - l.c) < 0.01);
    across += (road?.w ?? 24) / 2 + 0.7;
    // The four-metre sign must also clear any intersecting street.
    for (const crossing of l.avenue ? STREETS : AVENUES) {
      const clearance = crossing.w / 2 + 3;
      if (Math.abs(along - crossing.c) < clearance)
        along = crossing.c + (along < crossing.c ? -clearance : clearance);
    }
  }
  return { x: l.avenue ? across : along, z: l.avenue ? along : across, y, underground };
}
/** Each articulated body follows its own track tangent, including ramp transitions. */
export function railBodyPose(l: RailLine, s: number, dir: 1 | -1, offset: number, length: number) {
  const center = railPoint(l, s + dir * offset, dir);
  const front = railPoint(l, s + dir * (offset + length / 2), dir);
  const rear = railPoint(l, s + dir * (offset - length / 2), dir);
  return {
    ...center,
    pitch: Math.atan2(front.y - rear.y, Math.hypot(front.x - rear.x, front.z - rear.z)),
  };
}
export function railPortals(lines: RailLine[]): Box[] {
  return lines.flatMap((l) =>
    [l.length * 0.3, l.length * 0.7 - 190].map((s) =>
      l.avenue
        ? { minX: l.c - 3.5, maxX: l.c + 3.5, minZ: l.start + s, maxZ: l.start + s + 190 }
        : { minZ: l.c - 3.5, maxZ: l.c + 3.5, minX: l.start + s, maxX: l.start + s + 190 },
    ),
  );
}
/** Surface trams share bus priority; underground trains never request street greens. */
export function requestRailPriority(r: Rail, priority: TransitPriority, clock: number) {
  for (const t of r.trains) {
    const l = r.lines[t.line];
    if (!l || t.complete || t.doors) continue;
    const p = railPoint(l, t.s, t.dir);
    if (p.y <= -0.2) continue;
    const motion = t.v < -0.05 || (Math.abs(t.v) <= 0.05 && t.gear === -1) ? -1 : 1;
    const approach = lightAhead(
      p.x,
      p.z,
      Math.sin(p.heading) * motion,
      Math.cos(p.heading) * motion,
      clock,
      false,
      priority,
    );
    if (approach?.crossing && approach.dist < 100)
      requestTransitPriority(priority, clock, approach.crossing.x, approach.crossing.z, l.avenue);
  }
}
export function driveTrain(r: Rail, line: number) {
  const index = r.trains.findIndex((t) => t.line === line && t.dir === 1);
  const l = r.lines[line];
  if (index < 0 || !l) return;
  if (r.player !== null) {
    const old = r.trains[r.player];
    if (old) old.complete = true;
  }
  r.trains[index] = newTrain(l, line, 1);
  r.player = index;
}
export function trainDoors(r: Rail): boolean {
  const t = r.trains[r.player ?? -1];
  const l = t && r.lines[t.line];
  if (!t || !l || Math.abs(t.v) > 0.15) return false;
  const st = l.stations[t.next];
  if (!t.doors && (!st || Math.abs(t.s - st.s) > 6)) return false;
  if (t.doors && t.dwell < 5) return false;
  t.doors = !t.doors;
  if (!t.doors) advanceStation(t, l);
  return true;
}
/** Reverse changes motion, never the track lane or the ordered trip stops. */
export function selectTrainGear(r: Rail, gear: -1 | 0 | 1): boolean {
  const t = r.trains[r.player ?? -1];
  if (!t || Math.abs(t.v) > 0.15) return false;
  t.gear = gear;
  t.v = 0;
  return true;
}
function advanceStation(t: Train, l: RailLine) {
  t.served++;
  t.dwell = 0;
  t.next += t.dir;
  if (t.next < 0 || t.next >= l.stations.length) {
    t.complete = true;
    t.v = 0;
  }
}
export function stepRail(
  r: Rail,
  input: BusInput,
  dt: number,
  clock: number,
  priority?: TransitPriority,
  hazards: { x: number; z: number; r: number }[] = [],
) {
  for (let i = 0; i < r.trains.length; i++) {
    const t = r.trains[i];
    const l = t && r.lines[t.line];
    if (!t || !l) continue;
    const player = r.player === i;
    if (t.complete) {
      if (player) continue;
      Object.assign(t, newTrain(l, t.line, t.dir === 1 ? -1 : 1));
    }
    if (t.doors) {
      t.v = 0;
      t.dwell += dt;
      if (!player && t.dwell >= 7) {
        t.doors = false;
        advanceStation(t, l);
      }
      continue;
    }
    const st = l.stations[t.next];
    const gap = st ? (st.s - t.s) * t.dir : 0;
    const motion = player && (t.v < -0.05 || (Math.abs(t.v) <= 0.05 && t.gear === -1)) ? -1 : 1;
    let limit =
      motion === -1
        ? 6
        : Math.min(player ? 18 : 14, Math.sqrt(2 * RAIL_BRAKE * Math.max(0, gap - 1)));
    const p = railPoint(l, t.s, t.dir),
      fx = Math.sin(p.heading) * motion,
      fz = Math.cos(p.heading) * motion;
    if (p.y > -0.2) {
      const light = lightAhead(p.x, p.z, fx, fz, clock, false, priority);
      if (light && light.state !== GREEN)
        limit = Math.min(
          limit,
          Math.sqrt(2 * RAIL_BRAKE * Math.max(0, light.dist - TRAIN_LENGTH / 2 - 2)),
        );
      for (const h of hazards) {
        const dx = h.x - p.x,
          dz = h.z - p.z,
          along = dx * fx + dz * fz,
          side = Math.abs(dx * fz - dz * fx);
        if (along > 0 && side < 1.5 + h.r)
          limit = Math.min(
            limit,
            Math.sqrt(2 * RAIL_BRAKE * Math.max(0, along - TRAIN_LENGTH / 2 - h.r - 2)),
          );
      }
    }
    for (let j = 0; j < r.trains.length; j++) {
      const other = r.trains[j];
      if (j === i || !other || other.line !== t.line || other.dir !== t.dir) continue;
      const d = (other.s - t.s) * t.dir * motion;
      if (d > 0)
        limit = Math.min(limit, Math.sqrt(2 * RAIL_BRAKE * Math.max(0, d - TRAIN_LENGTH - 5)));
    }
    const power = player ? input.throttle * Math.abs(t.gear) : 1;
    const brake = player ? (input.handbrake ? 1 : input.brake) : 0;
    t.v =
      motion *
      Math.max(
        0,
        Math.min(limit, Math.abs(t.v) + (power * RAIL_ACCEL - brake * RAIL_BRAKE - 0.06) * dt),
      );
    t.s = Math.max(15, Math.min(l.length - 15, t.s + t.dir * t.v * dt));
    if (t.v === 0) t.v = 0; // Normalize reverse's negative zero at a standstill.
    if ((t.s <= 15 && t.dir * t.v < 0) || (t.s >= l.length - 15 && t.dir * t.v > 0)) t.v = 0;
    if (!player && gap <= 1.2 && gap >= -1 && t.v < 0.5) {
      t.s = st?.s ?? t.s;
      t.v = 0;
      t.doors = true;
    }
  }
}
