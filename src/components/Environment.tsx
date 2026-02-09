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
  fieldSize: 21000,
  layerY: 1450,
  spreadY: 300,
  puffsPerCloud: 10,
  clusterRadius: 2000,
  puffSizeMin: 375,
  puffSizeMax: 1600,
  opacity: 0.7,
  brightness: 1.05,
};

// Seeded PRNG
const seedRand = (seed: number) => {
  let s = seed;
  return () => {
    s = (s * 16807 + 0) % 2147483647;
    return (s - 1) / 2147483646;
  };
};

// ─── Procedural cloud texture generation ────────────────────────────────────

const CLOUD_TEXTURE_URL =
  "https://rawcdn.githack.com/pmndrs/drei-assets/9225a9f1fbd449d9411125c2f419b843d0308c9f/cloud.png";

function loadCloudTexture(): THREE.Texture {
  const tex = new THREE.TextureLoader().load(CLOUD_TEXTURE_URL);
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

const cloudDepthVert = /* glsl */ `
attribute float aRandom;
varying vec2 vUv;

void main() {
  float angle = aRandom * 6.2831853;
  float flipX = step(0.5, fract(aRandom * 7.31)) * 2.0 - 1.0;
  float flipY = step(0.5, fract(aRandom * 13.17)) * 2.0 - 1.0;

  vec2 centeredUv = (uv - 0.5) * vec2(flipX, flipY);
  float cosA = cos(angle);
  float sinA = sin(angle);
  vUv = vec2(
    centeredUv.x * cosA - centeredUv.y * sinA,
    centeredUv.x * sinA + centeredUv.y * cosA
  ) + 0.5;

  vec3 iPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
  vec3 iScale = vec3(
    length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2])),
    length(vec3(instanceMatrix[1][0], instanceMatrix[1][1], instanceMatrix[1][2])),
    length(vec3(instanceMatrix[2][0], instanceMatrix[2][1], instanceMatrix[2][2]))
  );

  vec4 worldCenter = modelMatrix * vec4(iPos, 1.0);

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
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const cloudDepthFrag = /* glsl */ `
#include <packing>
uniform sampler2D uCloudTex;
varying vec2 vUv;

void main() {
  vec2 uv = clamp(vUv, 0.0, 1.0);
  vec4 tex = texture2D(uCloudTex, uv);
  // Higher alpha threshold for shadows — avoids noisy fringes
  if (tex.a < 0.25) discard;
  gl_FragColor = packDepthToRGBA(gl_FragCoord.z);
}
`;

// ─── Cloud generation ───────────────────────────────────────────────────────

const MAX_PUFFS = 3000;

const CloudLayer = ({ params }: { params: CloudParams }) => {
  const p = params;
  const matRef = useRef<THREE.ShaderMaterial>(null);

  // Load realistic cloud texture
  const texture = useMemo(() => loadCloudTexture(), []);

  const uniforms = useMemo(
    () => ({
      uCloudTex: { value: texture },
      uOpacity: { value: p.opacity },
      uBrightness: { value: p.brightness },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [texture]
  );

  useFrame(() => {
    if (!matRef.current) return;
    matRef.current.uniforms.uOpacity.value = p.opacity;
    matRef.current.uniforms.uBrightness.value = p.brightness;
  });

  const mesh = useMemo(() => {
    const rand = seedRand(42);
    const count = Math.min(p.count, 200);
    const ppc = p.puffsPerCloud;
    const totalPuffs = Math.min(count * ppc, MAX_PUFFS);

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

    const im = new THREE.InstancedMesh(geo, mat, totalPuffs);
    const matrix = new THREE.Matrix4();

    // Per-instance random attribute for UV randomization
    const randoms = new Float32Array(totalPuffs);

    let idx = 0;
    for (let c = 0; c < count && idx < totalPuffs; c++) {
      const cx = (rand() - 0.5) * p.fieldSize;
      const cz = (rand() - 0.5) * p.fieldSize;
      const cy = p.layerY + (rand() - 0.5) * p.spreadY;

      for (let j = 0; j < ppc && idx < totalPuffs; j++) {
        const angle = rand() * Math.PI * 2;
        const rFrac = rand();
        const radius = rFrac * p.clusterRadius;
        const px = cx + Math.cos(angle) * radius;
        const pz = cz + Math.sin(angle) * radius;
        const heightBias = (1 - rFrac) * p.clusterRadius * 0.25;
        const py = cy + (rand() - 0.4) * 50 + heightBias;

        const s = p.puffSizeMin + rand() * (p.puffSizeMax - p.puffSizeMin);
        const sY = s * (0.5 + rand() * 0.4);

        const clusterHeight = (py - (cy - p.spreadY * 0.5)) / (p.spreadY + p.clusterRadius * 0.25);
        const hFrac = Math.max(0, Math.min(1, clusterHeight));

        // Random seed for this instance's UV variation
        randoms[idx] = rand();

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

    // Attach per-instance random attribute
    const randomAttr = new THREE.InstancedBufferAttribute(randoms.slice(0, idx), 1);
    im.geometry.setAttribute("aRandom", randomAttr);

    im.count = idx;
    im.instanceMatrix.needsUpdate = true;
    im.frustumCulled = false;
    im.renderOrder = 1;
    im.castShadow = true;

    // Custom depth material so shadow map uses the same billboard + alpha logic
    const depthMat = new THREE.ShaderMaterial({
      vertexShader: cloudDepthVert,
      fragmentShader: cloudDepthFrag,
      uniforms: {
        uCloudTex: { value: texture },
      },
    });
    im.customDepthMaterial = depthMat;

    matRef.current = mat;
    return im;
  }, [
    p.count, p.fieldSize, p.layerY, p.spreadY,
    p.puffsPerCloud, p.clusterRadius, p.puffSizeMin, p.puffSizeMax,
    texture,
  ]);

  useEffect(() => {
    if (mesh.material instanceof THREE.ShaderMaterial) {
      matRef.current = mesh.material;
    }
  }, [mesh]);

  return <primitive object={mesh} />;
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

const Environment = ({ cloudParams }: { cloudParams: CloudParams }) => (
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
    <CloudLayer params={cloudParams} />
    <CloudFog params={cloudParams} />
  </>
);

export default Environment;
