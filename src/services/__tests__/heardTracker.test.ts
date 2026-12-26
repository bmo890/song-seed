jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock")
);
jest.mock("expo-audio", () => ({ createAudioPlayer: jest.fn(), setAudioModeAsync: jest.fn() }));
jest.mock("expo-document-picker", () => ({}));
jest.mock("expo-file-system/legacy", () => ({ documentDirectory: "file:///docs/", cacheDirectory: "file:///cache/" }));
jest.mock("expo-file-system", () => ({ documentDirectory: "file:///docs/", cacheDirectory: "file:///cache/" }));
jest.mock("expo-sharing", () => ({}));
jest.mock("expo-haptics", () => ({}));
jest.mock("../waveformAnalysis", () => ({}));
jest.mock("../audioStorage", () => ({}));

import { useStore } from "../../state/useStore";
import { startHeardTracker } from "../heardTracker";

const OLD = 1_700_000_000_000;
const target = { ideaId: "a", clipId: "a1" };
let stop: () => void;

function idea() {
  return useStore.getState().workspaces[0]!.ideas[0]!;
}

beforeEach(() => {
  jest.useFakeTimers();
  useStore.setState({
    inlineTarget: null,
    inlineIsPlaying: false,
    playerTarget: null,
    playerIsPlaying: false,
    workspaces: [
      {
        id: "w",
        title: "W",
        collections: [],
        ideas: [
          {
            id: "a", title: "a", notes: "", status: "clip", completionPct: 0, kind: "clip", collectionId: "c",
            createdAt: OLD, lastActivityAt: OLD,
            clips: [{ id: "a1", title: "a", notes: "", createdAt: OLD, isPrimary: true, durationMs: 60000, unheard: true }],
          },
        ],
      },
    ] as never,
  });
  stop = startHeardTracker();
});

afterEach(() => {
  stop();
  jest.useRealTimers();
});

it("marks a clip heard after five seconds of playing, without counting as work on it", () => {
  useStore.setState({ inlineTarget: target, inlineIsPlaying: true } as never);
  jest.advanceTimersByTime(4000);
  expect(idea().clips[0]!.unheard).toBe(true);
  jest.advanceTimersByTime(1100);
  expect(idea().clips[0]!.unheard).toBeUndefined();
  expect(idea().lastActivityAt).toBe(OLD);
});

it("adds up listening across a pause, and never counts the pause", () => {
  useStore.setState({ playerTarget: target, playerIsPlaying: true } as never);
  jest.advanceTimersByTime(3000);
  useStore.setState({ playerIsPlaying: false } as never);
  jest.advanceTimersByTime(60000);
  expect(idea().clips[0]!.unheard).toBe(true);
  useStore.setState({ playerIsPlaying: true } as never);
  jest.advanceTimersByTime(2100);
  expect(idea().clips[0]!.unheard).toBeUndefined();
});

it("starts over for another clip", () => {
  useStore.setState({ inlineTarget: target, inlineIsPlaying: true } as never);
  jest.advanceTimersByTime(3000);
  useStore.setState({ inlineTarget: { ideaId: "b", clipId: "b1" } } as never);
  jest.advanceTimersByTime(10000);
  expect(idea().clips[0]!.unheard).toBe(true);
});
