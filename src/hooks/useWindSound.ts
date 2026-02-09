import { useEffect, useRef, useCallback } from "react";
import type { FlightState } from "./useFlightPhysics";

/**
 * Wind / airflow sound that scales with airspeed and reacts to maneuvers.
 *
 * Maneuver reactivity:
 *   - Diving: LP filter opens wider (brighter wind) — subtle
 *   - Climbing: LP closes slightly (muted) — subtle
 *   - High G: rush gain boost + buffet intensifies
 *   - High AoA: buffet and whistle increase (turbulent airflow)
 *   - Speed changes: mild transient "whoosh" via LP sweep
 *   - High G whistle: thin whine from air over surfaces
 */

export interface WindSoundParams {
  masterVol: number;
  // Main rush
  rushHPFreq: number;
  rushHPQ: number;
  rushLPIdle: number;
  rushLPFull: number;
  rushLPQ: number;
  rushGain: number;
  // Whistle / airy edge
  whistleFreq: number;
  whistleQ: number;
  whistleGain: number;
  // Buffet
  buffetFreq: number;
  buffetQ: number;
  buffetGain: number;
}

export const DEFAULT_WIND_PARAMS: WindSoundParams = {
  masterVol: 0.6,
  rushHPFreq: 580,
  rushHPQ: 0.1,
  rushLPIdle: 200,
  rushLPFull: 2500,
  rushLPQ: 0.3,
  rushGain: 0.16,
  whistleFreq: 1000,
  whistleQ: 0.3,
  whistleGain: 0,
  buffetFreq: 50,
  buffetQ: 0.9,
  buffetGain: 0.04,
};

const MAX_AIRSPEED = 250;

