// Training mode: an instructor who says, step by step, what to do next - above all when to signal and
// when to turn. Pure TypeScript: no React, no three.js.
import { CURVE_WARN_SPEED } from "./bus";
import { type Game, mayPassStop, stopNeeded } from "./game";
import { RED, YELLOW } from "./signals";
import { NAMED_AVENUES, NAMED_STREETS, nearestRoad } from "./streets";
import { type Units, speedValue, speedUnit } from "./units";

export interface Cue {
  /** changes when the instruction changes, so each one is spoken once */
  key: string;
  arrow: "left" | "right" | "straight" | "stop";
  title: string;
  detail: string;
  /** what the instructor says out loud */
  say: string;
  urgent: boolean;
}

/** The instructor starts talking about a turn this far ahead, asks for the signal here, and calls the turn here. */
export const TURN_AHEAD = 220;
export const TURN_SIGNAL = 80;
export const TURN_NOW = 14;
const HAZARD_NEAR = 45;

const FT = 3.28084;

/** The road the next turn on the way leads onto. */
function turnOnto(g: Game): string {
  const edges = g.nav.path?.edges ?? [];
  const k = edges.findIndex((id) => {
    const kind = g.net.edges[id]?.kind;
    return kind === "left" || kind === "right";
  });
  const turn = g.net.edges[edges[k] ?? -1];
  const end = turn?.pts[turn.pts.length - 1];
  if (!turn || !end) return "";
  if (turn.junction === -1)
    return `${g.stops[g.activeStop]?.transitCenter ?? "the transit center"}, Bay ${g.stops[g.activeStop]?.transitBay ?? "exit"}`;
  // a quarter turn off an avenue leads onto a street, and the other way round
  return (
    (turn.heading % 2 === 0 ? nearestRoad(NAMED_STREETS, end.z) : nearestRoad(NAMED_AVENUES, end.x))
      ?.name ?? ""
  );
}

const cue = (
  key: string,
  arrow: Cue["arrow"],
  title: string,
  detail: string,
  urgent = false,
  say = `${title}. ${detail}`,
): Cue => ({ key, arrow, title, detail, say, urgent });

