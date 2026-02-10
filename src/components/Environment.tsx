import { useRef, useMemo, useEffect } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { Lensflare, LensflareElement } from "three/examples/jsm/objects/Lensflare.js";

/**
 * Clouds using textured planes with cylindrical billboarding.
 *
 * - Procedurally generated high-quality cloud texture (512x512)
 * - Per-instance UV randomization (rotation + flip) so each puff looks unique
 * - Cylindrical billboarding: Y-axis only rotation toward camera
 * - Height-based lighting: bright tops, darker bottoms
 */

export interface CloudParams {
  count: number;
  fieldSize: number;
  layerY: number;
  spreadY: number;
  puffsPerCloud: number;
  clusterRadius: number;
  puffSizeMin: number;
  puffSizeMax: number;
  opacity: number;
  brightness: number;
}

export const DEFAULT_CLOUD_PARAMS: CloudParams = {
  count: 200,
  fieldSize: 20000,
  layerY: 2200,
  spreadY: 300,
  puffsPerCloud: 20,
  clusterRadius: 1100,
  puffSizeMin: 900,
  puffSizeMax: 2500,
  opacity: 0.7,
  brightness: 1.05,
};

// ─── Procedural cloud texture generation ────────────────────────────────────

const CLOUD_TEXTURE_URL =
  "https://rawcdn.githack.com/pmndrs/drei-assets/9225a9f1fbd449d9411125c2f419b843d0308c9f/cloud.png";

