import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ClipVersion, SongIdea } from "../../types";
import { getPlayableClipForIdea } from "../../domain/clipPresentation";
import {
  addStep,
  choosePiles,
  currentIdeaId,
  dropFromQueue,
  ideasToSort,
  joinPile,
  startSort,
  takeBackStep,
  wasMarked,
  type SortOutcome,
  type SortSession,
} from "../../domain/sortByEar";
import { durations } from "../../design/motion";
import { haptic } from "../../design/haptics";
import { useMiniPlayerContext } from "../../hooks/FullPlayerProvider";
import { useTranslation } from "react-i18next";
import { createStore, useStore as useZustandStore } from "zustand";
import {
  addIdeaToSketch,
  fileIdea,
  letIdeaGo,
  restoreNameAndTags,
  shelveIdea,
  type Revert,
} from "../../services/sortActions";
import { findWorkspaceOfIdea } from "../../state/librarySelectors";
import { useShelfStore } from "../../state/useShelfStore";
import { useStore } from "../../state/useStore";
import { toast } from "../common/toastStore";

function findIdea(ideaId: string | null): SongIdea | null {
  if (!ideaId) return null;
  return (
    findWorkspaceOfIdea(useStore.getState().workspaces, ideaId)?.ideas.find((idea) => idea.id === ideaId) ?? null
  );
}

/**
 * A Sort by ear session: which idea is up, what each answer does, and the way back.
 * Every answer lands in the library at once, so leaving early keeps it all; the
 * session only remembers how to undo.
 */
