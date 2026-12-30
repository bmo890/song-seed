import { addPcmPeaks, buildLineUpWave, lineUpPeak, lineUpWaveFromStored, nearestNoteStart } from "../lineUpWave";
import type { WavLayout } from "../wavHeader";

const RATE = 48000;
const layoutOf = (bits: 16 | 24 | 32, float = false, channels = 2): WavLayout => ({
  dataStart: 44, dataBytes: 0, sampleRate: RATE, channels, bitsPerSample: bits,
  blockAlign: (channels * bits) / 8, sampleFormat: float ? "float" : "int",
});

/** One second of quiet with a single hit at `hitMs`, on the second channel only. */
function pcm(layout: WavLayout, hitMs: number, value: number) {
  const bytes = new Uint8Array(RATE * layout.blockAlign);
  const view = new DataView(bytes.buffer);
  const first = Math.round((hitMs * RATE) / 1000);
  for (let frame = first; frame < first + 48; frame += 1) {
    const at = frame * layout.blockAlign + layout.bitsPerSample / 8;
    if (layout.sampleFormat === "float") view.setFloat32(at, value, true);
    else if (layout.bitsPerSample === 24) {
      const n = Math.round(value * 8388607);
      bytes[at] = n & 255; bytes[at + 1] = (n >> 8) & 255; bytes[at + 2] = (n >> 16) & 255;
    } else if (layout.bitsPerSample === 32) view.setInt32(at, Math.round(value * 2147483647), true);
    else view.setInt16(at, Math.round(value * 32767), true);
  }
  return bytes;
}

describe("line up waves", () => {
  it.each([[layoutOf(16)], [layoutOf(24)], [layoutOf(32)], [layoutOf(32, true)]])(
    "finds a hit where it is, in any kind of WAV (%#)",
    (layout) => {
      const bins = new Float32Array(500);
      addPcmPeaks(bins, pcm(layout, 400, -0.5), layout, 0, 2);
      expect(bins[199]).toBe(0);
      expect(bins[200]).toBeCloseTo(0.5, 2);
      expect(bins[201]).toBe(0);
    }
  );

  it("gives the same wave however the file is cut into runs", () => {
    const layout = layoutOf(24);
    const bytes = pcm(layout, 333, 0.8);
    const whole = new Float32Array(500);
    addPcmPeaks(whole, bytes, layout, 0, 2);
    const cut = new Float32Array(500);
    const run = 5000 * layout.blockAlign;
    for (let at = 0; at < bytes.length; at += run) {
      addPcmPeaks(cut, bytes.subarray(at, at + run), layout, at / layout.blockAlign, 2);
    }
    expect(Array.from(cut)).toEqual(Array.from(whole));
  });

  it("never loses a hit at any zoom", () => {
    const bins = new Float32Array(5000);
    bins[1234] = 0.4;
    const wave = buildLineUpWave(bins, 2, 10_000);
    for (const width of [2, 8, 40, 300, 5000]) {
      const from = Math.floor(2468 / width) * width;
      expect(lineUpPeak(wave, from, from + width)).toBe(1);
    }
    expect(lineUpPeak(wave, 2480, 2500)).toBe(0);
    expect(lineUpPeak(wave, -50, 0)).toBe(0);
    expect(lineUpPeak(wave, 10_000, 10_100)).toBe(0);
  });

  it("silence stays flat", () => {
    expect(lineUpPeak(buildLineUpWave(new Float32Array(50), 2, 100), 0, 100)).toBe(0);
  });

  it("draws the stored wave until the measured one lands", () => {
    const wave = lineUpWaveFromStored([0.004, 1, 0.5], 300)!;
    expect(wave.binMs).toBe(100);
    expect(wave.levels[0][0]).toBe(0);
    expect(wave.levels[0][1]).toBe(1);
    expect(wave.levels[0][2]).toBeLessThan(0.1);
    expect(lineUpWaveFromStored([], 300)).toBeNull();
  });

  describe("a spot to match", () => {
    const bins = new Float32Array(1000);
    for (const [at, height] of [[200, 0.5], [230, 1]] as const) {
      for (let i = 0; i < 20; i += 1) bins[at + i] = height * Math.exp(-i / 6);
    }
    const wave = buildLineUpWave(bins, 2, 2000);
    it("takes the start of the nearest note, not the loudest", () => {
      expect(Math.abs(nearestNoteStart(wave, 408, 60) - 400)).toBeLessThanOrEqual(2);
    });
    it("leaves a spot alone when no note starts beside it", () => {
      expect(nearestNoteStart(wave, 1000, 40)).toBe(1000);
    });
    it("never guesses from the stored wave", () => {
      expect(nearestNoteStart(lineUpWaveFromStored([0.1, 1, 0.1], 300)!, 90, 50)).toBe(90);
    });
  });
});
