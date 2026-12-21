import { describe, expect, it } from "vitest";
import { createGame, startShift } from "@/game/sim/game";
import { trainingCue } from "@/game/sim/training";
import { RED, GREEN } from "@/game/sim/signals";

function beginner() {
  const g = createGame();
  startShift(g);
  g.bus.v = 0;
  g.inZone = false;
  g.light = null;
  g.nav.nextKind = null;
  g.nav.path = null;
  return g;
}

describe("beginner instructor", () => {
  it("guides neutral and reverse into forward drive before teaching how to move", () => {
    const g = beginner();
    g.bus.gear = 0;
    expect(trainingCue(g)?.key).toBe("gear");
    g.bus.gear = -1;
    expect(trainingCue(g)?.key).toBe("gear-drive");
    g.bus.gear = 1;
    expect(trainingCue(g)?.key).toBe("start-driving");
    g.bus.v = 3;
    expect(trainingCue(g)?.key).not.toBe("start-driving");
  });

  it("keeps a stationary beginner waiting for green", () => {
    const g = beginner();
    g.light = { dist: 15, state: RED, control: "signal", crossing: { x: 0, z: 0 } };
    expect(trainingCue(g)?.key).toBe("redlight");
    g.light = { ...g.light!, state: GREEN };
    expect(trainingCue(g)?.key).toBe("start-driving");
  });

  it("teaches mandatory empty transit center calls and complete door service", () => {
    const g = beginner();
    g.activeStop = g.stops.findIndex((s) => !!s.transitBay);
    const stop = g.stops[g.activeStop];
    if (!stop) throw new Error("Missing transit bay");
    stop.waiting = 0;
    g.passengers = 0;
    g.request = { will: false, rung: false, at: 120 };
    g.nav.path = { edges: [stop.edge], dist: 100 };
    expect(trainingCue(g)?.key).toBe("transit-center");
    g.inZone = true;
    g.bus.v = 2;
    expect(trainingCue(g)?.key).toBe("halt");
    g.bus.v = 0;
    expect(trainingCue(g)?.key).toBe("open");
    g.bus.doorsOpen = true;
    expect(trainingCue(g)?.key).toBe("loading");
    g.service.state = "done";
    expect(trainingCue(g)?.key).toBe("close");
  });

  it("prioritizes dewire recovery over startup advice", () => {
    const g = beginner();
    g.bus.pole.state = "retrieved";
    expect(trainingCue(g)?.key).toBe("restring");
    g.bus.v = 2;
    expect(trainingCue(g)?.key).toBe("dewired");
  });
});
