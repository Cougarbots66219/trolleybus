import { describe, expect, it } from "vitest";
import {
  createGame,
  startShift,
  stepGame,
  actionDoors,
  actionDewire,
  actionRestring,
} from "@/game/sim/game";
import { placeOnWire, type BusInput } from "@/game/sim/bus";
import { startPractice, stepPractice } from "@/game/sim/practice";
import { trainingCue } from "@/game/sim/training";

const idle: BusInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };

describe("separate practice lesson", () => {
  it("starts a short one-stop session in neutral, not a full route", () => {
    const g = createGame();
    startPractice(g);
    expect(g.practice?.stage).toBe("move");
    expect(g.tripStops).toBe(1);
    expect(g.bus.gear).toBe(0);
    expect(g.net.edges[g.bus.pole.edge]?.kind).toBe("lane");
    expect(trainingCue(g)?.key).toBe("practice-move");
  });

  it("requires forward driving, a braked halt and the right signal in order", () => {
    const g = createGame();
    startPractice(g);
    g.bus.v = 5;
    stepPractice(g, { ...idle, throttle: 1 }, 4);
    expect(g.practice?.stage).toBe("move");
    g.bus.gear = 1;
    stepPractice(g, { ...idle, throttle: 1 }, 3);
    expect(g.practice?.stage).toBe("brake");
    stepPractice(g, { ...idle, brake: 1 }, 1);
    expect(g.practice?.stage).toBe("brake");
    g.bus.v = 0;
    stepPractice(g, { ...idle, brake: 1 }, 1);
    expect(g.practice?.stage).toBe("signal");
    g.bus.signal = -1;
    stepPractice(g, idle, 1);
    expect(g.practice?.stage).toBe("signal");
    g.bus.signal = 1;
    stepPractice(g, idle, 1);
    expect(g.practice?.stage).toBe("service");
  });

  it("requires complete door service and dewire recovery before finishing", () => {
    const g = createGame();
    startPractice(g);
    if (!g.practice) throw new Error("Missing practice");
    g.practice.stage = "service";
    const stop = g.stops[g.activeStop];
    if (!stop) throw new Error("Missing practice stop");
    placeOnWire(g.bus, g.net, stop.edge, stop.s - 12);
    g.bus.v = 0;
    actionDoors(g);
    for (let t = 0; t < 8; t += 1 / 60) stepGame(g, idle, 1 / 60);
    expect(g.service.state).toBe("done");
    expect(g.practice.stage).toBe("service");
    actionDoors(g);
    for (let t = 0; t < 2; t += 1 / 60) stepGame(g, idle, 1 / 60);
    expect(g.practice.stage).toBe("dewire");
    expect(g.phase).toBe("driving");
    actionDewire(g);
    for (let t = 0; t < 4; t += 1 / 60) stepGame(g, idle, 1 / 60);
    expect(g.practice.stage).toBe("restring");
    actionRestring(g);
    for (let t = 0; t < 8; t += 1 / 60) stepGame(g, idle, 1 / 60);
    expect(g.practice.stage).toBe("complete");
    expect(g.phase).toBe("summary");
  }, 15000);

  it("starts normal shifts without practice objectives", () => {
    const g = createGame();
    startPractice(g);
    startShift(g);
    expect(g.practice).toBeNull();
    expect(g.tripStops).toBeGreaterThan(1);
  });

  it("cannot skip the practice stop or finish it by leaving service early", () => {
    const g = createGame();
    startPractice(g);
    if (!g.practice) throw new Error("Missing practice");
    g.practice.stage = "service";
    const stop = g.stops[g.activeStop];
    if (!stop) throw new Error("Missing practice stop");
    const index = g.activeStop;
    placeOnWire(g.bus, g.net, stop.edge, stop.s + 10);
    stepGame(g, idle, 1 / 60);
    expect(g.activeStop).toBe(index);
    g.service.state = "boarding";
    g.service.toBoard = 1;
    g.bus.doorsOpen = false;
    g.bus.doors = 0;
    stepGame(g, idle, 1 / 60);
    expect(g.practice.stage).toBe("service");
    expect(g.served).toBe(0);
  });
});
