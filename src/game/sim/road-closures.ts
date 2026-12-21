import { NAMED_AVENUES, NAMED_STREETS } from "./streets";
import type { Box } from "./world";

const broadway = NAMED_AVENUES.find((r) => r.name === "Broadway")!;
const eighteenth = NAMED_STREETS.find((r) => r.name === "18th St")!;
const liberty = NAMED_STREETS.find((r) => r.name === "Liberty St")!;
/** Railway-only ground beneath J: neither Liberty nor 18th can cross Broadway. */
export const BROADWAY_RAIL_RESERVE: Box = {
  minX: broadway.c - broadway.w / 2,
  maxX: broadway.c + broadway.w / 2,
  minZ: liberty.c - liberty.w / 2,
  maxZ: eighteenth.c + eighteenth.w / 2,
};
export const ROAD_CLOSURES: readonly Box[] = [BROADWAY_RAIL_RESERVE];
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
