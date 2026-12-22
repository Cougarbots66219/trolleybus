// Trolleybus simulation: driving, collector poles on the overhead wire, dewiring and restringing.
// Pure TypeScript: no React, no three.js. Units: metres, seconds, radians.
import { type Network, type Sample, pointAt } from "./network";
import { BOUNDS, OBSTACLES, type Box } from "./world";
import { railElevatedApproaches, railTrenches, railViaductPiers } from "./rail";
import { ROAD_CLOSURES } from "./road-closures";
import { nearbyLightPosts } from "./signal-fixtures";

let solidBoxes: Box[] | null = null;
/** Buildings, hall walls and the open tram ramps: nothing a bus may drive into. */
const solid = () =>
  (solidBoxes ??= [
    ...(OBSTACLES as Box[]),
    ...railTrenches(),
    ...railElevatedApproaches(),
    ...railViaductPiers(),
    ...ROAD_CLOSURES,
  ]);

// ---- vehicle -------------------------------------------------------------
export const WHEELBASE = 7.24;
/** model origin sits this far ahead of the rear axle */
export const ORIGIN_AHEAD = 3.354;
export const HALF_WIDTH = 1.3;
export const MAX_STEER = 1.05; // a very sharp lock: the owner wants the bus to turn tightly (about 4 m at the rear axle)
export const STEER_RATE = 1.7;
export const TOP_SPEED = 18; // 65 km/h on the wire
export const BATTERY_TOP_SPEED = 8.3; // 30 km/h off the wire
export const REVERSE_TOP_SPEED = 2; // below the speed at which backing up throws the poles off
export const ACCEL = 1.35;
export const BATTERY_ACCEL = 0.9;
export const SERVICE_BRAKE = 2.6;
export const HAND_BRAKE = 4.2;
export const ROLL_DRAG = 0.07;
export const AIR_DRAG = 0.0009;
/** hitting something slower than this is a bump, not a collision */
export const CRASH_SPEED = 2.5;
/** the gear selector only moves below this speed */
export const SHIFT_SPEED = 0.5;

// ---- collector poles ------------------------------------------------------
export const WIRE_HEIGHT = 5.7;
export const POLE_BASE_HEIGHT = 3.42;
export const POLE_LENGTH = 6.2;
/** pole bases sit this far ahead of the rear axle */
export const POLE_BASE_AHEAD = 2.55;
export const POLE_SPACING = 0.3; // half the gap between the two wires / the two poles
/** horizontal reach of a pole that touches the wire */
export const POLE_REACH = Math.sqrt(POLE_LENGTH ** 2 - (WIRE_HEIGHT - POLE_BASE_HEIGHT) ** 2);
/** the poles leave the wire when they swing further sideways than this */
export const MAX_SWING = 0.87; // 50 degrees: about 4.4 m either side of the wire
export const WARN_SWING = 0.6;
export const CURVE_DEWIRE_SPEED = 8.4; // 30 km/h on a curve
export const CURVE_WARN_SPEED = 6.7; // 24 km/h
export const SWITCH_DEWIRE_SPEED = 11.2; // 40 km/h through a switch
export const REVERSE_DEWIRE_SPEED = 2.3; // 8 km/h backwards with poles up
export const RESTRING_SWING = 0.62;
export const POLE_FLY_PITCH = 1.05;
export const POLE_RETRIEVED_PITCH = 0.1;
export const POLE_HOOK_PITCH = 0.03;
export const RESTRING_TIME = 3.2;
export const LOWER_TIME = 1.8;

export type PoleState = "wire" | "flying" | "retrieved" | "lowering" | "down" | "restring";
export type Signal = -1 | 0 | 1; // -1 left, 1 right
export type Gear = -1 | 0 | 1;
export type DewireCause = "swing" | "lost" | "curve" | "switch" | "reverse" | "manual";

export interface BusInput {
  throttle: number;
  brake: number;
  /** -1 = full left, 1 = full right */
  steer: number;
  handbrake: boolean;
}

