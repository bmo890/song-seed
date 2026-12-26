import type { SongIdea } from "../types";

/** Listening this long counts as having heard it. */
export const HEARD_AFTER_MS = 5000;
/** A clip shorter than that counts once most of it has played. */
const HEARD_SHARE_OF_SHORT_CLIP = 0.8;

export function heardThresholdMs(durationMs: number | undefined): number {
  if (typeof durationMs !== "number" || !(durationMs > 0)) return HEARD_AFTER_MS;
  return Math.min(HEARD_AFTER_MS, durationMs * HEARD_SHARE_OF_SHORT_CLIP);
}

/** A loose clip recorded here and never played back. A sketch's takes are being
 *  worked on; only loose clips wait to be heard. */
export function isIdeaUnheard(idea: SongIdea): boolean {
  if (idea.kind !== "clip" || idea.isDraft) return false;
  return !!(idea.clips.find((clip) => clip.isPrimary) ?? idea.clips[0])?.unheard;
}

/** The idea with that take (or, with no clip named, every take) heard. Same object
 *  when there was nothing to clear. */
export function withClipHeard(idea: SongIdea, clipId?: string): SongIdea {
  if (!idea.clips.some((clip) => clip.unheard && (!clipId || clip.id === clipId))) return idea;
  return {
    ...idea,
    clips: idea.clips.map((clip) => {
      if (!clip.unheard || (clipId && clip.id !== clipId)) return clip;
      const { unheard: _heard, ...rest } = clip;
      return rest;
    }),
  };
}
