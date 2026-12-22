import { describe, expect, it } from "vitest";
import { CLEAR_TRAFFIC_RADIUS, actionClearTraffic, createGame, startShift } from "@/game/sim/game";
import { driveTrain, railPoint } from "@/game/sim/rail";

describe("emergency traffic removal", () => {
  it("clears nearby road vehicles around the trolleybus without charging the driver", () => {
    const g = createGame();
    g.parkedCars = [];
    startShift(g);
    g.earnings = 42;
    const [car, bus, bike, far] = g.traffic.cars;
    if (!car || !bus || !bike || !far) throw new Error("traffic fixtures missing");
    Object.assign(car, { kind: "car", x: g.bus.x + 5, z: g.bus.z });
    Object.assign(bus, { kind: "bus", x: g.bus.x - 10, z: g.bus.z });
    Object.assign(bike, { kind: "bike", x: g.bus.x, z: g.bus.z + 20 });
    Object.assign(far, { x: g.bus.x + CLEAR_TRAFFIC_RADIUS + 1, z: g.bus.z });
    g.traffic.cars = [car, bus, bike, far];
    g.traffic.locks[0] = { h: 1, n: 2 };
    const player = { x: g.bus.x, z: g.bus.z };
    const trainCount = g.rail.trains.length;

    expect(actionClearTraffic(g)).toBe(3);
    expect(g.traffic.cars).toEqual([far]);
    expect(g.traffic.locks[0]).toEqual({ h: -1, n: 0 });
    expect(g.earnings).toBe(42);
    expect({ x: g.bus.x, z: g.bus.z }).toEqual(player);
    expect(g.rail.trains).toHaveLength(trainCount);
    expect(g.toast?.text).toBe("Removed 3 nearby vehicles. Traffic ahead is clear.");
  });

  it("uses the player tram's position rather than the parked trolleybus", () => {
    const g = createGame();
    g.parkedCars = [];
    driveTrain(g.rail, 0);
    g.mode = "train";
    g.phase = "driving";
    const train = g.rail.trains[g.rail.player ?? -1];
    const line = train && g.rail.lines[train.line];
    if (!train || !line) throw new Error("player tram missing");
    const at = railPoint(line, train.s);
    g.bus.x = at.x + CLEAR_TRAFFIC_RADIUS + 50;
    g.bus.z = at.z;
    const [nearTram, nearBus] = g.traffic.cars;
    if (!nearTram || !nearBus) throw new Error("traffic fixtures missing");
    Object.assign(nearTram, { x: at.x + 8, z: at.z });
    Object.assign(nearBus, { x: g.bus.x, z: g.bus.z });
    g.traffic.cars = [nearTram, nearBus];

    expect(actionClearTraffic(g)).toBe(1);
    expect(g.traffic.cars).toEqual([nearBus]);
    expect(g.rail.trains[g.rail.player ?? -1]).toBe(train);
  });

  it("reports when there is no nearby traffic and leaves the junction state alone", () => {
    const g = createGame();
    g.parkedCars = [];
    const far = g.traffic.cars[0];
    if (!far) throw new Error("traffic fixture missing");
    Object.assign(far, { x: g.bus.x + CLEAR_TRAFFIC_RADIUS + 1, z: g.bus.z });
    g.traffic.cars = [far];
    g.traffic.locks[0] = { h: 1, n: 1 };

    expect(actionClearTraffic(g)).toBe(0);
    expect(g.traffic.cars).toEqual([far]);
    expect(g.traffic.locks[0]).toEqual({ h: 1, n: 1 });
    expect(g.toast?.text).toBe("No nearby traffic to remove.");
  });
});
