import type { SongIdea, Workspace } from "../../types";
import {
  addStep,
  choosePiles,
  currentIdeaId,
  dropFromQueue,
  ideasToSort,
  joinPile,
  sortSummary,
  startSort,
  takeBackStep,
  withNameAndTagsOf,
  withPlacementOf,
  type SortOutcome,
  type SortSession,
} from "../sortByEar";

const idea = (id: string, over: Partial<SongIdea> = {}): SongIdea =>
  // Its take is as old as it is: an idea dates from its oldest take.
  ({
    id,
    title: id,
    notes: "",
    status: "clip",
    completionPct: 0,
    kind: "clip",
    collectionId: "c1",
    createdAt: 100,
    lastActivityAt: 100,
    clips: [{ id: `${id}-t`, title: id, notes: "", createdAt: over.createdAt ?? 100, isPrimary: true, audioUri: `${id}.m4a`, durationMs: 1000 }],
    ...over,
  }) as SongIdea;

const collection = (id: string, hiddenIdeaIds: string[] = []) => ({ id, title: id, ideasListState: { hiddenIdeaIds, hiddenDays: [] } });
const workspace = (ideas: SongIdea[], collections = [collection("c1"), collection("c2")]) =>
  ({ id: "w", title: "w", ideas, collections }) as unknown as Workspace;

describe("ideasToSort", () => {
  it("walks what was never placed, oldest first, clips and sketches alike", () => {
    const ideas = [
      idea("new", { createdAt: 300 }),
      idea("sketch", { createdAt: 200, kind: "project", collectionId: "c2" }),
      idea("old", { createdAt: 100 }),
      idea("placed", { placedAt: 5 }),
      idea("draft", { isDraft: true }),
      idea("shelved"),
      idea("silent", { clips: [] }),
      idea("hidden"),
    ];
    const ws = workspace(ideas, [collection("c1", ["hidden"]), collection("c2")]);
    expect(ideasToSort(ws, null, new Set(["shelved"])).map((i) => i.id)).toEqual(["old", "sketch", "new"]);
    expect(ideasToSort(ws, "c2").map((i) => i.id)).toEqual(["sketch"]);
    expect(ideasToSort(null, null)).toEqual([]);
  });
});

describe("piles", () => {
  const ids = ["a", "b", "c", "d", "e"];
  // a holds one idea, e holds five.
  const ws = workspace(
    ids.flatMap((id, n) => Array.from({ length: n + 1 }, (_, k) => idea(`${id}${k}`, { collectionId: id }))),
    ids.map((id) => collection(id))
  );

  it("shows the fullest, and always the collection being sorted", () => {
    expect(choosePiles(ws, null)).toEqual(["e", "d", "c", "b"]);
    expect(choosePiles(ws, "a")).toEqual(["e", "d", "a", "c"]);
    expect(choosePiles(ws, "b")).toEqual(["e", "d", "b", "c"]);
    expect(choosePiles(ws, "d")).toEqual(["e", "d", "c", "b"]);
  });

  it("a picked collection takes the longest-unused place and moves no other", () => {
    expect(joinPile(["e", "d", "c", "b"], "x", { e: 1, d: 5, c: 3 })).toEqual(["x", "d", "c", "e"]);
    expect(joinPile(["e", "d", "c", "b"], "x", {}, "c")).toEqual(["e", "x", "c", "d"]);
    expect(joinPile(["e", "d", "c", "b"], "b", {})).toEqual(["e", "d", "b", "c"]);
    expect(joinPile(["e", "d", "c", "b"], "d", {})).toEqual(["e", "d", "c", "b"]);
    expect(joinPile(["e"], "x", {})).toEqual(["e", "x"]);
  });
});

describe("a session", () => {
  const step = (session: SortSession, outcome: SortOutcome, before?: SongIdea, now = 0) => {
    const id = currentIdeaId(session)!;
    return addStep(session, { ideaId: id, outcome, before: before ?? idea(id), workspaceId: "w", revert: () => {} }, now);
  };

  it("counts what it did", () => {
    let session = startSort([idea("1"), idea("2"), idea("3"), idea("4"), idea("5")], 0);
    session = step(session, "filed", idea("1", { title: "Harbour" }));
    session = step(session, "kept");
    session = step(session, "shelf");
    session = step(session, "letGo");
    expect(session.endedAt).toBeNull();
    session = step(session, "skipped", undefined, 180_000);
    expect(currentIdeaId(session)).toBeNull();
    expect(sortSummary(session)).toEqual({ total: 5, minutes: 3, placed: 2, marked: 1, shelf: 1, letGo: 1, skipped: 1 });
  });

  it("takes back the last step, or an earlier one, and brings that idea up", () => {
    let session = startSort([idea("1"), idea("2"), idea("3"), idea("4")], 0);
    session = step(step(session, "letGo"), "filed");
    const last = takeBackStep(session, "2");
    expect(currentIdeaId(last)).toBe("2");
    expect(last.queue).toEqual(["1", "2", "3", "4"]);
    const earlier = takeBackStep(session, "1");
    expect(currentIdeaId(earlier)).toBe("1");
    expect(earlier.queue).toEqual(["2", "1", "3", "4"]);
    expect(earlier.steps.map((s) => s.ideaId)).toEqual(["2"]);
    expect(takeBackStep(session, "4")).toBe(session);
  });

  it("reopens when the last idea is taken back, and ignores an answer for another card", () => {
    let session = step(startSort([idea("1")], 0), "filed", undefined, 9);
    expect(session.endedAt).toBe(9);
    session = takeBackStep(session, "1");
    expect(session.endedAt).toBeNull();
    expect(addStep(session, { ideaId: "zz", outcome: "filed", before: idea("zz"), workspaceId: "w", revert: () => {} }, 1)).toBe(session);
  });

  it("an idea that is gone leaves the queue", () => {
    const session = startSort([idea("1"), idea("2")], 0);
    expect(currentIdeaId(dropFromQueue(session, "1", 1))).toBe("2");
    expect(dropFromQueue(dropFromQueue(session, "1", 1), "2", 7).endedAt).toBe(7);
  });
});

describe("taking marks back", () => {
  it("placement: unplaced and unheard again, everything newer kept", () => {
    const before = idea("a", { clips: [{ ...idea("a").clips[0]!, unheard: true }] });
    const live = idea("a", { title: "Named since", placedAt: 9 });
    const back = withPlacementOf(live, before);
    expect("placedAt" in back).toBe(false);
    expect(back.clips[0]!.unheard).toBe(true);
    expect(back.title).toBe("Named since");
    expect(withPlacementOf(live, idea("a", { placedAt: 4 })).placedAt).toBe(4);
  });

  it("name and tags: as they arrived, with the date they had", () => {
    const arrival = idea("a", { isTitleAutoGenerated: true });
    const live = idea("a", {
      title: "Harbour",
      lastActivityAt: 900,
      collectionId: "c2",
      clips: [{ ...arrival.clips[0]!, title: "Harbour", tags: ["verse"] }],
    });
    expect(withNameAndTagsOf(live, arrival)).toMatchObject({
      title: "a",
      isTitleAutoGenerated: true,
      lastActivityAt: 100,
      collectionId: "c2",
      clips: [{ title: "a" }],
    });
    expect(withNameAndTagsOf(live, arrival).clips[0]!.tags).toBeUndefined();
    expect(withNameAndTagsOf(arrival, arrival)).toBe(arrival);
  });
});