export function useSortSession(workspaceId: string, collectionId: string | null) {
  const { t } = useTranslation();
  const player = useMiniPlayerContext();
  const playerRef = useRef(player);
  playerRef.current = player;

  // A store of its own, for two reasons: an answer reads the last step before React
  // has drawn it, and a step lands in the same frame as the library change it made
  // (as React state it came a frame later, and the filed card flashed in its new home).
  const [sessionStore] = useState(() => {
    const workspace = useStore.getState().workspaces.find((candidate) => candidate.id === workspaceId);
    const shelved = new Set(useShelfStore.getState().entries.map((entry) => entry.id));
    return createStore<SortSession>(() => startSort(ideasToSort(workspace, collectionId, shelved), Date.now()));
  });
  const session = useZustandStore(sessionStore);

  const [piles, setPiles] = useState<string[]>(() => {
    const workspace = useStore.getState().workspaces.find((candidate) => candidate.id === workspaceId);
    return workspace ? choosePiles(workspace, collectionId) : [];
  });
  const pileUsedAt = useRef<Record<string, number>>({});

  const ideaId = currentIdeaId(session);
  const idea = useStore((state) =>
    ideaId ? findWorkspaceOfIdea(state.workspaces, ideaId)?.ideas.find((candidate) => candidate.id === ideaId) ?? null : null
  );
  const clip: ClipVersion | null = useMemo(() => (idea ? getPlayableClipForIdea(idea) : null), [idea]);

  // An answer is under way. Its idea may vanish on the way to its new home (a clip
  // becoming a take takes a moment), and that is not an idea gone missing.
  const busy = useRef(false);
  // Gone since the session began (deleted, or its audio is missing): on to the next.
  const dropIfGone = useCallback(() => {
    const upId = currentIdeaId(sessionStore.getState());
    const up = findIdea(upId);
    if (busy.current || !upId || (up && getPlayableClipForIdea(up))) return;
    sessionStore.setState(dropFromQueue(sessionStore.getState(), upId, Date.now()));
  }, [sessionStore]);
  useEffect(() => {
    if (ideaId && !clip) dropIfGone();
  }, [clip, dropIfGone, ideaId]);

  // ── Listening: each card plays as it comes up ──────────────────────────────
  const shownAt = useRef(0);
  const clipId = clip?.id ?? null;
  useEffect(() => {
    shownAt.current = Date.now();
    const upNext = findIdea(ideaId);
    const upNextClip = upNext ? getPlayableClipForIdea(upNext) : null;
    if (!upNext || !upNextClip) {
      void playerRef.current.resetInlinePlayer();
      return;
    }
    const { inlineTarget, inlineIsPlaying } = useStore.getState();
    if (inlineIsPlaying && inlineTarget?.clipId === upNextClip.id) return;
    void playerRef.current.toggleInlinePlayback(upNext.id, upNextClip);
  }, [ideaId, clipId]);
  useEffect(
    () => () => {
      void playerRef.current.resetInlinePlayer();
    },
    []
  );

  // ── Answers ────────────────────────────────────────────────────────────────
  const takeBack = useCallback(
    async (which?: string) => {
      const steps = sessionStore.getState().steps;
      const step = which ? steps.find((candidate) => candidate.ideaId === which) : steps[steps.length - 1];
      if (!step || busy.current) return;
      busy.current = true;
      try {
        await step.revert();
        sessionStore.setState(takeBackStep(sessionStore.getState(), step.ideaId));
      } catch (error) {
        console.warn("[SortByEar] undo failed", error);
        haptic.error();
        toast(t("sortByEar.undoFailed"), "alert-circle-outline");
      } finally {
        busy.current = false;
      }
    },
    [sessionStore, t]
  );

  const answer = useCallback(
    async (outcome: SortOutcome, act: (idea: SongIdea) => Revert | null | Promise<Revert | null>): Promise<boolean> => {
      const before = findIdea(currentIdeaId(sessionStore.getState()));
      const home = before ? findWorkspaceOfIdea(useStore.getState().workspaces, before.id) : null;
      // The second tap of a double tap would answer for a card nobody has heard yet.
      if (!before || !home || busy.current || Date.now() - shownAt.current < durations.slow) return false;
      busy.current = true;
      try {
        // Its clip leaves with it: stop the sound before the file or the owner goes.
        if (outcome === "letGo" || outcome === "sketch") await playerRef.current.resetInlinePlayer();
        const acted = act(before);
        const revert = acted instanceof Promise ? await acted : acted;
        if (!revert) {
          haptic.error();
          toast(t("sortByEar.failed"), "alert-circle-outline");
          return false;
        }
        const next = addStep(
          sessionStore.getState(),
          { ideaId: before.id, outcome, before, workspaceId: home.id, revert },
          Date.now()
        );
        sessionStore.setState(next);
        // haptics.ts: `success` — the session's one completion.
        if (next.endedAt != null) haptic.success();
        return true;
      } catch (error) {
        console.warn("[SortByEar] step failed", error);
        haptic.error();
        toast(t("sortByEar.failed"), "alert-circle-outline");
        return false;
      } finally {
        busy.current = false;
        dropIfGone();
      }
    },
    [dropIfGone, sessionStore, t]
  );

  const file = useCallback(
    async (target: { workspaceId: string; collectionId: string }): Promise<boolean> => {
      const up = findIdea(currentIdeaId(sessionStore.getState()));
      const outcome = up?.collectionId === target.collectionId ? "kept" : "filed";
      const done = await answer(outcome, (moving) => fileIdea(moving.id, target.workspaceId, target.collectionId));
      if (!done || !up) return false;
      pileUsedAt.current = { ...pileUsedAt.current, [target.collectionId]: Date.now() };
      setPiles((current) => joinPile(current, target.collectionId, pileUsedAt.current, collectionId));
      if (target.workspaceId === workspaceId) return true;
      // It left this workspace: say where it went.
      const destination = useStore.getState().workspaces.find((candidate) => candidate.id === target.workspaceId);
      toast(t("sortByEar.filedIn", { place: destination?.title ?? "" }), "folder-outline", {
        action: { label: t("recentlyDeleted.undo"), onPress: () => void takeBack(up.id) },
      });
      return true;
    },
    [answer, collectionId, t, takeBack, workspaceId]
  );

  const addToSketch = useCallback(
    (sketchId: string) => answer("sketch", (moving) => addIdeaToSketch(moving.id, sketchId)),
    [answer]
  );
  const shelve = useCallback(() => answer("shelf", (moving) => shelveIdea(moving.id)), [answer]);
  const skip = useCallback(() => answer("skipped", () => () => {}), [answer]);
  const letGo = useCallback(async () => {
    const up = currentIdeaId(sessionStore.getState());
    if (!up || !(await answer("letGo", (moving) => letIdeaGo(moving.id)))) return;
    toast(t("sortByEar.letGo"), "trash-outline", {
      action: { label: t("recentlyDeleted.undo"), onPress: () => void takeBack(up) },
    });
  }, [answer, t, takeBack]);

  /** Everything the session did, last first; then the names and tags it changed. */
  const takeBackAll = useCallback(async (): Promise<boolean> => {
    if (busy.current) return false;
    busy.current = true;
    try {
      const { steps, arrivals } = sessionStore.getState();
      for (const step of [...steps].reverse()) await step.revert();
      for (const arrival of Object.values(arrivals)) {
        const now = findIdea(arrival.id);
        if (now && wasMarked(arrival, now)) restoreNameAndTags(arrival);
      }
      return true;
    } catch (error) {
      console.warn("[SortByEar] undo of the session failed", error);
      haptic.error();
      toast(t("sortByEar.undoFailed"), "alert-circle-outline");
      return false;
    } finally {
      busy.current = false;
    }
  }, [t]);

  return {
    session,
    idea,
    clip,
    piles,
    clock: player.clock,
    togglePlay: useCallback(() => {
      const up = findIdea(currentIdeaId(sessionStore.getState()));
      const upClip = up ? getPlayableClipForIdea(up) : null;
      if (up && upClip) void playerRef.current.toggleInlinePlayback(up.id, upClip);
    }, []),
    scrubStart: useCallback(() => void playerRef.current.beginInlineScrub(), []),
    scrubTo: useCallback((ms: number) => void playerRef.current.endInlineScrub(ms), []),
    scrubCancel: useCallback(() => void playerRef.current.cancelInlineScrub(), []),
    file,
    addToSketch,
    shelve,
    skip,
    letGo,
    takeBack,
    takeBackAll,
  };
}
