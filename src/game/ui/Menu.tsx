import { useProgress } from "@react-three/drei";
import { Star } from "lucide-react";
import { useEffect, useState } from "react";

import { setMuted, startAudio } from "../audio";
import { createGame, destination, rating, startShift, turnBack, driveToDepot } from "../sim/game";
import { startRail } from "./RailHud";
import { startPractice } from "../sim/practice";
import { type TimeOfDay, type Weather, getGame, setUi, useUi } from "../store";

const BEST_KEY = "trolleybus-best-earnings";
const KEYS: [string, string][] = [
  ["W / S", "Power / brake"],
  ["Z / X", "Gear down / up: R · N · D (stop first)"],
  ["A / D", "Steer"],
  ["Q / E", "Turn signal: also sets the wire switch ahead"],
  ["F", "Doors"],
  ["V · R", "Dewire on purpose · restring the poles"],
  ["P", "Lower / raise the poles (battery running)"],
  ["C", "Camera: chase, driver, poles, overhead"],
  ["G", "Training mode: an instructor says when to signal and turn"],
  ["Space · H · T", "Handbrake · horn · tow to the wires"],
];

function Choice<T extends string>({
  label,
  value,
  options,
  onPick,
}: {
  label: string;
  value: T;
  options: readonly T[];
  onPick: (v: T) => void;
}) {
  return (
    <div>
      <div className="mb-1.5 text-[0.65rem] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
        {label}
      </div>
      <div className="flex gap-1.5" role="group" aria-label={label}>
        {options.map((o) => (
          <button
            key={o}
            type="button"
            aria-pressed={o === value}
            onClick={() => onPick(o)}
            className={`rounded-md border px-3 py-1.5 text-sm font-medium capitalize transition-colors ${o === value ? "border-primary bg-primary text-primary-foreground" : "border-border bg-secondary text-secondary-foreground hover:bg-accent"}`}
          >
            {o}
          </button>
        ))}
      </div>
    </div>
  );
}

const TIMES: readonly TimeOfDay[] = ["day", "sunset", "night"];
const WEATHERS: readonly Weather[] = ["clear", "rain", "fog"];
const QUALITIES = ["high", "low"] as const;
const ON_OFF = ["off", "on"] as const;

const gModeTrain = () => getGame().mode === "train";

