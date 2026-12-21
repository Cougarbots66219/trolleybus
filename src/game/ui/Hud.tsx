import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BatteryCharging,
  GraduationCap,
  OctagonAlert,
  Camera,
  DoorOpen,
  TrafficCone,
  Users,
  Zap,
  ZapOff,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { startAudio } from "../audio";
import { CURVE_WARN_SPEED, WARN_SWING } from "../sim/bus";
import {
  CAPACITY,
  mayPassStop,
  actionClearTraffic,
  actionDewire,
  actionDoors,
  actionGear,
  actionPoles,
  actionRestring,
  actionSignal,
  destination,
  type Game,
} from "../sim/game";
import { trainingCue } from "../sim/training";
import { getGame, getUi, input, nextCamera, useUi } from "../store";
import { distanceLabel, speedValue, speedUnit } from "../sim/units";
import { isTouch, wireCamRect } from "../wirecam";
import { Minimap } from "./Minimap";

const feet = (m: number) => distanceLabel(m, getUi().units);
const clock = (s: number) =>
  `${Math.floor(Math.abs(s) / 60)}:${String(Math.floor(Math.abs(s) % 60)).padStart(2, "0")}`;

function read(g: Game) {
  const b = g.bus;
  const st = g.depot === "driving" ? g.depotStop : g.stops[g.activeStop];
  const e = b.pole.state === "wire" ? g.net.edges[b.pole.edge] : undefined;
  const onCurve = !!e && (e.kind === "left" || e.kind === "right");
  return {
    phase: g.phase,
    mph: speedValue(b.v, getUi().units),
    gear: b.gear,
    power: b.power,
    pole: b.pole.state,
    battery: b.battery,
    motor: b.motor,
    doors: b.doorsOpen,
    signal: b.signal,
    passengers: g.passengers,
    earnings: g.earnings,
    served: g.served,
    stop: st?.name ?? "",
    transitBay: st?.transitBay ?? "",
    transitCenter: st?.transitCenter ?? "",
    terminal: g.activeStop === g.tripEnd,
    line: g.lines[g.line]?.def.id ?? "",
    dest: g.depot === "driving" ? "Chambers Depot · hold Space in the bay to park" : destination(g),
    tripStops: g.tripStops,
    pathDist: g.nav.path?.dist ?? -1,
    offWire: g.nav.offWire,
    nextKind: g.nav.nextKind,
    nextDist: g.nav.nextDist,
    switchDist: g.nav.switchDist,
    switchSet: g.nav.switchSet,
    left: g.legAllowance - g.legTime,
    toast: g.toast && g.toast.until > g.clock ? g.toast : null,
    inZone: g.inZone,
    light: g.light && g.light.dist < 200 && g.light.control === "signal" ? g.light.state : -1,
    stopSign: !!g.light && g.light.dist < 200 && g.light.control === "stop",
    cue: trainingCue(g, getUi().units),
    practice: g.practice?.stage ?? null,
    requested: g.request.rung,
    waiting: st?.waiting ?? 0,
    mayPass: mayPassStop(g),
    lightDist: g.light ? Math.round(g.light.dist / 5) * 5 : 0,
    service: g.service.state,
    toBoard: g.service.toBoard,
    toAlight: g.service.toAlight,
    stopped: Math.abs(b.v) < 0.15,
    swingWarn: b.pole.state === "wire" && Math.abs(b.pole.swing) > WARN_SWING,
    curveWarn: onCurve && Math.abs(b.v) > CURVE_WARN_SPEED,
  };
}

const POLE_LABEL: Record<string, string> = {
  wire: "ON WIRE",
  flying: "DEWIRED",
  retrieved: "DEWIRED",
  lowering: "LOWERING",
  down: "HOOKED DOWN",
  restring: "RESTRINGING",
};
const LIGHT_NAME = ["red", "yellow", "green"];
const TURN_LABEL = {
  left: "LEFT",
  right: "RIGHT",
  straight: "STRAIGHT",
  lane: "STRAIGHT",
} as const;

function TurnIcon({ kind, className }: { kind: string | null; className?: string }) {
  if (kind === "left") return <ArrowLeft className={className} />;
  if (kind === "right") return <ArrowRight className={className} />;
  return <ArrowUp className={className} />;
}

const GEARS = [
  [-1, "R", "Reverse"],
  [0, "N", "Neutral"],
  [1, "D", "Drive"],
] as const;

