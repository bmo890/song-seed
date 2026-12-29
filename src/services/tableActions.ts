import { useStore } from "../state/useStore";
import { findWorkspaceOfIdea } from "../state/librarySelectors";
import type { SongIdea, Workspace } from "../types";
import { ensureUniqueIdeaTitle } from "../utils";
import { landingCollectionId } from "../domain/table";
import { gatherIntoSketch, undoGather } from "./gatherSketch";
import { addIdeaToSketch, fileIdea, loosenIdea, type Revert } from "./sortActions";

/**
 * What the Table does to the library: many ideas at once, each step with its own way back.
 * Nothing here marks a take as heard: ideas are moved by sight.
 */
const home = (ideaId: string): { workspace: Workspace; idea: SongIdea } | null => {
  const workspace = findWorkspaceOfIdea(useStore.getState().workspaces, ideaId);
  const idea = workspace?.ideas.find((candidate) => candidate.id === ideaId);
  return workspace && idea ? { workspace, idea } : null;
};

/** One way back for many steps, the last one first. Null when nothing was done. */
function together(reverts: (Revert | null)[]): Revert | null {
  const done = reverts.filter((revert): revert is Revert => revert != null);
  if (done.length === 0) return null;
  return async () => {
    for (const revert of [...done].reverse()) await revert();
  };
}

export function fileIdeas(ideaIds: readonly string[], workspaceId: string, collectionId: string): Revert | null {
  return together(ideaIds.map((id) => fileIdea(id, workspaceId, collectionId, false)));
}

/** "Take out": back among the loose ones of their own workspace. */
export function loosenIdeas(ideaIds: readonly string[]): Revert | null {
  return together(
    ideaIds.map((id) => {
      const workspace = home(id)?.workspace;
      const landing = workspace ? landingCollectionId(workspace, useStore.getState().primaryCollectionIdByWorkspace) : null;
      return landing ? loosenIdea(id, landing) : null;
    })
  );
}

/** A new collection with these ideas in it. Taking it back takes the collection away
 *  too, unless something else has moved in since. */
export function fileIntoNewCollection(ideaIds: readonly string[], workspaceId: string, title: string): { collectionId: string; revert: Revert } | null {
  const collectionId = useStore.getState().addCollection(workspaceId, title);
  if (!collectionId) return null;
  const filed = fileIdeas(ideaIds, workspaceId, collectionId);
  return {
    collectionId,
    revert: async () => {
      await filed?.();
      useStore.setState((state) => ({
        workspaces: state.workspaces.map((workspace) =>
          workspace.id !== workspaceId ||
          workspace.ideas.some((idea) => idea.collectionId === collectionId) ||
          workspace.collections.some((collection) => collection.parentCollectionId === collectionId)
            ? workspace
            : { ...workspace, collections: workspace.collections.filter((collection) => collection.id !== collectionId) }
        ),
      }));
    },
  };
}

/** Clips into a new sketch, where the first one that has a place lies. */
export function sketchFrom(ideaIds: readonly string[], sketchId: string, title: string): Revert | null {
  const found = ideaIds.map(home).filter((entry) => entry?.idea.kind === "clip") as { workspace: Workspace; idea: SongIdea }[];
  const anchor = found.find((entry) => entry.idea.placedAt) ?? found[0];
  if (!anchor) return null;
  const moved = found
    .filter((entry) => entry.workspace.id !== anchor.workspace.id)
    .map((entry) => fileIdea(entry.idea.id, anchor.workspace.id, anchor.idea.collectionId, false));
  const here = home(anchor.idea.id)!.workspace;
  const ids = new Set(ideaIds);
  const made = gatherIntoSketch({
    workspaceId: here.id,
    collectionId: anchor.idea.collectionId,
    clipIdeas: here.ideas.filter((idea) => ids.has(idea.id) && idea.kind === "clip"),
    sketchId,
    title: ensureUniqueIdeaTitle(title, here.ideas.filter((idea) => !ids.has(idea.id)).map((idea) => idea.title)),
    isDraft: false,
  });
  if (made && !anchor.idea.placedAt && made.sketch.placedAt) {
    // A clip brought from another workspace was placed only to travel.
    useStore.getState().updateIdeas(
      (ideas) => ideas.map((idea) => (idea.id === sketchId ? { ...idea, placedAt: undefined } : idea)),
      { workspaceId: here.id, preserveActivity: true }
    );
  }
  return together([...moved, made ? () => takeSketchBack(made) : null]);
}

function takeSketchBack(made: NonNullable<ReturnType<typeof gatherIntoSketch>>) {
  undoGather(made);
  // Something may have touched the sketch since (a move, a rename): with none of its
  // takes left and nothing written in it, there is nothing to keep.
  const left = home(made.sketch.id)?.idea;
  if (left && left.clips.length === 0 && !left.notes.trim() && !left.lyrics?.versions.length && !left.chordSheet) {
    useStore.setState((state) => ({
      workspaces: state.workspaces.map((workspace) =>
        workspace.id === made.workspaceId ? { ...workspace, ideas: workspace.ideas.filter((idea) => idea.id !== left.id) } : workspace
      ),
    }));
  }
}

/** Clips as new takes of a sketch that is there already. */
export async function addToSketch(ideaIds: readonly string[], sketchId: string): Promise<Revert | null> {
  const reverts: (Revert | null)[] = [];
  for (const id of ideaIds) {
    const clip = home(id);
    const sketch = home(sketchId);
    if (!clip || !sketch || clip.idea.kind !== "clip") continue;
    if (clip.workspace.id !== sketch.workspace.id) {
      reverts.push(fileIdea(id, sketch.workspace.id, sketch.idea.collectionId, false));
    }
    reverts.push(await addIdeaToSketch(id, sketchId));
  }
  return together(reverts);
}
