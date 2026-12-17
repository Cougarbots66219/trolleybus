// Static facts about the city model, in world metres. x = east, z = south, y = up.
import raw from "./city-data.json";

/** The city is mirrored about the centre line of its southern edge street. */
export const MIRROR_Z = 135.8;
export const mirrorZ = (z: number) => 2 * MIRROR_Z - z;

export const BOUNDS = { minX: -229.4, maxX: 229.4, minZ: -143.8, maxZ: mirrorZ(-143.8) };

export interface RoadSpec {
  /** centre coordinate (x for avenues, z for streets) */
  c: number;
  /** kerb-to-kerb width */
  w: number;
  wired: boolean;
}

export const AVENUES: RoadSpec[] = [
  { c: -221.4, w: 16, wired: true },
  { c: -132.15, w: 11.5, wired: false },
  { c: -45.4, w: 24, wired: true },
  { c: 44.05, w: 11.5, wired: false },
  { c: 128.9, w: 16, wired: true },
  { c: 221.4, w: 16, wired: true },
];

const HALF_STREETS: RoadSpec[] = [
  { c: -135.8, w: 16, wired: true },
  { c: -70.65, w: 11.5, wired: false },
  { c: -3.9, w: 24, wired: true },
  { c: 68.75, w: 11.5, wired: false },
];

export const STREETS: RoadSpec[] = [
  ...HALF_STREETS,
  { c: MIRROR_Z, w: 16, wired: true },
  ...HALF_STREETS.map((s) => ({ ...s, c: mirrorZ(s.c) })).reverse(),
];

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

function bothHalves(rows: number[][]): Box[] {
  const out: Box[] = [];
  for (const r of rows) {
    const [minX = 0, minZ = 0, maxX = 0, maxZ = 0] = r;
    out.push({ minX, minZ, maxX, maxZ });
    out.push({ minX, minZ: mirrorZ(maxZ), maxX, maxZ: mirrorZ(minZ) });
  }
  return out;
}

/** Solid obstacles: buildings and kiosks in both halves of the city. */
export const OBSTACLES: Box[] = [...bothHalves(data.buildings), ...bothHalves(data.kiosks)];

export const SHELTERS: { x: number; z: number }[] = data.shelters.flatMap((s) => {
  const [x = 0, z = 0] = s;
  return [
    { x, z },
    { x, z: mirrorZ(z) },
  ];
});

export const LAMPS: { x: number; y: number; z: number }[] = data.lamps.flatMap((l) => {
  const [x = 0, y = 0, z = 0] = l;
  return [
    { x, y, z },
    { x, y, z: mirrorZ(z) },
  ];
});
