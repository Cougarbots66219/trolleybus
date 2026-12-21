import { describe, expect, it } from "vitest";

import {
  type Bus,
  type BusInput,
  MAX_SWING,
  createBus,
  placeOnWire,
  restring,
  setSignal,
  stepBus,
} from "@/game/sim/bus";
import { buildWireNetwork } from "@/game/sim/game";
import { type Network, pointAt } from "@/game/sim/network";

const net = buildWireNetwork();
const DT = 1 / 60;
const idle: BusInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };

function startOnLane(nearSwitch = false): Bus {
  const lane = net.edges.find(
    (e) =>
      e.kind === "lane" &&
      e.heading === 1 &&
      e.len > 100 &&
      (net.nodes[e.to]?.out.length ?? 0) === 3,
  );
  if (!lane) throw new Error("no lane with a three-way switch");
  const b = createBus(0, 0, 0);
  // Wired roads are farther apart now; switch tests must start near the junction.
  placeOnWire(b, net, lane.id, nearSwitch ? lane.len - 100 : 5);
  return b;
}

/** Drives with a simple driver that steers along the wire the poles are on. */
function drive(b: Bus, n: Network, seconds: number, speed: number, follow: boolean) {
  const s = { x: 0, z: 0, tx: 0, tz: 1 };
  for (let t = 0; t < seconds && b.pole.state === "wire"; t += DT) {
    let steer = 0;
    if (follow) {
      const e = n.edges[b.pole.edge];
      if (e) pointAt(e, b.pole.s, s);
      // steer to cancel the pole swing: the swing says which side the wire is on
      steer = Math.max(-1, Math.min(1, b.pole.swing * 3));
      // look ahead: aim at the wire direction a little further on
      const want = Math.atan2(s.tx, s.tz);
      const dh = Math.atan2(Math.sin(want - b.heading), Math.cos(want - b.heading));
      steer = Math.max(-1, Math.min(1, -dh * 2 + steer));
    }
    stepBus(
      b,
      n,
      {
        throttle: b.v < speed ? 1 : 0,
        brake: b.v > speed + 0.5 ? 0.5 : 0,
        steer,
        handbrake: false,
      },
      DT,
    );
  }
}

describe("trolley poles", () => {
  it("stay on the wire while the bus drives straight under it", () => {
    const b = startOnLane();
    drive(b, net, 8, 9, false);
    expect(b.pole.state).toBe("wire");
    expect(b.power).toBe("wire");
    expect(Math.abs(b.pole.swing)).toBeLessThan(0.05);
  });

  it("swing sideways to stay on the wire when the bus moves over in its lane", () => {
    const b = startOnLane();
    drive(b, net, 3, 6, false);
    for (let t = 0; t < 1.2; t += DT)
      stepBus(b, net, { throttle: 0.3, brake: 0, steer: 0.5, handbrake: false }, DT);
    for (let t = 0; t < 1.2; t += DT)
      stepBus(b, net, { throttle: 0.3, brake: 0, steer: -0.5, handbrake: false }, DT);
    expect(b.pole.state).toBe("wire");
    expect(Math.abs(b.pole.swing)).toBeGreaterThan(0.1);
    expect(Math.abs(b.pole.swing)).toBeLessThan(MAX_SWING);
  });

  it("dewire when the bus turns away from the wires", () => {
    const b = startOnLane();
    drive(b, net, 3, 6, false);
    for (let t = 0; t < 12 && b.pole.state === "wire"; t += DT)
      stepBus(b, net, { throttle: 0.6, brake: 0, steer: -1, handbrake: false }, DT);
    expect(b.pole.state).toBe("flying");
    expect(b.pole.cause === "swing" || b.pole.cause === "lost").toBe(true);
    expect(b.power).not.toBe("wire");
  });

  it("follow the switch set by the turn signal and take the curve", () => {
    const b = startOnLane(true);
    setSignal(b, -1);
    // corner wires are taken slowly
    drive(b, net, 90, 3.5, true);
    // signal cancels after the turn; the poles must have gone through a left curve
    expect(b.pole.lastSwitch).toBe("left");
    expect(b.pole.cause).toBeNull();
    expect(b.pole.state).toBe("wire");
  });

  it("dewire when the switch is set for a turn but the bus drives straight on", () => {
    const b = startOnLane(true);
    setSignal(b, 1);
    drive(b, net, 60, 6, false);
    expect(b.pole.lastSwitch).toBe("right");
    expect(b.pole.state).not.toBe("wire");
  });

  it("dewire when a curve is taken too fast", () => {
    const b = startOnLane(true);
    setSignal(b, -1);
    drive(b, net, 60, 10.5, true);
    expect(b.pole.cause === "curve" || b.pole.cause === "swing" || b.pole.cause === "lost").toBe(
      true,
    );
    expect(b.pole.state).not.toBe("wire");
  });

  it("can be restrung at a standstill under the wire, and not away from it", () => {
    const b = startOnLane();
    drive(b, net, 3, 6, false);
    // knock the poles off by reversing the state directly through a hard swerve
    for (let t = 0; t < 12 && b.pole.state === "wire"; t += DT)
      stepBus(b, net, { throttle: 0.6, brake: 0, steer: -1, handbrake: false }, DT);
    for (let t = 0; t < 8; t += DT) stepBus(b, net, { ...idle, brake: 1 }, DT);
    expect(b.pole.state).toBe("retrieved");
    // far from any wire: refuse
    const far = createBus(-170, 60, 0);
    far.pole.state = "retrieved";
    expect(restring(far, net)).toBe(false);
    // back under the wire: restring works and ends on the wire
    const c = startOnLane();
    c.pole.state = "retrieved";
    expect(restring(c, net)).toBe(true);
    for (let t = 0; t < 4; t += DT) stepBus(c, net, idle, DT);
    expect(c.pole.state).toBe("wire");
  });
});
