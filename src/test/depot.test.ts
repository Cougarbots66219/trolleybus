import { describe, it, expect } from "vitest";
import { createGame, driveToDepot, stepGame } from "@/game/sim/game";
import { ORIGIN_AHEAD, placeOnWire } from "@/game/sim/bus";
const idle = { throttle: 0, brake: 0, steer: 0, handbrake: false };
describe("drive to depot", () => {
  it("keeps the completed bus in place and gives a wired path from each route terminal", () => {
    for (let line = 0; line < 4; line++)
      for (const trip of [0, 1] as const) {
        const g = createGame(line, trip);
        g.phase = "summary";
        g.earnings = 100;
        const x = g.bus.x,
          z = g.bus.z;
        driveToDepot(g);
        expect(g.bus.x).toBe(x);
        expect(g.bus.z).toBe(z);
        expect(g.depot).toBe("driving");
        expect(g.nav.path).not.toBeNull();
        expect(g.earnings).toBe(100);
      }
  });
  it("only completes depot arrival when stopped in the bay with the parking brake", () => {
    const g = createGame();
    g.phase = "summary";
    driveToDepot(g);
    const st = g.depotStop!;
    g.traffic.cars = [];
    g.streetLife.walkers = [];
    placeOnWire(g.bus, g.net, st.edge, st.s - ORIGIN_AHEAD);
    stepGame(g, idle, 1 / 60);
    expect(g.depot).toBe("driving");
    stepGame(g, { ...idle, handbrake: true }, 1 / 60);
    expect(g.depot).toBe("parked");
    expect(g.phase).toBe("summary");
  });
  it("does not start depot travel before completing a route", () => {
    const g = createGame();
    driveToDepot(g);
    expect(g.depot).toBe("none");
    expect(g.phase).toBe("menu");
  });
});
