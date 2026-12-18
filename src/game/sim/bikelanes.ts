import type { Edge } from "./network";

export const BIKE_LANE_HALF_WIDTH = 0.75;
/** Far-right lane: its outer edge stays 25 cm inside the road kerb. */
export const BIKE_KERB_GAP = 0.25;
export const bikeLaneOffset = (width: number) =>
  Math.max(1, width / 2 - BIKE_LANE_HALF_WIDTH - BIKE_KERB_GAP);
export const isBikeLane = (edge: Edge) => edge.kind === "lane";