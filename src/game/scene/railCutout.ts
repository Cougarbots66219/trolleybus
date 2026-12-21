import type * as THREE from "three";
import { railPortals } from "../sim/rail";
import { getGame } from "../store";
import { ROAD_CLOSURES } from "../sim/road-closures";

/** Surface paint must share the city's open-trench cutouts. */
export function cutRailTrenches(shader: THREE.WebGLProgramParametersWithUniforms) {
  shader.vertexShader = "varying vec3 vRailSurface;\n" + shader.vertexShader;
  shader.vertexShader = shader.vertexShader.replace(
    "#include <project_vertex>",
    "#include <project_vertex>\nvRailSurface = (modelMatrix * vec4(transformed, 1.0)).xyz;",
  );
  shader.fragmentShader = "varying vec3 vRailSurface;\n" + shader.fragmentShader;
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <clipping_planes_fragment>",
    "#include <clipping_planes_fragment>\n" +
      [...railPortals(getGame().rail.lines), ...ROAD_CLOSURES]
        .map(
          (b) =>
            `if(vRailSurface.x>${b.minX} && vRailSurface.x<${b.maxX} && vRailSurface.z>${b.minZ} && vRailSurface.z<${b.maxZ}) discard;`,
        )
        .join("\n"),
  );
}
