import { shelfKeyFor } from "../domain/shelf";
import { withNameAndTagsOf, withPlacementOf } from "../domain/sortByEar";
import { undoMadeSketch, type MadeSketch } from "../domain/undoPatch";
import { collectManagedIdeaPhotoUris, restoreFilesFromTrash } from "./managedMedia";
import { appActions } from "../state/actions";
import { findWorkspaceOfIdea } from "../state/librarySelectors";
import { restoreRecentlyDeleted } from "../state/recentlyDeletedActions";
import { useShelfStore } from "../state/useShelfStore";
import { useStore } from "../state/useStore";
import type { SongIdea } from "../types";

/**
 * What Sort by ear and the Table do to the library, one idea at a time. Each returns how to take
 * exactly that back (undo reverses only what its action did, `domain/undoPatch`), or
 * null when there was nothing to do.
 */
export type Revert = () => void | Promise<void>;

function locate(ideaId: string) {
  const workspace = findWorkspaceOfIdea(useStore.getState().workspaces, ideaId);
  const idea = workspace?.ideas.find((candidate) => candidate.id === ideaId);
  return workspace && idea ? { workspace, idea } : null;
}

function rewrite(ideaId: string, update: (idea: SongIdea) => SongIdea) {
  const found = locate(ideaId);
  if (!found) return;
  useStore
    .getState()
    .updateIdeas((ideas) => ideas.map((idea) => (idea.id === ideaId ? update(idea) : idea)), {
      workspaceId: found.workspace.id,
      preserveActivity: true,
    });
}

/** Deciding where an idea goes counts as having heard it. */
function markHeard(idea: SongIdea) {
  for (const clip of idea.clips) if (clip.unheard) useStore.getState().markClipHeard(idea.id, clip.id);
}

/** Into a collection, in this workspace or another. Its own collection means "it stays".
 *  `heard` false: moved by sight, with others, so it may still be waiting to be heard. */
export function fileIdea(ideaId: string, workspaceId: string, collectionId: string, heard = true): Revert | null {
  const found = locate(ideaId);
  if (!found) return null;
  const { workspace, idea: before } = found;
  const stays = workspace.id === workspaceId && before.collectionId === collectionId;
  if (stays) useStore.getState().markIdeasPlaced([ideaId]);
  else appActions.relocateIdeaToCollection(ideaId, workspace.id, workspaceId, collectionId);
  if (locate(ideaId)?.idea.collectionId !== collectionId) return null;
  if (heard) markHeard(before);
  return () => {
    const now = locate(ideaId);
    if (!now) return;
    if (!stays) appActions.relocateIdeaToCollection(ideaId, now.workspace.id, workspace.id, before.collectionId);
    rewrite(ideaId, (idea) => withPlacementOf(idea, before));
  };
}

/** Back to where new work lands, as if nobody had placed it (the Table's "Take out"). */
export function loosenIdea(ideaId: string, landingId: string): Revert | null {
  const found = locate(ideaId);
  if (!found) return null;
  const { workspace, idea: before } = found;
  if (!before.placedAt && before.collectionId === landingId) return null;
  if (before.collectionId !== landingId) appActions.relocateIdeaToCollection(ideaId, workspace.id, workspace.id, landingId);
  rewrite(ideaId, ({ placedAt: _placedAt, ...idea }) => idea);
  if (locate(ideaId)?.idea.collectionId !== landingId) return null;
  return () => {
    const now = locate(ideaId);
    if (!now) return;
    if (now.idea.collectionId !== before.collectionId) {
      appActions.relocateIdeaToCollection(ideaId, now.workspace.id, workspace.id, before.collectionId);
    }
    rewrite(ideaId, (idea) => withPlacementOf(idea, before));
  };
}

export function shelveIdea(ideaId: string): Revert | null {
  const found = locate(ideaId);
  if (!found) return null;
  const { idea: before } = found;
  const key = shelfKeyFor({ kind: "idea", id: ideaId });
  const shelf = useShelfStore.getState();
  const entry = shelf.entries.find((item) => item.key === key);
  const departure = shelf.departed.find((item) => item.key === key);
  appActions.shelveIdeas([ideaId]);
  markHeard(before);
  return () => {
    useShelfStore.setState((state) => ({
      entries: [...(entry ? [entry] : []), ...state.entries.filter((item) => item.key !== key)],
      departed: [...(departure ? [departure] : []), ...state.departed.filter((item) => item.key !== key)],
    }));
    rewrite(ideaId, (idea) => withPlacementOf(idea, before));
  };
}

/** To Recently deleted. */
export function letIdeaGo(ideaId: string): Revert | null {
  if (!locate(ideaId)) return null;
  const known = new Set(useStore.getState().recentlyDeleted.map((item) => item.id));
  useStore.getState().deleteIdea(ideaId);
  const records = useStore
    .getState()
    .recentlyDeleted.filter((item) => !known.has(item.id))
    .map((item) => item.id);
  if (records.length === 0) return null;
  return async () => {
    await restoreRecentlyDeleted(records);
  };
}

/** A loose clip becomes the newest take of a sketch in its own workspace. */
export async function addIdeaToSketch(ideaId: string, sketchId: string): Promise<Revert | null> {
  const found = locate(ideaId);
  const sketch = found?.workspace.ideas.find((idea) => idea.id === sketchId);
  if (!found || !sketch) return null;
  const { workspace, idea: before } = found;
  const { activityEvents, playlists } = useStore.getState();
  const made: MadeSketch = {
    workspaceId: workspace.id,
    sketch,
    gatheredIdeas: [before],
    collections: workspace.collections,
    activityEvents,
    playlists,
  };
  if (!(await appActions.moveClipIdeaIntoSketch(ideaId, sketchId))) return null;
  const joinedAt = locate(sketchId)?.idea.lastActivityAt;
  return () => {
    useStore.setState((live) => undoMadeSketch(live, made));
    // Its photo may have gone to the trash when the sketch kept its own.
    void restoreFilesFromTrash(collectManagedIdeaPhotoUris(before));
    // The sketch is dated by its own work again, unless more was done to it since.
    rewrite(sketchId, (idea) =>
      idea.lastActivityAt === joinedAt ? { ...idea, lastActivityAt: sketch.lastActivityAt } : idea
    );
  };
}

/** The name and tags an idea arrived with, back. */
export function restoreNameAndTags(arrival: SongIdea) {
  rewrite(arrival.id, (idea) => withNameAndTagsOf(idea, arrival));
}
