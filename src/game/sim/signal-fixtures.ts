import type { RoadSpec } from "./world";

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
