import { heardThresholdMs, isIdeaUnheard, withClipHeard } from "../unheard";
import { buildRevisitModel } from "../revisit";
import type { SongIdea, Workspace } from "../../types";

const NOW = new Date(2026, 11, 26, 12).getTime();
const HOUR = 3600_000;

function clipIdea(id: string, createdAt: number, unheard = true): SongIdea {
  return {
    id, title: id, notes: "", status: "clip", completionPct: 0, kind: "clip", collectionId: "c1", createdAt,
    lastActivityAt: createdAt,
    clips: [{ id: `${id}-clip`, title: id, notes: "", createdAt, isPrimary: true, audioUri: `file://${id}.m4a`, durationMs: 20000, ...(unheard ? { unheard: true } : {}) }],
  } as SongIdea;
}

function model(ideas: SongIdea[], extra: Partial<Parameters<typeof buildRevisitModel>[0]> = {}) {
  const workspace = {
    id: "w1", title: "W", ideas,
    collections: [{ id: "c1", title: "Demos", workspaceId: "w1", createdAt: 0, updatedAt: 0, ideasListState: { hiddenIdeaIds: [], hiddenDays: [] } }],
    ideasListState: { hiddenIdeaIds: [], hiddenDays: [] },
  } as unknown as Workspace;
  return buildRevisitModel({
    workspaces: [workspace], activityEvents: [], excludedWorkspaceIds: [], excludedCollectionIds: [],
    hiddenCandidateIds: [], snoozedUntilById: {}, vaultExposureCountById: {}, vaultLastSeenAtById: {}, now: NOW, ...extra,
  });
}

it("needs five seconds, or most of a shorter clip", () => {
  expect(heardThresholdMs(60000)).toBe(5000);
  expect(heardThresholdMs(3000)).toBe(2400);
  expect(heardThresholdMs(undefined)).toBe(5000);
});

it("clears only the clip that was heard, and nothing when there is nothing to clear", () => {
  const idea = clipIdea("a", NOW);
  expect(isIdeaUnheard(idea)).toBe(true);
  const heard = withClipHeard(idea, "a-clip");
  expect(isIdeaUnheard(heard)).toBe(false);
  expect(withClipHeard(heard, "a-clip")).toBe(heard);
  expect(withClipHeard(idea, "other")).toBe(idea);
});

it("lists unheard clips oldest first, two on the page", () => {
  const { unheardItems, sections } = model([
    clipIdea("new", NOW - HOUR), clipIdea("old", NOW - 30 * 24 * HOUR), clipIdea("mid", NOW - 72 * HOUR), clipIdea("played", NOW - 48 * HOUR, false),
  ]);
  expect(unheardItems.map((item) => item.candidate.ideaId)).toEqual(["old", "mid", "new"]);
  expect(unheardItems[2]!.reason).toEqual({ kind: "recordedToday" });
  const section = sections.find((item) => item.key === "unheard")!;
  expect(section.items).toHaveLength(2);
  expect(section.totalCount).toBe(3);
});

it("keeps a clip played during the visit in its place, marked heard", () => {
  const { unheardItems } = model([clipIdea("a", NOW - 48 * HOUR, false), clipIdea("b", NOW - HOUR)], {
    unheardThisVisit: new Set(["w1:a", "w1:b"]),
  });
  expect(unheardItems.map((item) => [item.candidate.ideaId, item.reason.kind])).toEqual([["a", "heard"], ["b", "recordedToday"]]);
});

it("shows none when Customize turns Unheard off", () => {
  expect(model([clipIdea("a", NOW)], { enabledTags: { unheard: false } }).unheardItems).toEqual([]);
});