/** The driver's gear selector: tap R, N or D at a standstill. */
export function GearSelector({ gear }: { gear: number }) {
  return (
    <div
      role="group"
      aria-label="Gear selector"
      className="pointer-events-auto flex overflow-hidden rounded-md border border-border"
    >
      {GEARS.map(([value, letter, name]) => (
        <button
          key={letter}
          type="button"
          aria-label={name}
          aria-pressed={gear === value}
          onClick={(e) => {
            actionGear(getGame(), value);
            e.currentTarget.blur();
          }}
          className={`h-8 w-8 font-mono text-base font-semibold transition-colors ${gear === value ? (value === -1 ? "bg-destructive text-destructive-foreground" : "bg-primary text-primary-foreground") : "bg-card text-muted-foreground hover:bg-accent"}`}
        >
          {letter}
        </button>
      ))}
    </div>
  );
}

/** Emergency escape from a road-traffic jam, shared by the trolleybus and tram. */
export function RemoveTrafficButton({ compact = false }: { compact?: boolean }) {
  return (
    <button
      type="button"
      aria-label="Remove traffic"
      title="Remove nearby cars, bikes and other buses"
      onClick={(e) => {
        actionClearTraffic(getGame());
        e.currentTarget.blur();
      }}
      className={
        compact
          ? "pointer-events-auto flex h-11 w-11 items-center justify-center rounded-md border border-border bg-card text-primary backdrop-blur-md active:bg-primary active:text-primary-foreground"
          : "pointer-events-auto mt-3 flex w-full items-center justify-center gap-2 rounded-md border border-border bg-secondary px-3 py-1.5 text-sm font-semibold text-secondary-foreground transition-colors hover:bg-accent"
      }
    >
      <TrafficCone className="h-4 w-4 shrink-0" />
      {!compact && <span>Remove traffic</span>}
    </button>
  );
}

export const panel = "rounded-lg border border-border bg-card backdrop-blur-md shadow-lg";

export function Hold({
  label,
  on,
  className = "",
  children,
}: {
  label: string;
  on: (down: boolean) => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      className={`pointer-events-auto flex h-14 w-14 touch-none items-center justify-center rounded-full border border-border bg-card text-lg font-semibold backdrop-blur-md active:bg-primary active:text-primary-foreground ${className}`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        startAudio();
        on(true);
      }}
      onPointerUp={() => on(false)}
      onPointerCancel={() => on(false)}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </button>
  );
}