export interface Bus {
  /** rear axle centre */
  x: number;
  z: number;
  /** forward = (sin heading, cos heading) */
  heading: number;
  /** signed speed along forward */
  v: number;
  steer: number;
  /** the driver's direction selector: 1 = D, 0 = N, -1 = R; it only changes when the driver shifts */
  gear: Gear;
  accelLong: number;
  accelLat: number;
  signal: Signal;
  signalHeading: number;
  doorsOpen: boolean;
  doors: number; // 0 closed .. 1 open
  battery: number; // 0..1
  power: "wire" | "battery" | "none";
  motor: number; // -1 regen .. 1 full traction, for sound and the HUD
  pole: {
    state: PoleState;
    edge: number;
    s: number;
    trail: number[];
    timer: number;
    yaw: [number, number];
    pitch: [number, number];
    yawV: [number, number];
    pitchV: [number, number];
    swing: number;
    cause: DewireCause | null;
    target: { edge: number; s: number } | null;
    from: { yaw: [number, number]; pitch: [number, number] };
    /** kind of the last switch the poles took */
    lastSwitch: string;
  };
  events: string[];
}

const tmp: Sample = { x: 0, z: 0, tx: 0, tz: 1 };
export const WIRE_PITCH = Math.asin((WIRE_HEIGHT - POLE_BASE_HEIGHT) / POLE_LENGTH);

export function createBus(x: number, z: number, heading: number): Bus {
  return {
    x,
    z,
    heading,
    v: 0,
    steer: 0,
    gear: 1,
    accelLong: 0,
    accelLat: 0,
    signal: 0,
    signalHeading: heading,
    doorsOpen: false,
    doors: 0,
    battery: 1,
    power: "battery",
    motor: 0,
    pole: {
      state: "down",
      edge: -1,
      s: 0,
      trail: [],
      timer: 0,
      yaw: [0, 0],
      pitch: [POLE_HOOK_PITCH, POLE_HOOK_PITCH],
      yawV: [0, 0],
      pitchV: [0, 0],
      swing: 0,
      cause: null,
      target: null,
      from: { yaw: [0, 0], pitch: [POLE_HOOK_PITCH, POLE_HOOK_PITCH] },
      lastSwitch: "",
    },
    events: [],
  };
}

const fwdX = (b: Bus) => Math.sin(b.heading);
const fwdZ = (b: Bus) => Math.cos(b.heading);

/** World position of the point midway between the two pole bases. */
export function poleBase(b: Bus): { x: number; z: number } {
  return { x: b.x + fwdX(b) * POLE_BASE_AHEAD, z: b.z + fwdZ(b) * POLE_BASE_AHEAD };
}

/** Sideways swing of a pole from base (bx,bz) to head (hx,hz); positive = towards the bus's right. */
function swingOf(b: Bus, bx: number, bz: number, hx: number, hz: number): number {
  const fx = fwdX(b);
  const fz = fwdZ(b);
  const dx = hx - bx;
  const dz = hz - bz;
  const lon = dx * fx + dz * fz;
  const lat = dx * -fz + dz * fx;
  return Math.atan2(lat, -lon);
}

/**
 * Slides the collector head along the wire until it is exactly one pole reach from the base.
 * Returns false when no such point exists near the head: the wire is out of reach.
 */
