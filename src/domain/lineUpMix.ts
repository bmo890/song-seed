import { sixteenBitSamples, type WavLayout } from "./wavHeader";

/**
 * What the Line up page plays (2026-12-30). Every move used to wait for the whole song to
 * be mixed and compressed again; this keeps the song and the layer in memory, one channel
 * at half rate, and adds them together at the new place in a fraction of a second. For
 * placing only: the saved mix is still the full one.
 */
export type LineUpSound = { rate: number; samples: Int16Array };

/** Two frames become one, which also softens what half the rate can't carry. */
const FRAMES_PER_SAMPLE = 2;

export function emptyLineUpSound(layout: WavLayout): LineUpSound {
  const frames = Math.floor(layout.dataBytes / layout.blockAlign);
  return {
    rate: layout.sampleRate / FRAMES_PER_SAMPLE,
    samples: new Int16Array(Math.floor(frames / FRAMES_PER_SAMPLE)),
  };
}

/** Adds one run of whole WAV frames; `firstFrame` is even. */
export function addLineUpSamples(sound: LineUpSound, bytes: Uint8Array, layout: WavLayout, firstFrame: number) {
  const { blockAlign, channels, bitsPerSample, sampleFormat } = layout;
  const { samples } = sound;
  const width = bitsPerSample / 8;
  const floats = sampleFormat === "float" ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) : null;
  const values = FRAMES_PER_SAMPLE * channels;
  const pairBytes = FRAMES_PER_SAMPLE * blockAlign;
  let out = firstFrame / FRAMES_PER_SAMPLE;
  const whole = sixteenBitSamples(bytes, layout);
  if (whole && channels <= 2) {
    const last = Math.min(samples.length, out + Math.floor(bytes.length / pairBytes));
    if (channels === 1) for (let i = 0; out < last; out += 1, i += 2) samples[out] = (whole[i] + whole[i + 1]) / 2;
    else
      for (let i = 0; out < last; out += 1, i += 4)
        samples[out] = (whole[i] + whole[i + 1] + whole[i + 2] + whole[i + 3]) / 4;
    return;
  }
  for (let at = 0; at + pairBytes <= bytes.length && out < samples.length; at += pairBytes, out += 1) {
    let sum = 0;
    for (let i = 0; i < values; i += 1) {
      const from = at + i * width;
      if (floats) {
        sum += Math.max(-1, Math.min(1, floats.getFloat32(from, true))) * 32767;
      } else {
        const high = from + width - 2;
        sum += ((bytes[high] | (bytes[high + 1] << 8)) << 16) >> 16;
      }
    }
    samples[out] = sum / values;
  }
}

/** The same sound at another rate, so a 44.1 kHz layer sits right over a 48 kHz song. */
export function lineUpSoundAt(sound: LineUpSound, rate: number): LineUpSound {
  if (sound.rate === rate) return sound;
  const from = sound.samples;
  const step = sound.rate / rate;
  const samples = new Int16Array(Math.floor(from.length / step));
  for (let i = 0; i < samples.length; i += 1) {
    const at = i * step;
    const low = Math.floor(at);
    const a = from[low];
    samples[i] = a + ((from[low + 1] ?? a) - a) * (at - low);
  }
  return { rate, samples };
}

export type LineUpMixPart = { sound: LineUpSound; gainDb: number; offsetMs: number };

/** Mixes samples `start` to `start + out.length` of the page's timeline into `out`. Every
 *  part is already at `rate`. */
export function mixLineUpBlock(out: Int16Array, parts: readonly LineUpMixPart[], rate: number, start: number) {
  out.fill(0);
  for (const { sound, gainDb, offsetMs } of parts) {
    const { samples } = sound;
    const gain = Math.pow(10, gainDb / 20);
    const shift = start - Math.round((offsetMs * rate) / 1000);
    const last = Math.min(out.length, samples.length - shift);
    for (let i = Math.max(0, -shift); i < last; i += 1) {
      const value = out[i] + samples[i + shift] * gain;
      out[i] = value > 32767 ? 32767 : value < -32768 ? -32768 : value;
    }
  }
}

/** The 44 bytes before one channel of 16-bit samples. */
export function monoWavHeader(rate: number, sampleCount: number): Uint8Array {
  const header = new Uint8Array(44);
  const view = new DataView(header.buffer);
  const word = (at: number, text: string) => {
    for (let i = 0; i < 4; i += 1) header[at + i] = text.charCodeAt(i);
  };
  const dataBytes = sampleCount * 2;
  word(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  word(8, "WAVE");
  word(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  word(36, "data");
  view.setUint32(40, dataBytes, true);
  return header;
}
