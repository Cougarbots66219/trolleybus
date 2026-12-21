import { describe, expect, it } from "vitest";
import { Group, Mesh } from "three";
import { isOriginalCityPaint } from "@/game/scene/cityVisibility";

describe("permanently replaced city paint", () => {
  it("excludes original elevated markings even when distance culling would show them", () => {
    const paint = new Mesh();
    paint.name = "CITY_Road_Markings_1";
    paint.visible = true;
    expect(isOriginalCityPaint(paint)).toBe(true);
  });
  it("excludes unnamed primitive children without excluding the road underneath", () => {
    const ground = new Group(),
      paint = new Group(),
      primitive = new Mesh(),
      road = new Mesh();
    paint.name = "CITY_Road_Markings";
    road.name = "CITY_Road_Network";
    paint.add(primitive);
    ground.add(paint, road);
    expect(isOriginalCityPaint(primitive)).toBe(true);
    expect(isOriginalCityPaint(road)).toBe(false);
  });
});
