import type { FlightState } from "../hooks/useFlightPhysics";

interface HUDProps {
  flightState: FlightState;
  collected: number;
}

const compassDir = (h: number) => {
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return dirs[Math.round(h / 45) % 8];
};

/* ─── Artificial Horizon (Attitude Indicator) ──────────────────────────── */
const HORIZON_SIZE = 140;
const HORIZON_R = HORIZON_SIZE / 2;
const PX_PER_DEG = 2.2; // pixels per degree of pitch

const HorizonGauge = ({ pitch, roll }: { pitch: number; roll: number }) => {
  // pitch offset in pixels (positive pitch = horizon moves down)
  const pitchPx = pitch * PX_PER_DEG;

  return (
    <div className="horizon-gauge">
      <svg
        width={HORIZON_SIZE}
        height={HORIZON_SIZE}
        viewBox={`0 0 ${HORIZON_SIZE} ${HORIZON_SIZE}`}
      >
        <defs>
          <clipPath id="horizon-clip">
            <circle cx={HORIZON_R} cy={HORIZON_R} r={HORIZON_R - 2} />
          </clipPath>
        </defs>

        {/* Sky + Ground — rotated by roll, shifted by pitch */}
        <g clipPath="url(#horizon-clip)">
          <g transform={`rotate(${-roll}, ${HORIZON_R}, ${HORIZON_R})`}>
            {/* Sky */}
            <rect
              x={-HORIZON_SIZE}
              y={-HORIZON_SIZE * 2}
              width={HORIZON_SIZE * 3}
              height={HORIZON_SIZE * 3 + pitchPx}
              fill="#1a5276"
            />
            {/* Ground */}
            <rect
              x={-HORIZON_SIZE}
              y={HORIZON_R + pitchPx}
              width={HORIZON_SIZE * 3}
              height={HORIZON_SIZE * 3}
              fill="#6b3a1f"
            />
            {/* Horizon line */}
            <line
              x1={-HORIZON_SIZE}
              y1={HORIZON_R + pitchPx}
              x2={HORIZON_SIZE * 3}
              y2={HORIZON_R + pitchPx}
              stroke="rgba(255,255,255,0.8)"
              strokeWidth={1.5}
            />
            {/* Pitch ladder lines */}
            {[-20, -10, 10, 20].map((deg) => {
              const y = HORIZON_R + pitchPx - deg * PX_PER_DEG;
              const halfW = deg % 20 === 0 ? 22 : 14;
              return (
                <g key={deg}>
                  <line
                    x1={HORIZON_R - halfW}
                    y1={y}
                    x2={HORIZON_R + halfW}
                    y2={y}
                    stroke="rgba(255,255,255,0.45)"
                    strokeWidth={1}
                  />
                  <text
                    x={HORIZON_R + halfW + 4}
                    y={y + 3}
                    fill="rgba(255,255,255,0.4)"
                    fontSize={8}
                    fontFamily="monospace"
                  >
                    {Math.abs(deg)}
                  </text>
                </g>
              );
            })}
          </g>
        </g>

        {/* Fixed aircraft reference (center wings + dot) */}
        <line
          x1={HORIZON_R - 30}
          y1={HORIZON_R}
          x2={HORIZON_R - 10}
          y2={HORIZON_R}
          stroke="#22d3ee"
          strokeWidth={2.5}
          strokeLinecap="round"
        />
        <line
          x1={HORIZON_R + 10}
          y1={HORIZON_R}
          x2={HORIZON_R + 30}
          y2={HORIZON_R}
          stroke="#22d3ee"
          strokeWidth={2.5}
          strokeLinecap="round"
        />
        <circle cx={HORIZON_R} cy={HORIZON_R} r={2.5} fill="#22d3ee" />

        {/* Roll indicator arc at top */}
        {[-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60].map((deg) => {
          const rad = (deg - 90) * (Math.PI / 180);
          const inner = HORIZON_R - 10;
          const outer = HORIZON_R - (deg % 30 === 0 ? 2 : 5);
          return (
            <line
              key={deg}
              x1={HORIZON_R + Math.cos(rad) * inner}
              y1={HORIZON_R + Math.sin(rad) * inner}
              x2={HORIZON_R + Math.cos(rad) * outer}
              y2={HORIZON_R + Math.sin(rad) * outer}
              stroke="rgba(255,255,255,0.4)"
              strokeWidth={deg === 0 ? 2 : 1}
            />
          );
        })}

        {/* Roll pointer (triangle at top, rotated with roll) */}
        <g transform={`rotate(${-roll}, ${HORIZON_R}, ${HORIZON_R})`}>
          <polygon
            points={`${HORIZON_R},6 ${HORIZON_R - 5},14 ${HORIZON_R + 5},14`}
            fill="#22d3ee"
          />
        </g>

        {/* Outer ring */}
        <circle
          cx={HORIZON_R}
          cy={HORIZON_R}
          r={HORIZON_R - 2}
          fill="none"
          stroke="rgba(34, 211, 238, 0.3)"
          strokeWidth={1.5}
        />
      </svg>
      <div className="horizon-label">ATT</div>
    </div>
  );
};

