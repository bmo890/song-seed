import type { Collection } from "../types";

/**
 * Built-in covers (founder, 2026-12-29): every collection has a picture without anyone
 * choosing one, so the eye knows where it is. A collection stores the cover's name
 * (`collection.cover`); its own photo, when it has one, sits over it, so taking the photo
 * off brings the cover back. The drawings are ours (scripts/covers). Names are stored in
 * libraries: a cover may be redrawn or retired from this list, never renamed.
 */
export const COLLECTION_COVERS = [
  "bloom", "arcs", "waves", "lines", "quilt", "halves", "levels", "dots",
  "rays", "spiral", "trio", "turn", "zigzag", "sway", "swirl", "steps",
  "pipes", "strings", "pills", "glow", "knot", "warp", "stripe", "pebble",
] as const;

export type CollectionCoverName = (typeof COLLECTION_COVERS)[number];

export function isCollectionCover(value: unknown): value is CollectionCoverName {
  return (COLLECTION_COVERS as readonly unknown[]).includes(value);
}

function seedIndex(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return hash % COLLECTION_COVERS.length;
}

/** The cover a collection wears under its photo. One without a stored name (a page built
 *  on the fly, a cover since retired) still gets the same one every time. */
export function coverNameOf(collection: Pick<Collection, "id" | "cover">): CollectionCoverName {
  return isCollectionCover(collection.cover) ? collection.cover : COLLECTION_COVERS[seedIndex(collection.id)]!;
}

/** The cover for a new collection: one its workspace uses least, so none repeats until
 *  all are used. `seed` (the workspace) only decides where the round starts. */
export function nextCover(used: readonly (string | undefined)[], seed: string): CollectionCoverName {
  const uses = new Map<string, number>();
  for (const name of used) if (name) uses.set(name, (uses.get(name) ?? 0) + 1);
  const start = seedIndex(seed);
  let best: CollectionCoverName = COLLECTION_COVERS[start]!;
  for (let i = 1; i < COLLECTION_COVERS.length; i += 1) {
    const name = COLLECTION_COVERS[(start + i) % COLLECTION_COVERS.length]!;
    if ((uses.get(name) ?? 0) < (uses.get(best) ?? 0)) best = name;
  }
  return best;
}

/** The one after it: "Another", while a collection is being named. */
export function coverAfter(name: CollectionCoverName): CollectionCoverName {
  return COLLECTION_COVERS[(COLLECTION_COVERS.indexOf(name) + 1) % COLLECTION_COVERS.length]!;
}

/** Collections from before covers each get one. The ones that have a cover keep it. */
export function withCovers<T extends Pick<Collection, "cover">>(collections: T[], seed: string): T[] {
  if (collections.every((collection) => isCollectionCover(collection.cover))) return collections;
  const used: (string | undefined)[] = collections.map((collection) => collection.cover);
  return collections.map((collection) => {
    if (isCollectionCover(collection.cover)) return collection;
    const cover = nextCover(used, seed);
    used.push(cover);
    return { ...collection, cover };
  });
}
