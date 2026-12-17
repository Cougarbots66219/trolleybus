// Static facts about the city model, in world metres. x = east, z = south, y = up.
import raw from "./city-data.json";

/** The city is mirrored about the centre line of its southern edge street... */
export const MIRROR_Z = 135.8;
export const mirrorZ = (z: number) => 2 * MIRROR_Z - z;
/** ...and again about the centre line of its western avenue: four copies in all. */
export const MIRROR_X = -221.4;
export const mirrorX = (x: number) => 2 * MIRROR_X - x;

export const BOUNDS = { minX: mirrorX(229.4), maxX: 229.4, minZ: -143.8, maxZ: mirrorZ(-143.8) };

/** Only these roads carry overhead wires: a 4 x 3 grid in the middle of the city. */
const WIRED_AVENUES = [mirrorX(-45.4), MIRROR_X, -45.4, 128.9];
const WIRED_STREETS = [-3.9, MIRROR_Z, mirrorZ(-3.9)];
const isWired = (list: number[], c: number) => list.some((w) => Math.abs(w - c) < 0.01);

export interface RoadSpec {
  /** centre coordinate (x for avenues, z for streets) */
  c: number;
  /** kerb-to-kerb width */
  w: number;
  wired: boolean;
}

/** The model's own roads east of the western seam avenue / north of the southern seam street. */
const HALF_AVENUES: [number, number][] = [
  [-132.15, 11.5],
  [-45.4, 24],
  [44.05, 11.5],
  [128.9, 16],
  [221.4, 16],
];
const HALF_STREETS: [number, number][] = [
  [-135.8, 16],
  [-70.65, 11.5],
  [-3.9, 24],
  [68.75, 11.5],
];

function spread(half: [number, number][], seam: number, seamW: number, mirror: (c: number) => number, wired: number[]): RoadSpec[] {
  const all: [number, number][] = [...half, [seam, seamW], ...half.map(([c, w]): [number, number] => [mirror(c), w])];
  return all.sort((a, b) => a[0] - b[0]).map(([c, w]) => ({ c, w, wired: isWired(wired, c) }));
}

export const AVENUES: RoadSpec[] = spread(HALF_AVENUES, MIRROR_X, 16, mirrorX, WIRED_AVENUES);
export const STREETS: RoadSpec[] = spread(HALF_STREETS, MIRROR_Z, 16, mirrorZ, WIRED_STREETS);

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

function allQuarters(rows: number[][]): Box[] {
  const out: Box[] = [];
  for (const r of rows) {
    const [minX = 0, minZ = 0, maxX = 0, maxZ = 0] = r;
    for (const fx of [false, true]) {
      for (const fz of [false, true]) {
        out.push({
          minX: fx ? mirrorX(maxX) : minX,
          maxX: fx ? mirrorX(minX) : maxX,
          minZ: fz ? mirrorZ(maxZ) : minZ,
          maxZ: fz ? mirrorZ(minZ) : maxZ,
        });
      }
    }
  }
  return out;
}

/** The four images of a point: itself and its mirror images. */
function quarters(x: number, z: number): { x: number; z: number }[] {
  return [
    { x, z },
    { x, z: mirrorZ(z) },
    { x: mirrorX(x), z },
    { x: mirrorX(x), z: mirrorZ(z) },
  ];
}

/** Solid obstacles: buildings and kiosks in every quarter of the city. */
export const OBSTACLES: Box[] = [...allQuarters(data.buildings), ...allQuarters(data.kiosks)];

export const SHELTERS: { x: number; z: number }[] = data.shelters.flatMap((s) => quarters(s[0] ?? 0, s[1] ?? 0));

export const LAMPS: { x: number; y: number; z: number }[] = data.lamps.flatMap((l) => quarters(l[0] ?? 0, l[2] ?? 0).map((p) => ({ ...p, y: l[1] ?? 0 })));
