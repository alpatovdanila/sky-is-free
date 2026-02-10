import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { useGLTF } from "@react-three/drei";
import { useFlightPhysics, INITIAL_PITCH } from "../hooks/useFlightPhysics";
import type { FlightState } from "../hooks/useFlightPhysics";

const MODEL_URL = import.meta.env.BASE_URL + "/models/plane/scene.gltf";

interface AirplaneProps {
  groupRef: React.RefObject<THREE.Group | null>;
  onStateUpdate: (state: FlightState) => void;
  paused?: boolean;
}

// Metal-ish PBR overlay — keeps original texture but adds sheen
const metalProps = {
  metalness: 0.35,
  roughness: 0.45,
  clearcoat: 0.3,
  clearcoatRoughness: 0.2,
  envMapIntensity: 0.8,
};

// Glass material for canopy
const glassProps = {
  metalness: 0.0,
  roughness: 0.05,
  transmission: 0.85,
  transparent: true,
  opacity: 0.4,
  clearcoat: 1.0,
  clearcoatRoughness: 0.05,
  envMapIntensity: 1.5,
};

const Airplane = ({ groupRef, onStateUpdate, paused = false }: AirplaneProps) => {
  useFlightPhysics(groupRef, onStateUpdate, paused);

  const { scene } = useGLTF(MODEL_URL);

  // Clone the scene so each instance is independent & apply enhanced materials
  const model = useMemo(() => {
    const cloned = scene.clone(true);

    cloned.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;

      const name = child.name.toLowerCase();
      const oldMat = child.material as THREE.MeshStandardMaterial;

      if (name.includes("glass")) {
        // Transparent canopy glass
        const mat = new THREE.MeshPhysicalMaterial({
          color: "#aaccee",
          ...glassProps,
        });
        child.material = mat;
      } else {
        // Keep the original base-color texture, add subtle metallic PBR
        const mat = new THREE.MeshPhysicalMaterial({
          map: oldMat.map,
          ...metalProps,
        });
        child.material = mat;
      }

      child.castShadow = true;
    });

    return cloned;
  }, [scene]);

  // Cleanup materials on unmount
  useEffect(() => {
    return () => {
      model.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          (child.material as THREE.Material).dispose();
        }
      });
    };
  }, [model]);

  // Model stats from inspection:
  //   Wingspan (X): ~18 units, Length (Z): ~46 units
  //   Forward is -Z in the model.
  // Our physics: forward = -Z, camera distance ~4-5.5 units.
  // Scale 0.15 → wingspan ~2.7, length ~6.9 — good fit for chase cam.
  return (
    <group
      ref={groupRef}
      position={[0, 2800, 0]}
      rotation={[-INITIAL_PITCH, 0, 0]}
    >
      <primitive
        object={model}
        scale={0.75}
        rotation={[0, Math.PI, 0]}
        position={[0, 0, 1.5]}
      />
    </group>
  );
};

// Preload the model so it's ready before the scene renders
useGLTF.preload(MODEL_URL);

export default Airplane;
