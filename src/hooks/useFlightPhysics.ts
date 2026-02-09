import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { useKeyboard } from "./useKeyboard";

// ─── Telemetry reported to HUD ───────────────────────────────────────────────
export interface FlightState {
  airspeed: number;       // knots
  altitude: number;       // feet
  heading: number;        // degrees 0-360
  throttle: number;       // 0-100 %
  verticalSpeed: number;  // ft/min
  aoa: number;            // degrees
  gForce: number;         // G
  stalling: boolean;
  pitch: number;          // degrees, positive = nose up
  roll: number;           // degrees, positive = right wing down
}

// ─── Aircraft configuration (motor-glider / sailplane with auxiliary engine) ──
const MASS = 450;                                    // kg  (light motor-glider)
const WING_AREA = 18;                                // m²  (long, efficient wing)
const WINGSPAN = 18;                                 // m   (long glider wingspan)
const ASPECT_RATIO = (WINGSPAN * WINGSPAN) / WING_AREA; // = 18 (very high for glider)
const OSWALD_EFFICIENCY = 0.88;                      // clean glider wing, high efficiency
const CD_PARASITIC = 0.012;                          // very clean, streamlined airframe
const CL_SLOPE = 6.0;                               // dCL/dα per radian (efficient wing)
const CL_MAX = 1.5;                                  // higher CL max — long wing
const ALPHA_STALL = CL_MAX / CL_SLOPE;              // ≈ 0.25 rad ≈ 14.3°
const MAX_THRUST = 5000;                             // N   (jet engine — strong for climb)
const IDLE_THRUST_FRACTION = 0.15;                   // 15% idle = ~750N, sustains 5° climb at 90 kts
const G = 9.81;                                      // m/s²
const RHO_SEA_LEVEL = 1.225;                         // kg/m³
const SCALE_HEIGHT = 8500;                           // m

// ─── Control surface authority ───────────────────────────────────────────────
//     Gliders have gentle, precise controls — not snappy like a fighter
const PITCH_AUTHORITY = 1.2;    // rad/s at reference speed
const ROLL_AUTHORITY = 1.8;     // rad/s at reference speed
const YAW_AUTHORITY = 0.4;      // rad/s at reference speed
const REFERENCE_SPEED = 46;     // m/s — ≈90 kts, cruise speed
const EFFECTIVENESS_CAP = 1.8;  // controls effective across wider speed range

// ─── Aerodynamic damping (stability) ────────────────────────────────────────
//     Gliders are inherently stable — long wings provide strong damping
const PITCH_DAMPING = 4.0;     // strong pitch damping — stable platform
const ROLL_DAMPING = 2.5;      // long wings resist roll changes
const YAW_DAMPING = 5.0;       // strong yaw damping — long fuselage
const PITCH_STABILITY = 6.0;   // strong restoring moment — very stable
const PITCH_STABILITY_PROGRESSIVE = 12.0; // strong nose-down near stall
const YAW_STABILITY = 5.0;     // strong weathervane effect

// ─── Adverse yaw & torque effects ───────────────────────────────────────────
const ADVERSE_YAW = 0.10;      // less adverse yaw — long wings, coordinated
const ENGINE_TORQUE = 0.008;   // very small motor, minimal torque effect

// ─── Unit conversions ────────────────────────────────────────────────────────
const MS_TO_KNOTS = 1.94384;
const M_TO_FEET = 3.28084;

// ─── Trim / initial conditions ───────────────────────────────────────────────
const INITIAL_ALT = 2800;  // m — above the cloud layer
const INITIAL_SPEED = 46;  // m/s ≈ 90 kts — cruise speed

function computeTrim(alt: number, speed: number) {
  const rho = RHO_SEA_LEVEL * Math.exp(-Math.max(alt, 0) / SCALE_HEIGHT);
  const q = 0.5 * rho * speed * speed;
  const cl = (MASS * G) / (q * WING_AREA);
  const alpha = Math.min(cl / CL_SLOPE, ALPHA_STALL * 0.7);
  const cdInduced = (cl * cl) / (Math.PI * ASPECT_RATIO * OSWALD_EFFICIENCY);
  const cd = CD_PARASITIC + cdInduced;
  const drag = q * WING_AREA * cd;
  return { throttle: Math.min(drag / MAX_THRUST, 1), pitch: alpha };
}

const TRIM = computeTrim(INITIAL_ALT, INITIAL_SPEED);
const INITIAL_THROTTLE = IDLE_THRUST_FRACTION;

// Throttle behavior: idles at 10%, Shift boosts to 100%, snaps back on release
const IDLE_THROTTLE = IDLE_THRUST_FRACTION;
const BOOST_RAMP_UP = 0.8;      // slower spool up when Shift held
const BOOST_SNAP_BACK = 1.5;    // slower spool down on release

/** Nose-up pitch angle (radians) for trimmed level flight. */
export const INITIAL_PITCH = TRIM.pitch;