/* ─── Speedometer Gauge (circular dial) ────────────────────────────────── */
const SPEEDO_SIZE = 140;
const SPEEDO_R = SPEEDO_SIZE / 2;
const SPEEDO_MIN = 0;    // kts
const SPEEDO_MAX = 400;  // kts
const SPEEDO_ARC_START = 135; // degrees from 12 o'clock (7-o'clock position)
const SPEEDO_ARC_SWEEP = 270; // total arc sweep in degrees

const speedToAngle = (speed: number) => {
  const t = Math.max(0, Math.min(1, (speed - SPEEDO_MIN) / (SPEEDO_MAX - SPEEDO_MIN)));
  return SPEEDO_ARC_START + t * SPEEDO_ARC_SWEEP;
};

const degToRad = (d: number) => (d * Math.PI) / 180;

const polarToXY = (cx: number, cy: number, r: number, angleDeg: number) => {
  const rad = degToRad(angleDeg - 90); // SVG: 0° = top
  return { x: cx + Math.cos(rad) * r, y: cy + Math.sin(rad) * r };
};

const arcPath = (cx: number, cy: number, r: number, startDeg: number, endDeg: number) => {
  const s = polarToXY(cx, cy, r, startDeg);
  const e = polarToXY(cx, cy, r, endDeg);
  const large = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${s.x} ${s.y} A ${r} ${r} 0 ${large} 1 ${e.x} ${e.y}`;
};

const SPEEDO_TICKS = [0, 50, 100, 150, 200, 250, 300, 350, 400];
const SPEEDO_MINOR = [25, 75, 125, 175, 225, 275, 325, 375];

const SpeedometerGauge = ({ airspeed }: { airspeed: number }) => {
  const needleAngle = speedToAngle(airspeed);

  return (
    <div className="speedo-gauge">
      <svg
        width={SPEEDO_SIZE}
        height={SPEEDO_SIZE}
        viewBox={`0 0 ${SPEEDO_SIZE} ${SPEEDO_SIZE}`}
      >
        {/* Background circle */}
        <circle
          cx={SPEEDO_R}
          cy={SPEEDO_R}
          r={SPEEDO_R - 2}
          fill="rgba(0,0,0,0.5)"
          stroke="rgba(34,211,238,0.25)"
          strokeWidth={1.5}
        />

        {/* Outer arc track */}
        <path
          d={arcPath(SPEEDO_R, SPEEDO_R, SPEEDO_R - 10, SPEEDO_ARC_START, SPEEDO_ARC_START + SPEEDO_ARC_SWEEP)}
          fill="none"
          stroke="rgba(34,211,238,0.12)"
          strokeWidth={4}
          strokeLinecap="round"
        />

        {/* Green arc (safe range 60-160 kts) */}
        <path
          d={arcPath(SPEEDO_R, SPEEDO_R, SPEEDO_R - 10, speedToAngle(60), speedToAngle(160))}
          fill="none"
          stroke="rgba(34,211,238,0.25)"
          strokeWidth={4}
          strokeLinecap="round"
        />

        {/* Yellow arc (caution 200-300 kts) */}
        <path
          d={arcPath(SPEEDO_R, SPEEDO_R, SPEEDO_R - 10, speedToAngle(200), speedToAngle(300))}
          fill="none"
          stroke="rgba(250,204,21,0.3)"
          strokeWidth={4}
          strokeLinecap="round"
        />

        {/* Red arc (overspeed >300 kts) */}
        <path
          d={arcPath(SPEEDO_R, SPEEDO_R, SPEEDO_R - 10, speedToAngle(300), speedToAngle(400))}
          fill="none"
          stroke="rgba(248,113,113,0.35)"
          strokeWidth={4}
          strokeLinecap="round"
        />

        {/* Major ticks + labels */}
        {SPEEDO_TICKS.map((kts) => {
          const angle = speedToAngle(kts);
          const inner = polarToXY(SPEEDO_R, SPEEDO_R, SPEEDO_R - 18, angle);
          const outer = polarToXY(SPEEDO_R, SPEEDO_R, SPEEDO_R - 8, angle);
          const label = polarToXY(SPEEDO_R, SPEEDO_R, SPEEDO_R - 28, angle);
          return (
            <g key={kts}>
              <line
                x1={inner.x} y1={inner.y}
                x2={outer.x} y2={outer.y}
                stroke="rgba(255,255,255,0.55)"
                strokeWidth={1.5}
              />
              <text
                x={label.x}
                y={label.y + 3.5}
                fill="rgba(255,255,255,0.5)"
                fontSize={8}
                fontFamily="monospace"
                textAnchor="middle"
              >
                {kts}
              </text>
            </g>
          );
        })}

        {/* Minor ticks */}
        {SPEEDO_MINOR.map((kts) => {
          const angle = speedToAngle(kts);
          const inner = polarToXY(SPEEDO_R, SPEEDO_R, SPEEDO_R - 14, angle);
          const outer = polarToXY(SPEEDO_R, SPEEDO_R, SPEEDO_R - 8, angle);
          return (
            <line
              key={kts}
              x1={inner.x} y1={inner.y}
              x2={outer.x} y2={outer.y}
              stroke="rgba(255,255,255,0.2)"
              strokeWidth={1}
            />
          );
        })}

        {/* Needle */}
        <g transform={`rotate(${needleAngle}, ${SPEEDO_R}, ${SPEEDO_R})`}>
          <line
            x1={SPEEDO_R} y1={SPEEDO_R + 10}
            x2={SPEEDO_R} y2={14}
            stroke="#22d3ee"
            strokeWidth={2}
            strokeLinecap="round"
          />
          {/* Needle cap */}
          <circle cx={SPEEDO_R} cy={SPEEDO_R} r={4} fill="#22d3ee" />
        </g>

        {/* Digital readout */}
        <rect
          x={SPEEDO_R - 22}
          y={SPEEDO_R + 20}
          width={44}
          height={18}
          rx={3}
          fill="rgba(0,0,0,0.7)"
          stroke="rgba(34,211,238,0.3)"
          strokeWidth={0.8}
        />
        <text
          x={SPEEDO_R}
          y={SPEEDO_R + 33}
          fill="#22d3ee"
          fontSize={11}
          fontWeight={700}
          fontFamily="monospace"
          textAnchor="middle"
        >
          {airspeed}
        </text>

        {/* Unit label */}
        <text
          x={SPEEDO_R}
          y={SPEEDO_R + 47}
          fill="rgba(34,211,238,0.4)"
          fontSize={8}
          fontFamily="monospace"
          textAnchor="middle"
        >
          KTS
        </text>
      </svg>
      <div className="horizon-label">IAS</div>
    </div>
  );
};

/* ─── Altimeter Gauge (vertical tape) ──────────────────────────────────── */
const ALT_WIDTH = 48;
const ALT_HEIGHT = 140;
const ALT_PX_PER_FT = 0.12; // pixels per foot
const ALT_MAJOR = 500;  // major tick every 500 ft
const ALT_MINOR = 100;  // minor tick every 100 ft

const AltitudeGauge = ({ altitude }: { altitude: number }) => {
  // How many feet of range are visible in the tape
  const visibleRange = ALT_HEIGHT / ALT_PX_PER_FT;
  const topAlt = altitude + visibleRange / 2;
  const bottomAlt = altitude - visibleRange / 2;

  // Generate tick marks within the visible range
  const firstMinor = Math.ceil(bottomAlt / ALT_MINOR) * ALT_MINOR;
  const ticks: { alt: number; major: boolean }[] = [];
  for (let a = firstMinor; a <= topAlt; a += ALT_MINOR) {
    ticks.push({ alt: a, major: a % ALT_MAJOR === 0 });
  }

  return (
    <div className="altitude-gauge">
      <svg width={ALT_WIDTH} height={ALT_HEIGHT} viewBox={`0 0 ${ALT_WIDTH} ${ALT_HEIGHT}`}>
        {/* Background */}
        <rect x={0} y={0} width={ALT_WIDTH} height={ALT_HEIGHT} rx={4} fill="rgba(0,0,0,0.45)" />

        {/* Tape with tick marks */}
        {ticks.map(({ alt, major }) => {
          const y = ALT_HEIGHT / 2 - (alt - altitude) * ALT_PX_PER_FT;
          const tickW = major ? 14 : 8;
          return (
            <g key={alt}>
              <line
                x1={0}
                y1={y}
                x2={tickW}
                y2={y}
                stroke={major ? "rgba(255,255,255,0.6)" : "rgba(255,255,255,0.25)"}
                strokeWidth={major ? 1.5 : 1}
              />
              {major && (
                <text
                  x={ALT_WIDTH / 2 + 2}
                  y={y + 3.5}
                  fill="rgba(255,255,255,0.6)"
                  fontSize={10}
                  fontFamily="monospace"
                  textAnchor="middle"
                >
                  {alt >= 1000 ? `${(alt / 1000).toFixed(1)}k` : alt}
                </text>
              )}
            </g>
          );
        })}

        {/* Current altitude pointer */}
        <rect x={0} y={ALT_HEIGHT / 2 - 10} width={ALT_WIDTH} height={20} rx={3} fill="rgba(0,0,0,0.7)" stroke="#22d3ee" strokeWidth={1.2} />
        <text
          x={ALT_WIDTH / 2}
          y={ALT_HEIGHT / 2 + 4.5}
          fill="#22d3ee"
          fontSize={12}
          fontWeight={700}
          fontFamily="monospace"
          textAnchor="middle"
        >
          {altitude}
        </text>
      </svg>
      <div className="horizon-label">ALT</div>
    </div>
  );
};

const HUD = ({ flightState, collected }: HUDProps) => {
  const {
    airspeed, altitude, heading, throttle, verticalSpeed,
    aoa, gForce, stalling, pitch, roll,
  } = flightState;

  const vsiSign = verticalSpeed >= 0 ? "+" : "";

  return (
    <div className="hud">
      {/* Collected counter */}
      <div className="hud-collected">
        <span className="hud-collected-count">{collected}</span>
        <span className="hud-collected-label">COLLECTED</span>
      </div>

      {/* Right panel — heading, throttle, flight data */}
      <div className="hud-panel hud-right">
        <div className="hud-item">
          <span className="hud-label">HDG</span>
          <span className="hud-value">
            {heading.toString().padStart(3, "0")}° {compassDir(heading)}
          </span>
        </div>
        <div className="hud-item">
          <span className="hud-label">THR</span>
          <div className="throttle-bar">
            <div className="throttle-fill" style={{ width: `${throttle}%` }} />
          </div>
          <span className="hud-value">{throttle}%</span>
        </div>
        <div className="hud-item">
          <span className="hud-label">AoA</span>
          <span className={`hud-value ${stalling ? "warn" : ""}`}>
            {aoa}°
          </span>
        </div>
        <div className="hud-item">
          <span className="hud-label">G</span>
          <span
            className={`hud-value ${
              gForce > 3 || gForce < -0.5 ? "warn" : ""
            }`}
          >
            {gForce.toFixed(1)}
          </span>
        </div>
      </div>

      {/* Bottom center gauges */}
      <div className="hud-gauges">
        <SpeedometerGauge airspeed={airspeed} />
        <HorizonGauge pitch={pitch} roll={roll} />
        <AltitudeGauge altitude={altitude} />
      </div>

      {/* Stall warning */}
      {stalling && (
        <div className="stall-warning">
          STALL
        </div>
      )}

      {/* Crosshair */}
      <div className="hud-crosshair">+</div>

      {/* Controls hint */}
      <div className="hud-controls">
        <span>W/S Pitch</span>
        <span>A/D Roll</span>
        <span>Q/E Yaw</span>
        <span>Shift/Ctrl Throttle</span>
      </div>
    </div>
  );
};

export default HUD;
