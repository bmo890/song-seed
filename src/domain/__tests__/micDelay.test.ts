import { parseMicDelays, rememberedDelayMs, withMeasuredDelay } from "../micDelay";

describe("the mic delay a phone was measured at", () => {
  it("is nothing until it was measured", () => {
    expect(rememberedDelayMs({}, "speaker")).toBe(0);
    expect(rememberedDelayMs({ speaker: [40] }, null)).toBe(0);
  });
  it("is the middle of the last five, so one odd measurement moves little", () => {
    let delays = {};
    for (const ms of [200, 60, 62, 58, 190, 61]) delays = withMeasuredDelay(delays, "speaker", ms);
    expect(delays).toEqual({ speaker: [60, 62, 58, 190, 61] });
    expect(rememberedDelayMs(delays, "speaker")).toBe(61);
  });
  it("keeps outputs apart and never learns from Bluetooth", () => {
    const delays = withMeasuredDelay({}, "speaker", 50);
    expect(rememberedDelayMs(delays, "wired_headset")).toBe(0);
    expect(withMeasuredDelay(delays, "bluetooth/a2dp", 50)).toBe(delays);
  });
  it("ignores a delay no microphone has", () => {
    expect(withMeasuredDelay({}, "speaker", 480)).toEqual({});
    expect(withMeasuredDelay({}, "speaker", NaN)).toEqual({});
  });
  it("reads back what was stored and shrugs at anything else", () => {
    expect(parseMicDelays('{"speaker":[50,"x",900],"other":3}')).toEqual({ speaker: [50] });
    expect(parseMicDelays("[1]")).toEqual({});
    expect(parseMicDelays("{")).toEqual({});
  });
});
