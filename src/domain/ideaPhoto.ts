import type { Collection, IdeaPhoto, SongIdea } from "../types";
import { coverNameOf, type CollectionCoverName } from "./collectionCovers";

/**
 * A photo per idea (founder, 2026-12-26): the napkin, the room, the guitar, kept
 * with the idea. Two files each: a small square for lists and the dock, and a
 * larger one opened only in the player and the photo sheet, so a list never
 * decodes a full photo. Pure rules; the files are made in services/ideaPhotos.ts.
 */

/** The list square, in pixels: a 52 pt slot at 3x, with room to spare. */
export const PHOTO_THUMB_PX = 200;
/** The longest edge of the copy the player shows. */
export const PHOTO_FULL_PX = 1600;

/** Stored data in, a usable photo or nothing out. A lost small copy falls back to
 *  the large one. */
export function sanitizeIdeaPhoto(value: unknown): IdeaPhoto | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { uri, thumbUri, addedAt } = value as Partial<IdeaPhoto>;
  if (typeof uri !== "string" || uri.length === 0) return undefined;
  return {
    uri,
    thumbUri: typeof thumbUri === "string" && thumbUri.length > 0 ? thumbUri : uri,
    addedAt: typeof addedAt === "number" && Number.isFinite(addedAt) && addedAt > 0 ? addedAt : 0,
  };
}

/** The files a photo holds: an idea's, or a collection's cover. */
export function ideaPhotoUris(holder: { photo?: IdeaPhoto }): string[] {
  if (!holder.photo) return [];
  return Array.from(new Set([holder.photo.uri, holder.photo.thumbUri]));
}

/**
 * The photo an idea shows as its own. Photos are for sketches and collections; a loose
 * clip wears only its play key, which is how the two are told apart (founder,
 * 2026-12-29). A clip given one before then keeps the file quietly: its player menu
 * still opens it to look at or remove, and a sketch made from the clip takes it on.
 */
export function shownPhotoOf(idea: Pick<SongIdea, "kind" | "photo"> | null | undefined): IdeaPhoto | undefined {
  return idea?.kind === "project" ? idea.photo : undefined;
}

/**
 * The picture that stands for an idea while it plays (founder, 2026-12-29), like an
 * album's art: a sketch's own photo, else what its collection wears, which is the
 * person's own cover or the built-in one (`builtIn`, a name). None (no collection found)
 * means the workspace's own artwork. One picture, never two: a playlist has no art of its
 * own and follows whatever is playing.
 * `coverOf` is the collection it came from, or null when it is the sketch's own.
 */
export type IdeaArt =
  | { photo: IdeaPhoto; builtIn?: undefined; coverOf: string | null }
  | { photo?: undefined; builtIn: CollectionCoverName; coverOf: string };

export function artForIdea(
  idea: Pick<SongIdea, "kind" | "photo" | "collectionId">,
  collections: readonly Pick<Collection, "id" | "photo" | "cover">[]
): IdeaArt | undefined {
  const own = shownPhotoOf(idea);
  if (own) return { photo: own, coverOf: null };
  const home = collections.find((collection) => collection.id === idea.collectionId);
  if (!home) return undefined;
  return home.photo
    ? { photo: home.photo, coverOf: home.id }
    : { builtIn: coverNameOf(home), coverOf: home.id };
}

/** Ideas becoming one sketch keep one photo: the sketch's own, else the first there is. */
export function photoAfterGathering(
  own: IdeaPhoto | undefined,
  gathered: Iterable<Pick<SongIdea, "photo">>
): IdeaPhoto | undefined {
  if (own) return own;
  for (const idea of gathered) if (idea.photo) return idea.photo;
  return undefined;
}

export type PhotoRect = { x: number; y: number; width: number; height: number };

/** The middle square of a photo: how it is cropped for a list. */
export function centredSquare(width: number, height: number): PhotoRect {
  const side = Math.min(width, height);
  return { x: (width - side) / 2, y: (height - side) / 2, width: side, height: side };
}

/** The whole photo within `longest`, never enlarged. */
export function fitWithin(width: number, height: number, longest: number): { width: number; height: number } {
  const scale = Math.min(1, longest / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