export const useWindSound = (
  flightState: FlightState,
  params: WindSoundParams,
) => {
  const ctxRef = useRef<AudioContext | null>(null);
  const startedRef = useRef(false);
  const stateRef = useRef(flightState);
  const paramsRef = useRef(params);
  const rafRef = useRef<number>(0);

  // Keep refs fresh
  stateRef.current = flightState;
  paramsRef.current = params;

  const nodesRef = useRef<{
    masterGain: GainNode;
    rushHP: BiquadFilterNode;
    rushLP: BiquadFilterNode;
    rushGain: GainNode;
    whistleFilter: BiquadFilterNode;
    whistleGain: GainNode;
    buffetFilter: BiquadFilterNode;
    buffetGain: GainNode;
    gWhistleFilter: BiquadFilterNode;
    gWhistleGain: GainNode;
    // Jet engine layers
    jetWhooshHP: BiquadFilterNode;
    jetWhooshLP: BiquadFilterNode;
    jetWhooshGain: GainNode;
    jetCoreOsc: OscillatorNode;
    jetCoreGain: GainNode;
    jetCore2Osc: OscillatorNode;
    jetCore2Gain: GainNode;
    jetRumbleOsc: OscillatorNode;
    jetRumbleGain: GainNode;
  } | null>(null);

  const buildGraph = useCallback(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    const ctx = new AudioContext();
    ctxRef.current = ctx;

    // ── Pink noise buffer (4 seconds, looped, stereo) ──
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        const pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
        b6 = white * 0.115926;
        d[i] = pink * 0.11;
      }
    }

    const makeNoise = (offset: number) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.loopStart = offset;
      src.loopEnd = 4.0;
      src.start(0, offset);
      return src;
    };

    // ── Master ──
    const masterGain = ctx.createGain();
    masterGain.gain.value = 0;
    masterGain.connect(ctx.destination);

    // 1. RUSH — main wind sound
    const rushNoise = makeNoise(0);
    const rushHP = ctx.createBiquadFilter();
    rushHP.type = "highpass";
    rushHP.frequency.value = 580;
    rushHP.Q.value = 0.1;

    const rushLP = ctx.createBiquadFilter();
    rushLP.type = "lowpass";
    rushLP.frequency.value = 200;
    rushLP.Q.value = 0.3;

    const rushGain = ctx.createGain();
    rushGain.gain.value = 0;
    rushNoise.connect(rushHP).connect(rushLP).connect(rushGain).connect(masterGain);

    // 2. WHISTLE — airy high-frequency edge
    const whistleNoise = makeNoise(1.2);
    const whistleFilter = ctx.createBiquadFilter();
    whistleFilter.type = "bandpass";
    whistleFilter.frequency.value = 1000;
    whistleFilter.Q.value = 0.3;

    const whistleGain = ctx.createGain();
    whistleGain.gain.value = 0;
    whistleNoise.connect(whistleFilter).connect(whistleGain).connect(masterGain);

    // 3. BUFFET — low turbulence
    const buffetNoise = makeNoise(2.5);
    const buffetFilter = ctx.createBiquadFilter();
    buffetFilter.type = "bandpass";
    buffetFilter.frequency.value = 50;
    buffetFilter.Q.value = 0.9;

    const buffetGain = ctx.createGain();
    buffetGain.gain.value = 0;
    buffetNoise.connect(buffetFilter).connect(buffetGain).connect(masterGain);

    // 4. G-WHISTLE — high-pitched whine from air over surfaces at extreme angles
    const gWhistleNoise = makeNoise(3.2);
    const gWhistleFilter = ctx.createBiquadFilter();
    gWhistleFilter.type = "bandpass";
    gWhistleFilter.frequency.value = 4500;
    gWhistleFilter.Q.value = 8;

    const gWhistleGain = ctx.createGain();
    gWhistleGain.gain.value = 0;
    gWhistleNoise.connect(gWhistleFilter).connect(gWhistleGain).connect(masterGain);

    // ── Separate white noise buffer for jet engine (distinct from pink wind) ──
    const jetLen = ctx.sampleRate * 3;
    const jetBuf = ctx.createBuffer(2, jetLen, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = jetBuf.getChannelData(ch);
      for (let i = 0; i < jetLen; i++) {
        d[i] = (Math.random() * 2 - 1) * 0.35;
      }
    }

    const makeJetNoise = (offset: number) => {
      const src = ctx.createBufferSource();
      src.buffer = jetBuf;
      src.loop = true;
      src.loopStart = offset;
      src.loopEnd = 3.0;
      src.start(0, offset);
      return src;
    };

    // 5. JET WHOOSH — broad harsh exhaust rush (white noise = brighter, harsher)
    const jetWhooshNoise = makeJetNoise(0);
    const jetWhooshHP = ctx.createBiquadFilter();
    jetWhooshHP.type = "highpass";
    jetWhooshHP.frequency.value = 600;
    jetWhooshHP.Q.value = 0.3;

    const jetWhooshLP = ctx.createBiquadFilter();
    jetWhooshLP.type = "lowpass";
    jetWhooshLP.frequency.value = 2000;
    jetWhooshLP.Q.value = 0.5;

    const jetWhooshGain = ctx.createGain();
    jetWhooshGain.gain.value = 0;
    jetWhooshNoise.connect(jetWhooshHP).connect(jetWhooshLP).connect(jetWhooshGain).connect(masterGain);

    // 6. JET CORE TONE — sine oscillator for the turbine whine (spools with throttle)
    const jetCoreOsc = ctx.createOscillator();
    jetCoreOsc.type = "sine";
    jetCoreOsc.frequency.value = 400;
    const jetCoreGain = ctx.createGain();
    jetCoreGain.gain.value = 0;
    jetCoreOsc.connect(jetCoreGain).connect(masterGain);
    jetCoreOsc.start();

    // 7. JET CORE 2 — slightly detuned triangle for richness / beating
    const jetCore2Osc = ctx.createOscillator();
    jetCore2Osc.type = "triangle";
    jetCore2Osc.frequency.value = 403; // slight detune for shimmer
    const jetCore2Gain = ctx.createGain();
    jetCore2Gain.gain.value = 0;
    jetCore2Osc.connect(jetCore2Gain).connect(masterGain);
    jetCore2Osc.start();

    // 8. JET RUMBLE — low sawtooth for punchy low-end exhaust rumble
    const jetRumbleOsc = ctx.createOscillator();
    jetRumbleOsc.type = "sawtooth";
    jetRumbleOsc.frequency.value = 60;
    const jetRumbleLp = ctx.createBiquadFilter();
    jetRumbleLp.type = "lowpass";
    jetRumbleLp.frequency.value = 200;
    jetRumbleLp.Q.value = 1;
    const jetRumbleGain = ctx.createGain();
    jetRumbleGain.gain.value = 0;
    jetRumbleOsc.connect(jetRumbleLp).connect(jetRumbleGain).connect(masterGain);
    jetRumbleOsc.start();

    nodesRef.current = {
      masterGain, rushHP, rushLP, rushGain,
      whistleFilter, whistleGain, buffetFilter, buffetGain,
      gWhistleFilter, gWhistleGain,
      jetWhooshHP, jetWhooshLP, jetWhooshGain,
      jetCoreOsc, jetCoreGain,
      jetCore2Osc, jetCore2Gain,
      jetRumbleOsc, jetRumbleGain,
    };

    // ── Continuous update loop ──
    let driftValue = 57.5;
    let driftTarget = 55 + Math.random() * 5;
    let driftSpeed = 0.3 + Math.random() * 0.4;

    let prevAirspeed = stateRef.current.airspeed;
    let smoothedAccel = 0;

    // Sustained high-G tracker (>5G for >2s triggers whistle override)
    let highGTimer = 0;          // seconds accumulated above 5G
    let sustainedGBlend = 0;     // 0-1 eased blend factor

    // Metal squeak system — sporadic creaks under G-load
    let squeakCooldown = 0;      // seconds until next squeak is allowed

    const triggerSqueak = () => {
      if (!ctxRef.current) return;
      const c = ctxRef.current;
      const now = c.currentTime;

      // Noise grain — 2-6ms, just a tiny click/tick
      const duration = 0.002 + Math.random() * 0.004;
      const vol = 0.03 + Math.random() * 0.04;

      // Use a short burst of white noise via a buffer
      const len = Math.ceil(c.sampleRate * duration);
      const buf = c.createBuffer(1, len, c.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        d[i] = (Math.random() * 2 - 1);
      }

      const src = c.createBufferSource();
      src.buffer = buf;

      // Highpass to keep it sharp and thin
      const hp = c.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 6000 + Math.random() * 6000;
      hp.Q.value = 0.5;

      const gain = c.createGain();
      gain.gain.setValueAtTime(vol, now);

      src.connect(hp).connect(gain).connect(c.destination);
      src.start(now);
    };

    const update = () => {
      const n = nodesRef.current;
      if (!n || !ctxRef.current) return;

      const now = ctxRef.current.currentTime;
      const ramp = 0.06;
      const p = paramsRef.current;
      const fs = stateRef.current;
      const spd = fs.airspeed;
      const t = Math.min(spd / MAX_AIRSPEED, 1);

      // ── Rate of speed change (subtle whoosh) ──
      const accel = spd - prevAirspeed;
      prevAirspeed = spd;
      smoothedAccel = smoothedAccel * 0.95 + accel * 0.05;
      const accelFactor = Math.min(Math.abs(smoothedAccel) / 5, 1);

      // ── G-force factor ──
      const gExcess = Math.max(Math.abs(fs.gForce) - 1, 0);
      const gFactor = Math.min(gExcess / 3, 1);

      // ── AoA factor ──
      const aoaDeg = Math.abs(fs.aoa);
      const aoaFactor = Math.min(aoaDeg / 12, 1);

      // ── Vertical speed factor (reduced influence) ──
      const vsFactor = Math.max(Math.min(-fs.verticalSpeed / 3000, 1), -0.5);

      // ── Slow random drift of rush HP freq between 55 and 60 Hz ──
      const step = driftSpeed * 0.016;
      const diff = driftTarget - driftValue;
      if (Math.abs(diff) < step) {
        driftValue = driftTarget;
        driftTarget = 55 + Math.random() * 5;
        driftSpeed = 0.3 + Math.random() * 0.4;
      } else {
        driftValue += Math.sign(diff) * step;
      }

      // ── RUSH ──
      const hpFreq = p.rushHPFreq + (driftValue - 57.5) - gFactor * 80;
      n.rushHP.frequency.linearRampToValueAtTime(Math.max(hpFreq, 20), now + ramp);
      n.rushHP.Q.linearRampToValueAtTime(p.rushHPQ + gFactor * 0.3, now + ramp);

      // LP: opens with speed + mild dive/accel/G influence (reduced from before)
      const baseLpFreq = p.rushLPIdle + t * (p.rushLPFull - p.rushLPIdle);
      const diveBoost = vsFactor * 250;       // was 800 — much subtler now
      const accelBoost = accelFactor * 200;   // was 600 — much subtler now
      const gLpBoost = gFactor * 400;
      const lpFreq = Math.max(baseLpFreq + diveBoost + accelBoost + gLpBoost, 50);
      n.rushLP.frequency.linearRampToValueAtTime(lpFreq, now + ramp);
      n.rushLP.Q.linearRampToValueAtTime(p.rushLPQ + accelFactor * 0.2, now + ramp);

      // Rush gain: wind velocity + boost during G and dive
      const rushGainVal = p.rushGain * t * (1 + gFactor * 0.45 + Math.max(vsFactor, 0) * 0.22);
      n.rushGain.gain.linearRampToValueAtTime(rushGainVal, now + ramp);

      // ── Sustained high-G whistle override (>5G for >2s) ──
      const frameDt = 1 / 60;
      if (Math.abs(fs.gForce) > 5) {
        highGTimer += frameDt;
      } else {
        highGTimer = Math.max(0, highGTimer - frameDt * 2);
      }
      // Ease blend in after 2s threshold
      const targetBlend = highGTimer > 2 ? Math.min((highGTimer - 2) / 1.5, 1) : 0;
      sustainedGBlend += (targetBlend - sustainedGBlend) * 0.03;

      // ── WHISTLE ──
      const whistleBase = p.whistleFreq + t * 1000;
      const whistleAoaShift = aoaFactor * 500;
      const normalWhistleFreq = whistleBase + whistleAoaShift;
      const normalWhistleGain = p.whistleGain * t * t + aoaFactor * 0.06 * t;
      const normalWhistleQ = p.whistleQ + aoaFactor * 1.5;
      // Sustained high-G: aggressive piercing whistle — high gain, moderate Q
      const finalWhistleFreq = normalWhistleFreq + (540 - normalWhistleFreq) * sustainedGBlend;
      const finalWhistleGain = normalWhistleGain + (0.6 - normalWhistleGain) * sustainedGBlend;
      const finalWhistleQ = normalWhistleQ + sustainedGBlend * 5; // moderate Q — audible but sharp
      n.whistleFilter.frequency.linearRampToValueAtTime(finalWhistleFreq, now + ramp);
      n.whistleFilter.Q.linearRampToValueAtTime(finalWhistleQ, now + ramp);
      n.whistleGain.gain.linearRampToValueAtTime(finalWhistleGain, now + ramp);

      // ── BUFFET ──
      const bt = Math.max((spd - 60) / 200, 0);
      const buffetAoaBoost = aoaFactor * 0.18;
      const buffetGBoost = gFactor * 0.12;
      n.buffetFilter.frequency.linearRampToValueAtTime(
        p.buffetFreq + gFactor * 40 + aoaFactor * 30, now + ramp
      );
      n.buffetFilter.Q.linearRampToValueAtTime(p.buffetQ + aoaFactor * 0.5, now + ramp);
      n.buffetGain.gain.linearRampToValueAtTime(
        (p.buffetGain + buffetAoaBoost + buffetGBoost) * bt, now + ramp
      );

      // ── G-WHISTLE — high-pitched whine during high-G maneuvers ──
      const gWhistleOn = Math.max(Math.abs(fs.gForce) - 1.5, 0);
      const gWhistleFactor = Math.min(gWhistleOn / 2.5, 1);
      const gWhistleFreq = 4000 + gWhistleFactor * 1500 + t * 500;
      n.gWhistleFilter.frequency.linearRampToValueAtTime(gWhistleFreq, now + ramp);
      n.gWhistleFilter.Q.linearRampToValueAtTime(6 + gWhistleFactor * 6, now + ramp);
      n.gWhistleGain.gain.linearRampToValueAtTime(gWhistleFactor * 0.053 * t, now + ramp);

      // ── JET ENGINE — aggressive whoosh + whine tied to throttle ──
      const thr = fs.throttle / 100; // 0-1
      const thrAboveIdle = Math.max(thr - 0.1, 0) / 0.9; // 0 at 10% idle, 1 at 100%
      const thrSq = thrAboveIdle * thrAboveIdle; // squared for aggressive curve

      // Whoosh: high-passed rush — HP sweeps up with throttle for aggressive hiss
      const jetWhooshHpFreq = 600 + thrAboveIdle * 1500; // 600-2100 Hz — pushes into high range
      n.jetWhooshHP.frequency.linearRampToValueAtTime(jetWhooshHpFreq, now + ramp);
      n.jetWhooshHP.Q.linearRampToValueAtTime(0.5 + thrAboveIdle * 0.8, now + ramp);
      const jetWhooshLpFreq = 2000 + thrAboveIdle * 6000; // 2000-8000 Hz — wide open at full
      n.jetWhooshLP.frequency.linearRampToValueAtTime(jetWhooshLpFreq, now + ramp);
      n.jetWhooshLP.Q.linearRampToValueAtTime(0.3 + thrAboveIdle * 0.3, now + ramp);
      n.jetWhooshGain.gain.linearRampToValueAtTime(thrAboveIdle * 0.08, now + 0.1);

      // Core tone: sine oscillator spools from 400 Hz to 1200 Hz with throttle
      const coreFreq = 400 + thrAboveIdle * 800;
      n.jetCoreOsc.frequency.linearRampToValueAtTime(coreFreq, now + 0.15);
      n.jetCoreGain.gain.linearRampToValueAtTime(thrAboveIdle * 0.02, now + 0.1);

      // Core 2: detuned triangle, slightly higher — beating gives turbine shimmer
      n.jetCore2Osc.frequency.linearRampToValueAtTime(coreFreq * 1.007, now + 0.15);
      n.jetCore2Gain.gain.linearRampToValueAtTime(thrAboveIdle * 0.012, now + 0.1);

      // Rumble: low sawtooth punch — frequency rises slightly with throttle
      const rumbleFreq = 55 + thrAboveIdle * 45; // 55-100 Hz
      n.jetRumbleOsc.frequency.linearRampToValueAtTime(rumbleFreq, now + 0.15);
      n.jetRumbleGain.gain.linearRampToValueAtTime(thrAboveIdle * 0.025, now + 0.1);

      // ── METAL SQUEAKS — sporadic creaks, more frequent under G-load ──
      const frameDt2 = 1 / 60;
      squeakCooldown -= frameDt2;
      if (squeakCooldown <= 0) {
        const absG = Math.abs(fs.gForce);
        // Probability per frame: none below 1.2G, ramps up with G
        const gStress = Math.max(absG - 1.2, 0);
        const squeakChance = gStress * 0.03; // ~3% per frame per G above 1.2
        if (Math.random() < squeakChance) {
          triggerSqueak();
          // Cooldown: shorter at high G (more frequent), longer at low G
          squeakCooldown = 0.3 + Math.random() * (2.0 / Math.max(gStress, 0.5));
        }
      }

      // ── Master ──
      n.masterGain.gain.linearRampToValueAtTime(p.masterVol, now + ramp);

      rafRef.current = requestAnimationFrame(update);
    };

    rafRef.current = requestAnimationFrame(update);
  }, []);

  useEffect(() => {
    window.addEventListener("click", buildGraph, { once: true });
    window.addEventListener("keydown", buildGraph, { once: true });
    return () => {
      window.removeEventListener("click", buildGraph);
      window.removeEventListener("keydown", buildGraph);
      cancelAnimationFrame(rafRef.current);
      ctxRef.current?.close();
    };
  }, [buildGraph]);
};