export function Menu() {
  const ui = useUi();
  const { progress } = useProgress();
  const [phase, setPhase] = useState(() => getGame().phase);
  const [best, setBest] = useState<number | null>(null);
  const [, setLineShown] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setPhase(getGame().phase), 200);
    const saved = window.localStorage.getItem(BEST_KEY);
    if (saved) setBest(Number(saved));
    return () => window.clearInterval(id);
  }, []);
  const g = getGame();
  useEffect(() => {
    if (phase !== "summary" || g.practice) return;
    setBest((b) => {
      const nb = b === null ? g.earnings : Math.max(b, g.earnings);
      window.localStorage.setItem(BEST_KEY, String(nb));
      return nb;
    });
  }, [phase, g]);

  if (gModeTrain()) return null;
  if (phase === "driving" && !ui.paused) return null;

  const begin = (training = ui.training) => {
    startAudio();
    setMuted(!ui.sound);
    // after a trip the bus stays at the terminal and drives the line the other way
    if (g.practice) Object.assign(g, createGame(g.line));
    else if (g.depot === "parked") Object.assign(g, createGame(g.line));
    else if (g.phase === "summary") turnBack(g);
    startShift(g);
    setPhase("driving");
    setUi({ paused: false, training });
  };
  const practice = () => {
    startAudio();
    setMuted(!ui.sound);
    Object.assign(g, createGame(g.line));
    startPractice(g);
    setPhase("driving");
    setUi({ paused: false, training: true });
  };

  const line = g.lines[g.line];
  const lineNames = g.lines.map((l) => `${l.def.id} ${l.def.name}`);
  const pickLine = (name: string) => {
    const i = lineNames.indexOf(name);
    if (i < 0 || (i === g.line && g.phase !== "summary")) return;
    // a fresh bus at that line's home terminal
    Object.assign(g, createGame(i));
    setPhase(g.phase);
    setLineShown(i);
  };
  const from = line?.def.termini[g.trip === 0 ? 0 : 1] ?? "";
  const stars = rating(g);
  return (
    <div className="absolute inset-0 flex items-center justify-center overflow-y-auto bg-background/70 p-4 backdrop-blur-sm">
      <div className="my-auto w-full max-w-3xl rounded-xl border border-border bg-card p-6 shadow-2xl sm:p-8">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border pb-4">
          <div>
            <div className="text-[0.7rem] font-semibold uppercase tracking-[0.3em] text-line">
              SF Muni · Line {line?.def.id} {line?.def.name}
            </div>
            <h1 className="font-display text-5xl font-bold uppercase leading-none tracking-wide text-primary sm:text-6xl">
              SF Trolleybus Simulator
            </h1>
          </div>
          {best !== null && (
            <div className="text-right">
              <div className="text-[0.65rem] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
                Best shift
              </div>
              <div className="font-mono text-xl font-semibold text-success">${best.toFixed(2)}</div>
            </div>
          )}
        </div>

        {phase === "summary" && g.practice ? (
          <div className="py-6">
            <h2 className="font-display text-3xl font-semibold uppercase tracking-wide">
              Practice complete
            </h2>
            <p className="mt-3 text-foreground">
              You practised driving, braking, signalling, complete door service and recovering the
              poles. Your lesson is separate from route earnings.
            </p>
            <p className="mt-2 text-muted-foreground">
              Start a fresh regular shift on your chosen line, or repeat the lesson. Transit center
              calls are always mandatory: stop, open the doors, finish service and close them.
            </p>
          </div>
        ) : phase === "summary" ? (
          <div className="py-6">
            <h2 className="font-display text-3xl font-semibold uppercase tracking-wide">
              {g.depot === "parked" ? "Parked at Mission Depot" : `Arrived at ${destination(g)}`}
            </h2>
            <div className="mt-2 flex gap-1" aria-label={`${stars} out of 5 stars`}>
              {[1, 2, 3, 4, 5].map((i) => (
                <Star
                  key={i}
                  className={`h-7 w-7 ${i <= stars ? "fill-primary text-primary" : i - 0.5 <= stars ? "fill-primary/50 text-primary" : "text-muted-foreground/40"}`}
                />
              ))}
            </div>
            <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
              {(
                [
                  ["Earnings", `$${g.earnings.toFixed(2)}`],
                  ["Passengers", String(g.carried)],
                  ["On time", `${g.onTime}/${g.served}`],
                  ["Perfect stops", String(g.perfect)],
                  ["Dewires", String(g.dewires)],
                  ["Collisions", String(g.crashes)],
                  ["Red lights run", String(g.redLights)],
                  ["Stop signs run", String(g.stopSignsRun)],
                ] as const
              ).map(([k, v]) => (
                <div key={k}>
                  <dt className="text-[0.65rem] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
                    {k}
                  </dt>
                  <dd className="font-mono text-2xl font-semibold">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        ) : (
          <div className="grid gap-6 py-6 sm:grid-cols-2">
            <div className="space-y-3 text-sm leading-relaxed text-muted-foreground">
              <p>
                Drive a 40-foot electric trolleybus through a San Francisco-inspired city. Your power comes down two{" "}
                <span className="text-foreground">collector poles</span> from the overhead wires, so
                stay under them.
              </p>
              <p>
                Drive your line from <span className="text-foreground">{from}</span> to{" "}
                <span className="text-foreground">{destination(g)}</span>, calling at the stops on
                the way, then drive it back. When nobody is waiting and no passenger has rung the{" "}
                <span className="text-foreground">stop request</span> bell, you may drive straight
                past a stop. Signal before a junction to throw the{" "}
                <span className="text-foreground">wire switch</span> your way, and take curves and
                switches slowly, or the poles will jump the wire.
              </p>
              <p>
                If they do, stop under the wires and restring. Off the wires the bus crawls on its
                battery. Wait for green at the <span className="text-foreground">stoplights</span>;
                every street crossing now has overhead lights. New here? Turn on{" "}
                <span className="text-foreground">training mode</span> or choose Beginner training
                below for a separate, short practice lesson: driving, braking, signals, stop service
                and dewire recovery, with no time limit. Then start a fresh regular route.
              </p>
              <p>
                <span className="text-foreground">Mission Transit Center</span>: enter the indoor
                bus hall at {g.terminal.streetName}. Line 14 uses Bay A; line 30 uses Bay B. Market
                Transit Center serves lines 1 and 22. Follow the wired loops back out. Ordinary
                street stops use the original sidewalk; only selected stops have bulge-outs.
              </p>
            </div>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
              {KEYS.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="font-mono font-semibold text-primary">{k}</dt>
                  <dd className="text-muted-foreground">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        <div className="flex flex-wrap items-end justify-between gap-4 border-t border-border pt-5">
          <div className="flex flex-wrap gap-5">
            {!(ui.paused && phase === "driving") && (
              <Choice
                label="Line"
                value={lineNames[g.line] ?? ""}
                options={lineNames}
                onPick={pickLine}
              />
            )}
            <Choice
              label="Time of day"
              value={ui.time}
              options={TIMES}
              onPick={(time) => setUi({ time })}
            />
            <Choice
              label="Weather"
              value={ui.weather}
              options={WEATHERS}
              onPick={(weather) => setUi({ weather })}
            />
            <Choice
              label="Graphics"
              value={ui.quality}
              options={QUALITIES}
              onPick={(quality) => setUi({ quality })}
            />
            <Choice
              label="Training mode"
              value={ui.training ? "on" : "off"}
              options={ON_OFF}
              onPick={(v) => setUi({ training: v === "on" })}
            />
            <Choice
              label="Units"
              value={ui.units}
              options={["metric", "imperial"]}
              onPick={(units) => setUi({ units })}
            />
          </div>
          {ui.ready ? (
            <div className="space-y-5">
              <div className="flex flex-wrap gap-2">
                {ui.paused && g.practice && phase === "driving" && (
                  <button
                    type="button"
                    onClick={() => {
                      Object.assign(g, createGame(g.line));
                      setPhase("menu");
                      setUi({ paused: false, training: false });
                    }}
                    className="rounded-md border border-primary bg-secondary px-5 py-3 font-display text-xl font-semibold uppercase tracking-wider text-foreground"
                  >
                    Leave practice
                  </button>
                )}
                {(phase === "menu" || (phase === "summary" && g.practice)) && (
                  <button
                    type="button"
                    onClick={practice}
                    className="rounded-md border border-primary bg-secondary px-5 py-3 font-display text-xl font-semibold uppercase tracking-wider text-foreground"
                  >
                    {g.practice ? "Repeat practice lesson" : "Beginner training"}
                  </button>
                )}
                {phase === "summary" && !g.practice && g.depot === "none" && (
                  <button
                    type="button"
                    onClick={() => {
                      driveToDepot(g);
                      setPhase(g.phase);
                      setUi({ paused: false });
                    }}
                    className="rounded-md border border-primary bg-secondary px-5 py-3 text-primary"
                  >
                    Drive to depot
                  </button>
                )}
                <button
                  type="button"
                  onClick={
                    ui.paused && phase === "driving"
                      ? () => setUi({ paused: false })
                      : () => begin()
                  }
                  className="rounded-md bg-primary px-8 py-3 font-display text-2xl font-semibold uppercase tracking-wider text-primary-foreground shadow-lg transition-transform hover:scale-[1.03] active:scale-95"
                >
                  {ui.paused && phase === "driving"
                    ? "Resume"
                    : phase === "summary" && !g.practice && g.depot !== "parked"
                      ? `Drive back to ${line?.def.termini[g.trip === 0 ? 0 : 1] ?? ""}`
                      : "Start shift"}
                </button>
              </div>
              {(phase === "menu" || phase === "summary") && (
                <section
                  aria-labelledby="rail-menu-heading"
                  className="border-t border-border pt-4"
                >
                  <h2
                    id="rail-menu-heading"
                    className="mb-3 font-display text-xl font-semibold uppercase tracking-wider text-primary"
                  >
                    Rail
                  </h2>
                  <div className="flex flex-wrap gap-2">
                    {g.rail.lines.map((l, i) => (
                      <button
                        key={l.id}
                        type="button"
                        onClick={() => startRail(i)}
                        className="rounded-md border border-primary bg-secondary px-5 py-3 text-primary"
                      >
                        Drive rail {l.id} · {l.name}
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          ) : (
            <div className="w-56" role="status">
              <div className="mb-1 text-[0.65rem] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
                Loading the city… {Math.round(progress)}%
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-primary transition-all"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}
        </div>
        <p className="mt-5 text-[0.7rem] leading-relaxed text-muted-foreground">
          Bus based on “New Flyer Xcelsior XN40 – Bus Simulator 17” by Villanueva-Jonatan-32621
          (sketchfab.com/vj32621), licensed CC BY 4.0, repainted and fitted with trolley poles.
          Traffic models by Kenney (CC0). Tram: “[Gmod] SW Tf/m Caf Urbos 300 A12EG” by f8w 💜📺
          Mariah Arts,{" "}
          <a className="underline" href="https://skfb.ly/pOCQI" target="_blank" rel="noreferrer">
            Sketchfab
          </a>
          ,{" "}
          <a
            className="underline"
            href="http://creativecommons.org/licenses/by/4.0/"
            target="_blank"
            rel="noreferrer"
          >
            CC BY 4.0
          </a>{" "}
          (shortened and cut into jointed sections).
        </p>
      </div>
    </div>
  );
}
