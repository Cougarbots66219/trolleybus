import { NAMED_AVENUES, NAMED_STREETS } from "./streets";
import type { Box } from "./world";

const eighteenth = NAMED_STREETS.find((r) => r.name === "18th St")!;
const liberty = NAMED_STREETS.find((r) => r.name === "Liberty St")!;
function railReserve(avenue: string): Box {
  const road = NAMED_AVENUES.find((r) => r.name === avenue)!;
  return {
    minX: road.c - road.w / 2,
    maxX: road.c + road.w / 2,
    minZ: liberty.c - liberty.w / 2,
    maxZ: eighteenth.c + eighteenth.w / 2,
  };
}
/** Matching railway-only ground: neither Liberty nor 18th can cross either avenue. */
export const BROADWAY_RAIL_RESERVE = railReserve("Broadway");
export const LEXINGTON_RAIL_RESERVE = railReserve("Lexington Av");
export const ROAD_CLOSURES: readonly Box[] = [BROADWAY_RAIL_RESERVE, LEXINGTON_RAIL_RESERVE];
/** Straight road links touching the reserve are disconnected; other roads stay connected. */
export function roadConnectionOpen(x: number, z: number, x2: number, z2: number): boolean {
  return !ROAD_CLOSURES.some(
    (b) =>
      Math.max(x, x2) > b.minX &&
      Math.min(x, x2) < b.maxX &&
      Math.max(z, z2) > b.minZ &&
      Math.min(z, z2) < b.maxZ,
  );
}
