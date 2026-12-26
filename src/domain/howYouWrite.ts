import type { IdeaStatus, SongIdea, Workspace } from "../types";
import { timeOfDayOf, type TimeOfDay } from "./ideaGrouping";
import { isTitleAutoNamed } from "./titleNaming";

/**
 * "How you write" (founder-approved, 2026-12-26): a page in Activity that says plainly
 * what a library already shows about its writer. A mirror, never a tracker: no streaks,
 * no goals, no score, worked out on the phone and never sent. Each fact waits until
 * there is enough behind it to be true, and is left out (never zeroed) before that.
 */

/** Ideas with a known start before the page says anything. */
export const MIN_STARTED_IDEAS = 12;
/** Finished songs before "they began at night" is a pattern and not two songs. */
export const MIN_FINISHED_SONGS = 4;
/** Songs with a recorded finish before a typical length is one. */
export const MIN_TIMED_SONGS = 3;
/** Ideas picked up again on a later day before that is worth a line. */
export const MIN_RETURNED_IDEAS = 5;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The moment an idea first existed, or null when nobody knows: an import without its
 *  own date only says when it was brought in. */
export function ideaStartedAt(idea: SongIdea): number | null {
  let earliest: number | null = null;
  for (const clip of idea.clips) {
    const at = knownDate(clip);
    // An old recording added to a song later does not backdate the song (as getIdeaCreatedAt).
    if (at === null || (clip.importedAt && clip.importedAt > idea.createdAt)) continue;
    if (earliest === null || at < earliest) earliest = at;
  }
  return earliest ?? knownDate(idea);
}

function knownDate(entry: { createdAt: number; importedAt?: number; sourceCreatedAt?: number }): number | null {
  if (!entry.importedAt) return entry.createdAt;
  const at = entry.sourceCreatedAt;
  if (!at) return null;
  // A file dated exactly midnight carries a day, not a time.
  const date = new Date(at);
  return date.getHours() + date.getMinutes() + date.getSeconds() === 0 ? null : at;
}

/** `finishedAt` after a stage change: stamped on becoming a song, gone on leaving. A
 *  song finished before finishes were recorded stays undated rather than guessed. */
export function finishedAtFor(
  idea: Pick<SongIdea, "status" | "finishedAt">,
  next: IdeaStatus,
  now: number = Date.now()
): number | undefined {
  if (next !== "song") return undefined;
  return idea.status === "song" ? idea.finishedAt : now;
}

/** The ideas the page reads: yours, not a draft, inside Activity's chosen sources. */
export function ideasForHowYouWrite(
  workspaces: readonly Workspace[],
  excluded: { workspaceIds: readonly string[]; collectionIds: readonly string[] }
): SongIdea[] {
  const outCollections = new Set(excluded.collectionIds);
  const out: SongIdea[] = [];
  for (const workspace of workspaces) {
    if (excluded.workspaceIds.includes(workspace.id)) continue;
    const parentOf = new Map(workspace.collections.map((c) => [c.id, c.parentCollectionId ?? null]));
    const isOut = (collectionId: string) => {
      const seen = new Set<string>();
      let at: string | null = collectionId;
      while (at && !seen.has(at)) {
        if (outCollections.has(at)) return true;
        seen.add(at);
        at = parentOf.get(at) ?? null;
      }
      return false;
    };
    for (const idea of workspace.ideas) {
      if (idea.isDraft || isOut(idea.collectionId)) continue;
      out.push(idea);
    }
  }
  return out;
}

export function hasEnoughForHowYouWrite(ideas: readonly SongIdea[]): boolean {
  let known = 0;
  for (const idea of ideas) {
    if (ideaStartedAt(idea) !== null && ++known >= MIN_STARTED_IDEAS) return true;
  }
  return false;
}

export type Span = { unit: "days" | "weeks" | "months"; count: number };

/** A length the way a person says it: "about five weeks", never "34 days". */
export function roughSpan(ms: number): Span {
  const days = Math.max(1, Math.round(ms / DAY_MS));
  if (days < 14) return { unit: "days", count: days };
  if (days < 60) return { unit: "weeks", count: Math.round(days / 7) };
  return { unit: "months", count: Math.max(2, Math.round(days / 30.4)) };
}

