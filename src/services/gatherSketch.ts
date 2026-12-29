import { photoAfterGathering } from "../domain/ideaPhoto";
import { undoMadeSketch, type MadeSketch } from "../domain/undoPatch";
import { createEmptyProjectLyrics } from "../state/dataSlice";
import { trashFilesNoLongerUsed } from "../state/mediaCleanup";
import { relocateActivityEvents, relocatePlaylists } from "../state/relocationMetadata";
import { useStore } from "../state/useStore";
import type { SongIdea } from "../types";
import { collectManagedIdeaPhotoUris, restoreFilesFromTrash } from "./managedMedia";
import { authorizeIntentionalEmptyStateWrite } from "./stateIntegrity";

/**
 * Loose clips of one workspace become one new sketch (a collection's "Make sketch", the
 * Table's). Returns what `undoGather` needs, or null when there was nothing to gather.
 */
export function gatherIntoSketch(input: {
  workspaceId: string;
  collectionId: string;
  clipIdeas: readonly SongIdea[];
  sketchId: string;
  title: string;
  /** A draft opens as "New sketch" with Discard; false is a sketch already named. */
  isDraft: boolean;
}): MadeSketch | null {
  const { workspaceId, collectionId, clipIdeas, sketchId, title, isDraft } = input;
  const before = useStore.getState();
  const workspace = before.workspaces.find((candidate) => candidate.id === workspaceId);
  if (!workspace || clipIdeas.length === 0) return null;
  const gatheredIds = new Set(clipIdeas.map((idea) => idea.id));

  // The clips arrive as SEPARATE takes, newest first, the newest primary —
  // never threaded on their own (founder, 2026-10-04: a sketch may gather a
  // chorus's versions AND a verse AND a C part; which ones become one thread is
  // the writer's call, made inside the sketch: select → Thread… → Combine).
  const clips = clipIdeas
    .flatMap((idea) =>
      // What was jotted on the card goes with its take.
      idea.clips.length === 1 && idea.notes?.trim() && !idea.clips[0]!.notes?.trim()
        ? [{ ...idea.clips[0]!, notes: idea.notes }]
        : idea.clips
    )
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((clip, index) => ({ ...clip, isPrimary: index === 0 }));
  const now = Date.now();
  const sketch: SongIdea = {
    id: sketchId,
    title,
    notes: "",
    status: "seed",
    completionPct: 0,
    kind: "project",
    collectionId,
    // Placed by hand once any of its clips was.
    placedAt: clipIdeas.find((idea) => idea.placedAt)?.placedAt,
    clips,
    photo: photoAfterGathering(undefined, clipIdeas),
    lyrics: createEmptyProjectLyrics(),
    createdAt: now,
    lastActivityAt: now,
    ...(isDraft ? { isDraft: true } : null),
  };

  if (before.inlineTarget?.ideaId && gatheredIds.has(before.inlineTarget.ideaId)) before.requestInlineStop();
  if (before.playerTarget?.ideaId && gatheredIds.has(before.playerTarget.ideaId)) {
    before.requestPlayerClose();
    before.clearPlayerQueue();
  }

  const home = { workspaceId, collectionId, ideaKind: "song" as const, ideaTitle: title };
  const relocations = {
    ideas: clipIdeas.map((idea) => ({ ideaId: idea.id, ...home })),
    clips: clips.map((clip) => ({ clipId: clip.id, ideaId: sketchId, ...home })),
  };

  // Folding N clips into one sketch drops N − 1 ideas while every take stays: on a
  // small library that reads as a large loss to the persist guard, which would lock
  // saving for the session (2026-10-23). It is a deliberate gather — authorize it.
  authorizeIntentionalEmptyStateWrite(6);
  useStore.setState((state) => ({
    workspaces: state.workspaces.map((candidate) =>
      candidate.id !== workspaceId
        ? candidate
        : {
            ...candidate,
            collections: candidate.collections.map((collection) =>
              collection.ideasListState?.hiddenIdeaIds?.some((id) => gatheredIds.has(id))
                ? {
                    ...collection,
                    ideasListState: {
                      ...collection.ideasListState,
                      hiddenIdeaIds: collection.ideasListState.hiddenIdeaIds.filter((id) => !gatheredIds.has(id)),
                    },
                  }
                : collection
            ),
            ideas: [sketch, ...candidate.ideas.filter((idea) => !gatheredIds.has(idea.id))],
          }
    ),
    activityEvents: relocateActivityEvents(state.activityEvents, relocations),
    playlists: relocatePlaylists(state.playlists, relocations),
  }));
  // One sketch, one photo: the others' files follow their cards.
  trashFilesNoLongerUsed(clipIdeas.flatMap(collectManagedIdeaPhotoUris), "clips made a sketch");

  return {
    workspaceId,
    sketch,
    gatheredIdeas: workspace.ideas.filter((idea) => gatheredIds.has(idea.id)),
    collections: workspace.collections,
    activityEvents: before.activityEvents,
    playlists: before.playlists,
  };
}

/** Takes back the gather only: whatever reached the workspace since (an import's clips, a
 *  take recorded into the new sketch) stays (audit 04-M6). */
export function undoGather(made: MadeSketch) {
  useStore.setState((live) => undoMadeSketch(live, made));
  void restoreFilesFromTrash(made.gatheredIdeas.flatMap(collectManagedIdeaPhotoUris));
}
