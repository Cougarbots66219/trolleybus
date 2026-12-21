import { describe, expect, it } from "vitest";
import * as THREE from "three";

import { cockpitPose, setBodyRotation } from "@/game/scene/busPose";
import { ORIGIN_AHEAD } from "@/game/sim/bus";

describe("driver's seat stays attached to the braking bus", () => {
  it.each([-12, -4, 0, 3])(
    "keeps the seat and view fixed inside the body at acceleration %s",
    (accelLong) => {
      const b = { x: 120, z: -80, heading: 1.2, accelLong, accelLat: 2 };
      const position = new THREE.Vector3();
      const target = new THREE.Vector3();
      const up = new THREE.Vector3();
      cockpitPose(b, position, target, up);
      const rotation = new THREE.Euler();
      setBodyRotation(rotation, b);
      const body = new THREE.Matrix4().makeRotationFromEuler(rotation);
      const outer = new THREE.Matrix4().compose(
        new THREE.Vector3(
          b.x + Math.sin(b.heading) * ORIGIN_AHEAD,
          0,
          b.z + Math.cos(b.heading) * ORIGIN_AHEAD,
        ),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, b.heading, 0)),
        new THREE.Vector3(1, 1, 1),
      );
      const inverse = outer.multiply(body).invert();
      expect(
        position.applyMatrix4(inverse).distanceTo(new THREE.Vector3(0.68, 1.72, 5.5)),
      ).toBeLessThan(1e-10);
      expect(
        target.applyMatrix4(inverse).distanceTo(new THREE.Vector3(0.68, 1.5, 30)),
      ).toBeLessThan(1e-10);
      expect(up.transformDirection(inverse).distanceTo(new THREE.Vector3(0, 1, 0))).toBeLessThan(
        1e-10,
      );
    },
  );
});
