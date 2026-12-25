// Street names: every road of the city has one, and stops are named after the crossing they stand at.
// Pure TypeScript: no React, no three.js.
import { AVENUES, STREETS, type RoadSpec } from "./world";

export interface NamedRoad extends RoadSpec {
  name: string;
}

/** The wide trunk roads carry proper names; the roads between them are numbered, in this San Francisco-inspired grid. */
const TRUNK_AVENUES = ["Broadway", "Van Ness Av", "Franklin St", "Fillmore St", "Divisadero St", "Columbus Av", "Castro St", "Church St", "Potrero Av", "Cesar Chavez St", "Embarcadero", "Sunset Blvd"];
const TRUNK_STREETS = ["California St", "Geary Blvd", "Market St", "Sacramento St", "Union St", "Liberty St", "Howard St", "Mission St", "Fulton St", "Judah St"];
const TRUNK_WIDTH = 24;

export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

function nameRoads(roads: RoadSpec[], trunks: string[], suffix: string): NamedRoad[] {
  let trunk = 0;
  let number = 0;
  return roads.map((r) => {
    const proper = r.w >= TRUNK_WIDTH ? trunks[trunk++] : undefined;
    return { ...r, name: proper ?? `${ordinal(++number)} ${suffix}` };
  });
}

/** Avenues run north-south and are listed west to east; streets run east-west, north to south. */
export const NAMED_AVENUES: NamedRoad[] = nameRoads(AVENUES, TRUNK_AVENUES, "Av");
export const NAMED_STREETS: NamedRoad[] = nameRoads(STREETS, TRUNK_STREETS, "St");

export function nearestRoad(roads: NamedRoad[], c: number): NamedRoad | undefined {
  let best: NamedRoad | undefined;
  for (const r of roads) if (!best || Math.abs(r.c - c) < Math.abs(best.c - c)) best = r;
  return best;
}

/**
 * The name of a place on a road: the road it is on, then the nearest road crossing it.
 * `alongAvenue` says the place is on a north-south road.
 */
export function crossStreets(x: number, z: number, alongAvenue: boolean): string {
  const avenue = nearestRoad(NAMED_AVENUES, x)?.name ?? "";
  const street = nearestRoad(NAMED_STREETS, z)?.name ?? "";
  return alongAvenue ? `${avenue} & ${street}` : `${street} & ${avenue}`;
}