export function Hud() {
  const ui = useUi();
  const [s, setS] = useState(() => read(getGame()));
  useEffect(() => {
    const id = window.setInterval(() => setS(read(getGame())), 100);
    return () => window.clearInterval(id);
  }, []);
  const [view, setView] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const fit = () => setView({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  if (getGame().mode === "train" || s.phase !== "driving" || ui.paused) return null;
  const cam = wireCamRect(view.w, view.h, isTouch());
  const g = getGame();

  const dewired = s.pole === "flying" || s.pole === "retrieved";
  const blink = "animate-pulse";
  // which hint matters most right now
  let prompt: { text: string; tone: "info" | "good" | "bad" } | null = null;
  if (dewired)
    prompt = {
      text: s.stopped
        ? "Press R to put the poles back on the wire"
        : "Poles are off the wire: stop under the wires, then press R",
      tone: "bad",
    };
  else if (s.power === "none")
    prompt = { text: "Battery flat. Press T for a tow back to the wires", tone: "bad" };
  else if (s.swingWarn)
    prompt = { text: "Poles at the edge of their reach: steer back under the wires", tone: "bad" };
  else if (s.curveWarn)
    prompt = { text: "Slow down: the poles will jump the wire in this curve", tone: "bad" };
  else if (s.inZone && s.stopped && !s.doors && s.service === "idle")
    prompt = { text: "Press F to open the doors", tone: "good" };
  else if (s.service === "alighting" || s.service === "boarding")
    prompt = { text: `Passengers ${s.service}… ${s.toAlight + s.toBoard} to go`, tone: "info" };
  else if (s.service === "done" && s.doors)
    prompt = { text: "Press F to close the doors", tone: "good" };
  else if (s.offWire)
    prompt = {
      text: "Off the wire network: head back to a wired street (blue on the map)",
      tone: "info",
    };

  const switchNear = s.switchDist < 70 && s.switchSet;
  const wanted = s.nextKind && s.nextDist < s.switchDist + 8 ? s.nextKind : null;
  const switchWrong = switchNear && wanted && wanted !== s.switchSet;
  const toneClass = { info: "text-foreground", good: "text-success", bad: "text-destructive" };

  return (
    <div className="pointer-events-none absolute inset-0 font-sans">
      {/* route and next stop */}
      <div className="absolute left-3 top-3 flex max-w-[calc(100vw-17rem)] flex-col gap-2 sm:left-4 sm:top-4">
        <div className={`${panel} px-4 py-3`}>
          <div className="flex items-center gap-2 text-[0.65rem] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
            <span className="rounded-sm bg-line px-1.5 py-0.5 font-mono text-xs tracking-normal text-background">
              {s.line}
            </span>
            <span className="truncate">to {s.dest}</span>
          </div>
          <div className="mt-1.5 text-[0.65rem] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
            {s.terminal ? "Last stop" : "Next stop"}
          </div>
          <div className="font-display text-2xl font-semibold uppercase leading-tight tracking-wide text-primary sm:text-3xl">
            {s.stop}
          </div>
          {s.transitBay && (
            <div className="mt-1 text-sm font-semibold text-primary">
              {s.transitCenter} · Bay {s.transitBay}
            </div>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-sm">
            <span>{s.pathDist >= 0 ? feet(s.pathDist) : "—"}</span>
            <span
              className={
                s.left < 0 ? "text-muted-foreground" : s.left < 15 ? "text-primary" : "text-success"
              }
            >
              {s.left < 0 ? "bonus missed" : `${clock(s.left)} for bonus`}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wider">
            <span
              role="status"
              className={`rounded-sm px-2 py-0.5 ${s.requested ? "bg-destructive text-destructive-foreground" : "bg-muted text-muted-foreground/50"}`}
            >
              Stop requested
            </span>
            {s.mayPass ? (
              <span className="text-success">Nobody waiting: drive past</span>
            ) : s.waiting > 0 && s.pathDist >= 0 && s.pathDist < 150 ? (
              <span className="text-muted-foreground">{s.waiting} waiting</span>
            ) : null}
          </div>
        </div>
        {s.pathDist >= 0 && (
          <div className={`${panel} flex items-center gap-3 px-4 py-2`}>
            <TurnIcon kind={s.nextKind} className="h-8 w-8 shrink-0 text-primary" />
            <div className="min-w-0 text-sm leading-tight">
              {s.nextKind ? (
                <>
                  <div className="font-display text-lg font-semibold uppercase tracking-wide">
                    {TURN_LABEL[s.nextKind]}{" "}
                    <span className="font-mono text-sm font-normal text-muted-foreground">
                      in {feet(s.nextDist)}
                    </span>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {s.nextKind === "left"
                      ? "Signal left (Q) before the switch"
                      : s.nextKind === "right"
                        ? "Signal right (E) before the switch"
                        : "No signal: the switch stays straight"}
                  </div>
                </>
              ) : (
                <div className="font-display text-lg font-semibold uppercase tracking-wide">
                  Stop ahead on the right
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* compact readout for touch screens, where the dashboard makes way for the controls */}
      <div
        className={`${panel} absolute left-1/2 top-3 hidden -translate-x-1/2 items-center gap-3 px-3 py-1.5 font-mono text-sm font-semibold pointer-coarse:flex`}
      >
        <span>
          {s.mph} {speedUnit(ui.units)}
        </span>
        <GearSelector gear={s.gear} />
        <span
          className={
            s.pole === "wire" ? "text-line" : dewired ? "text-destructive" : "text-primary"
          }
        >
          {s.pole === "wire" ? "LINE" : POLE_LABEL[s.pole]}
        </span>
        <span className="text-muted-foreground">{Math.round(s.battery * 100)}%</span>
        <span className={s.earnings < 0 ? "text-destructive" : "text-success"}>
          ${s.earnings.toFixed(0)}
        </span>
        <span>
          {s.served}/{s.tripStops}
        </span>
      </div>

      {/* map */}
      <div className={`${panel} absolute right-3 top-3 p-1.5 sm:right-4 sm:top-4`}>
        <Minimap />
      </div>

      {/* switch indicator and prompts */}
      <div className="absolute inset-x-0 top-[15.5rem] flex flex-col items-center gap-2 px-3 lg:top-4 lg:px-80">
        {/* turn signals, with the next stoplight between them */}
        <div className={`${panel} flex items-center gap-3 px-3 py-1`}>
          <button
            type="button"
            aria-label="Signal left"
            aria-pressed={s.signal === -1}
            onClick={(e) => {
              actionSignal(g, -1);
              e.currentTarget.blur();
            }}
            className="pointer-events-auto rounded-sm"
          >
            <ArrowLeft
              strokeWidth={3}
              className={`h-9 w-9 ${s.signal === -1 ? `text-success ${blink}` : "text-muted-foreground/30"}`}
            />
          </button>
          <div
            className="flex min-w-24 items-center justify-center gap-2 font-mono text-sm"
            role="status"
            aria-label={
              s.stopSign
                ? "Stop sign ahead"
                : s.light < 0
                  ? "No stoplight ahead"
                  : `Stoplight ahead is ${LIGHT_NAME[s.light] ?? ""}`
            }
          >
            {s.stopSign && (
              <span className="rounded-sm bg-destructive px-1.5 py-0.5 text-xs font-bold tracking-wider text-destructive-foreground">
                STOP
              </span>
            )}
            <span
              className={`gap-1 rounded-full bg-background px-1.5 py-1 ${s.stopSign ? "hidden" : "flex"}`}
            >
              <span
                className={`h-3 w-3 rounded-full ${s.light === 0 ? "bg-destructive" : "bg-muted"}`}
              />
              <span
                className={`h-3 w-3 rounded-full ${s.light === 1 ? "bg-primary" : "bg-muted"}`}
              />
              <span
                className={`h-3 w-3 rounded-full ${s.light === 2 ? "bg-success" : "bg-muted"}`}
              />
            </span>
            <span
              className={
                s.light === 0 || s.stopSign
                  ? "text-destructive"
                  : s.light === 2
                    ? "text-success"
                    : ""
              }
            >
              {s.light < 0 && !s.stopSign ? "—" : feet(s.lightDist)}
            </span>
          </div>
          <button
            type="button"
            aria-label="Signal right"
            aria-pressed={s.signal === 1}
            onClick={(e) => {
              actionSignal(g, 1);
              e.currentTarget.blur();
            }}
            className="pointer-events-auto rounded-sm"
          >
            <ArrowRight
              strokeWidth={3}
              className={`h-9 w-9 ${s.signal === 1 ? `text-success ${blink}` : "text-muted-foreground/30"}`}
            />
          </button>
        </div>
        {(ui.training || s.practice) && s.cue && (
          <div
            role="status"
            aria-label="Training instructor"
            className={`${panel} flex max-w-xl items-center gap-3 border-2 px-4 py-2 ${s.cue.urgent ? "border-primary" : "border-border"}`}
          >
            {s.cue.arrow === "stop" ? (
              <OctagonAlert className="h-11 w-11 shrink-0 text-destructive" />
            ) : (
              <TurnIcon
                kind={s.cue.arrow}
                className={`h-11 w-11 shrink-0 text-primary ${s.cue.urgent ? blink : ""}`}
              />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[0.65rem] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
                <GraduationCap className="h-3.5 w-3.5" />{" "}
                {s.practice ? "Separate practice lesson" : "Instructor"}
              </div>
              <div className="font-display text-2xl font-semibold uppercase leading-tight tracking-wide text-primary">
                {s.cue.title}
              </div>
              <div className="text-sm text-foreground">{s.cue.detail}</div>
            </div>
          </div>
        )}
        {s.inZone && (
          <div role="status" className={`${panel} border-success px-5 py-1.5 text-center`}>
            <div className="font-display text-2xl font-semibold uppercase leading-tight tracking-wide text-success">
              At the stop
            </div>
            <div className="text-xs text-muted-foreground">
              {s.stopped ? s.stop : "Brake to a halt here"}
            </div>
          </div>
        )}
        {switchNear && (
          <div
            className={`${panel} flex items-center gap-3 px-4 py-2 ${switchWrong ? "border-destructive" : ""}`}
          >
            <span className="text-[0.65rem] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
              Wire switch {feet(s.switchDist)}
            </span>
            <TurnIcon
              kind={s.switchSet}
              className={`h-6 w-6 ${switchWrong ? `text-destructive ${blink}` : "text-success"}`}
            />
            <span
              className={`font-display text-lg font-semibold uppercase ${switchWrong ? "text-destructive" : "text-success"}`}
            >
              set {TURN_LABEL[s.switchSet ?? "straight"]}
            </span>
          </div>
        )}
        {prompt && (
          <div
            className={`${panel} px-4 py-2 text-center text-sm font-medium ${toneClass[prompt.tone]}`}
          >
            {prompt.text}
          </div>
        )}
        {s.toast && (
          <div
            role="status"
            className={`${panel} max-w-xl px-4 py-2 text-center text-sm ${toneClass[s.toast.tone]}`}
          >
            {s.toast.text}
          </div>
        )}
      </div>

      {/* frame of the wire-camera monitor; the picture itself is drawn by the 3D view underneath */}
      {ui.camera === "cockpit" && (
        <div
          className="absolute rounded-md border-2 border-border shadow-lg"
          style={{ left: cam.x - 2, bottom: cam.y - 2, width: cam.w + 4, height: cam.h + 4 }}
        >
          <span className="absolute left-1.5 top-1 rounded bg-background/70 px-1.5 text-[0.6rem] font-semibold uppercase tracking-[0.2em] text-line">
            Wire cam
          </span>
        </div>
      )}

      {/* dashboard */}
      <div
        className={`${panel} absolute bottom-3 left-3 w-60 p-3 pointer-coarse:hidden sm:bottom-4 sm:left-4 sm:w-72 sm:p-4`}
      >
        <div className="flex items-end justify-between">
          <div className="flex items-baseline gap-2">
            <span className="font-mono text-5xl font-semibold tabular-nums leading-none">
              {s.mph}
            </span>
            <span className="text-xs font-semibold tracking-widest text-muted-foreground">
              {speedUnit(ui.units).toUpperCase()}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <ArrowLeft
              className={`h-6 w-6 ${s.signal === -1 ? `text-success ${blink}` : "text-muted-foreground/40"}`}
            />
            <GearSelector gear={s.gear} />
            <ArrowRight
              className={`h-6 w-6 ${s.signal === 1 ? `text-success ${blink}` : "text-muted-foreground/40"}`}
            />
          </div>
        </div>
        {/* traction / regeneration meter */}
        <div className="mt-3 flex h-1.5 overflow-hidden rounded-full bg-muted">
          <div className="flex w-1/3 justify-end">
            <div
              className="h-full bg-success"
              style={{ width: `${Math.max(0, -s.motor) * 100}%` }}
            />
          </div>
          <div className="w-2/3">
            <div
              className="h-full bg-primary"
              style={{ width: `${Math.max(0, s.motor) * 100}%` }}
            />
          </div>
        </div>
        <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 text-sm">
          <dt className="flex items-center gap-1.5 text-muted-foreground">
            {s.power === "wire" ? (
              <Zap className="h-4 w-4 text-line" />
            ) : s.power === "battery" ? (
              <BatteryCharging className="h-4 w-4 text-primary" />
            ) : (
              <ZapOff className="h-4 w-4 text-destructive" />
            )}
            Power
          </dt>
          <dd
            className={`text-right font-mono font-semibold ${s.power === "wire" ? "text-line" : s.power === "battery" ? "text-primary" : "text-destructive"}`}
          >
            {s.power === "wire" ? "LINE 600 V" : s.power === "battery" ? "BATTERY" : "NO POWER"}
          </dd>
          <dt className="text-muted-foreground">Poles</dt>
          <dd
            className={`text-right font-mono font-semibold ${s.pole === "wire" ? "text-success" : dewired ? `text-destructive ${blink}` : "text-primary"}`}
          >
            {POLE_LABEL[s.pole]}
          </dd>
          <dt className="text-muted-foreground">Battery</dt>
          <dd className="flex items-center gap-2">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
              <div
                className={`h-full ${s.battery < 0.2 ? "bg-destructive" : "bg-success"}`}
                style={{ width: `${s.battery * 100}%` }}
              />
            </div>
            <span className="w-10 text-right font-mono text-xs">
              {Math.round(s.battery * 100)}%
            </span>
          </dd>
          <dt className="flex items-center gap-1.5 text-muted-foreground">
            <DoorOpen className="h-4 w-4" />
            Doors
          </dt>
          <dd className={`text-right font-mono font-semibold ${s.doors ? "text-primary" : ""}`}>
            {s.doors ? "OPEN" : "CLOSED"}
          </dd>
        </dl>
        <button
          type="button"
          onClick={(e) => {
            if (s.pole === "wire") actionDewire(g);
            else actionRestring(g);
            e.currentTarget.blur();
          }}
          className="pointer-events-auto mt-3 flex w-full items-center justify-center gap-2 rounded-md border border-border bg-secondary px-3 py-1.5 text-sm font-semibold text-secondary-foreground transition-colors hover:bg-accent"
        >
          {s.pole === "wire" ? <ZapOff className="h-4 w-4" /> : <Zap className="h-4 w-4" />}
          {s.pole === "wire" ? "Dewire (V)" : "Restring (R)"}
        </button>
      </div>

      {/* shift */}
      <div
        className={`${panel} absolute bottom-3 right-3 w-44 p-3 pointer-coarse:hidden sm:bottom-4 sm:right-4 sm:w-56 sm:p-4`}
      >
        <div className="font-mono text-3xl font-semibold tabular-nums leading-none">
          <span className={s.earnings < 0 ? "text-destructive" : "text-success"}>
            {s.earnings < 0 ? "−" : ""}${Math.abs(s.earnings).toFixed(2)}
          </span>
        </div>
        <div className="mt-1 text-[0.65rem] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
          Shift earnings
        </div>
        <div className="mt-3 flex items-center justify-between text-sm">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <Users className="h-4 w-4" /> On board
          </span>
          <span className="font-mono font-semibold">
            {s.passengers}/{CAPACITY}
          </span>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-sm">
          <span className="text-muted-foreground">Stops</span>
          <span className="font-mono font-semibold">
            {s.served}/{s.tripStops}
          </span>
        </div>
        <RemoveTrafficButton />
        <div className="mt-3 hidden border-t border-border pt-2 text-[0.7rem] leading-relaxed text-muted-foreground pointer-fine:block">
          <b className="text-foreground">Z/X</b> gear · <b className="text-foreground">Q/E</b>{" "}
          signal · <b className="text-foreground">F</b> doors · <b className="text-foreground">V</b>{" "}
          dewire · <b className="text-foreground">R</b> restring
          <br />
          <b className="text-foreground">P</b> poles · <b className="text-foreground">C</b> camera ·{" "}
          <b className="text-foreground">H</b> horn · <b className="text-foreground">G</b> training
          · <b className="text-foreground">Esc</b> menu
        </div>
      </div>

      {/* touch controls */}
      <div className="absolute inset-x-0 bottom-3 hidden items-end justify-between px-3 pointer-coarse:flex">
        <div className="flex gap-2">
          <Hold label="Steer left" on={(d) => (input.steer = d ? -1 : 0)}>
            ◀
          </Hold>
          <Hold label="Steer right" on={(d) => (input.steer = d ? 1 : 0)}>
            ▶
          </Hold>
        </div>
        <div className="flex flex-wrap justify-center gap-2 px-2">
          {(
            [
              ["Signal left", "Q", () => actionSignal(g, -1)],
              ["Signal right", "E", () => actionSignal(g, 1)],
              ["Doors", "F", () => actionDoors(g)],
              ["Dewire", "V", () => actionDewire(g)],
              ["Restring poles", "R", () => actionRestring(g)],
              ["Lower or raise poles", "P", () => actionPoles(g)],
            ] as const
          ).map(([label, key, run]) => (
            <button
              key={key}
              type="button"
              aria-label={label}
              onClick={run}
              className="pointer-events-auto h-11 w-11 rounded-md border border-border bg-card font-mono font-semibold backdrop-blur-md active:bg-primary active:text-primary-foreground"
            >
              {key}
            </button>
          ))}
          <button
            type="button"
            aria-label="Change camera"
            onClick={nextCamera}
            className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-md border border-border bg-card backdrop-blur-md"
          >
            <Camera className="h-5 w-5" />
          </button>
          <RemoveTrafficButton compact />
        </div>
        <div className="flex gap-2">
          <Hold label="Brake" on={(d) => (input.brake = d ? 1 : 0)}>
            ▼
          </Hold>
          <Hold label="Accelerate" on={(d) => (input.throttle = d ? 1 : 0)}>
            ▲
          </Hold>
        </div>
      </div>
    </div>
  );
}
