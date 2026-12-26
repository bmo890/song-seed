import { heardThresholdMs } from "../domain/unheard";
import { findWorkspaceOfIdea } from "../state/librarySelectors";
import { useStore } from "../state/useStore";

/**
 * Notices when a clip recorded here has been listened to (Revisit's Unheard).
 *
 * Whichever player is running, card preview or full player, the store names the clip
 * and says whether it is playing. Real listening time adds up while it plays; past the
 * mark (domain/unheard) the clip stops being unheard. The store reports position many
 * times a second, so everything here returns early unless the clip or its playing
 * state changed, or the mark has passed.
 */
type Listening = { ideaId: string; clipId: string; neededMs: number };

let listening: Listening | null = null;
let heardMs = 0;
let playingSince: number | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

function clearTimer() {
  if (timer) clearTimeout(timer);
  timer = null;
}

function nowPlaying(state: ReturnType<typeof useStore.getState>) {
  if (state.inlineTarget && state.inlineIsPlaying) return state.inlineTarget;
  if (state.playerTarget && state.playerIsPlaying) return state.playerTarget;
  return null;
}

/** The clip's threshold when it is still unheard, else null: nothing to follow. */
function thresholdFor(ideaId: string, clipId: string): number | null {
  const idea = findWorkspaceOfIdea(useStore.getState().workspaces, ideaId)?.ideas.find((item) => item.id === ideaId);
  const clip = idea?.clips.find((item) => item.id === clipId);
  return clip?.unheard ? heardThresholdMs(clip.durationMs) : null;
}

function settle(now: number) {
  if (playingSince != null) heardMs += Math.max(0, now - playingSince);
  playingSince = null;
}

function finishIfHeard(): boolean {
  if (!listening || heardMs < listening.neededMs) return false;
  const { ideaId, clipId } = listening;
  listening = null;
  heardMs = 0;
  clearTimer();
  useStore.getState().markClipHeard(ideaId, clipId);
  return true;
}

function check() {
  const now = Date.now();
  const target = nowPlaying(useStore.getState());
  const same = !!target && listening?.ideaId === target.ideaId && listening.clipId === target.clipId;

  if (same && playingSince != null) {
    // A suspended app fires no timers, but position keeps arriving: ask it too.
    if (heardMs + (now - playingSince) >= listening!.neededMs) {
      settle(now);
      finishIfHeard();
    }
    return;
  }

  settle(now);
  clearTimer();
  if (finishIfHeard() || !target) return;
  if (!same) {
    const neededMs = thresholdFor(target.ideaId, target.clipId);
    heardMs = 0;
    // A heard clip is remembered too, so its position reports cost one comparison.
    listening = { ...target, neededMs: neededMs ?? Number.POSITIVE_INFINITY };
  }
  playingSince = now;
  if (Number.isFinite(listening!.neededMs)) {
    timer = setTimeout(check, Math.max(0, listening!.neededMs - heardMs) + 20);
  }
}

export function startHeardTracker(): () => void {
  const unsubscribe = useStore.subscribe((state, prev) => {
    if (
      state.inlineTarget === prev.inlineTarget &&
      state.inlineIsPlaying === prev.inlineIsPlaying &&
      state.playerTarget === prev.playerTarget &&
      state.playerIsPlaying === prev.playerIsPlaying &&
      state.inlinePositionMs === prev.inlinePositionMs &&
      state.playerPositionMs === prev.playerPositionMs
    ) {
      return;
    }
    check();
  });
  return () => {
    unsubscribe();
    clearTimer();
    listening = null;
    heardMs = 0;
    playingSince = null;
  };
}
