import type { Object3D } from "three";

/** Model paint is replaced by our street-level markings, including children of multi-material groups. */
export function isOriginalCityPaint(object: Object3D): boolean {
  for (let node: Object3D | null = object; node; node = node.parent)
    if (node.name.includes("Road_Markings")) return true;
  return false;
}