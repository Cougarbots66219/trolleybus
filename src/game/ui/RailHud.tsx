import { useEffect, useState } from "react";
import { getGame, setUi, useUi, input, nextCamera } from "../store";
import { Camera, DoorOpen, Users, Zap } from "lucide-react";
import { GearSelector, Hold, RemoveTrafficButton, panel } from "./Hud";
import { Minimap } from "./Minimap";
import { distanceLabel, speedUnit, speedValue } from "../sim/units";
import {
  continueTrain,
  driveTrain,
  railDestination,
  trainDoors,
  trainStop,
  railHeight,
  tramBoarding,
  TRAM_CAPACITY,
} from "../sim/rail";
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
  const st = trainStop(l, t);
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
            {l.id} {l.name} · {t.served} stations served · {t.carried} passengers carried
          </p>
          <p className="mb-4 font-mono text-3xl font-semibold text-success">
            ${t.earnings.toFixed(2)}
            <span className="ml-2 font-sans text-sm text-muted-foreground">Earnings</span>
          </p>
          <p className="mb-4">{t.missed} missed stops · ${t.fines.toFixed(2)} fines</p>
          <div className="flex flex-wrap gap-3">
            <button
              className={button}
              onClick={() => {
                continueTrain(g.rail);
                g.phase = "driving";
                setUi({ paused: false });
              }}
            >
              {t.complete ? "Continue round the loop" : "Resume train"}
            </button>
            <button className={button} onClick={back}>
              Choose vehicle
            </button>
          </div>
        </div>
      </div>
    );
  const distance = Math.abs((st?.s ?? t.s) - t.s);
  const atStation = distance <= 6;
  const underground = railHeight(l, t.s) < -0.2;
  const elevated = railHeight(l, t.s) > 0.42;
  const destination = railDestination(l, t);
  return (
    <div className="pointer-events-none absolute inset-0 font-sans">
      <div className="absolute left-3 top-3 flex max-w-[calc(100vw-17rem)] flex-col gap-2 sm:left-4 sm:top-4">
        <div className={`${panel} px-4 py-3`}>
          <div className="flex items-center gap-2 text-[0.65rem] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
            <span className="rounded-sm bg-line px-1.5 py-0.5 font-mono text-xs tracking-normal text-background">
              {l.id}
            </span>
            <span className="truncate">to {destination}</span>
          </div>
          <div className="mt-1.5 text-[0.65rem] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
            Next station
          </div>
          <div className="font-display text-2xl font-semibold uppercase leading-tight tracking-wide text-primary sm:text-3xl">
            {st?.name ?? "Terminal"}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-4 font-mono text-sm">
            <span>{distanceLabel(distance, ui.units)}</span>
            <span className="text-primary">
              {underground
                ? "Underground section"
                : elevated
                  ? "Elevated section"
                  : "Street light rail"}
            </span>
            <span className="text-muted-foreground">{st?.waiting ?? 0} waiting</span>
          </div>
        </div>
      </div>
      <div className={`${panel} absolute right-3 top-3 p-1.5 sm:right-4 sm:top-4`}>
        <Minimap tram />
        <div className="flex items-center gap-2 px-1 pt-1 text-[0.65rem] text-primary">
          <span className="w-6 border-t-2 border-dashed border-primary" /> Underground · SF Central: J/K
          <span className="w-4 border-t-2 border-double border-success" /> Elevated
        </div>
      </div>
      <div className="absolute inset-x-0 top-[15.5rem] flex flex-col items-center gap-2 px-3 lg:top-4 lg:px-80">
        {atStation && (
          <div role="status" className={`${panel} border-success px-5 py-1.5 text-center`}>
            <div className="font-display text-2xl font-semibold uppercase text-success">
              At the station
            </div>
            <div className="text-xs text-muted-foreground">
              {Math.abs(t.v) < 0.15 ? st?.name : "Brake to a halt here"}
            </div>
          </div>
        )}
        {(t.doors || (atStation && Math.abs(t.v) < 0.15)) && (
          <div role="status" className={`${panel} px-4 py-2 text-center text-sm text-primary`}>
            {t.doors
              ? tramBoarding(t)
                ? t.toAlight > 0
                  ? `Passengers getting off · ${t.toAlight} to go`
                  : `Passengers boarding · ${t.toBoard} to go`
                : t.dwell < 5
                  ? `Doors open · ${Math.max(0, Math.ceil(5 - t.dwell))}s service remaining`
                  : "Press F to close the doors"
              : "Press F to open the doors"}
          </div>
        )}
        {g.toast && g.toast.until > g.clock && (
          <div
            role="status"
            className={`${panel} max-w-xl px-4 py-2 text-center text-sm ${g.toast.tone === "good" ? "text-success" : g.toast.tone === "bad" ? "text-destructive" : "text-foreground"}`}
          >
            {g.toast.text}
          </div>
        )}
      </div>
      <div
        className={`${panel} absolute bottom-3 left-3 w-60 p-3 sm:bottom-4 sm:left-4 sm:w-72 sm:p-4`}
      >
        <div className="flex items-end justify-between">
          <div className="flex items-baseline gap-2">
            <span className="font-mono text-5xl font-semibold tabular-nums leading-none">
              {speedValue(t.v, ui.units)}
            </span>
            <span className="text-xs font-semibold tracking-widest text-muted-foreground">
              {speedUnit(ui.units).toUpperCase()}
            </span>
          </div>
          <GearSelector gear={t.gear} />
        </div>
        <div className="mt-3 flex h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            className={input.brake || input.handbrake ? "bg-success" : "bg-primary"}
            style={{ width: `${(input.brake || input.handbrake ? 1 : input.throttle) * 100}%` }}
          />
        </div>
        <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
          <dt className="flex items-center gap-1.5 text-muted-foreground">
            <Zap className="h-4 w-4 text-line" /> Power
          </dt>
          <dd className="text-right font-mono font-semibold text-line">ELECTRIC</dd>
          <dt className="flex items-center gap-1.5 text-muted-foreground">
            <Users className="h-4 w-4" /> Passengers
          </dt>
          <dd className="text-right font-mono font-semibold">
            {t.passengers}/{TRAM_CAPACITY}
          </dd>
          <dt className="text-muted-foreground">Section</dt>
          <dd className="text-right font-mono text-primary">
            {underground ? "TUNNEL" : elevated ? "ELEVATED" : "STREET"}
          </dd>
          <dt className="flex items-center gap-1.5 text-muted-foreground">
            <DoorOpen className="h-4 w-4" /> Doors
          </dt>
          <dd className="text-right font-mono font-semibold text-primary">
            {t.doors ? "OPEN" : "CLOSED"}
          </dd>
        </dl>
        <button
          type="button"
          className="pointer-events-auto mt-3 w-full rounded-md border border-border bg-secondary px-3 py-1.5 text-sm font-semibold text-secondary-foreground"
          onClick={() => trainDoors(g.rail)}
        >
          Train doors
        </button>
      </div>
      <div
        className={`${panel} absolute bottom-3 right-3 w-44 p-3 sm:bottom-4 sm:right-4 sm:w-56 sm:p-4`}
      >
        <div className="font-mono text-3xl font-semibold tabular-nums leading-none text-success">
          ${t.earnings.toFixed(2)}
        </div>
        <div className="mt-1 text-[0.65rem] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
          Shift earnings
        </div>
        <div className="mt-3 flex items-center justify-between text-sm">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <Users className="h-4 w-4" /> On board
          </span>
          <span className="font-mono font-semibold">
            {t.passengers}/{TRAM_CAPACITY}
          </span>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-sm">
          <span className="text-muted-foreground">Stops</span>
          <span className="font-mono font-semibold">
            {t.served}/{t.goal}
          </span>
        </div>
        <div className="mt-1 font-mono text-sm">{t.carried} passengers carried</div>
        <div className="mt-1 text-sm text-primary">{t.missed} missed · ${t.fines.toFixed(2)} fines</div>
        <RemoveTrafficButton />
        <p className="mt-3 text-xs text-muted-foreground">
          Z/X: gear · 1/2/3: R/N/D (stop first)
          <br />
          W: power · S: brake
          <br />
          Manual braking · reverse to a missed stop and complete door service to remove its fine
          <br />
          Space: emergency brake
          <br />
          F: doors · C: camera (cab, rear cab, roof, overhead, outside) · Esc: pause
          <br />
          Automatic trains continue on both lines.
        </p>
        <div className="pointer-events-auto mt-3 flex gap-2">
          <button
            aria-label="Train camera"
            onClick={nextCamera}
            className="rounded-md border border-border bg-card p-2"
          >
            <Camera className="h-5 w-5" />
          </button>
          <button
            onClick={() => setUi({ paused: true })}
            className="rounded-md border border-border bg-card px-2 text-xs text-primary"
          >
            Pause train
          </button>
        </div>
      </div>
      <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-2">
        <Hold label="Train brake" on={(d) => (input.brake = d ? 1 : 0)}>
          ▼
        </Hold>
        <Hold label="Train power" on={(d) => (input.throttle = d ? 1 : 0)}>
          ▲
        </Hold>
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
