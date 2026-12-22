import { AVENUES, STREETS, LAMPS, overlapsTerminal, type RoadSpec, type Box } from "./world";
import { railLampMoves } from "./rail";

/** Shared by the overhead signals and their street-name blades; posts stay behind the kerb. */
// Keep the bottom of both through and left-turn housings above the wire span cables.
export const SIGNAL_POLE_HEIGHT = 9.7;
export const SIGNAL_HEAD_HEIGHT = 8.4;
export const SIGNAL_ARM_HEIGHT = 9.6;
export const SIGNAL_HEAD_HALF_HEIGHT = 0.95;
export const SIGNAL_POST_BACK = 2;
export const SIGNAL_POST_ALONG = 2.4;
export const SIGNAL_INNER_OFFSET = 1.8;

export function signalPolePosition(avenue: RoadSpec, street: RoadSpec, heading: number) {
  const dx = heading === 1 ? 1 : heading === 3 ? -1 : 0;
  const dz = heading === 0 ? 1 : heading === 2 ? -1 : 0;
  const road = dx === 0 ? avenue : street;
  const cross = dx === 0 ? street : avenue;
  const side = road.w / 2 + SIGNAL_POST_BACK;
  const along = cross.w / 2 + SIGNAL_POST_ALONG;
  return {
    x: avenue.c + dx * along - dz * side,
    z: street.c + dz * along + dx * side,
    side,
    // The through head hangs over the middle of this direction's half of the road.
    throughShift: road.w / 4 - side,
    leftShift: SIGNAL_INNER_OFFSET - side,
  };
}

/** Only the ground posts collide, never the elevated lamps or arms over an open lane. */
export const STREETLIGHT_POST_HALF_WIDTH = 0.16;
export const SIGNAL_POST_HALF_WIDTH = 0.07;
const POST_CELL = 64;
let postCells: Map<string, Box[]> | null = null;
function postBox(x: number, z: number, half: number): Box {
  return { minX: x - half, maxX: x + half, minZ: z - half, maxZ: z + half };
}

/** Spatially indexed posts keep citywide collision checks local to the vehicle. */
export function nearbyLightPosts(x: number, z: number): readonly Box[] {
  if (!postCells) {
    postCells = new Map();
    const add = (b: Box) => {
      const key = `${Math.floor((b.minX + b.maxX) / 2 / POST_CELL)}:${Math.floor((b.minZ + b.maxZ) / 2 / POST_CELL)}`;
      const cell = postCells!.get(key) ?? [];
      cell.push(b);
      postCells!.set(key, cell);
    };
    for (const p of LAMPS) {
      const move = railLampMoves().find((m) => m.x === p.x && m.z === p.z);
      const b = postBox(p.x + (move?.dx ?? 0), p.z + (move?.dz ?? 0), STREETLIGHT_POST_HALF_WIDTH);
      if (!overlapsTerminal(b)) add(b);
      if (p.y > 8) {
        const road = AVENUES.find((a) => Math.abs(a.c - p.x) < 3);
        if (road) add(postBox(road.c + (move?.dx ?? 0), p.z + (move?.dz ?? 0), STREETLIGHT_POST_HALF_WIDTH));
      }
    }
    for (const a of AVENUES) for (const s of STREETS) for (let h = 0; h < 4; h++) {
      const p = signalPolePosition(a, s, h);
      add(postBox(p.x, p.z, SIGNAL_POST_HALF_WIDTH));
    }
  }
  const ix = Math.floor(x / POST_CELL), iz = Math.floor(z / POST_CELL);
  const nearby: Box[] = [];
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++)
    nearby.push(...(postCells.get(`${ix + dx}:${iz + dz}`) ?? []));
  return nearby;
}
