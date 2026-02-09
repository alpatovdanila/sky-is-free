import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { Environment as DreiEnvironment } from "@react-three/drei";
import Airplane from "./Airplane";
import Terrain from "./Terrain";
import Environment from "./Environment";
import type { CloudParams } from "./Environment";
import type { FlightState } from "../hooks/useFlightPhysics";

export interface CameraParams {
  distance: number;
  height: number;
}

export const DEFAULT_CAMERA_PARAMS: CameraParams = {
  distance: 4,
  height: 5,
};

interface SceneProps {
  onStateUpdate: (state: FlightState) => void;
  cloudParams: CloudParams;
  cameraParams: CameraParams;
  throttle: number;
  gForce: number;
  paused?: boolean;
}

const _offset = new THREE.Vector3();
const _lookOffset = new THREE.Vector3();

// Camera pull-back when thrust is active
const THRUST_CAMERA_EXTRA_DIST = 1.5;  // extra distance at full thrust
const THRUST_CAMERA_EXTRA_HEIGHT = 0.3; // slight extra height at full thrust

const Scene = ({ onStateUpdate, cloudParams, cameraParams, throttle, gForce, paused }: SceneProps) => {
  const airplaneRef = useRef<THREE.Group>(null);
  const smoothThrottle = useRef(0.1);

  useFrame(({ camera }, delta) => {
    if (!airplaneRef.current) return;

    const dt = Math.min(delta, 0.05);
    const t = 1 - Math.pow(0.0001, dt); // tighter follow

    // Smooth the throttle for camera offset (0-1 range, 0.15 = idle)
    const throttleNorm = throttle / 100;
    smoothThrottle.current += (throttleNorm - smoothThrottle.current) * Math.min(dt * 3, 1);

    // Extra camera pull-back proportional to thrust above idle (15%)
    const thrustExtra = Math.max(smoothThrottle.current - 0.15, 0) / 0.85; // 0 at idle, 1 at full
    const dist = Math.min(cameraParams.distance + thrustExtra * THRUST_CAMERA_EXTRA_DIST, cameraParams.distance + 1.5);
    const height = cameraParams.height + thrustExtra * THRUST_CAMERA_EXTRA_HEIGHT;

    _offset.set(0, height, dist);
    _offset.applyQuaternion(airplaneRef.current.quaternion);
    const desiredPos = airplaneRef.current.position.clone().add(_offset);

    _lookOffset.set(0, height * 0.3, -18);
    _lookOffset.applyQuaternion(airplaneRef.current.quaternion);
    const desiredLookAt = airplaneRef.current.position.clone().add(_lookOffset);

    camera.position.lerp(desiredPos, t);

    // Camera shake under high G — intensity scales with excess G above 1.5
    const gStress = Math.max(Math.abs(gForce) - 8, 0);
    if (gStress > 0) {
      const shakeIntensity = Math.min(gStress * 0.012, 0.06);
      camera.position.x += (Math.random() - 0.5) * shakeIntensity;
      camera.position.y += (Math.random() - 0.5) * shakeIntensity;
      camera.position.z += (Math.random() - 0.5) * shakeIntensity;
    }

    camera.lookAt(desiredLookAt);
  });

  return (
    <>
      <Environment cloudParams={cloudParams} />
      <Terrain />
      <Airplane groupRef={airplaneRef} onStateUpdate={onStateUpdate} paused={paused} />
      <DreiEnvironment preset="city" background={false} />
    </>
  );
};

export default Scene;