function trackWire(b: Bus, net: Network): boolean {
  const p = b.pole;
  const base = poleBase(b);
  for (let it = 0; it < 12; it++) {
    const e = net.edges[p.edge];
    if (!e) return false;
    pointAt(e, p.s, tmp);
    const dx = tmp.x - base.x;
    const dz = tmp.z - base.z;
    const dist = Math.hypot(dx, dz) || 1e-6;
    const err = dist - POLE_REACH;
    if (Math.abs(err) < 0.004) return true;
    // how fast the distance changes when the head moves forward along the wire
    const c = (dx * tmp.tx + dz * tmp.tz) / dist;
    if (Math.abs(c) < 0.12) return false; // pole square to the wire: nothing left to slide along
    let ds = -err / c;
    ds = Math.max(-1.5, Math.min(1.5, ds));
    let s = p.s + ds;
    if (s > e.len) {
      const node = net.nodes[e.to];
      const outs = node?.out ?? [];
      if (outs.length === 0) {
        s = e.len;
      } else {
        let next = outs[0] ?? -1;
        if (outs.length > 1) {
          const want = b.signal === -1 ? "left" : b.signal === 1 ? "right" : "straight";
          const byKind = (k: string) => outs.find((o) => net.edges[o]?.kind === k);
          next = byKind(want) ?? byKind("straight") ?? next;
          p.lastSwitch = net.edges[next]?.kind ?? "";
          b.events.push("switch");
          if (Math.abs(b.v) > SWITCH_DEWIRE_SPEED) {
            p.cause = "switch";
            return false;
          }
        }
        p.trail.push(p.edge);
        if (p.trail.length > 6) p.trail.shift();
        p.edge = next;
        s -= e.len;
      }
    } else if (s < 0) {
      const back = p.trail.pop() ?? net.nodes[e.from]?.inn[0];
      const be = back === undefined ? undefined : net.edges[back];
      if (!be) {
        s = 0;
      } else {
        p.edge = be.id;
        s += be.len;
      }
    }
    p.s = s;
  }
  // did not converge: accept only a near miss
  const e = net.edges[p.edge];
  if (!e) return false;
  pointAt(e, p.s, tmp);
  return Math.abs(Math.hypot(tmp.x - base.x, tmp.z - base.z) - POLE_REACH) < 0.25;
}

/** Sets yaw and pitch of both poles so that each shoe sits on its own wire. */
function poseOnWire(
  b: Bus,
  net: Network,
  edge: number,
  s: number,
  yaw: [number, number],
  pitch: [number, number],
) {
  const e = net.edges[edge];
  if (!e) return;
  pointAt(e, s, tmp);
  const base = poleBase(b);
  const rx = -fwdZ(b);
  const rz = fwdX(b);
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? -1 : 1; // 0 = left pole, 1 = right pole
    const bx = base.x + rx * side * POLE_SPACING;
    const bz = base.z + rz * side * POLE_SPACING;
    const hx = tmp.x + -tmp.tz * side * POLE_SPACING;
    const hz = tmp.z + tmp.tx * side * POLE_SPACING;
    yaw[i] = swingOf(b, bx, bz, hx, hz);
    pitch[i] = Math.atan2(WIRE_HEIGHT - POLE_BASE_HEIGHT, Math.hypot(hx - bx, hz - bz));
  }
}

export function dewire(b: Bus, cause: DewireCause) {
  const p = b.pole;
  if (p.state !== "wire") return;
  p.state = "flying";
  p.cause = cause;
  p.timer = 0;
  // the springs throw the poles up; whichever way they were swinging, they keep going
  const kick = (p.swing >= 0 ? 1 : -1) * (0.8 + Math.min(1.5, Math.abs(b.v) * 0.12));
  p.yawV = [kick, kick * 0.8];
  p.pitchV = [3.2, 2.7];
  b.events.push("dewire");
}

/** Finds the spot on a wire that a stopped bus can reach with its poles, or null. */
export function findRestringTarget(b: Bus, net: Network): { edge: number; s: number } | null {
  const base = poleBase(b);
  const fx = fwdX(b);
  const fz = fwdZ(b);
  let best: { edge: number; s: number } | null = null;
  let bestSwing = RESTRING_SWING;
  for (const e of net.edges) {
    const a = e.pts[0];
    const z = e.pts[e.pts.length - 1];
    if (!a || !z) continue;
    // skip edges that are nowhere near
    const far = e.len + 12;
    if (
      Math.hypot(a.x - base.x, a.z - base.z) > far &&
      Math.hypot(z.x - base.x, z.z - base.z) > far
    )
      continue;
    for (let s = 0; s <= e.len; s += 0.25) {
      pointAt(e, s, tmp);
      if (Math.abs(Math.hypot(tmp.x - base.x, tmp.z - base.z) - POLE_REACH) > 0.2) continue;
      if (tmp.tx * fx + tmp.tz * fz < 0.5) continue; // wire must run roughly our way
      const sw = Math.abs(swingOf(b, base.x, base.z, tmp.x, tmp.z));
      // prefer lanes over junction curves when both are in reach
      const score = sw + (e.kind === "lane" || e.kind === "straight" ? 0 : 0.15);
      if (score < bestSwing) {
        bestSwing = score;
        best = { edge: e.id, s };
      }
    }
  }
  return best;
}

