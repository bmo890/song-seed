import type { SongIdea, Workspace } from "../types";
import { getPlayableClipForIdea } from "./clipPresentation";
import { createHiddenDayMatcher, isIdeaInHiddenDays } from "./hiddenDayGroups";
import { getIdeaCreatedAt } from "./ideaSort";

/**
 * Sort by ear (founder, 2026-12-26): one idea plays, the collections wait as piles,
 * and each answer brings the next. This module holds what a session walks through,
 * what it did, and how each step is taken back; the screen only draws it.
 *
 * "Not sorted yet" means the musician never placed it (`placedAt`): it is where it
 * landed when it was recorded or imported. There is no Unsorted folder.
 */

/** What still waits for a place, oldest first: this collection's own ideas, or the
 *  whole workspace's. Hidden ideas stay hidden and what is on the Shelf stays there. */
export function ideasToSort(
  workspace: Workspace | null | undefined,
  collectionId: string | null,
  shelvedIdeaIds: ReadonlySet<string> = new Set()
): SongIdea[] {
  if (!workspace) return [];
  const hiddenIds = new Set(workspace.ideasListState?.hiddenIdeaIds ?? []);
  const hiddenDays = createHiddenDayMatcher(workspace.ideasListState?.hiddenDays);
  const hiddenDaysByCollection = new Map(
    workspace.collections.map((collection) => {
      for (const id of collection.ideasListState?.hiddenIdeaIds ?? []) hiddenIds.add(id);
      return [collection.id, createHiddenDayMatcher(collection.ideasListState?.hiddenDays)] as const;
    })
  );
  return workspace.ideas
    .filter((idea) => {
      if (collectionId && idea.collectionId !== collectionId) return false;
      if (idea.placedAt || idea.isDraft || shelvedIdeaIds.has(idea.id) || hiddenIds.has(idea.id)) return false;
      if (isIdeaInHiddenDays(hiddenDays, idea)) return false;
      const collectionDays = hiddenDaysByCollection.get(idea.collectionId);
      if (collectionDays && isIdeaInHiddenDays(collectionDays, idea)) return false;
      return getPlayableClipForIdea(idea) != null;
    })
    .sort((a, b) => getIdeaCreatedAt(a) - getIdeaCreatedAt(b) || a.id.localeCompare(b.id));
}

// ── Piles ────────────────────────────────────────────────────────────────────

/** Collections that wait as piles. The last place is the sketch pile's while a loose
 *  clip is up, so three always show and the fourth shows for a sketch. */
export const PILE_COUNT = 4;

/** The fullest collections, the one being sorted always among those that show. */
export function choosePiles(workspace: Workspace, collectionId: string | null): string[] {
  const counts = new Map<string, number>();
  for (const idea of workspace.ideas) counts.set(idea.collectionId, (counts.get(idea.collectionId) ?? 0) + 1);
  const ranked = workspace.collections
    .map((collection, index) => ({ id: collection.id, count: counts.get(collection.id) ?? 0, index }))
    .sort((a, b) => b.count - a.count || a.index - b.index)
    .map((entry) => entry.id);
  const piles = ranked.slice(0, PILE_COUNT);
  if (!collectionId || !ranked.includes(collectionId)) return piles;
  const at = piles.indexOf(collectionId);
  if (at >= 0 && at < PILE_COUNT - 1) return piles;
  // It takes the last place that always shows; the others keep theirs.
  const others = ranked.filter((id) => id !== collectionId);
  return [...others.slice(0, PILE_COUNT - 2), collectionId, ...others.slice(PILE_COUNT - 2)].slice(0, PILE_COUNT);
}

/**
 * A collection picked from the full list joins the piles for the session. With room
 * it goes last; otherwise it takes the place, among those that always show, of the
 * pile used longest ago, so the others stay where the hand expects them.
 */
export function joinPile(
  piles: readonly string[],
  collectionId: string,
  lastUsed: Readonly<Record<string, number>>,
  keepId: string | null = null
): string[] {
  const visible = PILE_COUNT - 1;
  const at = piles.indexOf(collectionId);
  if (at >= 0 && at < visible) return [...piles];
  const rest = piles.filter((id) => id !== collectionId);
  if (rest.length < visible) return [...rest, collectionId];
  let slot = -1;
  for (let i = visible - 1; i >= 0; i -= 1) {
    if (rest[i] === keepId) continue;
    if (slot < 0 || (lastUsed[rest[i]!] ?? 0) < (lastUsed[rest[slot]!] ?? 0)) slot = i;
  }
  if (slot < 0) slot = visible - 1;
  const displaced = rest[slot]!;
  const next = [...rest];
  next[slot] = collectionId;
  return [...next.slice(0, visible), displaced, ...next.slice(visible)].slice(0, PILE_COUNT);
}

// ── The session ──────────────────────────────────────────────────────────────

