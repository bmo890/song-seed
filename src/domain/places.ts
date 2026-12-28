import type { ClipVersion, RecordedPlace, SongIdea, Workspace } from "../types";
import { getIdeaCreatedAt } from "./ideaSort";

/**
 * Where ideas happened (founder, 2026-12-28), as names only. The phone's position is
 * read once as a take starts, turned into a neighbourhood's name and let go: no
 * coordinates are ever stored, and a place never leaves in anything shared.
 */

/** Past this many metres the fix can't tell one neighbourhood from the next, so only
 *  the city is kept (Android's "Approximate", iPhone with Precise Location off). */
export const NEIGHBOURHOOD_ACCURACY_M = 800;

const NAME_MAX = 120;

export type AddressNames = {
  district?: string | null;
  city?: string | null;
  subregion?: string | null;
  region?: string | null;
};

function cleanName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const name = value.replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
  return name.length > 0 ? name : undefined;
}

/** The names worth keeping from an address, or null when there is nothing to call it. */
export function placeFromAddress(address: AddressNames | undefined, accuracyM: number | null): RecordedPlace | null {
  if (!address) return null;
  const precise = accuracyM != null && accuracyM <= NEIGHBOURHOOD_ACCURACY_M;
  const area = precise ? cleanName(address.district) : undefined;
  const city = cleanName(address.city) ?? cleanName(address.subregion) ?? cleanName(address.region);
  return normalizeRecordedPlace({ area, city }) ?? null;
}

/** Stored data, read back: names only, whatever else came with it. */
export function normalizeRecordedPlace(value: unknown): RecordedPlace | undefined {
  if (!value || typeof value !== "object") return undefined;
  const area = cleanName((value as RecordedPlace).area);
  const city = cleanName((value as RecordedPlace).city);
  if (!area && !city) return undefined;
  return { ...(area && area !== city ? { area } : null), ...(city ? { city } : null) };
}

export function placeKey(place: RecordedPlace): string {
  return JSON.stringify([place.area ?? "", place.city ?? ""]).toLocaleLowerCase();
}

/** "Florentin, Tel Aviv", or the one name there is. */
export function placeLabel(place: RecordedPlace): string {
  return [place.area, place.city].filter(Boolean).join(", ");
}

/** Where an idea began: the place of its earliest take that has one. */
export function ideaPlace(idea: SongIdea): RecordedPlace | undefined {
  let first: ClipVersion | undefined;
  for (const clip of idea.clips) {
    if (clip.place && (!first || clip.createdAt < first.createdAt)) first = clip;
  }
  return first?.place;
}

export type PlacedIdea = { idea: SongIdea; workspaceId: string; collectionTitle: string; at: number };
export type PlaceGroup = { key: string; place: RecordedPlace; ideas: PlacedIdea[]; lastAt: number };

/** Every place with its ideas, newest first; the place with the most ideas leads. */
export function describePlaces(workspaces: readonly Workspace[]): { places: PlaceGroup[]; withoutPlace: PlacedIdea[] } {
  const groups = new Map<string, PlaceGroup>();
  const withoutPlace: PlacedIdea[] = [];
  for (const workspace of workspaces) {
    if (workspace.isArchived) continue;
    const titles = new Map(workspace.collections.map((collection) => [collection.id, collection.title]));
    for (const idea of workspace.ideas) {
      if (idea.isDraft) continue;
      const item: PlacedIdea = {
        idea,
        workspaceId: workspace.id,
        collectionTitle: titles.get(idea.collectionId) ?? "",
        at: getIdeaCreatedAt(idea),
      };
      const place = ideaPlace(idea);
      if (!place) {
        // A sketch with nothing recorded happened nowhere yet.
        if (idea.clips.length > 0) withoutPlace.push(item);
        continue;
      }
      const key = placeKey(place);
      const group = groups.get(key);
      if (group) {
        group.ideas.push(item);
        group.lastAt = Math.max(group.lastAt, item.at);
      } else {
        groups.set(key, { key, place, ideas: [item], lastAt: item.at });
      }
    }
  }
  const newestFirst = (a: PlacedIdea, b: PlacedIdea) => b.at - a.at;
  const places = [...groups.values()].sort((a, b) => b.ideas.length - a.ideas.length || b.lastAt - a.lastAt);
  for (const group of places) group.ideas.sort(newestFirst);
  return { places, withoutPlace: withoutPlace.sort(newestFirst) };
}

/** The idea with none of its takes placed. Same object when there was nothing to drop. */
export function withoutPlaces(idea: SongIdea): SongIdea {
  if (!idea.clips.some((clip) => clip.place)) return idea;
  return {
    ...idea,
    clips: idea.clips.map((clip) => {
      if (!clip.place) return clip;
      const { place: _dropped, ...rest } = clip;
      return rest;
    }),
  };
}
