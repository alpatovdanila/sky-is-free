import { useState } from "react";
import type { WindSoundParams } from "../hooks/useWindSound";
import { DEFAULT_WIND_PARAMS } from "../hooks/useWindSound";

interface WindTunerProps {
  params: WindSoundParams;
  onChange: (params: WindSoundParams) => void;
}

interface SliderDef {
  key: keyof WindSoundParams;
  label: string;
  min: number;
  max: number;
  step: number;
}

const SLIDERS: SliderDef[] = [
  { key: "masterVol",    label: "Master Vol",      min: 0,    max: 1,      step: 0.01 },
  { key: "rushHPFreq",   label: "Rush HP Freq",    min: 100,  max: 3000,   step: 10   },
  { key: "rushHPQ",      label: "Rush HP Q",       min: 0.1,  max: 3,      step: 0.1  },
  { key: "rushLPIdle",   label: "Rush LP Idle",    min: 200,  max: 4000,   step: 50   },
  { key: "rushLPFull",   label: "Rush LP Full",    min: 2000, max: 16000,  step: 100  },
  { key: "rushLPQ",      label: "Rush LP Q",       min: 0.1,  max: 3,      step: 0.1  },
  { key: "rushGain",     label: "Rush Gain",       min: 0,    max: 1,      step: 0.01 },
  { key: "whistleFreq",  label: "Whistle Freq",    min: 1000, max: 8000,   step: 100  },
  { key: "whistleQ",     label: "Whistle Q",       min: 0.3,  max: 8,      step: 0.1  },
  { key: "whistleGain",  label: "Whistle Gain",    min: 0,    max: 0.3,    step: 0.005 },
  { key: "buffetFreq",   label: "Buffet Freq",     min: 50,   max: 600,    step: 10   },
  { key: "buffetQ",      label: "Buffet Q",        min: 0.1,  max: 4,      step: 0.1  },
  { key: "buffetGain",   label: "Buffet Gain",     min: 0,    max: 0.3,    step: 0.005 },
];

const WindTuner = ({ params, onChange }: WindTunerProps) => {
  const [open, setOpen] = useState(false);

  const update = (key: keyof WindSoundParams, value: number) => {
    onChange({ ...params, [key]: value });
  };

  const reset = () => onChange({ ...DEFAULT_WIND_PARAMS });

  const copyToClipboard = () => {
    const lines = Object.entries(params)
      .map(([k, v]) => `  ${k}: ${v},`)
      .join("\n");
    navigator.clipboard.writeText(`{\n${lines}\n}`);
  };

  return (
    <div className="wind-tuner">
      <button className="wind-tuner-toggle" onClick={() => setOpen(!open)}>
        {open ? "Hide" : "Wind"} Tuner
      </button>
      {open && (
        <div className="wind-tuner-panel">
          <div className="wind-tuner-buttons">
            <button onClick={reset}>Reset</button>
            <button onClick={copyToClipboard}>Copy</button>
          </div>

          {SLIDERS.map(({ key, label, min, max, step }) => (
            <div key={key} className="wind-tuner-row">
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

export default WindTuner;
