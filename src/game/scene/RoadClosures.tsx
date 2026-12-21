import { ROAD_CLOSURES } from "../sim/road-closures";
import type { Box } from "../sim/world";

/** Railway ballast and concrete barriers replace the removed road, without leaving a void. */
export function RoadClosures() {
  return (
    <group name="Railway reserves">
      {ROAD_CLOSURES.map((b) => <RailReserve key={b.minX} box={b} />)}
    </group>
  );
}

function RailReserve({ box: b }: { box: Box }) {
  const x = (b.minX + b.maxX) / 2,
    z = (b.minZ + b.maxZ) / 2;
  const width = b.maxX - b.minX,
    length = b.maxZ - b.minZ;
  return (
    <group name="Railway reserve">
      <mesh position={[x, 0.04, z]}>
        <boxGeometry args={[width, 0.12, length]} />
        <meshStandardMaterial color="#706f64" roughness={1} />
      </mesh>
      {[b.minZ + 0.25, b.maxZ - 0.25].map((at) => (
        <mesh key={at} position={[x, 0.5, at]}>
          <boxGeometry args={[width, 1, 0.5]} />
          <meshStandardMaterial color="#d5c79b" roughness={0.9} />
        </mesh>
      ))}
      {[b.minX + 0.25, b.maxX - 0.25].map((at) => (
        <mesh key={at} position={[at, 0.5, z]}>
          <boxGeometry args={[0.5, 1, length]} />
          <meshStandardMaterial color="#d5c79b" roughness={0.9} />
        </mesh>
      ))}
    </group>
  );
}
