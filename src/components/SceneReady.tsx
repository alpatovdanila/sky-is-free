import { useRef } from "react";
import { useFrame } from "@react-three/fiber";

interface SceneReadyProps {
  onReady: () => void;
}

/**
 * Waits a few frames after mount before signaling ready,
 * giving the scene time to build geometry, load textures, etc.
 */
const SceneReady = ({ onReady }: SceneReadyProps) => {
  const frameCount = useRef(0);
  const fired = useRef(false);

  useFrame(() => {
    if (fired.current) return;
    frameCount.current++;
    // Wait 30 frames (~0.5s) for everything to settle
    if (frameCount.current >= 30) {
      fired.current = true;
      onReady();
    }
  });

  return null;
};

export default SceneReady;
