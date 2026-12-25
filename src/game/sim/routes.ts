// Where the trolleybus lines run. Like San Francisco's Muni lines, each one is long and thin: out along
// one main road with a few turns on the way, round a block at the far end, and back the same way.
// Only these roads are wired.
// Pure TypeScript: no React, no three.js.
import { NAMED_AVENUES, NAMED_STREETS, type NamedRoad } from "./streets";

/** Roads at least this wide carry traffic lanes and stoplights; trunk roads are the widest. */
const WIDE = 16;
const TRUNK = 24;

/** The wide roads: lines and traffic turn only where two of them cross. */
export const GRID_AVENUES: NamedRoad[] = NAMED_AVENUES.filter((r) => r.w >= WIDE);
export const GRID_STREETS: NamedRoad[] = NAMED_STREETS.filter((r) => r.w >= WIDE);

const trunks = (roads: NamedRoad[]) => roads.flatMap((r, i) => (r.w >= TRUNK ? [i] : []));
const TRUNK_AVENUES = trunks(GRID_AVENUES);
const TRUNK_STREETS = trunks(GRID_STREETS);

/** How far the wires hang from the road's centre line: clear of the kerb, so corners stay over the road. */
export const wireOffset = (w: number) => (w >= 24 ? 6.5 : 4);

/** A crossing as [number of the wide avenue, number of the wide street]. */
export type Corner = [number, number];

export interface LineShape {
  id: string;
  /** a line is called after the main road it runs along, like "14 Mission" */
  name: string;
  /** crossings where the line turns; the route closes back on the first */
  corners: Corner[];
  /** the corner after which the trip back begins */
  half: number;
  /** corners followed by a leg of a turning loop, where no stops stand */
  quiet: number[];
}

const plain = (road: NamedRoad | undefined) => (road?.name ?? "").replace(/ (St|Av)$/, "");

/** Out along `out`, round the block given by `far`, back along `back`, round the block given by `home`. */
function shape(id: string, name: string, out: Corner[], far: Corner[], back: Corner[], home: Corner[]): LineShape {
  const corners = [...out, ...far, ...back, ...home];
  const l = out.length;
  const n = corners.length;
  return { id, name, corners, half: l + 3, quiet: [l, l + 1, l + 2, n - 3, n - 2, n - 1] };
}

/**
 * An east-west line based on the trunk street of tile row `row`, from one side of the city to the other.
 * Like a real city line it does not run dead straight: at each jog it turns along a trunk avenue onto the
 * wide street `to` places south of its base street, so it stays within a block or two of that street.
 */
function crosstown(id: string, row: number, jogs: { col: number; to: number }[]): LineShape {
  const s = TRUNK_STREETS[row] ?? 1;
  const a0 = 1;
  const a1 = GRID_AVENUES.length - 2;
  const out: Corner[] = [[a0 + 1, s]];
  const back: Corner[] = [];
  let end = s;
  for (const jog of jogs) {
    const a = TRUNK_AVENUES[jog.col] ?? a0 + 2;
    out.push([a, end], [a, s + jog.to]);
    back.unshift([a, s + jog.to], [a, end]);
    end = s + jog.to;
  }
  return shape(
    id,
    plain(GRID_STREETS[s]),
    out,
    // right, right, right round the block south of the street, then left back onto it
    [
      [a1, end],
      [a1, end + 1],
      [a1 - 1, end + 1],
      [a1 - 1, end],
    ],
    back,
    [
      [a0, s],
      [a0, s - 1],
      [a0 + 1, s - 1],
    ],
  );
}

/**
 * A north-south line based on the trunk avenue of tile column `col`, from the top of the city to the bottom.
 * At each jog it turns along the trunk street of tile row `row` onto the wide avenue `to` places east.
 */
function uptown(id: string, col: number, jogs: { row: number; to: number }[]): LineShape {
  const a = TRUNK_AVENUES[col] ?? 1;
  const s0 = TRUNK_STREETS[0] ?? 1;
  const s1 = TRUNK_STREETS[TRUNK_STREETS.length - 1] ?? GRID_STREETS.length - 2;
  const out: Corner[] = [[a, s0 + 1]];
  const back: Corner[] = [];
  let end = a;
  for (const jog of jogs) {
    const st = TRUNK_STREETS[jog.row] ?? s0 + 2;
    out.push([end, st], [a + jog.to, st]);
    back.unshift([a + jog.to, st], [end, st]);
    end = a + jog.to;
  }
  return shape(
    id,
    plain(GRID_AVENUES[a]),
    out,
    [
      [end, s1],
      [end - 1, s1],
      [end - 1, s1 - 1],
      [end, s1 - 1],
    ],
    back,
    [
      [a, s0],
      [a + 1, s0],
      [a + 1, s0 + 1],
    ],
  );
}

export const LINE_SHAPES: LineShape[] = [
  // stays on its base street past Fillmore St, where its transit center stands, before the first jog
  crosstown("1", 2, [
    { col: 4, to: 1 },
    { col: 5, to: 0 },
    { col: 6, to: -1 },
    { col: 9, to: 0 },
  ]),
  crosstown("14", 6, [
    { col: 1, to: 1 },
    { col: 4, to: 2 },
    { col: 5, to: 1 },
    { col: 7, to: 2 },
    { col: 10, to: 1 },
  ]),
  uptown("22", 3, [
    { row: 2, to: 1 },
    { row: 4, to: 0 },
    { row: 6, to: 1 },
    { row: 8, to: 0 },
  ]),
  uptown("30", 8, [
    { row: 1, to: -1 },
    { row: 3, to: 0 },
    { row: 5, to: 1 },
    { row: 7, to: 0 },
  ]),
];

// one entry per direction: a turning loop is wired one way only, the main road both ways
const linkKey = (i: number, j: number, i2: number, j2: number) => `${i},${j},${i2},${j2}`;
const links = new Set<string>();
for (const line of LINE_SHAPES) {
  line.corners.forEach(([i0, j0], k) => {
    const [i1, j1] = line.corners[(k + 1) % line.corners.length] ?? [i0, j0];
    const di = Math.sign(i1 - i0);
    const dj = Math.sign(j1 - j0);
    for (let i = i0, j = j0; i !== i1 || j !== j1; i += di, j += dj) links.add(linkKey(i, j, i + di, j + dj));
  });
}

/** Whether an overhead wire runs from one crossing of wide roads to the neighbouring one. */
export const wiredLink = (i: number, j: number, i2: number, j2: number) => links.has(linkKey(i, j, i2, j2));

/** Whether a bus route runs along the avenue, and along the street, at a crossing of wide roads. */
export function wiredAt(i: number, j: number): { avenue: boolean; street: boolean } {
  const either = (i2: number, j2: number) => wiredLink(i, j, i2, j2) || wiredLink(i2, j2, i, j);
  return { avenue: either(i, j - 1) || either(i, j + 1), street: either(i - 1, j) || either(i + 1, j) };
}
