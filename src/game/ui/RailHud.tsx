import { useEffect, useState } from "react";
import { getGame, setUi, useUi, input, nextCamera } from "../store";
import { driveTrain, trainDoors } from "../sim/rail";
import { createGame } from "../sim/game";
export function RailHud() {
  const ui = useUi();
  const [, refresh] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => refresh((n) => n + 1), 100);
    return () => window.clearInterval(id);
  }, []);
  const g = getGame();
  if (g.mode !== "train") return null;
  const t = g.rail.trains[g.rail.player ?? -1],
    l = t && g.rail.lines[t.line];
  if (!t || !l) return null;
  const st = l.stations[t.next];
  const back = () => {
    Object.assign(g, createGame(g.line));
    setUi({ paused: false });
  };
  const button = "rounded-md border border-primary bg-card px-4 py-3 font-semibold text-primary";
  if (g.phase === "summary" || ui.paused)
    return (
      <div className="absolute inset-0 flex items-center justify-center bg-background/70">
        <div className="max-w-lg rounded-xl border border-border bg-card p-8">
          <h2 className="text-3xl text-primary">
            {t.complete ? "Rail trip complete" : "Train paused"}
          </h2>
          <p className="my-4">
            {l.id} {l.name} · {t.served} stations served
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              className={button}
              onClick={() => {
                if (t.complete) {
                  t.dir = t.dir === 1 ? -1 : 1;
                  t.next = t.dir === 1 ? 1 : l.stations.length - 2;
                  t.complete = false;
                  t.served = 0;
                }
                g.phase = "driving";
                setUi({ paused: false });
              }}
            >
              {t.complete ? "Continue return trip" : "Resume train"}
            </button>
            <button className={button} onClick={back}>
              Choose vehicle
            </button>
          </div>
        </div>
      </div>
    );
  return (
    <div className="pointer-events-none absolute inset-0">
      <div className="absolute left-4 top-4 max-w-md rounded-xl border border-border bg-card/95 p-5 text-primary">
        <h2 className="text-xl font-bold">
          {l.id} {l.name}
        </h2>
        <p>
          {Math.round(t.v * 3.6)} km/h ·{" "}
          {t.s > l.length * 0.3 && t.s < l.length * 0.7
            ? "Underground section"
            : "Street light rail"}
        </p>
        <p className="mt-3">
          Next: {st?.name ?? "Terminal"} · {Math.round(Math.abs((st?.s ?? t.s) - t.s))} m
        </p>
        <p>
          {t.doors
            ? `Doors open · ${Math.max(0, Math.ceil(5 - t.dwell))}s service remaining`
            : "Doors closed"}
        </p>
        <p className="mt-3 text-sm">
          W: power · S: brake · F: doors at station
          <br />
          Space: emergency brake · C: camera · Esc: pause
          <br />
          Automatic trains continue on both lines.
        </p>
      </div>
      <div className="pointer-events-auto absolute bottom-8 left-4 right-4 flex flex-wrap gap-2">
        <button
          className={button}
          onPointerDown={() => (input.throttle = 1)}
          onPointerUp={() => (input.throttle = 0)}
          onPointerLeave={() => (input.throttle = 0)}
        >
          Train power
        </button>
        <button
          className={button}
          onPointerDown={() => (input.brake = 1)}
          onPointerUp={() => (input.brake = 0)}
          onPointerLeave={() => (input.brake = 0)}
        >
          Train brake
        </button>
        <button className={button} onClick={() => trainDoors(g.rail)}>
          Train doors
        </button>
        <button className={button} onClick={nextCamera}>
          Train camera
        </button>
        <button className={button} onClick={() => setUi({ paused: true })}>
          Pause train
        </button>
      </div>
    </div>
  );
}
export function startRail(line: number) {
  const g = getGame();
  driveTrain(g.rail, line);
  g.mode = "train";
  g.phase = "driving";
  g.practice = null;
  setUi({ paused: false, training: false, camera: "chase" });
}
