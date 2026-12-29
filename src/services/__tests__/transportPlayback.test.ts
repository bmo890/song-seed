import { Platform } from "react-native";
import { replacePlaybackSource } from "../transportPlayback";

jest.mock("../audioSession", () => ({ activatePlaybackAudioSession: jest.fn(async () => {}) }));
jest.mock("../waveformAnalysis", () => ({ cancelActiveWaveformDecode: jest.fn() }));

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** An iPhone player: a swap leaves it unloaded until the new source is in. */
function fakePlayer() {
  const calls: string[] = [];
  const player = {
    isLoaded: true,
    pause: () => void calls.push("pause"),
    play: () => void calls.push(player.isLoaded ? "play" : "play too early"),
    seekTo: async () => void calls.push("seek"),
    replace: () => {
      calls.push("replace");
      player.isLoaded = false;
    },
  };
  return { player, calls };
}

describe("replacePlaybackSource", () => {
  const original = Platform.OS;
  const setOS = (os: string) => Object.defineProperty(Platform, "OS", { value: os, configurable: true });
  beforeEach(() => setOS("ios"));
  afterEach(() => setOS(original));

  it("plays the next clip only once iOS has swapped it in", async () => {
    const { player, calls } = fakePlayer();
    const run = replacePlaybackSource(player, "file:///next.m4a", true);
    await wait(60);
    expect(calls).toEqual(["replace", "seek"]);
    player.isLoaded = true;
    await run;
    expect(calls).toEqual(["replace", "seek", "play"]);
  });

  it("stays quiet when it was paused while the clip loaded", async () => {
    const { player, calls } = fakePlayer();
    let wanted = true;
    const run = replacePlaybackSource(player, "file:///next.m4a", true, { shouldStillPlay: () => wanted });
    await wait(30);
    wanted = false;
    player.isLoaded = true;
    await run;
    expect(calls).toEqual(["replace", "seek"]);
  });

  it("does not hold Android back, which queues the play itself", async () => {
    setOS("android");
    const { player, calls } = fakePlayer();
    await replacePlaybackSource(player, "file:///next.m4a", true);
    expect(calls).toHaveLength(3);
  });
});