/** What the instructor would say right now; null when no shift is being driven. */
export function trainingCue(g: Game, units: Units = "metric"): Cue | null {
  const feet = (m: number) =>
    units === "metric"
      ? `${Math.max(5, Math.round(m / 5) * 5)} metres`
      : `${Math.max(10, Math.round((m * FT) / 10) * 10)} feet`;
  if (g.phase !== "driving") return null;
  const b = g.bus;
  const nav = g.nav;
  const stopped = Math.abs(b.v) < 0.15;
  const stop = g.stops[g.activeStop];

  if (b.pole.state === "flying" || b.pole.state === "retrieved") {
    return stopped
      ? cue(
          "restring",
          "stop",
          g.practice?.stage === "restring" ? "Lesson 6 of 6 · Restring the poles" : "Restring the poles",
          "Press R to swing the poles back onto the wire.",
          true,
        )
      : cue(
          "dewired",
          "stop",
          "Poles are off the wire",
          "Brake to a halt under the wires, then press R.",
          true,
        );
  }
  if (b.pole.state === "restring")
    return cue(
      "restringing",
      "stop",
      "Restringing",
      "Hold still until the poles are back on the wire.",
    );
  const practice = g.practice;
  if (practice?.stage === "move")
    return cue("practice-move", "straight", "Lesson 1 of 6 · Get moving", "Press X for D. Hold W to drive 15 metres under the wires; A/D steer, S brakes. Release Space to release the handbrake.");
  if (practice?.stage === "brake")
    return cue("practice-brake", "stop", "Lesson 2 of 6 · Brake to a halt", "Release W and hold S until completely stopped. There is no time limit.");
  if (practice?.stage === "signal")
    return cue("practice-signal", "right", "Lesson 3 of 6 · Use your signal", "Press E for the right signal before pulling up to the stop. Q signals left; signals also set wire switches.");
  if (practice?.stage === "dewire")
    return cue("practice-dewire", "stop", "Lesson 5 of 6 · Practise dewiring", "Stay stopped under the wires. Press V to pull the poles off deliberately. This carries no dewire fine.");
  if (practice?.stage === "service" && !g.inZone && !b.doorsOpen)
    return cue("practice-service", "stop", "Lesson 4 of 6 · Serve the stop", "Drive slowly to the highlighted stop ahead. Stop at the marker, press F, wait for service to finish, then close the doors with F. Press E again to cancel your signal.");
  if (g.service.state === "done" && b.doorsOpen)
    return cue(
      "close",
      "straight",
      "Close the doors",
      "Everyone is aboard. Press F, then pull away.",
    );
  if (b.doorsOpen)
    return cue(
      "loading",
      "stop",
      "Wait for the passengers",
      "Keep the bus still while they get on and off.",
    );
  if (g.inZone) {
    if (mayPassStop(g))
      return cue("pass", "straight", "No need to stop", "Nobody needs this street stop. Continue under the wires.");
    return stopped
      ? cue("open", "stop", "Open the doors", `${stop?.transitBay ? "This transit center call is mandatory. " : ""}Press F, wait for service to finish, then press F to close them.`, true)
      : cue("halt", "stop", "Stop here", "Hold S or Down arrow to brake to a complete halt at the marker.", true);
  }
  if (b.gear === 0 && stopped)
    return cue("gear", "straight", "Shift to drive", "The bus is in neutral. Press X for D.");
  if (b.gear === -1 && stopped)
    return cue("gear-drive", "straight", "Select forward drive", "You are in reverse. Press X twice to select D before moving forward.");
  if (nav.offWire)
    return cue(
      "offwire",
      "straight",
      "Get back under the wires",
      "Head for a wired street, shown in blue on the map.",
    );

  const light = g.light;
  if (light && light.dist < HAZARD_NEAR) {
    if (light.control === "stop" && !g.stoppedAtSign)
      return cue(
        "stopsign",
        "stop",
        "Stop sign ahead",
        "Stop at the corner, then go when the way is clear.",
        true,
      );
    if (light.control === "signal" && (light.state === RED || light.state === YELLOW)) {
      return cue(
        "redlight",
        "stop",
        light.state === RED ? "Red light ahead" : "Yellow light ahead",
        "Stop before the crossing and wait for green.",
        true,
      );
    }
  }

  if (stop?.transitBay && nav.path && nav.path.dist < 130)
    return cue(
      "transit-center",
      "stop",
      "Mandatory transit center stop",
      `${stop.transitCenter} · Bay ${stop.transitBay}. Stop at the marker, open the doors (F), finish service and close them (F). You must call even when nobody is waiting.`,
      true,
    );

  const kind = nav.nextKind;
  if (kind === "left" || kind === "right") {
    const SIDE = kind === "left" ? "LEFT" : "RIGHT";
    const key = kind === "left" ? "Q" : "E";
    const onto = turnOnto(g);
    const road = onto ? ` onto ${onto}` : "";
    const d = nav.nextDist;
    const signalled = b.signal === (kind === "left" ? -1 : 1);
    const slow = speedValue(CURVE_WARN_SPEED, units);
    const unit = speedUnit(units);
    if (d < TURN_NOW)
      return cue(
        `now-${kind}`,
        kind,
        `Turn ${SIDE} now`,
        `Steer ${kind}${road} and follow the wires. Stay under ${slow} ${unit}.`,
        true,
        `Turn ${kind} now${road}.`,
      );
    if (d < TURN_SIGNAL) {
      if (!signalled)
        return cue(
          `signal-${kind}`,
          kind,
          `Signal ${SIDE} now`,
          `Press ${key}: the signal sets the wire switch for the ${kind} turn in ${feet(d)}.`,
          true,
          `Signal ${kind} now. Press ${key}.`,
        );
      if (Math.abs(b.v) > CURVE_WARN_SPEED)
        return cue(
          `slow-${kind}`,
          kind,
          `Slow down for the ${SIDE} turn`,
          `Brake to ${slow} ${unit} before the wire bends, in ${feet(d)}.`,
          true,
          `Slow down to ${slow} ${units === "metric" ? "kilometres" : "miles"} an hour for the turn.`,
        );
      return cue(
        `ready-${kind}`,
        kind,
        `${SIDE} turn in ${feet(d)}`,
        `The switch is set. Start steering ${kind}${road} when the wire bends.`,
        false,
        `Good. Get ready to turn ${kind}${road}.`,
      );
    }
    if (d < TURN_AHEAD)
      return cue(
        `ahead-${kind}`,
        kind,
        `${SIDE} turn ahead`,
        `In ${feet(d)}${road}. Ease off and get ready to signal ${kind} (${key}).`,
        false,
        `${kind === "left" ? "Left" : "Right"} turn coming up${road}.`,
      );
  }
  if (b.signal !== 0 && !(kind === "left" || kind === "right")) {
    return cue(
      "cancel",
      "straight",
      "Turn the signal off",
      `Press ${b.signal === -1 ? "Q" : "E"} again, or the next wire switch will throw the poles the wrong way.`,
      nav.switchDist < TURN_SIGNAL,
    );
  }
  if (b.signal !== 0 && nav.nextDist >= TURN_AHEAD) {
    return cue(
      "cancel",
      "straight",
      "Turn the signal off",
      `Press ${b.signal === -1 ? "Q" : "E"} again: the next turn is still far away.`,
    );
  }
  if (kind === "straight" && nav.nextDist < TURN_SIGNAL)
    return cue(
      "straight",
      "straight",
      "Straight on",
      "Keep the signals off and stay under the wires through the crossing.",
      false,
      "Straight on at this crossing.",
    );
  if (stopped && g.served === 0)
    return cue(
      "start-driving",
      "straight",
      "Ready to drive",
      "D is selected. Hold W or Up arrow to move; A/D or Left/Right steer. Release Space to release the handbrake. S or Down arrow brakes. Follow the blue route and stay under the wires.",
      false,
      "Ready to drive. Hold W to move, A and D to steer, and S to brake. Stay under the wires.",
    );
  if (!kind && nav.path && stop) {
    if (mayPassStop(g))
      return cue(
        "pass",
        "straight",
        "No need to stop",
        `Nobody is waiting at ${stop.name} and nobody rang the bell. Drive straight past.`,
        false,
        "Nobody for this stop. Drive straight past.",
      );
    if (nav.path.dist < 130 && stopNeeded(g) && g.request.rung)
      return cue(
        "stop-bell",
        "stop",
        "Stop requested",
        `${stop.name}, ahead on the right. Brake gently and pull up at the marker.`,
        false,
        `Stop requested. ${stop.name} is ahead on the right.`,
      );
    if (nav.path.dist < 130)
      return cue(
        "stop-near",
        "stop",
        "Stop ahead on the right",
        `${stop.name}. Brake gently and pull up at the marker.`,
        false,
        `Your stop is ahead on the right: ${stop.name}.`,
      );
    return cue(
      "stop-far",
      "straight",
      "Straight on to the stop",
      `${stop.name} is ahead on this road. No turns before it.`,
      false,
      `Carry straight on to ${stop.name}.`,
    );
  }
  return cue(
    "follow",
    "straight",
    "Follow the wires",
    "Stay in your lane, under the wires. I will tell you when to turn.",
  );
}
