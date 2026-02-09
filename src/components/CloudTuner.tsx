import { useState } from "react";
import type { CloudParams } from "./Environment";
import { DEFAULT_CLOUD_PARAMS } from "./Environment";

interface CloudTunerProps {
  params: CloudParams;
  onChange: (params: CloudParams) => void;
}

interface SliderDef {
  key: keyof CloudParams;
  label: string;
  min: number;
  max: number;
  step: number;
}

const SLIDERS: SliderDef[] = [
  { key: "count",         label: "Count",          min: 10,   max: 200,    step: 5    },
  { key: "fieldSize",     label: "Field Size",     min: 5000, max: 40000,  step: 1000 },
  { key: "layerY",        label: "Altitude",       min: 500,  max: 5000,   step: 50   },
  { key: "spreadY",       label: "Y Spread",       min: 10,   max: 300,    step: 10   },
  { key: "puffsPerCloud", label: "Puffs/Cloud",    min: 3,    max: 20,     step: 1    },
  { key: "clusterRadius", label: "Cluster Radius", min: 100,  max: 2000,   step: 50   },
  { key: "puffSizeMin",   label: "Puff Size Min",  min: 50,   max: 1500,   step: 25   },
  { key: "puffSizeMax",   label: "Puff Size Max",  min: 100,  max: 3000,   step: 50   },
  { key: "opacity",       label: "Opacity",        min: 0.1,  max: 2,      step: 0.05 },
  { key: "brightness",    label: "Brightness",     min: 0.2,  max: 2,      step: 0.05 },
];

const CloudTuner = ({ params, onChange }: CloudTunerProps) => {
  const [open, setOpen] = useState(false);

  const update = (key: keyof CloudParams, value: number) => {
    onChange({ ...params, [key]: value });
  };

  const reset = () => onChange({ ...DEFAULT_CLOUD_PARAMS });

  const copyToClipboard = () => {
    const lines = Object.entries(params)
      .map(([k, v]) => `  ${k}: ${v},`)
      .join("\n");
    navigator.clipboard.writeText(`{\n${lines}\n}`);
  };

  return (
    <div className="cloud-tuner">
      <button className="cloud-tuner-toggle" onClick={() => setOpen(!open)}>
        {open ? "Hide" : "Cloud"} Tuner
      </button>
      {open && (
        <div className="cloud-tuner-panel">
          <div className="cloud-tuner-buttons">
            <button onClick={reset}>Reset</button>
            <button onClick={copyToClipboard}>Copy</button>
          </div>

          {SLIDERS.map(({ key, label, min, max, step }) => (
            <div key={key} className="cloud-tuner-row">
              <label>{label}</label>
              <input
                type="range"
                min={min}
                max={max}
                step={step}
                value={params[key]}
                onChange={(e) => update(key, parseFloat(e.target.value))}
              />
              <span>{params[key]}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default CloudTuner;
