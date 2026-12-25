// Which roads the tram lines follow. Kept apart from rail.ts so the stoplights can read it too.
import { NAMED_AVENUES, NAMED_STREETS } from "./streets";

/**
 * Each line's corners as [avenue, street]. The track follows the roads from corner to corner
 * and closes back to the first: out, round a block, back, round another block.
 */
export const RAIL_ROUTES: Record<"J" | "K", [string, string][]> = {
  J: [
    ["Van Ness Av", "Judah St"],
    ["Van Ness Av", "Union St"],
    ["Sunset Blvd", "Union St"],
    ["Sunset Blvd", "California St"],
    ["Embarcadero", "California St"],
    ["Embarcadero", "Union St"],
    ["Broadway", "Union St"],
    ["Broadway", "Judah St"],
  ],
  K: [
    // Market and Mission calls stay on the main corridor; the west end reaches northwest.
    ["Broadway", "Market St"],
    ["Columbus Av", "Market St"],
    ["Columbus Av", "Mission St"],
    ["Cesar Chavez St", "Mission St"],
    ["Cesar Chavez St", "Judah St"],
    ["Church St", "Judah St"],
    ["Church St", "Fulton St"],
    ["Castro St", "Fulton St"],
    ["Castro St", "Judah St"],
    ["Cesar Chavez St", "Judah St"],
    ["Cesar Chavez St", "Mission St"],
    ["Columbus Av", "Mission St"],
    ["Columbus Av", "Market St"],
    ["Van Ness Av", "Market St"],
    ["Van Ness Av", "California St"],
    ["Broadway", "California St"],
  ],
};
export function railRoad(avenue: boolean, name: string) {
  const r = (avenue ? NAMED_AVENUES : NAMED_STREETS).find((x) => x.name === name);
  if (!r) throw new Error(`Rail needs ${name}`);
  return r;
}
/** Road-centre points of a line's corners, in travel order. */
export const railCorners = (id: "J" | "K"): [number, number][] =>
  RAIL_ROUTES[id].map(([a, s]) => [railRoad(true, a).c, railRoad(false, s).c]);
const legs = (Object.keys(RAIL_ROUTES) as ("J" | "K")[]).flatMap((id) => {
  const c = railCorners(id);
  return c.map((a, i) => [a, c[(i + 1) % c.length] ?? a] as const);
});
/** True for a crossing centre that a tram line passes through or turns at. */
export function onRailRoute(x: number, z: number) {
  return legs.some(
    ([a, b]) =>
      x >= Math.min(a[0], b[0]) - 1 &&
      x <= Math.max(a[0], b[0]) + 1 &&
      z >= Math.min(a[1], b[1]) - 1 &&
      z <= Math.max(a[1], b[1]) + 1,
  );
}
