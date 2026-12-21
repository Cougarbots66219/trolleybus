import { useMemo, useEffect } from "react";
import * as THREE from "three";
import { getGame } from "../store";
export function Depot() {
  const bay = getGame().terminal.bays[0]?.stop;
  const map = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 128;
    const x = c.getContext("2d");
    if (x) {
      x.fillStyle = "#27353a";
      x.fillRect(0, 0, 512, 128);
      x.fillStyle = "#ffb020";
      x.font = "bold 44px sans-serif";
      x.fillText("CHAMBERS DEPOT", 15, 55);
      x.font = "25px sans-serif";
      x.fillText("OFF SERVICE · PARK WITH SPACE", 15, 100);
    }
    return new THREE.CanvasTexture(c);
  }, []);
  useEffect(() => () => map.dispose(), [map]);
  if (!bay) return null;
  return (
    <group
      position={[bay.x, 0, bay.z]}
      rotation-y={Math.atan2(bay.dirX, bay.dirZ)}
      name="Chambers depot parking bay"
    >
      <mesh position={[-4, 3.4, 0]}>
        <boxGeometry args={[0.1, 1.1, 4.4]} />
        <meshStandardMaterial map={map} />
      </mesh>
      <mesh position={[-4, 1.7, 0]}>
        <boxGeometry args={[0.1, 3.4, 0.1]} />
        <meshStandardMaterial color="#687478" />
      </mesh>
      <mesh position={[0, 0.105, 0]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[3, 14]} />
        <meshBasicMaterial
          color="#d99f2d"
          transparent
          opacity={0.12}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-3}
          polygonOffsetUnits={-3}
        />
      </mesh>
    </group>
  );
}
