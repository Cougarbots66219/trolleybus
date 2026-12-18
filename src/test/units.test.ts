import { expect, it } from "vitest";
import { distanceLabel, speedUnit, speedValue } from "@/game/sim/units";
it("shows speed in kilometres per hour and distances in metres and kilometres", () => {
  expect(speedValue(10, "metric")).toBe(36);
  expect(speedUnit("metric")).toBe("km/h");
  expect(distanceLabel(150, "metric")).toBe("150 m");
  expect(distanceLabel(2500, "metric")).toBe("2.5 km");
});
it("keeps imperial units as an alternative", () => {
  expect(speedValue(10, "imperial")).toBe(22);
  expect(speedUnit("imperial")).toBe("mph");
  expect(distanceLabel(100, "imperial")).toBe("330 ft");
  expect(distanceLabel(1609.344, "imperial")).toBe("1.0 mi");
});
