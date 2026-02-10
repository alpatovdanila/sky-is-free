/**
 * Terrain chunk Web Worker.
 *
 * Receives: { chunkX, chunkZ, chunkSize, segments }
 * Returns:  { chunkX, chunkZ, positions, colors, indices }  (transferable)
 *
 * All noise functions are self-contained — no Three.js dependency.
 */

// ─── Noise ──────────────────────────────────────────────────────────────────

const hash = (x: number, z: number) => {
  let h = x * 374761393 + z * 668265263;
  h = ((h ^ (h >> 13)) * 1274126177) | 0;
  return (h ^ (h >> 16)) / 2147483648;
};

const smoothNoise = (x: number, z: number) => {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz);
  const b = hash(ix + 1, iz);
  const c = hash(ix, iz + 1);
  const d = hash(ix + 1, iz + 1);
  return a + u * (b - a) + v * (c - a) + u * v * (a - b - c + d);
};

const fbm = (x: number, z: number, octaves: number) => {
  let value = 0, amplitude = 1, frequency = 1, maxValue = 0;
  for (let i = 0; i < octaves; i++) {
    value += smoothNoise(x * frequency, z * frequency) * amplitude;
    maxValue += amplitude;
    amplitude *= 0.48;
    frequency *= 2.1;
  }
  return value / maxValue;
};

const ridgedFbm = (x: number, z: number, octaves: number) => {
  let value = 0, amplitude = 1, frequency = 1, maxValue = 0, weight = 1;
  for (let i = 0; i < octaves; i++) {
    let signal = smoothNoise(x * frequency, z * frequency);
    signal = 1 - Math.abs(signal * 2 - 1);
    signal *= signal;
    signal *= weight;
    weight = Math.min(Math.max(signal, 0), 1);
    value += signal * amplitude;
    maxValue += amplitude;
    amplitude *= 0.5;
    frequency *= 2.2;
  }
  return value / maxValue;
};

const VALLEY_FLOOR = -40;

function getHeight(x: number, z: number): number {
  const massif = fbm(x * 0.00006, z * 0.00006, 3);
  const ridges = ridgedFbm(x * 0.00015 + 7, z * 0.00015 + 7, 4);
  const medium = fbm(x * 0.0004 + 50, z * 0.0004 + 50, 3);
  const detail = fbm(x * 0.0015 + 100, z * 0.0015 + 100, 2);
  const height = massif * 500 + ridges * 800 * massif + medium * 120 + detail * 30 - 180;
  return Math.max(height, VALLEY_FLOOR);
}

// ─── Color helpers (linear sRGB) ────────────────────────────────────────────

function hexToLinear(hex: string): [number, number, number] {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  // sRGB → linear approximation
  return [r * r, g * g, b * b];
}