/** Starts putting the poles back on the wire. Returns false when no wire is within reach. */
export function restring(b: Bus, net: Network): boolean {
  const p = b.pole;
  if (p.state !== "retrieved" && p.state !== "down") return false;
  if (Math.abs(b.v) > 0.3) {
    b.events.push("mustStop");
    return false;
  }
  const target = findRestringTarget(b, net);
  if (!target) {
    b.events.push("noWire");
    return false;
  }
  p.target = target;
  p.from = { yaw: [p.yaw[0], p.yaw[1]], pitch: [p.pitch[0], p.pitch[1]] };
  p.state = "restring";
  p.timer = 0;
  b.events.push("restringStart");
  return true;
}

export function lowerPoles(b: Bus) {
  const p = b.pole;
  if (p.state !== "wire") return;
  p.from = { yaw: [p.yaw[0], p.yaw[1]], pitch: [p.pitch[0], p.pitch[1]] };
  p.state = "lowering";
  p.timer = 0;
  b.events.push("lower");
}

const ease = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function stepPoles(b: Bus, net: Network, dt: number) {
  const p = b.pole;
  p.timer += dt;
  switch (p.state) {
    case "wire": {
      p.cause = null;
      const ok = trackWire(b, net);
      const e = net.edges[p.edge];
      if (ok && e) {
        pointAt(e, p.s, tmp);
        const base = poleBase(b);
        p.swing = swingOf(b, base.x, base.z, tmp.x, tmp.z);
        poseOnWire(b, net, p.edge, p.s, p.yaw, p.pitch);
      }
      if (!ok || !e) dewire(b, p.cause ?? "lost");
      else if (Math.abs(p.swing) > MAX_SWING) dewire(b, "swing");
      else if ((e.kind === "left" || e.kind === "right") && Math.abs(b.v) > CURVE_DEWIRE_SPEED)
        dewire(b, "curve");
      else if (b.v < -REVERSE_DEWIRE_SPEED) dewire(b, "reverse");
      break;
    }
    case "flying": {
      // undamped-ish springs: the poles whip up and wave about
      for (let i = 0; i < 2; i++) {
        const kP = 55;
        const cP = 3.2;
        p.pitchV[i] =
          (p.pitchV[i] ?? 0) +
          (kP * (POLE_FLY_PITCH - (p.pitch[i] ?? 0)) - cP * (p.pitchV[i] ?? 0)) * dt;
        p.pitch[i] = (p.pitch[i] ?? 0) + (p.pitchV[i] ?? 0) * dt;
        const kY = 9;
        const cY = 1.1;
        p.yawV[i] = (p.yawV[i] ?? 0) + (-kY * (p.yaw[i] ?? 0) - cY * (p.yawV[i] ?? 0)) * dt;
        p.yaw[i] = (p.yaw[i] ?? 0) + (p.yawV[i] ?? 0) * dt;
      }
      if (p.timer > 1.5) {
        p.state = "retrieved";
        p.timer = 0;
        b.events.push("retrieve");
      }
      break;
    }
    case "retrieved": {
      // the retrievers have caught the ropes and haul the poles down
      const k = 1 - Math.exp(-3.5 * dt);
      for (let i = 0; i < 2; i++) {
        p.pitch[i] = lerp(p.pitch[i] ?? 0, POLE_RETRIEVED_PITCH, k);
        p.yaw[i] = lerp(p.yaw[i] ?? 0, 0, k * 0.7);
      }
      break;
    }
    case "lowering": {
      for (let i = 0; i < 2; i++) {
        const t = ease((p.timer - i * 0.35) / (LOWER_TIME - 0.35));
        p.pitch[i] = lerp(p.from.pitch[i] ?? 0, POLE_HOOK_PITCH, ease(t * 1.4));
        p.yaw[i] = lerp(p.from.yaw[i] ?? 0, 0, ease((t - 0.4) / 0.6));
      }
      if (p.timer >= LOWER_TIME) {
        p.state = "down";
        b.events.push("hooked");
      }
      break;
    }
    case "down":
      break;
    case "restring": {
      const tg = p.target;
      if (!tg || Math.abs(b.v) > 0.5) {
        p.state = "retrieved";
        break;
      }
      const ty: [number, number] = [0, 0];
      const tp: [number, number] = [0, 0];
      poseOnWire(b, net, tg.edge, tg.s, ty, tp);
      const stagger = 0.6;
      const span = RESTRING_TIME - stagger;
      for (let i = 0; i < 2; i++) {
        const t = (p.timer - i * stagger) / span;
        // 1: swing under the wire while still held low, 2: let the pole rise onto the wire
        const under = (tp[i] ?? 0) - 0.14;
        if (t < 0.6) {
          const u = ease(t / 0.6);
          p.yaw[i] = lerp(p.from.yaw[i] ?? 0, ty[i] ?? 0, u);
          p.pitch[i] = lerp(p.from.pitch[i] ?? 0, under, ease(t / 0.45));
        } else {
          const u = ease((t - 0.6) / 0.4);
          p.yaw[i] = ty[i] ?? 0;
          p.pitch[i] = lerp(under, tp[i] ?? 0, u);
        }
      }
      if (p.timer >= RESTRING_TIME) {
        p.state = "wire";
        p.edge = tg.edge;
        p.s = tg.s;
        p.trail = [];
        p.target = null;
        b.events.push("contact");
      }
      break;
    }
  }
}

