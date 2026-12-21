import { describe, expect, it } from "vitest";
import { CAMERA_MODES, TRAM_CAMERA_MODES } from "@/game/store";
import { tramHiddenFromView, tramView } from "@/game/view";

describe("tram camera views", () => {
  it("offers every trolleybus view plus a reverse view", () => {
    for (const mode of CAMERA_MODES) expect(TRAM_CAMERA_MODES).toContain(mode);
    expect(TRAM_CAMERA_MODES).toContain("reverse");
    expect(CAMERA_MODES).not.toContain("reverse");
  });
  it("shows the rear cab from the driver's view while reverse is selected", () => {
    expect(tramView("cockpit", -1, false)).toBe("reverse");
    expect(tramView("cockpit", 1, false)).toBe("cockpit");
    expect(tramView("cockpit", 0, false)).toBe("cockpit");
    expect(tramView("chase", -1, false)).toBe("chase");
    expect(tramView("reverse", 1, true)).toBe("reverse");
  });
  it("never shows the street from above while the tram is underground", () => {
    expect(tramView("top", 1, true)).toBe("chase");
    expect(tramView("top", 1, false)).toBe("top");
  });
  it("hides the player's tram only from inside its cabs", () => {
    expect(tramHiddenFromView("cockpit")).toBe(true);
    expect(tramHiddenFromView("reverse")).toBe(true);
    for (const view of ["chase", "poles", "top"] as const)
      expect(tramHiddenFromView(view)).toBe(false);
  });
});
