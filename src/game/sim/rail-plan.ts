// Which roads the tram lines follow. Kept apart from rail.ts so the stoplights can read it too.
import { NAMED_AVENUES, NAMED_STREETS } from "./streets";

/**
 * Each line's corners as [avenue, street]. The track follows the roads from corner to corner
 * and closes back to the first: out, round a block, back, round another block.
 */
export const RAIL_ROUTES: Record<"J" | "K", [string, string][]> = {
  J: [
    ["Lexington Av", "Bleecker St"],
    ["Lexington Av", "Union St"],
    ["Mercer Av", "Union St"],
    ["Mercer Av", "Canal St"],
    ["Hudson Av", "Canal St"],
    ["Hudson Av", "Union St"],
    ["Broadway", "Union St"],
    ["Broadway", "Bleecker St"],
  ],
  K: [
    // Market and Chambers calls stay on the main corridor; the west end reaches northwest.
    ["Broadway", "Market St"],
    ["Columbus Av", "Market St"],
    ["Columbus Av", "Chambers St"],
    ["Lenox Av", "Chambers St"],
    ["Lenox Av", "Bleecker St"],
    ["Delancey Av", "Bleecker St"],
    ["Delancey Av", "Fulton St"],
    ["Varick Av", "Fulton St"],
    ["Varick Av", "Bleecker St"],
    ["Lenox Av", "Bleecker St"],
    ["Lenox Av", "Chambers St"],
    ["Columbus Av", "Chambers St"],
    ["Columbus Av", "Market St"],
    ["Lexington Av", "Market St"],
    ["Lexington Av", "Canal St"],
    ["Broadway", "Canal St"],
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