export const BUS_BODY_OFFSETS = [-1.9, 0.9, 3.7, 6.5, 8.4] as const; // from the rear axle
export const BUS_BODY_RADIUS = 1.45;
const CIRCLES = BUS_BODY_OFFSETS;
const CIRCLE_R = BUS_BODY_RADIUS;

function collide(b: Bus, extra: readonly { x: number; z: number; r: number }[]) {
  const fx = fwdX(b);
  const fz = fwdZ(b);
  const obstacles = [...solid(), ...nearbyLightPosts(b.x, b.z)];
  let hit = 0;
  let sumX = 0;
  let sumZ = 0;
  const push = (px: number, pz: number) => {
    b.x += px;
    b.z += pz;
    sumX += px;
    sumZ += pz;
    hit = Math.max(hit, Math.hypot(px, pz));
  };
  for (const off of CIRCLES) {
    const cx = b.x + fx * off;
    const cz = b.z + fz * off;
    if (cx < BOUNDS.minX + CIRCLE_R) push(BOUNDS.minX + CIRCLE_R - cx, 0);
    if (cx > BOUNDS.maxX - CIRCLE_R) push(BOUNDS.maxX - CIRCLE_R - cx, 0);
    if (cz < BOUNDS.minZ + CIRCLE_R) push(0, BOUNDS.minZ + CIRCLE_R - cz);
    if (cz > BOUNDS.maxZ - CIRCLE_R) push(0, BOUNDS.maxZ - CIRCLE_R - cz);
    for (const o of obstacles) {
      if (
        cx < o.minX - CIRCLE_R ||
        cx > o.maxX + CIRCLE_R ||
        cz < o.minZ - CIRCLE_R ||
        cz > o.maxZ + CIRCLE_R
      )
        continue;
      const nx = Math.max(o.minX, Math.min(o.maxX, cx));
      const nz = Math.max(o.minZ, Math.min(o.maxZ, cz));
      let dx = cx - nx;
      let dz = cz - nz;
      // A rounding speck must not gradually deflect a head-on impact around a thin post.
      if (Math.abs(dx) < 1e-9) dx = 0;
      if (Math.abs(dz) < 1e-9) dz = 0;
      let d = Math.hypot(dx, dz);
      if (d >= CIRCLE_R) continue;
      if (d < 1e-4) {
        // centre is inside the box: leave by the nearest face
        const l = cx - o.minX;
        const r = o.maxX - cx;
        const t = cz - o.minZ;
        const bt = o.maxZ - cz;
        const m = Math.min(l, r, t, bt);
        if (m === l) push(-(l + CIRCLE_R), 0);
        else if (m === r) push(r + CIRCLE_R, 0);
        else if (m === t) push(0, -(t + CIRCLE_R));
        else push(0, bt + CIRCLE_R);
        continue;
      }
      dx /= d;
      dz /= d;
      d = CIRCLE_R - d;
      push(dx * d, dz * d);
    }
    for (const o of extra) {
      const dx = cx - o.x;
      const dz = cz - o.z;
      const d = Math.hypot(dx, dz);
      const min = CIRCLE_R + o.r;
      if (d < min && d > 1e-4) push((dx / d) * (min - d), (dz / d) * (min - d));
    }
  }
  // being nudged from behind or from the side must not hold the bus back: only driving into something does
  const len = Math.hypot(sumX, sumZ);
  const against = len > 1e-6 ? ((sumX * fx + sumZ * fz) / len) * Math.sign(b.v) : 0;
  if (hit > 0 && against < -0.25) {
    if (Math.abs(b.v) > CRASH_SPEED) b.events.push("crash");
    b.v *= 0.5;
    if (Math.abs(b.v) < 0.6) b.v *= 0.5;
  }
}

