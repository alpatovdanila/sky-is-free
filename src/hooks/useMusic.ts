import { useEffect, useRef, useCallback } from "react";

/**
 * Loops an audio file with crossfade between end and start.
 * Two AudioBufferSourceNodes alternate — as one fades out near the end,
 * the next fades in from the start, creating a seamless loop.
 */

const CROSSFADE_DURATION = 4; // seconds of crossfade overlap

export const useMusic = (url: string, volume = 0.35) => {
  const ctxRef = useRef<AudioContext | null>(null);
  const bufferRef = useRef<AudioBuffer | null>(null);
  const startedRef = useRef(false);
  const activeRef = useRef<{ source: AudioBufferSourceNode; gain: GainNode } | null>(null);
  const timerRef = useRef<number>(0);

  const scheduleNext = useCallback(() => {
    const ctx = ctxRef.current;
    const buffer = bufferRef.current;
    if (!ctx || !buffer) return;

    const duration = buffer.duration;
    const fadeStart = duration - CROSSFADE_DURATION;

    // Create new source + gain
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(gain).connect(ctx.destination);

    const now = ctx.currentTime;

    // Fade in
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(volume, now + CROSSFADE_DURATION);

    // Fade out old source
    if (activeRef.current) {
      const oldGain = activeRef.current.gain;
      oldGain.gain.setValueAtTime(volume, now);
      oldGain.gain.linearRampToValueAtTime(0, now + CROSSFADE_DURATION);
      // Stop old source after fade completes
      const oldSource = activeRef.current.source;
      setTimeout(() => {
        try { oldSource.stop(); } catch (_) { /* already stopped */ }
      }, CROSSFADE_DURATION * 1000 + 200);
    }

    source.start(0);
    activeRef.current = { source, gain };

    // Schedule the next crossfade before this one ends
    timerRef.current = window.setTimeout(() => {
      scheduleNext();
    }, (fadeStart - CROSSFADE_DURATION * 0.5) * 1000);
  }, [volume]);

  const init = useCallback(async () => {
    if (startedRef.current) return;
    startedRef.current = true;

    const ctx = new AudioContext();
    ctxRef.current = ctx;

    try {
      const response = await fetch(url);
      const arrayBuffer = await response.arrayBuffer();
      const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
      bufferRef.current = audioBuffer;
      scheduleNext();
    } catch (e) {
      console.error("Failed to load music:", e);
    }
  }, [url, scheduleNext]);

  useEffect(() => {
    const start = () => init();
    window.addEventListener("click", start, { once: true });
    window.addEventListener("keydown", start, { once: true });
    return () => {
      window.removeEventListener("click", start);
      window.removeEventListener("keydown", start);
      clearTimeout(timerRef.current);
      if (activeRef.current) {
        try { activeRef.current.source.stop(); } catch (_) { /* */ }
      }
      ctxRef.current?.close();
    };
  }, [init]);
};
