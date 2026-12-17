// How far the scene is drawn: the fog closes at this distance, and city blocks beyond it are skipped.
import type { Ui } from "./store";

export function viewRange(weather: Ui["weather"], quality: Ui["quality"]): number {
  if (weather === "fog") return 190;
  if (weather === "rain") return 520;
  return quality === "high" ? 900 : 600;
}
