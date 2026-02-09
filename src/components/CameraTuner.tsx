import { useState } from "react";
import type { CameraParams } from "./Scene";
import { DEFAULT_CAMERA_PARAMS } from "./Scene";

interface CameraTunerProps {
  params: CameraParams;
  onChange: (params: CameraParams) => void;
}

const CameraTuner = ({ params, onChange }: CameraTunerProps) => {
  const [open, setOpen] = useState(false);

  const reset = () => onChange({ ...DEFAULT_CAMERA_PARAMS });

  return (
    <div className="camera-tuner">
      <button className="camera-tuner-toggle" onClick={() => setOpen(!open)}>
        {open ? "Hide" : "Cam"} Tuner
      </button>
      {open && (
        <div className="camera-tuner-panel">
          <div className="camera-tuner-buttons">
            <button onClick={reset}>Reset</button>
          </div>
          <div className="camera-tuner-row">
            <label>Distance</label>
            <input
              type="range"
              min={0}
              max={20}
              step={0.5}
              value={params.distance}
              onChange={(e) => onChange({ ...params, distance: parseFloat(e.target.value) })}
            />
            <span>{params.distance}</span>
          </div>
          <div className="camera-tuner-row">
            <label>Height</label>
            <input
              type="range"
              min={0}
              max={8}
              step={0.1}
              value={params.height}
              onChange={(e) => onChange({ ...params, height: parseFloat(e.target.value) })}
            />
            <span>{params.height}</span>
          </div>
        </div>
      )}
    </div>
  );
};

export default CameraTuner;
