jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock")
);
jest.mock("expo-audio", () => ({ createAudioPlayer: jest.fn(), setAudioModeAsync: jest.fn() }));
jest.mock("expo-document-picker", () => ({}));
jest.mock("expo-file-system/legacy", () => ({ documentDirectory: "file:///docs/", cacheDirectory: "file:///cache/" }));
jest.mock("expo-file-system", () => ({ documentDirectory: "file:///docs/", cacheDirectory: "file:///cache/" }));
jest.mock("expo-sharing", () => ({}));
jest.mock("expo-haptics", () => ({}));
jest.mock("../services/waveformAnalysis", () => ({}));
jest.mock("../services/audioStorage", () => ({}));
jest.mock("../services/manifestSync", () => ({ startManifestSync: jest.fn() }));
jest.mock("../state/shardedPersistStorage", () => ({
  createShardedPersistStorage: () => ({ getItem: () => null, setItem: jest.fn(), removeItem: jest.fn() }),
}));
jest.mock("../services/managedMedia", () => ({
  ...jest.requireActual("../services/managedMedia"),
  restoreFilesFromTrash: jest.fn(async () => undefined),
}));

import { addToSketch, fileIdeas, fileIntoNewCollection, loosenIdeas, sketchFrom } from "../services/tableActions";
import { useShelfStore } from "../state/useShelfStore";
import { useStore } from "../state/useStore";
import type { SongIdea } from "../types";

const OLD = Date.now() - 7 * 24 * 60 * 60 * 1000;

const idea = (id: string, collectionId: string, over: object = {}) => ({
  id,
  title: id,
  notes: "",
  status: "clip",
  completionPct: 0,
  kind: "clip",
  collectionId,
  createdAt: OLD,
  lastActivityAt: OLD,
  clips: [{ id: `${id}-take`, title: id, notes: "", createdAt: OLD, isPrimary: true, audioUri: `file:///${id}.m4a`, durationMs: 1000, unheard: true }],
  ...over,
});

const collection = (id: string, workspaceId: string) => ({
  id,
  title: id,
  workspaceId,
  parentCollectionId: null,
  createdAt: OLD,
  updatedAt: OLD,
  ideasListState: { hiddenIdeaIds: [], hiddenDays: [] },
});

const event = (ideaId: string) => ({ id: `e-${ideaId}`, at: OLD, workspaceId: "mine", collectionId: "ideas", ideaId, ideaKind: "clip", ideaTitle: ideaId, metric: "created", source: "recording" });

beforeEach(() => {
  useShelfStore.setState({ entries: [], departed: [] });
  useStore.setState({
    activeWorkspaceId: "mine",
    recentlyDeleted: [],
    clipClipboard: null,
    playlists: [{ id: "p", title: "p", createdAt: OLD, updatedAt: OLD, items: [{ id: "pi", ideaId: "porch", workspaceId: "mine", collectionId: "ideas" }] }],
    activityEvents: [event("porch"), event("rain")],
    workspaces: [
      {
        id: "mine",
        title: "mine",
        collections: [collection("ideas", "mine"), collection("demos", "mine")],
        ideas: [
          idea("porch", "ideas"),
          idea("rain", "ideas"),
          idea("harbour", "demos", {
            kind: "project",
            status: "seed",
            clips: [{ id: "harbour-1", title: "Take 1", notes: "", createdAt: OLD, isPrimary: true, audioUri: "file:///h.m4a", durationMs: 1000 }],
          }),
        ],
      },
      { id: "solo", title: "solo", collections: [collection("solo-ideas", "solo")], ideas: [] },
    ],
  } as never);
});

/** The library as it reads: a move stamps when, and spells out "not bookmarked". */
const library = () =>
  JSON.parse(
    JSON.stringify(useStore.getState().workspaces, (key, value) =>
      key === "updatedAt" || (key === "isBookmarked" && !value) ? undefined : value
    )
  );
const mine = () => useStore.getState().workspaces.find((workspace) => workspace.id === "mine")!;
const find = (id: string) => mine().ideas.find((entry: SongIdea) => entry.id === id);

describe("the Table's changes to the library", () => {
  it("files many at once, keeps them unheard, and puts everything back", async () => {
    const before = library();
    const revert = fileIdeas(["porch", "rain"], "mine", "demos")!;
    expect([find("porch")?.collectionId, find("rain")?.collectionId]).toEqual(["demos", "demos"]);
    expect(find("porch")?.clips[0]?.unheard).toBe(true);
    await revert();
    expect(library()).toEqual(before);
  });

  it("takes placed ideas out, back among the loose ones", async () => {
    fileIdeas(["porch"], "mine", "demos");
    const before = library();
    const revert = loosenIdeas(["porch"])!;
    expect(find("porch")?.collectionId).toBe("ideas");
    expect(find("porch")?.placedAt).toBeUndefined();
    await revert();
    expect(library()).toEqual(before);
  });

  it("makes a sketch without losing a take, and takes it back, twice", async () => {
    const before = library();
    for (let round = 0; round < 2; round += 1) {
      const revert = sketchFrom(["porch", "rain"], "made", "Porch rain")!;
      expect(find("made")?.kind).toBe("project");
      expect(find("made")?.clips).toHaveLength(2);
      expect(find("porch")).toBeUndefined();
      await revert();
      expect(find("made")).toBeUndefined();
      expect(library()).toEqual(before);
    }
  });

  it("adds clips to a sketch that is there, and takes them out again", async () => {
    const revert = (await addToSketch(["porch", "rain"], "harbour"))!;
    expect(find("harbour")?.clips).toHaveLength(3);
    await revert();
    expect(find("harbour")?.clips).toHaveLength(1);
    expect([find("porch")?.clips.length, find("rain")?.clips.length]).toEqual([1, 1]);
  });

  it("takes a new collection away with the move, unless something moved in", async () => {
    const made = fileIntoNewCollection(["porch"], "mine", "Slow")!;
    expect(find("porch")?.collectionId).toBe(made.collectionId);
    await made.revert();
    expect(mine().collections.some((entry) => entry.id === made.collectionId)).toBe(false);
    const again = fileIntoNewCollection(["porch"], "mine", "Slow")!;
    fileIdeas(["rain"], "mine", again.collectionId);
    await again.revert();
    expect(mine().collections.some((entry) => entry.id === again.collectionId)).toBe(true);
  });
});
