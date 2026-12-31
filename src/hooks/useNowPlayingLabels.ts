import { metaLine } from "../i18n/direction";
import { useShallow } from "zustand/react/shallow";
import { artUris } from "../design/covers";
import { artForIdea } from "../domain/ideaPhoto";
import { isTitleAutoNamed } from "../domain/titleNaming";
import { findClipInIdea, findIdeaInLibrary, findWorkspaceOfIdea } from "../state/librarySelectors";
import { useStore } from "../state/useStore";
import { getCollectionById } from "../utils";

/**
 * What the session's clip is called and which picture stands for it, for the dock and the
 * listening page. Selected shallowly: an unrelated library write leaves the strings equal
 * and nothing re-renders.
 */
export function useNowPlayingLabels() {
  return useStore(
    useShallow((s) => {
      const target = s.playerTarget;
      if (!target) return null;
      const workspace = findWorkspaceOfIdea(s.workspaces, target.ideaId);
      const idea = workspace ? findIdeaInLibrary([workspace], target.ideaId) : null;
      const clip = findClipInIdea(idea, target.clipId);
      if (!workspace || !idea || !clip) return null;
      // Context line (the "artist" slot): song title when the clip belongs to
      // a song project, then the collection — so standalone clips aren't bare.
      const collectionTitle = getCollectionById(workspace, idea.collectionId)?.title;
      const subtitle =
        idea.kind === "project"
          ? metaLine([idea.title, collectionTitle].filter(Boolean))
          : collectionTitle ?? idea.title;
      // The art that stands for it while it plays: its photo, else its collection's cover.
      const photo = artUris(artForIdea(idea, workspace.collections));
      return {
        ideaId: idea.id,
        clipId: clip.id,
        title: clip.title,
        titleIsName: !isTitleAutoNamed(clip),
        subtitle,
        durationMs: clip.durationMs || 0,
        photoUri: photo?.thumbUri ?? null,
        photoLargeUri: photo?.uri ?? null,
        workspaceColor: workspace.color ?? null,
      };
    })
  );
}