export type HowYouWrite = {
  ideaCount: number;
  since: number;
  /** Fullest first; the shares add up to 100. */
  starts: { time: TimeOfDay; count: number; percent: number }[];
  /** `time` is null when no part of the day holds more than half. */
  finished: { total: number; count: number; time: TimeOfDay | null } | null;
  toSong: Span | null;
  returned: { count: number; total: number; mostlyNamed: boolean } | null;
};

export function describeHowYouWrite(ideas: readonly SongIdea[]): HowYouWrite | null {
  const started = ideas.flatMap((idea) => {
    const at = ideaStartedAt(idea);
    return at === null ? [] : [{ idea, at }];
  });
  if (started.length < MIN_STARTED_IDEAS) return null;

  const starts = countByTime(started.map((entry) => entry.at));
  const percents = wholePercents(starts.map((entry) => entry.count));

  const songs = started.filter(({ idea }) => idea.kind === "project" && idea.status === "song");
  const songTimes = countByTime(songs.map((entry) => entry.at));
  const lead = songTimes[0];
  const leads = !!lead && lead.count * 2 > songs.length;

  const lengths = songs
    .flatMap(({ idea, at }) => (idea.finishedAt && idea.finishedAt > at ? [idea.finishedAt - at] : []))
    .sort((a, b) => a - b);

  const back = started.filter(({ idea }) => cameBackTo(idea));
  const isNamed = ({ idea }: { idea: SongIdea }) => !isTitleAutoNamed(idea);
  const named = started.filter(isNamed).length;
  const backNamed = back.filter(isNamed).length;

  return {
    ideaCount: started.length,
    since: started.reduce((min, entry) => Math.min(min, entry.at), Number.POSITIVE_INFINITY),
    starts: starts.map((entry, index) => ({ ...entry, percent: percents[index]! })),
    finished:
      songs.length >= MIN_FINISHED_SONGS
        ? { total: songs.length, count: leads ? lead.count : 0, time: leads ? lead.time : null }
        : null,
    toSong: lengths.length >= MIN_TIMED_SONGS ? roughSpan(median(lengths)) : null,
    returned:
      back.length >= MIN_RETURNED_IDEAS
        ? {
            count: back.length,
            total: started.length,
            // Two in three named, and more than the library's own habit: a writer who
            // names everything has learned nothing from "mostly ones you named".
            mostlyNamed:
              backNamed * 3 >= back.length * 2 && backNamed / back.length >= named / started.length + 0.1,
          }
        : null,
  };
}

/** Worked on again on a later day than the one it arrived. */
function cameBackTo(idea: SongIdea): boolean {
  const arrived = Math.max(idea.createdAt, idea.importedAt ?? 0);
  return idea.lastActivityAt > arrived && dayKey(idea.lastActivityAt) !== dayKey(arrived);
}

function dayKey(at: number): string {
  return new Date(at).toDateString();
}

const TIMES: readonly TimeOfDay[] = ["lateNight", "morning", "afternoon", "evening"];

function countByTime(stamps: readonly number[]): { time: TimeOfDay; count: number }[] {
  const counts = new Map<TimeOfDay, number>(TIMES.map((time) => [time, 0]));
  for (const at of stamps) {
    const time = timeOfDayOf(at);
    counts.set(time, counts.get(time)! + 1);
  }
  return TIMES.map((time) => ({ time, count: counts.get(time)! })).sort((a, b) => b.count - a.count);
}

/** Whole percents that still add up to 100 (largest remainder). */
export function wholePercents(counts: readonly number[]): number[] {
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (total === 0) return counts.map(() => 0);
  const exact = counts.map((count) => (count / total) * 100);
  const whole = exact.map(Math.floor);
  let left = 100 - whole.reduce((sum, value) => sum + value, 0);
  const order = exact.map((value, index) => ({ index, rest: value - whole[index]! })).sort((a, b) => b.rest - a.rest);
  for (const { index } of order) {
    if (left <= 0) break;
    whole[index]! += 1;
    left -= 1;
  }
  return whole;
}

function median(sorted: readonly number[]): number {
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}
