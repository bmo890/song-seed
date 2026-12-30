import { monoWavHeader } from "../../domain/lineUpMix";
import { parseWavLayout } from "../../domain/wavHeader";
import { trustedGuideStartShiftMs } from "../../domain/guideStart";
import type { ClipVersion } from "../../types";

const mockFiles = new Map<string, Uint8Array>();
const mockDecode = jest.fn();
jest.mock("react-native", () => ({ Platform: { OS: "android" } }));
jest.mock("../persistLog", () => ({ persistLog: jest.fn() }));
jest.mock("../../../modules/songnook-pitch-shift", () => ({
  __esModule: true,
  default: { decodeToWav: (request: unknown) => mockDecode(request) },
}));
jest.mock("expo-file-system/legacy", () => ({
  deleteAsync: jest.fn(async (uri: string) => void mockFiles.delete(uri)),
}));
jest.mock("expo-file-system", () => ({
  File: class {
    mockUri: string;
    constructor(mockUri: string) { this.mockUri = mockUri; }
    open() {
      const bytes = mockFiles.get(this.mockUri)!;
      return {
        offset: 0,
        size: bytes.length,
        readBytes(n: number) { return bytes.slice(this.offset, this.offset + n); },
        writeBytes(chunk: Uint8Array) { bytes.set(chunk, this.offset); },
        close() {},
      };
    }
  },
}));

import { cutMixInputHeads, EXACT_MIX_MARK, mixHasLateLayer } from "../mixInputHeads";

const input = (inputUri: string, offsetMs: number) => ({ inputUri, offsetMs, gainDb: 0, tonePreset: "neutral" });

beforeEach(() => {
  mockFiles.clear();
  mockDecode.mockReset().mockImplementation(async () => {
    const bytes = new Uint8Array(44 + 96000);
    bytes.set(monoWavHeader(48000, 48000));
    mockFiles.set("wav", bytes);
    return { outputUri: "wav" };
  });
});

it("cuts an early layer itself, so the mixer never clips a compressed file", async () => {
  const { inputs, release } = await cutMixInputHeads([input("song.m4a", 0), input("layer.m4a", -15), input("late.m4a", 40)]);
  expect(inputs.map((i) => [i.inputUri, i.offsetMs])).toEqual([["song.m4a", 0], ["wav", 0], ["late.m4a", 40]]);
  const bytes = mockFiles.get("wav")!;
  expect(parseWavLayout(bytes, bytes.length)!.dataBytes).toBe(96000 - 15 * 48 * 2);
  release();
  expect(mockFiles.size).toBe(0);
});

it("still makes the mix when the layer can't be read", async () => {
  mockDecode.mockRejectedValue(new Error("no"));
  expect((await cutMixInputHeads([input("layer.m4a", -15)])).inputs).toEqual([input("layer.m4a", -15)]);
});

it("makes an old mix again only when nobody placed its layers by ear", () => {
  const clip = (offsetMs: number, recordedOffsetMs: number, uri = "c-preview-1.m4a") =>
    ({ overdub: { renderedMixUri: uri, stems: [{ audioUri: "a", isMuted: false, offsetMs, recordedOffsetMs }] } }) as unknown as ClipVersion;
  expect(mixHasLateLayer(clip(-15, -15), "android")).toBe(true);
  expect(mixHasLateLayer(clip(-60, -15), "android")).toBe(false);
  expect(mixHasLateLayer(clip(0, 0), "android")).toBe(false);
  expect(mixHasLateLayer(clip(-15, -15, `c${EXACT_MIX_MARK}1.m4a`), "android")).toBe(false);
  expect(mixHasLateLayer(clip(-15, -15), "ios")).toBe(false);
});

it("trusts a small second reading of the song's start, on Android", () => {
  expect(trustedGuideStartShiftMs(-28.4, "android")).toBe(-28);
  expect(trustedGuideStartShiftMs(-400, "android")).toBe(0);
  expect(trustedGuideStartShiftMs(null, "android")).toBe(0);
  expect(trustedGuideStartShiftMs(-28, "ios")).toBe(0);
});
