import type { SongIdea } from "../types";
import { getIdeaCreatedAt } from "./ideaSort";

/**
 * What a list of ideas is gathered under (founder, 2026-12-26): its dates, the
 * collection each one lives in (All ideas only), or the time of day it was
 * recorded. The sort still orders the ideas inside each group.
 */
export type IdeasGroup = "date" | "collection" | "timeOfDay";

const IDEAS_GROUPS: readonly IdeasGroup[] = ["date", "collection", "timeOfDay"];

export function isIdeasGroup(value: unknown): value is IdeasGroup {
  return typeof value === "string" && IDEAS_GROUPS.includes(value as IdeasGroup);
}

export type TimeOfDay = "lateNight" | "morning" | "afternoon" | "evening";

/** Local clock hours, the way people name them: the small hours belong to the
 *  night they follow, not to the next morning. */
export function timeOfDayOf(timestamp: number): TimeOfDay {
  const hour = new Date(timestamp).getHours();
  if (hour >= 22 || hour < 5) return "lateNight";
  if (hour < 12) return "morning";
  if (hour < 17) return "afternoon";
  return "evening";
}

/** When an idea started, not when it was last touched. */
export function ideaTimeOfDay(idea: SongIdea): TimeOfDay {
  return timeOfDayOf(getIdeaCreatedAt(idea));
}

export type IdeaGroupOf<T> = { key: string; ideas: T[] };

/** Gathers in list order; the fullest group leads, equal ones keep the order the
 *  list met them in. */
export function groupIdeasBy<T>(ideas: readonly T[], keyOf: (idea: T) => string): IdeaGroupOf<T>[] {
  const groups = new Map<string, T[]>();
  for (const idea of ideas) {
    const key = keyOf(idea);
    const group = groups.get(key);
    if (group) group.push(idea);
    else groups.set(key, [idea]);
  }
  return [...groups]
    .map(([key, grouped], index) => ({ key, ideas: grouped, index }))
    .sort((a, b) => b.ideas.length - a.ideas.length || a.index - b.index)
    .map(({ key, ideas: grouped }) => ({ key, ideas: grouped }));
}
