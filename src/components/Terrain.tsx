import { useMemo } from "react";
import * as THREE from "three";

// Simple seeded noise function for terrain generation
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

const fbm = (x: number, z: number, octaves = 7) => {
  let value = 0;
  let amplitude = 1;
  let frequency = 1;
  let maxValue = 0;

  for (let i = 0; i < octaves; i++) {
    value += smoothNoise(x * frequency, z * frequency) * amplitude;
    maxValue += amplitude;
    amplitude *= 0.48;
    frequency *= 2.1;
  }

  return value / maxValue;
};

const TERRAIN_SIZE = 40000;
const SEGMENTS = 2048;

// ─── Mountain terrain configuration ─────────────────────────────────────────
// Raises overall amplitude, adds sharp ridges via ridged noise, and uses a
// mountain-oriented colour palette: dark valleys → forest → rock → snow.

/** Ridged-multifractal variant: abs(noise) inverted to create sharp ridges. */
const ridgedFbm = (x: number, z: number, octaves = 6) => {
  let value = 0;
  let amplitude = 1;
  let frequency = 1;
  let maxValue = 0;
  let weight = 1;

  for (let i = 0; i < octaves; i++) {
    let signal = smoothNoise(x * frequency, z * frequency);
    signal = 1 - Math.abs(signal * 2 - 1); // fold → sharp ridges
    signal *= signal; // sharpen further
    signal *= weight;
    weight = Math.min(Math.max(signal, 0), 1);
    value += signal * amplitude;
    maxValue += amplitude;
    amplitude *= 0.5;
    frequency *= 2.2;
  }

  return value / maxValue;
};

const VALLEY_FLOOR = -40; // lowest valleys

const Terrain = () => {
  const geometry = useMemo(() => {
    const geo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, SEGMENTS, SEGMENTS);
    geo.rotateX(-Math.PI / 2);
    const positions = geo.attributes.position;
    const colors = new Float32Array(positions.count * 3);
    const color = new THREE.Color();
    const norm = new THREE.Vector3();

    // First pass — compute heights
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i);
      const z = positions.getZ(i);

      // Large mountain masses
      const massif = fbm(x * 0.00006, z * 0.00006, 4);
      // Ridged peaks layered on top
      const ridges = ridgedFbm(x * 0.00015 + 7, z * 0.00015 + 7, 6);
      // Medium detail
      const medium = fbm(x * 0.0004 + 50, z * 0.0004 + 50, 5);
      // Fine crags
      const detail = fbm(x * 0.0015 + 100, z * 0.0015 + 100, 4);

      // Combine: massif shapes broad valleys & ranges, ridges add peaks
      const height =
        massif * 500 +
        ridges * 800 * massif + // ridges stronger where massif is high
        medium * 120 +
        detail * 30 -
        180;

      positions.setY(i, Math.max(height, VALLEY_FLOOR));
    }

    // Compute normals before colouring (we use slope for snow distribution)
    geo.computeVertexNormals();

    const normalAttr = geo.attributes.normal;

    // Second pass — colour based on height + slope
    for (let i = 0; i < positions.count; i++) {
      const y = positions.getY(i);

      // Slope: dot(normal, up).  1 = flat, 0 = vertical cliff
      norm.set(
        normalAttr.getX(i),
        normalAttr.getY(i),
        normalAttr.getZ(i),
      );
      const slope = norm.y; // 1 = flat ground, <0.5 = steep

      // Normalise height into 0-1 range (valley floor → tallest peaks)
      const t = Math.max(0, Math.min(1, (y - VALLEY_FLOOR) / 1100));

      // Snow line — appears higher on steep slopes (wind-blown), lower on flat
      const snowLine = slope > 0.7 ? 0.55 : 0.72;
      const snowBlend = Math.max(0, Math.min(1, (t - snowLine) / 0.12));

      if (y <= VALLEY_FLOOR + 2) {
        // Valley floor — dark gravel / frozen river
        color.set("#2a2e30");
      } else if (t < 0.12) {
        // Low valleys — dark earth / sparse scrub
        color.set("#3a3a2e");
      } else if (t < 0.22) {
        // Foothills — dark pine forest
        color.set("#1e3418");
      } else if (t < 0.34) {
        // Montane forest — dense conifer
        color.set("#1a3014");
      } else if (t < 0.45) {
        // Treeline transition — sparse trees / alpine meadow
        color.set("#3a4a28");
      } else if (snowBlend > 0) {
        // Above snow line — blend rock → snow
        const rock = new THREE.Color("#5a5a54");
        const snow = new THREE.Color("#e8eef0");
        color.copy(rock).lerp(snow, snowBlend);
      } else if (slope < 0.55) {
        // Steep exposed cliff face — dark rock
        color.set("#484840");
      } else {
        // Alpine rock / scree
        color.set("#6a6a60");
      }

      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }

    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    // Normals already computed above
    return geo;
  }, []);

  return (
    <mesh geometry={geometry} receiveShadow>
      <meshStandardMaterial vertexColors flatShading />
    </mesh>
  );
};

export default Terrain;
