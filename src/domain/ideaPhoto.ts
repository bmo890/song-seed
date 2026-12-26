import type { IdeaPhoto, SongIdea } from "../types";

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

/** The files an idea's photo holds. */
export function ideaPhotoUris(idea: Pick<SongIdea, "photo">): string[] {
  if (!idea.photo) return [];
  return Array.from(new Set([idea.photo.uri, idea.photo.thumbUri]));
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