function loadCloudTexture(onLoaded?: () => void): THREE.Texture {
  const tex = new THREE.TextureLoader().load(CLOUD_TEXTURE_URL, () => {
    onLoaded?.();
  });
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ─── Shaders ────────────────────────────────────────────────────────────────

const cloudVert = /* glsl */ `
attribute float aRandom; // per-instance random 0-1

varying vec2 vUv;
varying float vHeight;

void main() {
  // ── Per-instance UV randomization ──
  // Derive rotation angle and flip from random seed
  float angle = aRandom * 6.2831853;  // 0 to 2*PI
  float flipX = step(0.5, fract(aRandom * 7.31)) * 2.0 - 1.0;  // -1 or 1
  float flipY = step(0.5, fract(aRandom * 13.17)) * 2.0 - 1.0;

  // Rotate and flip UVs around center (0.5, 0.5)
  vec2 centeredUv = (uv - 0.5) * vec2(flipX, flipY);
  float cosA = cos(angle);
  float sinA = sin(angle);
  vUv = vec2(
    centeredUv.x * cosA - centeredUv.y * sinA,
    centeredUv.x * sinA + centeredUv.y * cosA
  ) + 0.5;

  // ── Extract instance position and scale from instanceMatrix ──
  vec3 iPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
  vec3 iScale = vec3(
    length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2])),
    length(vec3(instanceMatrix[1][0], instanceMatrix[1][1], instanceMatrix[1][2])),
    length(vec3(instanceMatrix[2][0], instanceMatrix[2][1], instanceMatrix[2][2]))
  );

  // World position of this instance center
  vec4 worldCenter = modelMatrix * vec4(iPos, 1.0);

  // ── Cylindrical billboard: rotate around Y axis only ──
  vec3 toCamera = cameraPosition - worldCenter.xyz;
  toCamera.y = 0.0;
  float len = length(toCamera);
  if (len > 0.001) toCamera /= len;
  else toCamera = vec3(0.0, 0.0, 1.0);

  vec3 right = vec3(toCamera.z, 0.0, -toCamera.x);
  vec3 up = vec3(0.0, 1.0, 0.0);

  vec3 localOffset = right * position.x * iScale.x
                   + up    * position.y * iScale.y;

  vec4 worldPos = vec4(worldCenter.xyz + localOffset, 1.0);

  // Height fraction for lighting (encoded in matrix[3][3])
  vHeight = instanceMatrix[3][3];

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const cloudFrag = /* glsl */ `
uniform sampler2D uCloudTex;
uniform float uOpacity;
uniform float uBrightness;

varying vec2 vUv;
varying float vHeight;

void main() {
  // Clamp UVs to valid range (rotation can push outside 0-1)
  vec2 uv = clamp(vUv, 0.0, 1.0);
  vec4 tex = texture2D(uCloudTex, uv);

  if (tex.a < 0.03) discard;

  // Lighting based on height within cluster
  float lightFactor = 0.45 + vHeight * 0.55;

  vec3 litColor = vec3(1.0, 0.99, 0.96) * uBrightness;
  vec3 shadowColor = vec3(0.45, 0.48, 0.55) * uBrightness;
  vec3 color = mix(shadowColor, litColor, lightFactor);

  float alpha = tex.a * uOpacity;

  gl_FragColor = vec4(color, alpha);
}
`;

// ─── Shadow depth shader for clouds ──────────────────────────────────────────
// Used as customDepthMaterial so the shadow map respects billboard transform + alpha

// const cloudDepthVert =  glsl */ `
// attribute float aRandom;
// varying vec2 vUv;

// void main() {
//   float angle = aRandom * 6.2831853;
//   float flipX = step(0.5, fract(aRandom * 7.31)) * 2.0 - 1.0;
//   float flipY = step(0.5, fract(aRandom * 13.17)) * 2.0 - 1.0;

//   vec2 centeredUv = (uv - 0.5) * vec2(flipX, flipY);
//   float cosA = cos(angle);
//   float sinA = sin(angle);
//   vUv = vec2(
//     centeredUv.x * cosA - centeredUv.y * sinA,
//     centeredUv.x * sinA + centeredUv.y * cosA
//   ) + 0.5;

//   vec3 iPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
//   vec3 iScale = vec3(
//     length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2])),
//     length(vec3(instanceMatrix[1][0], instanceMatrix[1][1], instanceMatrix[1][2])),
//     length(vec3(instanceMatrix[2][0], instanceMatrix[2][1], instanceMatrix[2][2]))
//   );

//   vec4 worldCenter = modelMatrix * vec4(iPos, 1.0);

//   vec3 toCamera = cameraPosition - worldCenter.xyz;
//   toCamera.y = 0.0;
//   float len = length(toCamera);
//   if (len > 0.001) toCamera /= len;
//   else toCamera = vec3(0.0, 0.0, 1.0);

//   vec3 right = vec3(toCamera.z, 0.0, -toCamera.x);
//   vec3 up = vec3(0.0, 1.0, 0.0);

//   vec3 localOffset = right * position.x * iScale.x
//                    + up    * position.y * iScale.y;

//   vec4 worldPos = vec4(worldCenter.xyz + localOffset, 1.0);
//   gl_Position = projectionMatrix * viewMatrix * worldPos;
// }
// `;

// const cloudDepthFrag = /* glsl */ `
// #include <packing>
// uniform sampler2D uCloudTex;
// varying vec2 vUv;

// void main() {
//   vec2 uv = clamp(vUv, 0.0, 1.0);
//   vec4 tex = texture2D(uCloudTex, uv);
//   // Higher alpha threshold for shadows — avoids noisy fringes
//   if (tex.a < 0.25) discard;
//   gl_FragColor = packDepthToRGBA(gl_FragCoord.z);
// }
// `;

// ─── World-space deterministic hash for cloud placement ─────────────────────

const cloudHash = (cx: number, cz: number, salt: number) => {
  let h = cx * 374761393 + cz * 668265263 + salt * 1013904223;
  h = ((h ^ (h >> 13)) * 1274126177) | 0;
  return ((h ^ (h >> 16)) >>> 0) / 4294967296; // 0–1
};

// ─── Cloud generation (infinite, world-space grid) ──────────────────────────

const CLOUD_CELL = 1500;          // world units per cloud cell
const CLOUD_VIEW_RADIUS = 8;      // cells visible in each direction
const CLOUD_GRID = CLOUD_VIEW_RADIUS * 2 + 1;
const MAX_CELLS = CLOUD_GRID * CLOUD_GRID;
const CLOUD_DENSITY = 0.8;        // probability a cell has a cloud

const CloudLayer = ({ params, onTextureLoaded }: { params: CloudParams; onTextureLoaded?: () => void }) => {
  const p = params;
  const matRef = useRef<THREE.ShaderMaterial>(null);
  const meshRef = useRef<THREE.InstancedMesh | null>(null);
  const lastCellRef = useRef<{ x: number; z: number } | null>(null);
  const paramsVersionRef = useRef(0);
  const prevParamsRef = useRef(params);

  // Bump version when any cloud-shape param changes so rebuild is forced
  if (
    prevParamsRef.current.puffsPerCloud !== p.puffsPerCloud ||
    prevParamsRef.current.clusterRadius !== p.clusterRadius ||
    prevParamsRef.current.puffSizeMin !== p.puffSizeMin ||
    prevParamsRef.current.puffSizeMax !== p.puffSizeMax ||
    prevParamsRef.current.layerY !== p.layerY ||
    prevParamsRef.current.spreadY !== p.spreadY
  ) {
    paramsVersionRef.current++;
    prevParamsRef.current = p;
  }

  const texture = useMemo(() => loadCloudTexture(onTextureLoaded), [onTextureLoaded]);

  // Build the InstancedMesh once with enough capacity
  const maxPuffs = MAX_CELLS * p.puffsPerCloud;

  const { im, randomAttr, mat } = useMemo(() => {
    const geo = new THREE.PlaneGeometry(1, 1);

    const mat = new THREE.ShaderMaterial({
      vertexShader: cloudVert,
      fragmentShader: cloudFrag,
      uniforms: {
        uCloudTex: { value: texture },
        uOpacity: { value: p.opacity },
        uBrightness: { value: p.brightness },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const im = new THREE.InstancedMesh(geo, mat, maxPuffs);
    im.frustumCulled = false;
    im.renderOrder = 1;
    im.castShadow = false;
    im.count = 0;

    const randoms = new Float32Array(maxPuffs);
    const randomAttr = new THREE.InstancedBufferAttribute(randoms, 1);
    im.geometry.setAttribute("aRandom", randomAttr);

    return { im, randomAttr, mat };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [texture, maxPuffs]);

  // Populate instances based on camera position
  const lastVersionRef = useRef(-1);
  const rebuildInstances = (camX: number, camZ: number) => {
    const cellX = Math.round(camX / CLOUD_CELL);
    const cellZ = Math.round(camZ / CLOUD_CELL);

    const last = lastCellRef.current;
    const versionChanged = lastVersionRef.current !== paramsVersionRef.current;
    if (last && last.x === cellX && last.z === cellZ && !versionChanged) return;
    lastCellRef.current = { x: cellX, z: cellZ };
    lastVersionRef.current = paramsVersionRef.current;

    const matrix = new THREE.Matrix4();
    const ppc = p.puffsPerCloud;
    let idx = 0;

    for (let dx = -CLOUD_VIEW_RADIUS; dx <= CLOUD_VIEW_RADIUS; dx++) {
      for (let dz = -CLOUD_VIEW_RADIUS; dz <= CLOUD_VIEW_RADIUS; dz++) {
        const cx = cellX + dx;
        const cz = cellZ + dz;

        // Deterministic: does this cell have a cloud?
        if (cloudHash(cx, cz, 0) > CLOUD_DENSITY) continue;

        // Cloud center in world space (deterministic)
        const worldCX = cx * CLOUD_CELL + (cloudHash(cx, cz, 1) - 0.5) * CLOUD_CELL * 0.8;
        const worldCZ = cz * CLOUD_CELL + (cloudHash(cx, cz, 2) - 0.5) * CLOUD_CELL * 0.8;
        const worldCY = p.layerY + (cloudHash(cx, cz, 3) - 0.5) * p.spreadY;

        for (let j = 0; j < ppc && idx < maxPuffs; j++) {
          const salt = j * 7;
          const angle = cloudHash(cx * 31 + cz * 17, j, salt + 4) * Math.PI * 2;
          const rFrac = cloudHash(cx * 31 + cz * 17, j, salt + 5);
          const radius = rFrac * p.clusterRadius;
          const px = worldCX + Math.cos(angle) * radius;
          const pz = worldCZ + Math.sin(angle) * radius;
          const heightBias = (1 - rFrac) * p.clusterRadius * 0.25;
          const py = worldCY + (cloudHash(cx * 31 + cz * 17, j, salt + 6) - 0.4) * 50 + heightBias;

          const s = p.puffSizeMin + cloudHash(cx * 31 + cz * 17, j, salt + 7) * (p.puffSizeMax - p.puffSizeMin);
          const sY = s * (0.5 + cloudHash(cx * 31 + cz * 17, j, salt + 8) * 0.4);

          const clusterH = (py - (worldCY - p.spreadY * 0.5)) / (p.spreadY + p.clusterRadius * 0.25);
          const hFrac = Math.max(0, Math.min(1, clusterH));

          (randomAttr.array as Float32Array)[idx] = cloudHash(cx * 31 + cz * 17, j, salt + 9);

          matrix.set(
            s, 0, 0, px,
            0, sY, 0, py,
            0, 0, s, pz,
            0, 0, 0, hFrac
          );
          im.setMatrixAt(idx, matrix);
          idx++;
        }
      }
    }

    im.count = idx;
    im.instanceMatrix.needsUpdate = true;
    randomAttr.needsUpdate = true;
  };

  useFrame(({ camera }) => {
    if (matRef.current) {
      matRef.current.uniforms.uOpacity.value = p.opacity;
      matRef.current.uniforms.uBrightness.value = p.brightness;
    }
    rebuildInstances(camera.position.x, camera.position.z);
  });

  useEffect(() => {
    matRef.current = mat;
    meshRef.current = im;
  }, [mat, im]);

  return <primitive object={im} />;
};

// ─── Cloud fog ──────────────────────────────────────────────────────────────

const CloudFog = ({ params }: { params: CloudParams }) => {
  const meshRef = useRef<THREE.Mesh>(null);
  const matRef = useRef<THREE.MeshBasicMaterial>(null);

  useFrame(({ camera }) => {
    if (!meshRef.current || !matRef.current) return;
    meshRef.current.position.copy(camera.position);

    const camY = camera.position.y;
    const margin = 200;
    const low = params.layerY - params.spreadY * 0.5 - margin;
    const high = params.layerY + params.spreadY * 0.5 + margin;
    let fogStrength = 0;
    if (camY > low && camY < high) {
      const distToEdge = Math.min(camY - low, high - camY);
      fogStrength = Math.min(distToEdge / margin, 1);
    }
    matRef.current.opacity = fogStrength * 0.5;
  });

  return (
    <mesh ref={meshRef} renderOrder={2}>
      <sphereGeometry args={[400, 8, 6]} />
      <meshBasicMaterial
        ref={matRef}
        color="#d0d5da"
        transparent
        depthWrite={false}
        side={THREE.BackSide}
        opacity={0}
      />
    </mesh>
  );
};

// ─── Procedural flare textures ───────────────────────────────────────────────

function makeFlareTexture(size: number, falloff: number, color: string): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const half = size / 2;
  const gradient = ctx.createRadialGradient(half, half, 0, half, half, half);
  gradient.addColorStop(0, color);
  gradient.addColorStop(falloff, color.replace(/[\d.]+\)$/, "0.15)"));
  gradient.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

// ─── Sun ────────────────────────────────────────────────────────────────────

const SUN_POS: [number, number, number] = [2000, 6000, -1000];

const Sun = () => {
  const lightRef = useRef<THREE.PointLight>(null);
  const { scene } = useThree();

  useEffect(() => {
    if (!lightRef.current) return;

    // Generate flare textures procedurally
    const texMain = makeFlareTexture(256, 0.25, "rgba(255,248,230,0.7)");
    const texRing = makeFlareTexture(128, 0.6, "rgba(255,220,180,0.18)");
    const texGhost = makeFlareTexture(64, 0.5, "rgba(180,210,255,0.12)");

    const lensflare = new Lensflare();
    // Main bright center — subtle
    lensflare.addElement(new LensflareElement(texMain, 300, 0));
    // Soft outer glow
    lensflare.addElement(new LensflareElement(texRing, 600, 0));
    // Ghosting elements along the flare axis
    lensflare.addElement(new LensflareElement(texGhost, 120, 0.2));
    lensflare.addElement(new LensflareElement(texGhost, 80, 0.4));
    lensflare.addElement(new LensflareElement(texGhost, 160, 0.6));
    lensflare.addElement(new LensflareElement(texGhost, 60, 0.8));

    lightRef.current.add(lensflare);

    return () => {
      lightRef.current?.remove(lensflare);
      lensflare.dispose();
      texMain.dispose();
      texRing.dispose();
      texGhost.dispose();
    };
  }, [scene]);

  return (
    <>
      <mesh position={SUN_POS}>
        <sphereGeometry args={[80, 16, 16]} />
        <meshBasicMaterial color="#fff8e0" />
      </mesh>
      <pointLight ref={lightRef} position={SUN_POS} intensity={0} distance={0} />
    </>
  );
};

// ─── Environment ────────────────────────────────────────────────────────────

const Environment = ({ cloudParams, onCloudTextureLoaded }: { cloudParams: CloudParams; onCloudTextureLoaded?: () => void }) => (
  <>
    <color attach="background" args={["#4a90d9"]} />
    <Sun />
    <directionalLight
      position={[2000, 6000, -1000]}
      intensity={4.0}
      color="#ffffff"
      castShadow
      shadow-mapSize-width={4096}
      shadow-mapSize-height={4096}
      shadow-camera-near={1}
      shadow-camera-far={7000}
      shadow-camera-left={-6000}
      shadow-camera-right={6000}
      shadow-camera-top={6000}
      shadow-camera-bottom={-6000}
    />
    <ambientLight intensity={1.0} color="#8eaacc" />
    <fog attach="fog" args={["#7ab0d4", 5000, 30000]} />
    <CloudLayer params={cloudParams} onTextureLoaded={onCloudTextureLoaded} />
    <CloudFog params={cloudParams} />
  </>
);

export default Environment;