/** Advances the bus by dt seconds. `others` are round obstacles such as traffic. */
export function stepBus(
  b: Bus,
  net: Network,
  input: BusInput,
  dt: number,
  others: readonly { x: number; z: number; r: number }[] = [],
) {
  const p = b.pole;
  // --- power available
  const busyPoles = p.state === "restring" || p.state === "lowering";
  if (p.state === "wire") b.power = "wire";
  else b.power = b.battery > 0.001 ? "battery" : "none";
  const interlock = b.doorsOpen || b.doors > 0.02 || busyPoles;

  // --- the brake only ever brakes; direction comes from the gear the driver selected
  let throttle = b.gear === 0 ? 0 : Math.max(0, Math.min(1, input.throttle));
  let brake = Math.max(0, Math.min(1, input.brake));
  if (interlock) {
    throttle = 0;
    brake = 1;
  }

  // --- steering, slower and shallower at speed
  const speed = Math.abs(b.v);
  const maxSteer = MAX_STEER / (1 + (speed / 13) ** 2);
  const target = Math.max(-1, Math.min(1, input.steer)) * maxSteer;
  const rate = STEER_RATE * (input.steer === 0 ? 1.4 : 1) * dt;
  b.steer += Math.max(-rate, Math.min(rate, target - b.steer));

  // --- traction and braking
  const onWire = b.power === "wire";
  const top = b.gear === -1 ? REVERSE_TOP_SPEED : onWire ? TOP_SPEED : BATTERY_TOP_SPEED;
  let drive = 0;
  if (b.power !== "none" && throttle > 0 && speed < top) {
    const a0 = onWire ? ACCEL : BATTERY_ACCEL;
    const base = onWire ? 7 : 4;
    drive =
      throttle *
      a0 *
      Math.min(1, base / Math.max(speed, 0.1)) *
      Math.min(1, (top - speed) / 1.5 + 0.15);
  }
  const braking = brake * SERVICE_BRAKE + (input.handbrake ? HAND_BRAKE : 0);
  const drag = ROLL_DRAG + AIR_DRAG * speed * speed;
  const v0 = b.v;
  let v = b.v + drive * b.gear * dt;
  const slow = (braking + drag) * dt;
  if (Math.abs(v) <= slow && drive === 0) v = 0;
  else v -= Math.sign(v) * Math.min(Math.abs(v), slow);
  b.v = v;
  b.motor = drive > 0 ? throttle : brake > 0 && speed > 0.5 ? -brake : 0;

  // --- move (kinematic bicycle about the rear axle; positive steer turns right)
  const yawRate = -(b.v / WHEELBASE) * Math.tan(b.steer);
  b.heading += yawRate * dt;
  b.x += fwdX(b) * b.v * dt;
  b.z += fwdZ(b) * b.v * dt;
  collide(b, others);
  const k = 1 - Math.exp(-8 * dt);
  b.accelLong += ((b.v - v0) / Math.max(dt, 1e-4) - b.accelLong) * k;
  b.accelLat += (b.v * yawRate - b.accelLat) * k;

  // --- battery: charges under the wire, drains when driving off it
  if (onWire) b.battery = Math.min(1, b.battery + dt / 60);
  else if (drive > 0) b.battery = Math.max(0, b.battery - (dt / 110) * (0.35 + throttle));

  // --- doors
  const want = b.doorsOpen ? 1 : 0;
  b.doors += Math.max(-dt / 1.4, Math.min(dt / 1.4, want - b.doors));

  // --- turn signal cancels itself once the turn is made
  if (b.signal !== 0) {
    let dh = b.heading - b.signalHeading;
    dh = Math.atan2(Math.sin(dh), Math.cos(dh));
    if (Math.abs(dh) > 1.2 && Math.abs(b.steer) < 0.12) b.signal = 0;
  }

  stepPoles(b, net, dt);
  if (b.pole.state === "wire") b.power = "wire";
  else if (b.power === "wire") b.power = b.battery > 0.001 ? "battery" : "none";
}

