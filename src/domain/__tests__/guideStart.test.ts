import { lateCaptureStartMs, steadyStartEpochMs } from "../guideStart";

const read = (askedAt: number, tookMs: number, positionMs: number) => ({ askedAt, answeredAt: askedAt + tookMs, positionMs });

describe("when the song started under a layer", () => {
  it("takes the middle of the quick readings and drops the slow ones", () => {
    const readings = [read(3000, 2, 2001), read(3040, 90, 2041), read(3080, 0, 2083), read(3120, 2, 2121)];
    expect(steadyStartEpochMs(readings)).toBe(1000);
  });
  it("says nothing when the phone was busy throughout", () => {
    expect(steadyStartEpochMs([read(3000, 80, 2000), read(3100, 60, 2100), read(3200, 1, 2200)])).toBeNull();
  });
});

describe("when the microphone began", () => {
  it("moves the song further into the file by however late the guess was", () => {
    expect(lateCaptureStartMs(1060, 1000)).toBe(60);
    expect(lateCaptureStartMs(1000, 1000)).toBe(0);
  });
  it("leaves the layer alone when the phone never said", () => {
    expect(lateCaptureStartMs(1060, null)).toBe(0);
    expect(lateCaptureStartMs(9000, 1000)).toBe(0);
  });
});
