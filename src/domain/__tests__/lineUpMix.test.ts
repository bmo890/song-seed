import {
  addLineUpSamples, emptyLineUpSound, lineUpSoundAt, mixLineUpBlock, monoWavHeader, type LineUpSound,
} from "../lineUpMix";
import { parseWavLayout, planWavHeadCut } from "../wavHeader";

function wav(rate: number, channels: number, frames: number, at: (frame: number) => number) {
  const bytes = new Uint8Array(44 + frames * channels * 2);
  bytes.set(monoWavHeader(rate, frames * channels));
  const view = new DataView(bytes.buffer);
  view.setUint16(22, channels, true);
  view.setUint32(28, rate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  for (let i = 0; i < frames; i += 1) {
    for (let c = 0; c < channels; c += 1) view.setInt16(44 + (i * channels + c) * 2, at(i), true);
  }
  return bytes;
}
const hit = (rate: number, ms: number): LineUpSound => {
  const samples = new Int16Array(rate);
  samples[Math.round((ms * rate) / 1000)] = 10000;
  return { rate, samples };
};

describe("line up preview", () => {
  it("reads a WAV to half rate without moving it, in any runs", () => {
    const bytes = wav(48000, 2, 48000, (i) => (i >= 24000 ? 8000 : 0));
    const layout = parseWavLayout(bytes, bytes.length)!;
    const sound = emptyLineUpSound(layout);
    for (let at = 0; at < layout.dataBytes; at += 4000) {
      addLineUpSamples(sound, bytes.subarray(44 + at, 44 + at + 4000), layout, at / 4);
    }
    expect(sound.rate).toBe(24000);
    expect(sound.samples[11999]).toBe(0);
    expect(sound.samples[12000]).toBe(8000);
  });

  it("puts the layer exactly where it is placed, before or after the start, across blocks", () => {
    for (const offsetMs of [-300, -15, 0, 250]) {
      const parts = [
        { sound: hit(24000, 500), gainDb: 0, offsetMs: 0 },
        { sound: hit(24000, 500), gainDb: 0, offsetMs },
      ];
      const all: number[] = [];
      for (let start = 0; start < 24000; start += 1000) {
        const block = new Int16Array(1000);
        mixLineUpBlock(block, parts, 24000, start);
        all.push(...block);
      }
      expect(all[12000]).toBe(offsetMs === 0 ? 20000 : 10000);
      expect(all[12000 + offsetMs * 24]).toBe(offsetMs === 0 ? 20000 : 10000);
      expect(all.filter((v) => v !== 0)).toHaveLength(offsetMs === 0 ? 1 : 2);
    }
  });

  it("never wraps round when loud", () => {
    const loud = { rate: 1000, samples: new Int16Array(10).fill(30000) };
    const out = new Int16Array(10);
    mixLineUpBlock(out, [{ sound: loud, gainDb: 0, offsetMs: 0 }, { sound: loud, gainDb: 6, offsetMs: 0 }], 1000, 0);
    expect(out[5]).toBe(32767);
  });

  it("keeps time when the two were recorded at different rates", () => {
    const samples = new Int16Array(22050);
    samples.fill(9000, 11025);
    const moved = lineUpSoundAt({ rate: 22050, samples }, 24000);
    expect(moved.samples[11990]).toBe(0);
    expect(moved.samples[12002]).toBe(9000);
  });
});

describe("cutting a WAV's head in place", () => {
  it.each([15, 1, 333])("starts the file %d ms later, exactly", (cutMs) => {
    const bytes = wav(48000, 2, 48000, (i) => i % 30000);
    const layout = parseWavLayout(bytes, bytes.length)!;
    for (const { offset, bytes: patch } of planWavHeadCut(layout, cutMs)!) bytes.set(patch, offset);
    const cut = parseWavLayout(bytes.subarray(0, 4096 + cutMs * 192), bytes.length)!;
    expect(cut.dataBytes).toBe((48000 - cutMs * 48) * 4);
    expect(new DataView(bytes.buffer).getInt16(cut.dataStart, true)).toBe(cutMs * 48);
  });

  it("leaves the file alone when nothing, or everything, would be cut", () => {
    const bytes = wav(48000, 1, 4800, () => 1);
    const layout = parseWavLayout(bytes, bytes.length)!;
    expect(planWavHeadCut(layout, 0)).toBeNull();
    expect(planWavHeadCut(layout, 100)).toBeNull();
  });
});
