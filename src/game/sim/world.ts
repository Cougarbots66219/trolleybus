// Static facts about the city model, in world metres. x = east, z = south, y = up.
import raw from "./city-data.json";

/**
 * The city is one tile of the model, cut at the centre lines of its edge roads and laid out as a
 * grid; every other tile is a mirror image, so the roads join up at each seam.
 */
export const TILE_W = 442.8;
export const TILE_H = 271.6;
/** Tile columns (west to east) and rows (north to south); tile (0, 0) is the model as it was made. */
export const TILES_X: readonly number[] = Array.from({ length: 12 }, (_, i) => i - 11);
export const TILES_Z: readonly number[] = Array.from({ length: 10 }, (_, i) => i - 4);
/** World position of model coordinate x (or z) in tile column ix (or row iz). */
export const tileX = (ix: number, x: number) => (ix % 2 !== 0 ? -x : x) + ix * TILE_W;
export const tileZ = (iz: number, z: number) => (iz % 2 !== 0 ? -z : z) + iz * TILE_H;

const firstX = TILES_X[0] ?? 0;
const lastX = TILES_X[TILES_X.length - 1] ?? 0;
const firstZ = TILES_Z[0] ?? 0;
const lastZ = TILES_Z[TILES_Z.length - 1] ?? 0;
/** Outer kerbs of the outermost roads: the bus cannot leave this rectangle. */
export const BOUNDS = {
  minX: firstX * TILE_W - TILE_W / 2 - 8,
  maxX: lastX * TILE_W + TILE_W / 2 + 8,
  minZ: firstZ * TILE_H - TILE_H / 2 - 8,
  maxZ: lastZ * TILE_H + TILE_H / 2 + 8,
};

/** Keep widely spaced trunk roads, including both ends so lines still cross the full city. */
function spacedRoads(roads: number[], count: number): number[] {
  return roads.filter((_, i) => Array.from({ length: count }, (_, k) => Math.round(k * (roads.length - 1) / (count - 1))).includes(i));
}
/** Half as many wired roads as the previous grid; all other roads remain drivable. */
export const WIRED_AVENUES = spacedRoads(TILES_X.flatMap((ix) => [tileX(ix, -45.4), ...(ix % 3 === 0 ? [tileX(ix, 128.9)] : [])]).sort((a, b) => a - b), 8);
export const WIRED_STREETS = spacedRoads(TILES_Z.map((iz) => tileZ(iz, -3.9)).sort((a, b) => a - b), 5);
const isWired = (list: number[], c: number) => list.some((w) => Math.abs(w - c) < 0.01);

export interface RoadSpec {
  /** centre coordinate (x for avenues, z for streets) */
  c: number;
  /** kerb-to-kerb width */
  w: number;
  wired: boolean;
}

/** The model's own roads, edge roads included: [centre, width]. */
const TILE_AVENUES: [number, number][] = [
  [-221.4, 16],
  [-132.15, 11.5],
  [-45.4, 24],
  [44.05, 11.5],
  [128.9, 16],
  [221.4, 16],
];
const TILE_STREETS: [number, number][] = [
  [-135.8, 16],
  [-70.65, 11.5],
  [-3.9, 24],
  [68.75, 11.5],
  [135.8, 16],
];

function spread(roads: [number, number][], tiles: readonly number[], place: (i: number, c: number) => number, wired: number[]): RoadSpec[] {
  const seen = new Map<number, RoadSpec>();
  for (const i of tiles) {
    for (const [c, w] of roads) {
      const at = Math.round(place(i, c) * 100) / 100;
      if (!seen.has(at)) seen.set(at, { c: at, w, wired: isWired(wired, at) });
    }
  }
  return [...seen.values()].sort((a, b) => a.c - b.c);
}

export const AVENUES: RoadSpec[] = spread(TILE_AVENUES, TILES_X, tileX, WIRED_AVENUES);
export const STREETS: RoadSpec[] = spread(TILE_STREETS, TILES_Z, tileZ, WIRED_STREETS);

export interface Box {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

const data = raw as {
  buildings: number[][];
  shelters: number[][];
  lamps: number[][];
  kiosks: number[][];
};

function allTiles(rows: number[][]): Box[] {
  const out: Box[] = [];
  for (const r of rows) {
    const [minX = 0, minZ = 0, maxX = 0, maxZ = 0] = r;
    for (const ix of TILES_X) {
      for (const iz of TILES_Z) {
        const x0 = tileX(ix, minX);
        const x1 = tileX(ix, maxX);
        const z0 = tileZ(iz, minZ);
        const z1 = tileZ(iz, maxZ);
        out.push({ minX: Math.min(x0, x1), maxX: Math.max(x0, x1), minZ: Math.min(z0, z1), maxZ: Math.max(z0, z1) });
      }
    }
  }
  return out;
}

/** The image of a model point in every tile. */
function everywhere(x: number, z: number): { x: number; z: number }[] {
  return TILES_X.flatMap((ix) => TILES_Z.map((iz) => ({ x: tileX(ix, x), z: tileZ(iz, z) })));
}

/** Solid obstacles: buildings and kiosks in every tile of the city. */
export const OBSTACLES: Box[] = [...allTiles(data.buildings), ...allTiles(data.kiosks)];

export const SHELTERS: { x: number; z: number }[] = data.shelters.flatMap((s) => everywhere(s[0] ?? 0, s[1] ?? 0));

export const LAMPS: { x: number; y: number; z: number }[] = data.lamps.flatMap((l) => everywhere(l[0] ?? 0, l[2] ?? 0).map((p) => ({ ...p, y: l[1] ?? 0 })));
