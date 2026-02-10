import { useState, useCallback } from "react";
import { Canvas } from "@react-three/fiber";
import Scene from "./components/Scene";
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
  const [started, setStarted] = useState(false);
  const [loadStatus, setLoadStatus] = useState("Loading aircraft model...");
  const [collected, setCollected] = useState(0);

  const handleStateUpdate = useCallback((state: FlightState) => {
    setFlightState(state);
  }, []);

  const handleSceneReady = useCallback(() => {
    setSceneReady(true);
  }, []);

  const handleLoadStatus = useCallback((status: string) => {
    setLoadStatus(status);
  }, []);

  const handleStart = useCallback(() => {
    setStarted(true);
  }, []);

  const handleCollect = useCallback(() => {
    setCollected((c) => c + 1);
  }, []);

  useWindSound(flightState, windParams, started);
  useMusic(musicUrl, 0.2, started);

  return (
    <div className="app">
      <Preloader ready={sceneReady} status={loadStatus} onStart={handleStart} />
      <Canvas
        shadows
        camera={{ fov: 60, near: 1, far: 50000, position: [0, 205, 20] }}
      >
        <Scene
          onStateUpdate={handleStateUpdate}
          onReady={handleSceneReady}
          onLoadStatus={handleLoadStatus}
          onCollect={handleCollect}
          cloudParams={cloudParams}
          cameraParams={cameraParams}
          throttle={flightState.throttle}
          gForce={flightState.gForce}
          paused={!started}
        />
      </Canvas>
      {started && (
        <>
          <HUD flightState={flightState} collected={collected} />
          <WindTuner params={windParams} onChange={setWindParams} />
          <CloudTuner params={cloudParams} onChange={setCloudParams} />
          <CameraTuner params={cameraParams} onChange={setCameraParams} />
        </>
      )}
    </div>
  );
};

export default App;
