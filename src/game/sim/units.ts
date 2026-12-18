export type Units = "metric" | "imperial";
export const speedValue = (metresPerSecond: number, units: Units) =>
  Math.round(Math.abs(metresPerSecond) * (units === "metric" ? 3.6 : 2.23694));
export const speedUnit = (units: Units) => (units === "metric" ? "km/h" : "mph");
export function distanceLabel(m: number, units: Units): string {
  if (units === "metric")
    return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.max(0, Math.round(m / 5) * 5)} m`;
  const feet = m * 3.28084;
  return feet > 1000
    ? `${(feet / 5280).toFixed(1)} mi`
    : `${Math.max(0, Math.round(feet / 10) * 10)} ft`;
}
