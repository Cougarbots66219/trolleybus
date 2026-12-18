// Painted lane lines and crossing markings; independent of how the scene batches them.
import { controlAt } from "./signals";
import { AVENUES, STREETS, type RoadSpec, overlapsTerminal } from "./world";

export interface RoadMark {
  x: number;
  z: number;
  w: number;
  d: number;
  yellow: boolean;
  arrowHeading?: number;
}
export function roadMarkings(): RoadMark[] {
  const out: RoadMark[] = [];
  const mark = (x: number, z: number, w: number, d: number, yellow = false) => {
    if (!overlapsTerminal({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 }))
      out.push({ x, z, w, d, yellow });
  };
  const along = (roads: RoadSpec[], crosses: RoadSpec[], vertical: boolean) => {
    for (const road of roads)
      for (let i = 1; i < crosses.length; i++) {
        const a = crosses[i - 1],
          b = crosses[i];
        if (!a || !b) continue;
        const start = a.c + a.w / 2 + 5,
          end = b.c - b.w / 2 - 5;
        if (end <= start) continue;
        const at = (s: number, off: number, length: number, width: number, yellow = false) =>
          vertical
            ? mark(road.c + off, s, width, length, yellow)
            : mark(s, road.c + off, length, width, yellow);
        for (const off of [-0.15, 0.15]) at((start + end) / 2, off, end - start, 0.1, true);
        if (road.w >= 16 && end - start > 28)
          for (const dir of [-1, 1]) {
            const off = (road.w >= 24 ? 6.5 : 4) * dir * (vertical ? -1 : 1);
            const center = (start + end) / 2;
            const x = vertical ? road.c + off : center,
              z = vertical ? center : road.c + off;
            if (!overlapsTerminal({ minX: x - 3, maxX: x + 3, minZ: z - 3, maxZ: z + 3 }))
              out.push({
                x,
                z,
                w: 1.4,
                d: 4,
                yellow: false,
                arrowHeading: vertical ? (dir === 1 ? 0 : 2) : dir === 1 ? 1 : 3,
              });
          }
        if (road.w >= 16) {
          const divider = road.w >= 24 ? 4.65 : 2.8;
          for (const side of [-1, 1])
            for (let s = start + 3; s + 3 < end; s += 12) at(s, side * divider, 4, 0.12);
          // White stop lines on signal approaches, and on the stopping side of two-way stops.
          for (const cross of [a, b]) {
            const control = vertical ? controlAt(road.c, cross.c) : controlAt(cross.c, road.c);
            const stops =
              control === "signal" || control === (vertical ? "avenueStops" : "streetStops");
            if (!stops) continue;
            const before = cross === b;
            const s = before ? end - 0.5 : start + 0.5;
            const off = ((before ? -1 : 1) * road.w) / 4;
            at(s, off, 0.35, road.w / 2 - 0.6);
          }
        }
      }
  };
  along(AVENUES, STREETS, true);
  along(STREETS, AVENUES, false);
  // Zebra stripes at working signal crossings. These sit beyond the lane-divider ends.
  for (const av of AVENUES)
    for (const st of STREETS) {
      for (const side of [-1, 1]) {
        const stripes = (width: number) => {
          const count = Math.max(1, Math.floor((width - 1.5) / 1.2));
          return Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * 1.2);
        };
        for (const x of stripes(av.w)) mark(av.c + x, st.c + side * (st.w / 2 + 1.75), 0.5, 2.5);
        for (const z of stripes(st.w)) mark(av.c + side * (av.w / 2 + 1.75), st.c + z, 2.5, 0.5);
      }
    }
  return out;
}
