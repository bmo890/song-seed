import { buildPlayableQueueFromIdeas } from "../clipPresentation";
import type { ClipVersion, SongIdea } from "../../types";

// "Play all" on a collection (founder, 2026-12-26): one entry per card. A sketch
// gives its primary take; its other takes are only queued from inside the sketch.

function clip(id: string, over: Partial<ClipVersion> = {}): ClipVersion {
  return { id, title: id, notes: "", createdAt: 1, isPrimary: false, audioUri: `file:///${id}.m4a`, ...over } as ClipVersion;
}

function idea(id: string, kind: "clip" | "project", clips: ClipVersion[]): SongIdea {
  return { id, kind, title: id, clips, collectionId: "c1" } as unknown as SongIdea;
}

describe("Play all queue for a collection", () => {
  it("queues one take per card: a sketch's primary, never its other takes", () => {
    const queue = buildPlayableQueueFromIdeas([
      idea("loose-1", "clip", [clip("l1", { isPrimary: true })]),
      idea("sketch", "project", [clip("old-a"), clip("main", { isPrimary: true }), clip("old-b", { parentClipId: "main" })]),
      idea("loose-2", "clip", [clip("l2", { isPrimary: true })]),
    ]);
    expect(queue).toEqual([
      { ideaId: "loose-1", clipId: "l1" },
      { ideaId: "sketch", clipId: "main" },
      { ideaId: "loose-2", clipId: "l2" },
    ]);
  });

  it("still gives one take when a sketch marks several, or none, as primary", () => {
    const several = buildPlayableQueueFromIdeas([
      idea("s", "project", [clip("a", { isPrimary: true }), clip("b", { isPrimary: true })]),
    ]);
    const none = buildPlayableQueueFromIdeas([idea("s", "project", [clip("a"), clip("b")])]);
    expect(several).toEqual([{ ideaId: "s", clipId: "a" }]);
    expect(none).toEqual([{ ideaId: "s", clipId: "a" }]);
  });

  it("skips a card with nothing to play", () => {
    const queue = buildPlayableQueueFromIdeas([
      idea("empty", "project", []),
      idea("silent", "project", [clip("x", { isPrimary: true, audioUri: undefined })]),
    ]);
    expect(queue).toEqual([]);
  });
});