export type SortOutcome = "filed" | "kept" | "sketch" | "shelf" | "letGo" | "skipped";

export type SortStep = {
  ideaId: string;
  outcome: SortOutcome;
  /** The idea as it stood just before this step, and where. */
  before: SongIdea;
  workspaceId: string;
  /** Takes the step back in the library. Set by whoever did it. */
  revert: () => void | Promise<void>;
};

export type SortSession = {
  /** Every idea of the session, in the order it is met. `queue[steps.length]` is up. */
  queue: string[];
  steps: SortStep[];
  /** Each idea as it was when its card first came up, for its name and tags. */
  arrivals: Record<string, SongIdea>;
  startedAt: number;
  endedAt: number | null;
};

export function startSort(ideas: readonly SongIdea[], now: number): SortSession {
  return {
    queue: ideas.map((idea) => idea.id),
    steps: [],
    arrivals: Object.fromEntries(ideas.map((idea) => [idea.id, idea])),
    startedAt: now,
    endedAt: null,
  };
}

export function currentIdeaId(session: SortSession): string | null {
  return session.queue[session.steps.length] ?? null;
}

export function addStep(session: SortSession, step: SortStep, now: number): SortSession {
  if (currentIdeaId(session) !== step.ideaId) return session;
  const steps = [...session.steps, step];
  return { ...session, steps, endedAt: steps.length >= session.queue.length ? now : null };
}

/** An idea that is no longer there to sort leaves the queue without an answer. */
export function dropFromQueue(session: SortSession, ideaId: string, now: number): SortSession {
  const at = session.queue.indexOf(ideaId);
  if (at < session.steps.length) return session;
  const queue = session.queue.filter((id) => id !== ideaId);
  return { ...session, queue, endedAt: session.steps.length >= queue.length ? now : null };
}

/** The step leaves the log and its idea comes up again, whichever step it was. */
export function takeBackStep(session: SortSession, ideaId: string): SortSession {
  const at = session.steps.findIndex((step) => step.ideaId === ideaId);
  if (at < 0) return session;
  const steps = session.steps.filter((_, index) => index !== at);
  const queue = session.queue.filter((id) => id !== ideaId);
  queue.splice(steps.length, 0, ideaId);
  return { ...session, queue, steps, endedAt: null };
}

export type SortSummary = {
  total: number;
  minutes: number;
  placed: number;
  marked: number;
  shelf: number;
  letGo: number;
  skipped: number;
};

function tagsOf(idea: SongIdea): string {
  return idea.clips.map((clip) => `${clip.id}:${[...(clip.tags ?? [])].sort().join(",")}`).join("|");
}

/** Named or tagged while its card was up. */
export function wasMarked(arrival: SongIdea | undefined, later: SongIdea): boolean {
  return !!arrival && (arrival.title !== later.title || tagsOf(arrival) !== tagsOf(later));
}

export function sortSummary(session: SortSession): SortSummary {
  const count = (...outcomes: SortOutcome[]) =>
    session.steps.filter((step) => outcomes.includes(step.outcome)).length;
  return {
    total: session.steps.length,
    minutes: Math.round(((session.endedAt ?? session.startedAt) - session.startedAt) / 60_000),
    placed: count("filed", "kept", "sketch"),
    marked: session.steps.filter((step) => wasMarked(session.arrivals[step.ideaId], step.before)).length,
    shelf: count("shelf"),
    letGo: count("letGo"),
    skipped: count("skipped"),
  };
}

// ── Taking marks back ────────────────────────────────────────────────────────

/** The idea as it is now, unplaced (or placed) as it was, its unheard takes unheard
 *  again: filing counted as hearing it. */
export function withPlacementOf(live: SongIdea, before: SongIdea): SongIdea {
  const unheard = new Set(before.clips.filter((clip) => clip.unheard).map((clip) => clip.id));
  const { placedAt: _placedAt, ...rest } = live;
  return {
    ...rest,
    ...(before.placedAt ? { placedAt: before.placedAt } : null),
    clips: live.clips.map((clip) => (unheard.has(clip.id) && !clip.unheard ? { ...clip, unheard: true as const } : clip)),
  };
}

/** The idea as it is now, with the name and tags it arrived with. */
export function withNameAndTagsOf(live: SongIdea, arrival: SongIdea): SongIdea {
  if (!wasMarked(arrival, live)) return live;
  const clipById = new Map(arrival.clips.map((clip) => [clip.id, clip]));
  return {
    ...live,
    title: arrival.title,
    isTitleAutoGenerated: arrival.isTitleAutoGenerated,
    lastActivityAt: arrival.lastActivityAt,
    clips: live.clips.map((clip) => {
      const was = clipById.get(clip.id);
      if (!was) return clip;
      return { ...clip, title: was.title, isTitleAutoGenerated: was.isTitleAutoGenerated, tags: was.tags };
    }),
  };
}
