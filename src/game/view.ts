// How far the scene is drawn: the fog closes at this distance, and city blocks beyond it are skipped.
import type { Ui } from "./store";

export function viewRange(weather: Ui["weather"], quality: Ui["quality"]): number {
  if (weather === "fog") return 190;
  if (weather === "rain") return 520;
  return quality === "high" ? 900 : 600;
}

/**
 * Which tram view is shown: the driver's cab swaps to the rear cab while reverse is selected,
 * and the overhead view gives way to the outside view underground, where it would only show the street.
 */
export function tramView(
  camera: Ui["camera"],
  gear: -1 | 0 | 1,
  underground: boolean,
): Ui["camera"] {
  if (camera === "cockpit" && gear === -1) return "reverse";
  if (camera === "top" && underground) return "chase";
  return camera;
}
/** The player's own tram is not drawn from inside its cabs. */
export const tramHiddenFromView = (view: Ui["camera"]) => view === "cockpit" || view === "reverse";
