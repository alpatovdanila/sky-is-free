import { useState, useCallback } from "react";
import { Canvas } from "@react-three/fiber";
import Scene from "./components/Scene";
import SceneReady from "./components/SceneReady";
import Preloader from "./components/Preloader";
import HUD from "./components/HUD";
import WindTuner from "./components/WindTuner";
import CloudTuner from "./components/CloudTuner";
import CameraTuner from "./components/CameraTuner";
import type { FlightState } from "./hooks/useFlightPhysics";
import { useWindSound, DEFAULT_WIND_PARAMS } from "./hooks/useWindSound";
import type { WindSoundParams } from "./hooks/useWindSound";
import { DEFAULT_CLOUD_PARAMS } from "./components/Environment";
import type { CloudParams } from "./components/Environment";
import { DEFAULT_CAMERA_PARAMS } from "./components/Scene";
import type { CameraParams } from "./components/Scene";
import { useMusic } from "./hooks/useMusic";
import musicUrl from "./assets/Cloudside Drift.mp3";

const App = () => {
  const [flightState, setFlightState] = useState<FlightState>({
    airspeed: 90,
    altitude: 9186,
    heading: 0,
    throttle: 15,
    verticalSpeed: 0,
    aoa: 0,
    gForce: 1,
    stalling: false,
    pitch: 0,
    roll: 0,
  });

  const [windParams, setWindParams] = useState<WindSoundParams>({ ...DEFAULT_WIND_PARAMS });
  const [cloudParams, setCloudParams] = useState<CloudParams>({ ...DEFAULT_CLOUD_PARAMS });
  const [cameraParams, setCameraParams] = useState<CameraParams>({ ...DEFAULT_CAMERA_PARAMS });
  const [sceneReady, setSceneReady] = useState(false);

  const handleStateUpdate = useCallback((state: FlightState) => {
    setFlightState(state);
  }, []);

  const handleSceneReady = useCallback(() => {
    setSceneReady(true);
  }, []);

  useWindSound(flightState, windParams);
  useMusic(musicUrl, 0.8);

  return (
    <div className="app">
      <Preloader ready={sceneReady} />
      <Canvas
        shadows
        camera={{ fov: 60, near: 1, far: 50000, position: [0, 205, 20] }}
      >
        <Scene
          onStateUpdate={handleStateUpdate}
          cloudParams={cloudParams}
          cameraParams={cameraParams}
          throttle={flightState.throttle}
          gForce={flightState.gForce}
        />
        <SceneReady onReady={handleSceneReady} />
      </Canvas>
      {sceneReady && (
        <>
          <HUD flightState={flightState} />
          <WindTuner params={windParams} onChange={setWindParams} />
          <CloudTuner params={cloudParams} onChange={setCloudParams} />
          <CameraTuner params={cameraParams} onChange={setCameraParams} />
        </>
      )}
    </div>
  );
};

export default App;