export function setSignal(b: Bus, s: Signal) {
  b.signal = b.signal === s ? 0 : s;
  b.signalHeading = b.heading;
}

/** Moves the gear selector to D (1), N (0) or R (-1). Only works at a standstill. */
export function selectGear(b: Bus, gear: Gear): boolean {
  if (gear === b.gear) return true;
  if (Math.abs(b.v) > SHIFT_SPEED) return false;
  b.gear = gear;
  b.events.push("gear");
  return true;
}

/** Doors only move at a standstill. */
export function toggleDoors(b: Bus): boolean {
  if (Math.abs(b.v) > 0.2) return false;
  b.doorsOpen = !b.doorsOpen;
  b.events.push(b.doorsOpen ? "doorOpen" : "doorClose");
  return true;
}

/** Puts the bus on a lane with its poles already on the wire. */
export function placeOnWire(b: Bus, net: Network, edge: number, s: number) {
  const e = net.edges[edge];
  if (!e) return;
  pointAt(e, s, tmp);
  b.heading = Math.atan2(tmp.tx, tmp.tz);
  // put the pole base, not the rear axle, POLE_REACH ahead of the head
  b.x = tmp.x + tmp.tx * (POLE_REACH - POLE_BASE_AHEAD);
  b.z = tmp.z + tmp.tz * (POLE_REACH - POLE_BASE_AHEAD);
  b.v = 0;
  b.steer = 0;
  b.gear = 1;
  const p = b.pole;
  p.state = "wire";
  p.edge = edge;
  p.s = s;
  p.trail = [];
  p.target = null;
  p.cause = null;
  poseOnWire(b, net, edge, s, p.yaw, p.pitch);
}

/** World position of the collector shoe of pole i (0 = left, 1 = right). */
export function poleTip(b: Bus, i: number, out: { x: number; y: number; z: number }) {
  const fx = fwdX(b);
  const fz = fwdZ(b);
  const rx = -fz;
  const rz = fx;
  const side = i === 0 ? -1 : 1;
  const base = poleBase(b);
  const yaw = b.pole.yaw[i] ?? 0;
  const pitch = b.pole.pitch[i] ?? 0;
  const h = POLE_LENGTH * Math.cos(pitch);
  out.x = base.x + rx * side * POLE_SPACING + (-fx * Math.cos(yaw) + rx * Math.sin(yaw)) * h;
  out.z = base.z + rz * side * POLE_SPACING + (-fz * Math.cos(yaw) + rz * Math.sin(yaw)) * h;
  out.y = POLE_BASE_HEIGHT + POLE_LENGTH * Math.sin(pitch);
  return out;
}
