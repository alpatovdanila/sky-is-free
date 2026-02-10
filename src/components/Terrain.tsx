import { useRef, useEffect, useCallback } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";

// ─── Chunk configuration ────────────────────────────────────────────────────

const CHUNK_SIZE = 4000;
const CHUNK_SEGMENTS = 128;
const VIEW_RADIUS = 5;

// ─── Worker pool ────────────────────────────────────────────────────────────

const POOL_SIZE = navigator.hardwareConcurrency ? Math.min(navigator.hardwareConcurrency, 8) : 4;

function createWorkerPool() {
  const workers: Worker[] = [];
  for (let i = 0; i < POOL_SIZE; i++) {
    workers.push(
      new Worker(new URL("../workers/terrainWorker.ts", import.meta.url), { type: "module" }),
    );
  }
  return workers;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

const chunkKey = (cx: number, cz: number) => `${cx},${cz}`;

const material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true });

interface ChunkEntry {
  mesh: THREE.Mesh;
}

// ─── Component ──────────────────────────────────────────────────────────────

const INITIAL_CHUNKS_NEEDED = 5; // nearest chunks around camera before signaling ready

const Terrain = ({ onInitialChunksLoaded }: { onInitialChunksLoaded?: () => void } = {}) => {
  const { scene } = useThree();
  const chunksRef = useRef<Map<string, ChunkEntry>>(new Map());
  const inFlightRef = useRef<Set<string>>(new Set());
  const lastCamChunkRef = useRef<{ x: number; z: number } | null>(null);
  const workersRef = useRef<Worker[]>([]);
  const workerIdxRef = useRef(0);
  const initialReadyFiredRef = useRef(false);

  // ── Initialise worker pool ──────────────────────────────────────────────
  useEffect(() => {
    const workers = createWorkerPool();
    workersRef.current = workers;

    // Each worker's onmessage builds the mesh on the main thread (fast — just buffer uploads)
    workers.forEach((w) => {
      w.onmessage = (e: MessageEvent) => {
        const { chunkX, chunkZ, positions, colors, indices } = e.data as {
          chunkX: number;
          chunkZ: number;
          positions: Float32Array;
          colors: Float32Array;
          indices: Uint32Array;
        };

        const key = chunkKey(chunkX, chunkZ);
        inFlightRef.current.delete(key);

        // Chunk may have been discarded while worker was busy
        if (chunksRef.current.has(key)) return;

        // Build BufferGeometry from raw arrays
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
        geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
        geo.setIndex(new THREE.BufferAttribute(indices, 1));
        geo.computeVertexNormals();

        const mesh = new THREE.Mesh(geo, material);
        mesh.position.set(chunkX * CHUNK_SIZE, 0, chunkZ * CHUNK_SIZE);
        mesh.receiveShadow = true;
        mesh.frustumCulled = true;

        scene.add(mesh);
        chunksRef.current.set(key, { mesh });

        // Signal when enough initial chunks are loaded
        if (!initialReadyFiredRef.current && chunksRef.current.size >= INITIAL_CHUNKS_NEEDED) {
          initialReadyFiredRef.current = true;
          onInitialChunksLoaded?.();
        }
      };
    });

    return () => {
      workers.forEach((w) => w.terminate());
      workersRef.current = [];
    };
  }, [scene, onInitialChunksLoaded]);

  // ── Request a chunk from the worker pool ────────────────────────────────
  const requestChunk = useCallback((cx: number, cz: number) => {
    const key = chunkKey(cx, cz);
    if (chunksRef.current.has(key) || inFlightRef.current.has(key)) return;
    inFlightRef.current.add(key);

    const workers = workersRef.current;
    if (workers.length === 0) return;

    const idx = workerIdxRef.current % workers.length;
    workerIdxRef.current++;

    workers[idx].postMessage({
      chunkX: cx,
      chunkZ: cz,
      chunkSize: CHUNK_SIZE,
      segments: CHUNK_SEGMENTS,
    });
  }, []);

  // ── Remove a chunk ──────────────────────────────────────────────────────
  const removeChunk = useCallback((key: string) => {
    const entry = chunksRef.current.get(key);
    if (!entry) return;
    scene.remove(entry.mesh);
    entry.mesh.geometry.dispose();
    chunksRef.current.delete(key);
    inFlightRef.current.delete(key);
  }, [scene]);

  // ── Cleanup on unmount ──────────────────────────────────────────────────
  useEffect(() => {
    return () => {
      chunksRef.current.forEach((entry) => {
        scene.remove(entry.mesh);
        entry.mesh.geometry.dispose();
      });
      chunksRef.current.clear();
      inFlightRef.current.clear();
    };
  }, [scene]);

  // ── Per-frame: decide which chunks to load/unload ───────────────────────
  useFrame(({ camera }) => {
    const camChunkX = Math.round(camera.position.x / CHUNK_SIZE);
    const camChunkZ = Math.round(camera.position.z / CHUNK_SIZE);

    const last = lastCamChunkRef.current;
    if (last && last.x === camChunkX && last.z === camChunkZ) return;
    lastCamChunkRef.current = { x: camChunkX, z: camChunkZ };

    // Which chunks should exist
    const needed = new Set<string>();
    const toRequest: { cx: number; cz: number; dist: number }[] = [];

    for (let dx = -VIEW_RADIUS; dx <= VIEW_RADIUS; dx++) {
      for (let dz = -VIEW_RADIUS; dz <= VIEW_RADIUS; dz++) {
        const cx = camChunkX + dx;
        const cz = camChunkZ + dz;
        const key = chunkKey(cx, cz);
        needed.add(key);
        if (!chunksRef.current.has(key) && !inFlightRef.current.has(key)) {
          toRequest.push({ cx, cz, dist: dx * dx + dz * dz });
        }
      }
    }

    // Remove out-of-range chunks
    const toRemove: string[] = [];
    chunksRef.current.forEach((_, key) => {
      if (!needed.has(key)) toRemove.push(key);
    });
    // Also cancel in-flight requests that are no longer needed
    inFlightRef.current.forEach((key) => {
      if (!needed.has(key)) inFlightRef.current.delete(key);
    });
    toRemove.forEach(removeChunk);

    // Request new chunks, closest first
    toRequest.sort((a, b) => a.dist - b.dist);
    for (const { cx, cz } of toRequest) {
      requestChunk(cx, cz);
    }
  });

  return null;
};

export default Terrain;