function lerpColor(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

// Pre-compute color palette in linear space
const C_VALLEY   = hexToLinear("#2a2e30");
const C_EARTH    = hexToLinear("#3a3a2e");
const C_PINE     = hexToLinear("#1e3418");
const C_CONIFER  = hexToLinear("#1a3014");
const C_ALPINE   = hexToLinear("#3a4a28");
const C_ROCK     = hexToLinear("#5a5a54");
const C_SNOW     = hexToLinear("#e8eef0");
const C_CLIFF    = hexToLinear("#484840");
const C_SCREE    = hexToLinear("#6a6a60");

// ─── Geometry builder ───────────────────────────────────────────────────────

interface ChunkRequest {
  chunkX: number;
  chunkZ: number;
  chunkSize: number;
  segments: number;
}

interface ChunkResult {
  chunkX: number;
  chunkZ: number;
  positions: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
}

function buildChunk(req: ChunkRequest): ChunkResult {
  const { chunkX, chunkZ, chunkSize, segments } = req;
  const segs = segments;
  const verts = (segs + 1) * (segs + 1);
  const step = chunkSize / segs;
  const originX = chunkX * chunkSize;
  const originZ = chunkZ * chunkSize;
  const halfSize = chunkSize / 2;

  const positions = new Float32Array(verts * 3);
  const colors = new Float32Array(verts * 3);

  // 1) Generate vertex positions (local-space, Y = height)
  for (let iz = 0; iz <= segs; iz++) {
    for (let ix = 0; ix <= segs; ix++) {
      const idx = iz * (segs + 1) + ix;
      const lx = ix * step - halfSize; // local X
      const lz = iz * step - halfSize; // local Z
      const wx = lx + originX;
      const wz = lz + originZ;

      positions[idx * 3]     = lx;
      positions[idx * 3 + 1] = getHeight(wx, wz);
      positions[idx * 3 + 2] = lz;
    }
  }

  // 2) Generate indices
  const numQuads = segs * segs;
  const indices = new Uint32Array(numQuads * 6);
  let ii = 0;
  for (let iz = 0; iz < segs; iz++) {
    for (let ix = 0; ix < segs; ix++) {
      const a = iz * (segs + 1) + ix;
      const b = a + 1;
      const c = a + (segs + 1);
      const d = c + 1;
      indices[ii++] = a;
      indices[ii++] = c;
      indices[ii++] = b;
      indices[ii++] = b;
      indices[ii++] = c;
      indices[ii++] = d;
    }
  }

  // 3) Compute slope from height grid (finite differences) — much faster than triangle normals
  //    Only need ny (up component) for vertex coloring; skip full normal computation
  const slopes = new Float32Array(verts); // ny component of normal
  const row = segs + 1;
  for (let iz = 0; iz <= segs; iz++) {
    for (let ix = 0; ix <= segs; ix++) {
      const idx = iz * row + ix;
      // Central differences (clamped at edges)
      const ixL = Math.max(ix - 1, 0);
      const ixR = Math.min(ix + 1, segs);
      const izB = Math.max(iz - 1, 0);
      const izT = Math.min(iz + 1, segs);
      const hL = positions[(iz * row + ixL) * 3 + 1];
      const hR = positions[(iz * row + ixR) * 3 + 1];
      const hB = positions[(izB * row + ix) * 3 + 1];
      const hT = positions[(izT * row + ix) * 3 + 1];
      const dx = (hR - hL) / ((ixR - ixL) * step);
      const dz = (hT - hB) / ((izT - izB) * step);
      // ny = 1 / sqrt(dx² + 1 + dz²) — the up-component of the normal
      slopes[idx] = 1 / Math.sqrt(dx * dx + 1 + dz * dz);
    }
  }

  // 4) Vertex colours based on height + slope
  for (let i = 0; i < verts; i++) {
    const y = positions[i * 3 + 1];
    const slope = slopes[i]; // ny component of normal
    const t = Math.max(0, Math.min(1, (y - VALLEY_FLOOR) / 1100));
    const snowLine = slope > 0.7 ? 0.55 : 0.72;
    const snowBlend = Math.max(0, Math.min(1, (t - snowLine) / 0.12));

    let c: [number, number, number];
    if (y <= VALLEY_FLOOR + 2) {
      c = C_VALLEY;
    } else if (t < 0.12) {
      c = C_EARTH;
    } else if (t < 0.22) {
      c = C_PINE;
    } else if (t < 0.34) {
      c = C_CONIFER;
    } else if (t < 0.45) {
      c = C_ALPINE;
    } else if (snowBlend > 0) {
      c = lerpColor(C_ROCK, C_SNOW, snowBlend);
    } else if (slope < 0.55) {
      c = C_CLIFF;
    } else {
      c = C_SCREE;
    }

    colors[i * 3]     = c[0];
    colors[i * 3 + 1] = c[1];
    colors[i * 3 + 2] = c[2];
  }

  return { chunkX, chunkZ, positions, colors, indices };
}

// ─── Worker message handler ─────────────────────────────────────────────────

self.onmessage = (e: MessageEvent<ChunkRequest>) => {
  const result = buildChunk(e.data);

  // Transfer ownership of typed arrays for zero-copy
  (self as unknown as Worker).postMessage(result, [
    result.positions.buffer,
    result.colors.buffer,
    result.indices.buffer,
  ]);
};
