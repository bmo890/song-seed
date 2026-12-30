import { sixteenBitSamples, type WavLayout } from "./wavHeader";

/**
 * The waves on the Line up page (2026-12-30): a layer is placed by eye to a few
 * milliseconds, so they are measured from the audio itself every 2 ms. The reel's stored
 * waves can't do it: 2048 points over a whole song, and on iPhone each point is a whole
 * 186 ms decoder buffer.
 *
 * `levels[0]` is the wave at `binMs`; every next level halves it, keeping the louder of
 * each pair, so drawing costs the same at any zoom and never loses a hit.
 */
export type LineUpWave = { binMs: number; durationMs: number; levels: Float32Array[] };

export const LINE_UP_BIN_MS = 2;
const SMALLEST_LEVEL = 256;

/** Loudest point first at 1, so a quiet layer reads as clearly as the song above it. */
export function buildLineUpWave(bins: Float32Array, binMs: number, durationMs: number): LineUpWave {
  let top = 0;
  for (let i = 0; i < bins.length; i += 1) if (bins[i] > top) top = bins[i];
  const first = new Float32Array(bins.length);
  if (top > 0) for (let i = 0; i < bins.length; i += 1) first[i] = bins[i] / top;
  const levels = [first];
  while (levels[levels.length - 1].length > SMALLEST_LEVEL) {
    const below = levels[levels.length - 1];
    const next = new Float32Array(Math.ceil(below.length / 2));
    for (let i = 0; i < next.length; i += 1) next[i] = Math.max(below[i * 2], below[i * 2 + 1] ?? 0);
    levels.push(next);
  }
  return { binMs, durationMs, levels };
}

/** The stored wave's 0..1 is loudness (−60..0 dB, curved); back to height, for the moment
 *  before the measured wave lands, so the picture sharpens without changing its shape. */
export function lineUpWaveFromStored(peaks: readonly number[], durationMs: number): LineUpWave | null {
  if (!peaks.length || durationMs <= 0) return null;
  const bins = new Float32Array(peaks.length);
  for (let i = 0; i < peaks.length; i += 1) {
    const db = Math.pow(Math.max(0, Math.min(1, peaks[i])), 1 / 1.15) * 60 - 60;
    bins[i] = db <= -59 ? 0 : Math.pow(10, db / 20);
  }
  return buildLineUpWave(bins, durationMs / peaks.length, durationMs);
}

/** Adds one run of whole WAV frames, the first of which is frame `firstFrame` of the file. */
export function addPcmPeaks(bins: Float32Array, bytes: Uint8Array, layout: WavLayout, firstFrame: number, binMs: number) {
  const { blockAlign, channels, bitsPerSample, sampleRate, sampleFormat } = layout;
  const frames = Math.floor(bytes.length / blockAlign);
  const width = bitsPerSample / 8;
  const floats = sampleFormat === "float" ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) : null;
  const framesPerBin = (sampleRate * binMs) / 1000;
  // Every second frame is plenty to see a hit, and half the work.
  const step = sampleRate >= 32000 ? 2 : 1;
  const whole = sixteenBitSamples(bytes, layout);
  if (whole) {
    let bin = Math.floor(firstFrame / framesPerBin);
    let frame = 0;
    while (frame < frames && bin < bins.length) {
      const end = Math.min(frames, Math.ceil((bin + 1) * framesPerBin) - firstFrame);
      let loudest = 0;
      for (; frame < end; frame += step) {
        for (let i = frame * channels, last = i + channels; i < last; i += 1) {
          const value = whole[i];
          if (value > loudest) loudest = value;
          else if (-value > loudest) loudest = -value;
        }
      }
      if (loudest / 32768 > bins[bin]) bins[bin] = loudest / 32768;
      bin += 1;
    }
    return;
  }
  for (let frame = 0; frame < frames; frame += step) {
    const bin = Math.floor((firstFrame + frame) / framesPerBin);
    if (bin >= bins.length) return;
    const at = frame * blockAlign;
    let loudest = 0;
    for (let channel = 0; channel < channels; channel += 1) {
      const from = at + channel * width;
      let value: number;
      if (floats) {
        value = floats.getFloat32(from, true);
      } else {
        // The top 16 bits are all a picture needs, at any depth.
        const high = from + width - 2;
        value = (((bytes[high] | (bytes[high + 1] << 8)) << 16) >> 16) / 32768;
      }
      if (value < 0) value = -value;
      if (value > loudest) loudest = value;
    }
    if (loudest > bins[bin]) bins[bin] = loudest;
  }
}

/** The loudest point of the wave between two moments, from the level that fits. */
export function lineUpPeak(wave: LineUpWave, fromMs: number, toMs: number): number {
  "worklet";
  if (toMs <= 0 || fromMs >= wave.durationMs) return 0;
  const { levels } = wave;
  let binMs = wave.binMs;
  let level = 0;
  while (level < levels.length - 1 && toMs - fromMs >= binMs * 8) {
    level += 1;
    binMs *= 2;
  }
  const bins = levels[level];
  const last = Math.min(bins.length - 1, Math.ceil(toMs / binMs) - 1);
  let loudest = 0;
  for (let i = Math.max(0, Math.floor(fromMs / binMs)); i <= last; i += 1) {
    if (bins[i] > loudest) loudest = bins[i];
  }
  return loudest;
}

/** A clear start of a note: this much louder than the moment before it. */
const CLEAR_RISE = 0.12;

/**
 * Match takes a tapped spot as it is; only the clear start of a note within reach of the
 * finger pulls it over (founder, 2026-12-30: "choose a specific part"). Nearest, not loudest.
 */
export function nearestNoteStart(wave: LineUpWave, atMs: number, reachMs: number): number {
  "worklet";
  const bins = wave.levels[0];
  const { binMs } = wave;
  // A stored wave's points are too wide to call the start of anything.
  if (binMs > 10) return atMs;
  const rise = (i: number) =>
    Math.max(bins[i] ?? 0, bins[i + 1] ?? 0) - Math.max(bins[i - 2] ?? 0, bins[i - 3] ?? 0, bins[i - 4] ?? 0);
  let best = atMs;
  let nearest = reachMs;
  const last = Math.min(bins.length - 1, Math.floor((atMs + reachMs) / binMs));
  for (let i = Math.max(0, Math.floor((atMs - reachMs) / binMs)); i <= last; i += 1) {
    const here = rise(i);
    if (here <= CLEAR_RISE || here < rise(i - 1) || here < rise(i + 1)) continue;
    const away = Math.abs(i * binMs - atMs);
    if (away < nearest) {
      nearest = away;
      best = i * binMs;
    }
  }
  return best;
}
