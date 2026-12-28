import {
  activityShade,
  activityVerb,
  buildActivityCountsByDay,
  getActivityEventsWithHistory,
  startOfActivityDay,
  withoutImportArrivals,
} from "../activity";
import type { ActivityEvent, SongIdea, Workspace } from "../../types";

const ARRIVED = new Date(2026, 11, 20, 15).getTime();
const RECORDED = new Date(2024, 4, 2, 23).getTime();
const LATER = new Date(2026, 11, 22, 10).getTime();

const idea = (over: Partial<SongIdea>) =>
  ({ id: "i", title: "A", kind: "clip", status: "clip", collectionId: "c", clips: [], createdAt: ARRIVED, ...over }) as SongIdea;
const library = (...ideas: SongIdea[]) =>
  [{ id: "w", title: "W", collections: [{ id: "c", title: "C" }], ideas }] as unknown as Workspace[];
const event = (over: Partial<ActivityEvent>): ActivityEvent => ({
  id: Math.random().toString(),
  at: ARRIVED,
  workspaceId: "w",
  collectionId: "c",
  ideaId: "i",
  ideaKind: "clip",
  ideaTitle: "A",
  clipId: null,
  metric: "created",
  source: "import",
  ...over,
});
const shown = (workspaces: Workspace[], events: ActivityEvent[]) =>
  withoutImportArrivals(getActivityEventsWithHistory(workspaces, events), workspaces);

describe("imports in Activity", () => {
  it("never count on the day they arrived, logged or rebuilt from the library", () => {
    const workspaces = library(idea({ importedAt: ARRIVED }));
    expect(shown(workspaces, [event({})])).toEqual([]);
    expect(shown(workspaces, [])).toEqual([]);
  });

  it("stay out for a whole batch, whose dates step by a millisecond", () => {
    expect(shown(library(idea({ importedAt: ARRIVED, createdAt: ARRIVED + 199 })), [event({ at: ARRIVED + 199 })])).toEqual([]);
  });

  it("stay on the day they were recorded when they kept that date", () => {
    const workspaces = library(idea({ importedAt: ARRIVED, sourceCreatedAt: RECORDED, createdAt: RECORDED }));
    expect(shown(workspaces, [event({ at: RECORDED })]).map((e) => e.at)).toEqual([RECORDED]);
    expect(shown(workspaces, []).map((e) => e.at)).toEqual([RECORDED]);
  });

  it("count once they are worked on", () => {
    const workspaces = library(idea({ importedAt: ARRIVED }));
    const edit = event({ at: LATER, metric: "updated", source: "audio-edit" });
    expect(shown(workspaces, [event({}), edit]).map((e) => e.at)).toEqual([LATER]);
  });

  it("leave a file added to a sketch out, and the sketch's own work in", () => {
    const workspaces = library(idea({ kind: "project", status: "seed", createdAt: RECORDED, lastActivityAt: RECORDED }));
    const added = event({ metric: "updated", ideaKind: "song" });
    const made = event({ at: RECORDED, source: "song-save", ideaKind: "song" });
    expect(shown(workspaces, [added, made]).map((e) => e.source)).toEqual(["song-save"]);
  });

  it("never touch a recording", () => {
    const workspaces = library(idea({}));
    expect(shown(workspaces, [event({ source: "recording" })])).toHaveLength(1);
  });
});

describe("the grid's counts", () => {
  it("count ideas, not saves", () => {
    const saves = Array.from({ length: 8 }, (_, i) => event({ at: LATER + i, metric: "updated", source: "lyrics-save" }));
    const counts = buildActivityCountsByDay([...saves, event({ at: LATER, ideaId: "other", source: "recording" })]);
    expect(counts.get(startOfActivityDay(LATER))).toBe(2);
  });

  it("wear a shade that never depends on another day", () => {
    expect([0, 1, 2, 3, 4, 7, 8, 200].map(activityShade)).toEqual([0, 1, 2, 2, 3, 3, 4, 4]);
  });
});

describe("the card's word", () => {
  const verb = (latestSource: ActivityEvent["source"], latestMetric: "created" | "updated", ideaKind: "song" | "clip" = "clip") =>
    activityVerb({ latestSource, latestMetric, ideaKind });
  it("says recorded only for what was recorded", () => {
    expect(verb("recording", "created")).toBe("recorded");
    expect(verb("recording", "updated", "song")).toBe("recorded");
    expect(verb("import", "created")).toBe("recorded");
    expect(verb("history-seed", "created")).toBe("recorded");
    expect(verb("history-seed", "created", "song")).toBe("created");
    expect(verb("song-save", "created", "song")).toBe("created");
    expect(verb("audio-edit", "created")).toBe("created");
    expect(verb("lyrics-save", "updated", "song")).toBe("edited");
  });
});
