import type { Edge } from "./network";

export const BIKE_LANE_HALF_WIDTH = 0.75;
/** Kerb-side cycle lane; leave space to the sidewalk and selected kerb extensions. */
export const bikeLaneOffset = (width: number) => Math.max(1, width / 2 - 2.5);
export const isBikeLane = (edge: Edge) => edge.kind === "lane";