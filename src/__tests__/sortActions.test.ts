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

import { addIdeaToSketch, fileIdea, letIdeaGo, restoreNameAndTags, shelveIdea } from "../services/sortActions";
import { appActions } from "../state/actions";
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

const find = (id: string) => {
  for (const workspace of useStore.getState().workspaces) {
    const found = workspace.ideas.find((candidate) => candidate.id === id);
    if (found) return { workspaceId: workspace.id, idea: found as SongIdea };
  }
  return null;
};
const placeOf = (id: string) => {
  const at = find(id);
  const state = useStore.getState();
  return {
    workspace: at?.workspaceId,
    collection: at?.idea.collectionId,
    placed: !!at?.idea.placedAt,
    unheard: !!at?.idea.clips[0]?.unheard,
    updated: at?.idea.lastActivityAt,
    event: state.activityEvents.find((entry) => entry.ideaId === id)?.collectionId,
    playlist: state.playlists[0]?.items[0]?.collectionId,
  };
};
const UNTOUCHED = { workspace: "mine", collection: "ideas", placed: false, unheard: true, updated: OLD, event: "ideas", playlist: "ideas" };

describe("Sort by ear, on the library", () => {
  it("files into a collection, dates untouched, and takes it back whole", async () => {
    const revert = fileIdea("porch", "mine", "demos");
    expect(placeOf("porch")).toEqual({ ...UNTOUCHED, collection: "demos", placed: true, unheard: false, event: "demos", playlist: "demos" });
    await revert?.();
    expect(placeOf("porch")).toEqual(UNTOUCHED);
  });

  it("files into another workspace and back", async () => {
    const revert = fileIdea("porch", "solo", "solo-ideas");
    expect(placeOf("porch")).toMatchObject({ workspace: "solo", collection: "solo-ideas", placed: true, event: "solo-ideas" });
    await revert?.();
    expect(placeOf("porch")).toEqual(UNTOUCHED);
  });

  it("its own collection keeps it there, placed", async () => {
    const revert = fileIdea("porch", "mine", "ideas");
    expect(placeOf("porch")).toEqual({ ...UNTOUCHED, placed: true, unheard: false });
    await revert?.();
    expect(placeOf("porch")).toEqual(UNTOUCHED);
  });

  it("shelves, and an undone shelving leaves the Shelf as it was", async () => {
    const revert = shelveIdea("porch");
    expect(useShelfStore.getState().entries.map((entry) => entry.id)).toEqual(["porch"]);
    await revert?.();
    expect(useShelfStore.getState()).toMatchObject({ entries: [], departed: [] });
    expect(placeOf("porch")).toEqual(UNTOUCHED);
  });

  it("lets go to Recently deleted, and brings it back", async () => {
    const revert = letIdeaGo("porch");
    expect(find("porch")).toBeNull();
    expect(useStore.getState().recentlyDeleted).toHaveLength(1);
    await revert?.();
    expect(useStore.getState().recentlyDeleted).toHaveLength(0);
    expect(placeOf("porch")).toMatchObject({ collection: "ideas", placed: false });
  });

  it("adds a clip to a sketch as a take without touching the clipboard, and undoes it", async () => {
    const held = { sourceWorkspaceId: "mine", clipIds: ["rain"], mode: "copy", itemType: "clip", from: "list" };
    useStore.setState({ clipClipboard: held } as never);
    const revert = await addIdeaToSketch("porch", "harbour");
    expect(find("porch")).toBeNull();
    expect(find("harbour")?.idea.clips.map((clip) => clip.id)).toEqual(["porch-take", "harbour-1"]);
    expect(useStore.getState().clipClipboard).toEqual(held);
    await revert?.();
    expect(placeOf("porch")).toEqual(UNTOUCHED);
    expect(find("harbour")?.idea).toMatchObject({ lastActivityAt: OLD, clips: [{ id: "harbour-1", isPrimary: true }] });
  });

  it("puts back the name and tags an idea arrived with", () => {
    const arrival = find("porch")!.idea;
    useStore.getState().renameIdea("porch", "Porch light");
    useStore.getState().setClipTags("porch", "porch-take", ["verse"]);
    restoreNameAndTags(arrival);
    expect(find("porch")!.idea).toMatchObject({ title: "porch", lastActivityAt: OLD });
    expect(find("porch")!.idea.clips[0]!.tags ?? []).toEqual([]);
  });

  it("a clip's photo goes to a sketch without one, and comes back with Undo", async () => {
    const photo = { uri: "file:///docs/songnook/audio/photos/porch.jpg", thumbUri: "file:///docs/songnook/audio/photos/porch-small.jpg", addedAt: 1 };
    expect(appActions.setIdeaPhoto("porch", photo)).toBe(true);
    // A photo is not work on the music: the idea keeps its date.
    expect(find("porch")?.idea).toMatchObject({ photo, lastActivityAt: OLD });
    const revert = await addIdeaToSketch("porch", "harbour");
    expect(find("harbour")?.idea.photo).toEqual(photo);
    await revert?.();
    expect(find("porch")?.idea.photo).toEqual(photo);
    expect(find("harbour")?.idea.photo).toBeUndefined();
    expect(appActions.setIdeaPhoto("porch", undefined)).toBe(true);
    expect(find("porch")?.idea.photo).toBeUndefined();
    expect(appActions.setIdeaPhoto("gone", photo)).toBe(false);
  });
});