// Reusable vectors (avoid GC pressure)
const _forward = new THREE.Vector3();
const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _velDir = new THREE.Vector3();
const _liftDir = new THREE.Vector3();
const _force = new THREE.Vector3();
const _accel = new THREE.Vector3();

export const useFlightPhysics = (
  groupRef: React.RefObject<THREE.Group | null>,
  onStateUpdate: (state: FlightState) => void,
  paused = false,
) => {
  const velocity = useRef(new THREE.Vector3(0, 0, -INITIAL_SPEED));
  const angularVelocity = useRef(new THREE.Vector3());
  const throttle = useRef(INITIAL_THROTTLE);
  const { isPressed } = useKeyboard();

  useFrame((_, delta) => {
    if (!groupRef.current) return;
    if (paused) return;

    const dt = Math.min(delta, 0.05);
    const airplane = groupRef.current;

    // ── Throttle (keyboard) ──────────────────────────────────────────────
    // Shift = boost engine to 100%, release snaps back to 10% idle
    const shiftHeld = isPressed("ShiftLeft") || isPressed("ShiftRight");

    if (shiftHeld) {
      throttle.current = Math.min(1, throttle.current + BOOST_RAMP_UP * dt);
    } else if (throttle.current > IDLE_THROTTLE) {
      throttle.current = Math.max(IDLE_THROTTLE, throttle.current - BOOST_SNAP_BACK * dt);
    }

    // ── Control inputs (keyboard) ────────────────────────────────────────
    const pitchInput = (isPressed("KeyS") ? 1 : 0) - (isPressed("KeyW") ? 1 : 0);
    const rollInput  = (isPressed("KeyA") ? 1 : 0) - (isPressed("KeyD") ? 1 : 0);
    const yawInput   = (isPressed("KeyQ") ? 1 : 0) - (isPressed("KeyE") ? 1 : 0);

    // ── Aircraft local axes in world space ─────────────────────────────────
    _forward.set(0, 0, -1).applyQuaternion(airplane.quaternion);
    _up.set(0, 1, 0).applyQuaternion(airplane.quaternion);
    _right.set(1, 0, 0).applyQuaternion(airplane.quaternion);

    // ── Airspeed & direction ───────────────────────────────────────────────
    const speed = velocity.current.length();
    const hasAirspeed = speed > 0.5;

    if (hasAirspeed) {
      _velDir.copy(velocity.current).divideScalar(speed);
    } else {
      _velDir.copy(_forward);
    }

    // ── Angle of attack & sideslip ─────────────────────────────────────────
    const fwdDotVel = _forward.dot(_velDir);
    const upDotVel  = _up.dot(_velDir);
    const alpha = hasAirspeed ? Math.atan2(-upDotVel, fwdDotVel) : 0;

    const rightDotVel = _right.dot(_velDir);
    const beta = hasAirspeed ? Math.atan2(rightDotVel, fwdDotVel) : 0;

    // ── Atmosphere ─────────────────────────────────────────────────────────
    const altitude = airplane.position.y;
    const rho = RHO_SEA_LEVEL * Math.exp(-Math.max(altitude, 0) / SCALE_HEIGHT);
    const q = 0.5 * rho * speed * speed;

    // ── Trim AoA ──────────────────────────────────────────────────────────
    const clRequired = (MASS * G) / Math.max(q * WING_AREA, 1);
    const alphaTrim = Math.min(clRequired / CL_SLOPE, ALPHA_STALL * 0.7);

    // ── Lift coefficient (with stall) ──────────────────────────────────────
    const absAlpha = Math.abs(alpha);
    let CL: number;
    let stalling = false;

    if (absAlpha < ALPHA_STALL) {
      CL = CL_SLOPE * alpha;
    } else {
      stalling = true;
      const overStall = absAlpha - ALPHA_STALL;
      CL = Math.sign(alpha) * CL_MAX * Math.exp(-2.5 * overStall);
    }

    // ── Drag coefficient ───────────────────────────────────────────────────
    const CD_induced = (CL * CL) / (Math.PI * ASPECT_RATIO * OSWALD_EFFICIENCY);
    const CD = CD_PARASITIC + CD_induced;

    // ── Forces ─────────────────────────────────────────────────────────────
    _force.set(0, 0, 0);

    //  1) Thrust — along aircraft forward axis
    const thrustMag = throttle.current * MAX_THRUST;
    _force.addScaledVector(_forward, thrustMag);

    //  2) Lift
    if (hasAirspeed) {
      _liftDir
        .copy(_up)
        .addScaledVector(_velDir, -_up.dot(_velDir))
        .normalize();
      const liftMag = q * WING_AREA * CL;
      _force.addScaledVector(_liftDir, liftMag);
    }

    //  3) Drag
    if (hasAirspeed) {
      const dragMag = q * WING_AREA * CD;
      _force.addScaledVector(_velDir, -dragMag);
    }

    //  4) Weight
    _force.y -= MASS * G;

    // ── Integrate linear motion ──────────────────────────────────────────
    _accel.copy(_force).divideScalar(MASS);
    velocity.current.addScaledVector(_accel, dt);
    airplane.position.addScaledVector(velocity.current, dt);

    // ── G-force ────────────────────────────────────────────────────────────
    const gForce = (_up.x * _accel.x + _up.y * (_accel.y + G) + _up.z * _accel.z) / G;

    // ── Control surface effectiveness ──────────────────────────────────────
    const qRef = 0.5 * RHO_SEA_LEVEL * REFERENCE_SPEED * REFERENCE_SPEED;
    const effectiveness = Math.min(q / qRef, EFFECTIVENESS_CAP);

    // ── Angular velocity update ──────────────────────────────────────────
    const av = angularVelocity.current;

    // Control input torques
    av.x += pitchInput * PITCH_AUTHORITY * effectiveness * dt;
    av.z += rollInput  * ROLL_AUTHORITY  * effectiveness * dt;
    av.y += yawInput   * YAW_AUTHORITY   * effectiveness * dt;

    // Pitch stability — restores toward trim AoA
    av.x -= (alpha - alphaTrim) * PITCH_STABILITY * effectiveness * dt;

    // Progressive pitch stability near stall
    const alphaExcess = Math.abs(alpha) - Math.abs(alphaTrim);
    if (alphaExcess > 0) {
      const alphaRange = ALPHA_STALL - Math.abs(alphaTrim);
      const alphaRatio = Math.min(alphaExcess / alphaRange, 1);
      const progressive = alphaRatio * alphaRatio * alphaRatio;
      av.x -= Math.sign(alpha) * progressive * PITCH_STABILITY_PROGRESSIVE * effectiveness * dt;
    }

    // Weathervane yaw stability
    av.y -= beta * YAW_STABILITY * effectiveness * dt;

    // Adverse yaw (only when actively rolling)
    if (rollInput !== 0) {
      av.y += av.z * ADVERSE_YAW * effectiveness * dt;
    }

    // Engine torque — jets have negligible torque, skip for stability
    // (no propeller torque in a jet/glider)

    // Angular damping
    av.x *= Math.exp(-PITCH_DAMPING * dt);
    av.y *= Math.exp(-YAW_DAMPING * dt);
    av.z *= Math.exp(-ROLL_DAMPING * dt);

    // Dead-zone: kill micro-oscillations when no input is given
    const noInput = pitchInput === 0 && rollInput === 0 && yawInput === 0;
    if (noInput) {
      const deadZone = 0.0005;
      if (Math.abs(av.x) < deadZone) av.x = 0;
      if (Math.abs(av.y) < deadZone) av.y = 0;
      if (Math.abs(av.z) < deadZone) av.z = 0;
    }

    // Apply angular velocity as rotation
    airplane.rotateX(av.x * dt);
    airplane.rotateY(av.y * dt);
    airplane.rotateZ(av.z * dt);

    // ── Ground collision ─────────────────────────────────────────────────
    if (airplane.position.y < 2) {
      airplane.position.y = 2;
      if (velocity.current.y < 0) velocity.current.y = 0;
      av.x *= 0.9;
      av.y *= 0.9;
      av.z *= 0.9;
    }

    // ── Report telemetry ─────────────────────────────────────────────────
    const heading =
      (Math.atan2(-_forward.x, -_forward.z) * (180 / Math.PI) + 360) % 360;

    const pitchDeg = Math.asin(Math.max(-1, Math.min(1, _forward.y))) * (180 / Math.PI);

    const cosP = Math.cos(Math.asin(Math.max(-1, Math.min(1, _forward.y))));
    let rollDeg = 0;
    if (cosP > 0.001) {
      const worldUpPerpX = -_forward.y * _forward.x;
      const worldUpPerpY = 1 - _forward.y * _forward.y;
      const worldUpPerpZ = -_forward.y * _forward.z;
      rollDeg = Math.atan2(
        _right.x * worldUpPerpX + _right.y * worldUpPerpY + _right.z * worldUpPerpZ,
        _up.x * worldUpPerpX + _up.y * worldUpPerpY + _up.z * worldUpPerpZ,
      ) * (180 / Math.PI);
    }

    onStateUpdate({
      airspeed: Math.round(speed * MS_TO_KNOTS),
      altitude: Math.round(airplane.position.y * M_TO_FEET),
      heading: Math.round(heading),
      throttle: Math.round(throttle.current * 100),
      verticalSpeed: Math.round(velocity.current.y * M_TO_FEET * 60),
      aoa: Math.round(alpha * (180 / Math.PI) * 10) / 10,
      gForce: Math.round(gForce * 10) / 10,
      stalling,
      pitch: Math.round(pitchDeg * 10) / 10,
      roll: Math.round(rollDeg * 10) / 10,
    });
  });
};
