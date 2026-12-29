import { viewForNewQueue, type PlayerView } from "../domain/listeningView";
import type { PlaybackQueueItem } from "../types";
import { usePlayerViewPrefsStore } from "./usePlayerViewPrefsStore";
import { useStore } from "./useStore";

function showPlayerView(view: PlayerView) {
  const state = useStore.getState();
  if (view === "listening") state.setListeningOpen(true);
  else state.setPlayerScreenMounted(true);
}

/** The dock's tap and swipe: the sheet opens in the view it was last left in. */
export function openLastPlayerView() {
  showPlayerView(usePlayerViewPrefsStore.getState().lastView);
}

/** A collection playing its clips. Setlists, a song's takes and single cards don't ask:
 *  they were opened to work on, so they keep the tools. */
export function playCollectionQueue(queue: PlaybackQueueItem[]) {
  const view = viewForNewQueue(queue.length, usePlayerViewPrefsStore.getState().lastView);
  useStore.getState().setPlayerQueueForScreen(queue, 0, true, view);
}

/** The two keys that change faces. Playback carries on untouched. */
export function switchPlayerView(view: PlayerView) {
  usePlayerViewPrefsStore.getState().setLastView(view);
  showPlayerView(view);
}
