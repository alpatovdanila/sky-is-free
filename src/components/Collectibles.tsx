import { useRef, useMemo, useCallback } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { CloudParams } from "./Environment";

// ─── Deterministic hash (same pattern as clouds) ────────────────────────────
const collectHash = (cx: number, cz: number, salt: number) => {
  let h = cx * 374761393 + cz * 668265263 + salt * 1274126177;
  h = ((h ^ (h >> 13)) * 1013904223) | 0;
  return ((h ^ (h >> 16)) >>> 0) / 4294967296; // 0–1
};

// ─── Grid parameters ────────────────────────────────────────────────────────
const CELL = 800;            // world units per cell
const VIEW_RADIUS = 14;      // cells visible in each direction
const GRID = VIEW_RADIUS * 2 + 1;
const MAX_CELLS = GRID * GRID;
const DENSITY = 0.005;       // ~0.5% of cells have a collectible
const SPHERE_RADIUS = 12;    // visual radius
const COLLECT_DIST = 50;     // collection distance
const GLOW_SIZE = 120;       // glow billboard radius

const _dummy = new THREE.Matrix4();
const _pos = new THREE.Vector3();

// ─── Procedural glow texture ────────────────────────────────────────────────
function makeGlowTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, "rgba(255,20,0,1)");
  grad.addColorStop(0.1, "rgba(255,10,0,0.9)");
  grad.addColorStop(0.3, "rgba(255,0,0,0.4)");
  grad.addColorStop(0.6, "rgba(200,0,0,0.1)");
  grad.addColorStop(1, "rgba(150,0,0,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

// ─── Collect sound: randomized warm chord with soft attack ──────────────────
let _audioCtx: AudioContext | null = null;
const getAudioCtx = () => {
  if (!_audioCtx) _audioCtx = new AudioContext();
  return _audioCtx;
};

// Pleasing root notes spanning two octaves (C3-C5)
const ROOT_NOTES = [
  130.8, 146.8, 164.8, 174.6, 196.0, 220.0, 246.9, // C3–B3
  261.6, 293.7, 329.6, 349.2, 392.0, 440.0, 493.9, // C4–B4
];
// Major triad intervals: root, major third, fifth, octave
const CHORD_INTERVALS = [1, 1.2599, 1.4983, 2];

const playCollectSound = () => {
  const ctx = getAudioCtx();
  const now = ctx.currentTime;

  const root = ROOT_NOTES[Math.floor(Math.random() * ROOT_NOTES.length)];
  const freqs = CHORD_INTERVALS.map((r) => root * r);
  const duration = 1.2;

  const master = ctx.createGain();
  master.gain.setValueAtTime(0, now);
  master.gain.linearRampToValueAtTime(0.04, now + 0.08);
  master.gain.exponentialRampToValueAtTime(0.001, now + duration);
  master.connect(ctx.destination);

  for (const freq of freqs) {
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.value = freq;

    const osc2 = ctx.createOscillator();
    osc2.type = "sine";
    osc2.frequency.value = freq * 2;

    const noteGain = ctx.createGain();
    noteGain.gain.value = 1.0;

    const harmonicGain = ctx.createGain();
    harmonicGain.gain.value = 0.15;

    osc.connect(noteGain);
    osc2.connect(harmonicGain);
    noteGain.connect(master);
    harmonicGain.connect(master);

    osc.start(now);
    osc2.start(now);
    osc.stop(now + duration);
    osc2.stop(now + duration);
  }
};

// ─── Flash pulse helper ─────────────────────────────────────────────────────
const FLASH_CYCLE = 5.0;
const flashPulse = (time: number, phase: number): number => {
  const t = ((time + phase * FLASH_CYCLE) % FLASH_CYCLE + FLASH_CYCLE) % FLASH_CYCLE;
  let pulse = 0;
  for (let i = 0; i < 3; i++) {
    const dt = t - i * 0.4;
    if (dt >= 0 && dt < 0.3) {
      const f = dt / 0.3;
      pulse = Math.max(pulse, f < 0.15 ? f / 0.15 : 1 - (f - 0.15) / 0.85);
    }
  }
  return pulse;
};

// ─── Glow billboard shader (always faces camera, per-instance intensity) ────
const glowVert = /* glsl */ `
attribute float aIntensity;
varying vec2 vUv;
varying float vIntensity;
void main() {
  vUv = uv;
  vIntensity = aIntensity;
  // Extract instance position
  vec3 iPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
  vec3 iScale = vec3(
    length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2])),
    length(vec3(instanceMatrix[1][0], instanceMatrix[1][1], instanceMatrix[1][2])),
    length(vec3(instanceMatrix[2][0], instanceMatrix[2][1], instanceMatrix[2][2]))
  );
  vec4 worldCenter = modelMatrix * vec4(iPos, 1.0);

  // Full billboard — always face camera
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

  vec3 localOffset = camRight * position.x * iScale.x
                   + camUp    * position.y * iScale.y;
  vec4 worldPos = vec4(worldCenter.xyz + localOffset, 1.0);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const glowFrag = /* glsl */ `
uniform sampler2D uGlowTex;
varying vec2 vUv;
varying float vIntensity;
void main() {
  vec4 tex = texture2D(uGlowTex, vUv);
  gl_FragColor = vec4(tex.rgb * vIntensity, tex.a * vIntensity);
}
`;

interface CollectiblesProps {
  cloudParams: CloudParams;
  airplaneRef: React.RefObject<THREE.Group | null>;
  onCollect: () => void;
}

const Collectibles = ({ cloudParams, airplaneRef, onCollect }: CollectiblesProps) => {
  const lastCellRef = useRef<{ x: number; z: number } | null>(null);
  const collectedRef = useRef(new Set<string>());

  // Store positions and phase offsets of currently visible spheres
  const positionsRef = useRef<Float32Array>(new Float32Array(MAX_CELLS * 3));
  const phasesRef = useRef<Float32Array>(new Float32Array(MAX_CELLS));
  const keysRef = useRef<string[]>([]);
  const countRef = useRef(0);

  // Core sphere mesh
  const { sphereMat, sphereIM } = useMemo(() => {
    const geo = new THREE.SphereGeometry(SPHERE_RADIUS, 16, 12);
    const mat = new THREE.MeshStandardMaterial({
      color: "#ff0000",
      metalness: 0.4,
      roughness: 0.7,
      emissive: "#ff0000",
      emissiveIntensity: 8.0,
      transparent: true,
      opacity: 0.7,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, MAX_CELLS);
    mesh.frustumCulled = false;
    mesh.count = 0;
    return { sphereMat: mat, sphereIM: mesh };
  }, []);

  // Glow billboard mesh with per-instance intensity attribute
  const { glowIM, glowIntensityAttr } = useMemo(() => {
    const geo = new THREE.PlaneGeometry(1, 1);
    const tex = makeGlowTexture();
    const mat = new THREE.ShaderMaterial({
      vertexShader: glowVert,
      fragmentShader: glowFrag,
      uniforms: {
        uGlowTex: { value: tex },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, MAX_CELLS);
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    mesh.count = 0;
    const intensities = new Float32Array(MAX_CELLS);
    const attr = new THREE.InstancedBufferAttribute(intensities, 1);
    mesh.geometry.setAttribute("aIntensity", attr);
    return { glowIM: mesh, glowIntensityAttr: attr };
  }, []);

  const rebuildInstances = useCallback((camX: number, camZ: number) => {
    const cellX = Math.round(camX / CELL);
    const cellZ = Math.round(camZ / CELL);

    const last = lastCellRef.current;
    if (last && last.x === cellX && last.z === cellZ) return;
    lastCellRef.current = { x: cellX, z: cellZ };

    const layerY = cloudParams.layerY;
    // const spreadY = cloudParams.spreadY;
    const positions = positionsRef.current;
    const keys: string[] = [];
    let idx = 0;

    for (let dx = -VIEW_RADIUS; dx <= VIEW_RADIUS; dx++) {
      for (let dz = -VIEW_RADIUS; dz <= VIEW_RADIUS; dz++) {
        const cx = cellX + dx;
        const cz = cellZ + dz;

        if (collectHash(cx, cz, 0) > DENSITY) continue;

        const key = `${cx}_${cz}`;
        if (collectedRef.current.has(key)) continue;

        const wx = cx * CELL + (collectHash(cx, cz, 1) - 0.5) * CELL * 0.8;
        const wz = cz * CELL + (collectHash(cx, cz, 2) - 0.5) * CELL * 0.8;
        // Centered 400 units above cloud layer center, spread ± 500
        const h1 = collectHash(cx + 997, cz + 503, 13);
        const wy = layerY + 400 + (h1 - 0.5) * 1000;

        positions[idx * 3] = wx;
        positions[idx * 3 + 1] = wy;
        positions[idx * 3 + 2] = wz;
        phasesRef.current[idx] = collectHash(cx + 41, cz + 67, 31);
        keys.push(key);

        // Sphere instance
        _dummy.makeTranslation(wx, wy, wz);
        sphereIM.setMatrixAt(idx, _dummy);

        // Glow billboard — larger quad at same position
        _dummy.set(
          GLOW_SIZE, 0, 0, wx,
          0, GLOW_SIZE, 0, wy,
          0, 0, GLOW_SIZE, wz,
          0, 0, 0, 1,
        );
        glowIM.setMatrixAt(idx, _dummy);

        idx++;
      }
    }

    sphereIM.count = idx;
    sphereIM.instanceMatrix.needsUpdate = true;
    glowIM.count = idx;
    glowIM.instanceMatrix.needsUpdate = true;
    countRef.current = idx;
    keysRef.current = keys;
  }, [cloudParams.layerY, cloudParams.spreadY, sphereIM, glowIM]);

  const _color = useMemo(() => new THREE.Color(), []);

  useFrame(({ camera, clock }) => {
    rebuildInstances(camera.position.x, camera.position.z);

    // Per-instance flash with randomized phase
    const time = clock.elapsedTime;
    const n = countRef.current;
    const phases = phasesRef.current;
    const intensityArr = glowIntensityAttr.array as Float32Array;
    let needsColorUpdate = false;

    for (let i = 0; i < n; i++) {
      const pulse = flashPulse(time, phases[i]);
      // Sphere: pure red, dim to blazing
      const r = 0.4 + pulse * 3.0;
      _color.setRGB(r, r * 0.05, r * 0.02);
      sphereIM.setColorAt(i, _color);
      // Glow billboard intensity
      intensityArr[i] = 0.2 + pulse * 3.0;
      needsColorUpdate = true;
    }

    if (needsColorUpdate && n > 0) {
      sphereIM.instanceColor!.needsUpdate = true;
      glowIntensityAttr.needsUpdate = true;
    }
    sphereMat.emissiveIntensity = 8.0;

    // Collision detection
    if (!airplaneRef.current) return;
    const planePos = airplaneRef.current.position;
    const positions = positionsRef.current;
    let anyCollected = false;

    for (let i = 0; i < countRef.current; i++) {
      _pos.set(
        positions[i * 3],
        positions[i * 3 + 1],
        positions[i * 3 + 2],
      );
      const dist = planePos.distanceTo(_pos);
      if (dist < COLLECT_DIST) {
        const key = keysRef.current[i];
        if (!collectedRef.current.has(key)) {
          collectedRef.current.add(key);
          anyCollected = true;
        }
      }
    }

    if (anyCollected) {
      lastCellRef.current = null;
      playCollectSound();
      onCollect();
    }
  });

  return (
    <>
      <primitive object={sphereIM} />
      <primitive object={glowIM} />
    </>
  );
};

export default Collectibles;
