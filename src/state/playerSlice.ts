import { StateCreator } from "zustand";
import { PlayerTarget, InlineTarget, PlaybackQueueItem } from "../types";
import { randomQueueStart, shuffleQueue, unshuffleQueue } from "../domain/queueShuffle";
import type { PlayerView } from "../domain/listeningView";

export type PlayerSlice = {
    playerTarget: PlayerTarget;
    setPlayerTarget: (target: PlayerTarget) => void;
    playerQueue: PlaybackQueueItem[];
    playerQueueIndex: number;
    playerShouldAutoplay: boolean;
    playerPositionMs: number;
    playerDurationMs: number;
    playerIsPlaying: boolean;
    setPlayerPlaybackState: (state: { positionMs: number; durationMs: number; isPlaying: boolean }) => void;
    playerToggleRequestToken: number;
    requestPlayerToggle: () => void;
    playerCloseRequestToken: number;
    requestPlayerClose: () => void;
    setPlayerQueue: (queue: PlaybackQueueItem[], startIndex: number, shouldAutoplay?: boolean) => void;
    /** Sets the queue while atomically suppressing the dock during navigation to Player. */
    setPlayerQueueForScreen: (
        queue: PlaybackQueueItem[],
        startIndex: number,
        shouldAutoplay?: boolean,
        /** Which face the sheet opens in. The tools, unless the caller plays to be heard. */
        view?: PlayerView
    ) => void;
    clearPlayerQueue: () => void;
    /** Append items to the end of the running queue (the "Add to queue" action). */
    appendToPlayerQueue: (items: PlaybackQueueItem[]) => void;
    /** Reorder the queue (drag). Keeps the currently-playing item selected by
     *  re-finding it in the new order. */
    reorderPlayerQueue: (orderedQueue: PlaybackQueueItem[]) => void;
    /** Remove one item from the queue. Emptying it ends the session. */
    removeFromPlayerQueue: (index: number) => void;
    advancePlayerQueue: (direction: "next" | "previous", shouldAutoplay?: boolean) => void;
    /** The queue's order before shuffle was turned on — null while unshuffled.
     *  Shuffle belongs to one queue: any new queue starts in its own order. */
    playerQueueUnshuffled: PlaybackQueueItem[] | null;
    /** Shuffle on: the playing item moves first and keeps playing, the rest
     *  follow in random order. Off: the earlier order returns around it. */
    togglePlayerQueueShuffle: () => void;
    /** "Shuffle play": start a new queue at a random item, already shuffled. */
    setPlayerQueueShuffled: (queue: PlaybackQueueItem[], shouldAutoplay?: boolean) => void;
    consumePlayerAutoplay: () => void;
    /** True while the full Player screen is opening or mounted. When false (minimized
     *  to the dock), the root provider drives queue auto-advance + source loading. */
    isPlayerScreenMounted: boolean;
    setPlayerScreenMounted: (mounted: boolean) => void;
    /** True while the sheet is up showing the listening page. Never together with
     *  `isPlayerScreenMounted`: the page is the dock at full size, so the root provider
     *  goes on driving the queue and the full player stays as it is when docked. */
    isListeningOpen: boolean;
    setListeningOpen: (open: boolean) => void;
    /** What the full player should open into once it mounts — "write" lands it in
     *  the lyrics writer against the slim reel (the sketch's Lyrics tab asks for
     *  this, 2026-10-03). The player clears it on consumption. */
    playerOpenIntent: "write" | null;
    setPlayerOpenIntent: (intent: "write" | null) => void;
    /** Measured height of the media dock surface (0 when not visible). Used by
     *  SelectionDock and other bottom-anchored UI to avoid being covered. */
    playerDockHeight: number;
    setPlayerDockHeight: (height: number) => void;
    /** Measured height of the import-progress bar (0 when not importing). Bottom-anchored
     *  controls (FAB dock) add this so they sit above it rather than under it. */
    importBannerHeight: number;
    setImportBannerHeight: (height: number) => void;
    /** Keeps an existing dock visible while its full Player transition is opening. */
    playerDockPresentationHold: boolean;
    setPlayerDockPresentationHold: (hold: boolean) => void;
    /** Measured height of the active selection toolbar (0 when not visible). Used by
     *  GlobalMediaDock to sit above the selection bar rather than overlap it. */
    activeSelectionDockHeight: number;
    setActiveSelectionDockHeight: (height: number) => void;

    inlineTarget: InlineTarget;
    setInlineTarget: (target: InlineTarget) => void;
    inlinePositionMs: number;
    inlineDurationMs: number;
    inlineIsPlaying: boolean;
    setInlinePlaybackState: (state: { positionMs: number; durationMs: number; isPlaying: boolean }) => void;
    inlineStopRequestToken: number;
    requestInlineStop: () => void;
};

/** The engine's position/duration describe the file it has loaded. When the target
 *  changes ahead of the load — opening a card, next/previous — those numbers still
 *  belong to the previous clip, and the header showed a 34-minute memo's length over
 *  a ten-second clip (2026-09-24). Clear them with the target; the engine republishes
 *  once the new file is in, and every readout falls back to the clip's own length. */
function playbackStateForTarget(prev: PlayerTarget, next: PlayerTarget) {
    const same = !!prev && !!next && prev.ideaId === next.ideaId && prev.clipId === next.clipId;
    return same ? {} : { playerPositionMs: 0, playerDurationMs: 0 };
}

export const createPlayerSlice: StateCreator<PlayerSlice> = (set) => ({
    playerTarget: null,
    setPlayerTarget: (target) => set({ playerTarget: target }),
    playerQueue: [],
    playerQueueIndex: 0,
    playerShouldAutoplay: false,
    playerPositionMs: 0,
    playerDurationMs: 0,
    playerIsPlaying: false,
    setPlayerPlaybackState: ({ positionMs, durationMs, isPlaying }) =>
        set((state) => {
            if (
                state.playerPositionMs === positionMs &&
                state.playerDurationMs === durationMs &&
                state.playerIsPlaying === isPlaying
            ) {
                return state;
            }
            return {
                playerPositionMs: positionMs,
                playerDurationMs: durationMs,
                playerIsPlaying: isPlaying,
            };
        }),
    playerToggleRequestToken: 0,
    requestPlayerToggle: () =>
        set((state) => ({
            playerToggleRequestToken: state.playerToggleRequestToken + 1,
        })),
    playerCloseRequestToken: 0,
    // A request with nothing to close is a no-op (no notify): the record key fires
    // one on every tap, and each needless set re-ran every subscriber in the app.
    requestPlayerClose: () =>
        set((state) =>
            state.playerTarget == null && state.playerQueue.length === 0 && !state.isPlayerScreenMounted
                ? state
                : { playerCloseRequestToken: state.playerCloseRequestToken + 1 }
        ),
    setPlayerQueue: (queue, startIndex, shouldAutoplay = false) => {
        const clampedIndex = Math.max(0, Math.min(startIndex, Math.max(queue.length - 1, 0)));
        const nextTarget = queue[clampedIndex] ?? null;
        set((state) => ({
            ...playbackStateForTarget(state.playerTarget, nextTarget),
            playerQueue: queue,
            playerQueueIndex: clampedIndex,
            playerTarget: nextTarget,
            playerShouldAutoplay: shouldAutoplay && queue.length > 0,
            // Jumping within the running queue hands back the same array and
            // keeps shuffle; any new queue starts in its own order.
            playerQueueUnshuffled: queue === state.playerQueue ? state.playerQueueUnshuffled : null,
        }));
    },
    setPlayerQueueForScreen: (queue, startIndex, shouldAutoplay = false, view = "tools") => {
        const clampedIndex = Math.max(0, Math.min(startIndex, Math.max(queue.length - 1, 0)));
        const nextTarget = queue[clampedIndex] ?? null;
        set((state) => ({
            ...playbackStateForTarget(state.playerTarget, nextTarget),
            playerQueue: queue,
            playerQueueIndex: clampedIndex,
            playerTarget: nextTarget,
            playerShouldAutoplay: shouldAutoplay && queue.length > 0,
            playerQueueUnshuffled: queue === state.playerQueue ? state.playerQueueUnshuffled : null,
            isPlayerScreenMounted: view === "tools",
            isListeningOpen: view === "listening",
            playerDockPresentationHold: false,
        }));
    },
    clearPlayerQueue: () =>
        set({
            playerQueue: [],
            playerQueueUnshuffled: null,
            playerQueueIndex: 0,
            playerTarget: null,
            playerShouldAutoplay: false,
            playerPositionMs: 0,
            playerDurationMs: 0,
            playerIsPlaying: false,
        }),
    appendToPlayerQueue: (items) =>
        set((state) => {
            if (items.length === 0) return state;
            // Added while shuffled: the items queue at the end, as asked, and
            // keep that place when shuffle is turned off.
            return {
                playerQueue: [...state.playerQueue, ...items],
                // Appending to an empty queue starts a fresh one.
                playerQueueUnshuffled: state.playerQueue.length === 0 ? null : state.playerQueueUnshuffled,
            };
        }),
    reorderPlayerQueue: (orderedQueue) =>
        set((state) => {
            if (orderedQueue.length !== state.playerQueue.length) return state;
            const current = state.playerTarget;
            let nextIndex = state.playerQueueIndex;
            if (current) {
                // The rows the panel drags are the live queue items, so the playing
                // row is found by identity first: a clip queued twice (a setlist
                // that repeats a song) has two rows with the same ids, and an id
                // match re-pointed the playhead at whichever copy came first.
                const playingItem = state.playerQueue[state.playerQueueIndex];
                const byIdentity = playingItem ? orderedQueue.indexOf(playingItem) : -1;
                const found =
                    byIdentity >= 0
                        ? byIdentity
                        : orderedQueue.findIndex(
                              (item) => item.ideaId === current.ideaId && item.clipId === current.clipId
                          );
                if (found >= 0) nextIndex = found;
            }
            return { playerQueue: orderedQueue, playerQueueIndex: nextIndex };
        }),
    removeFromPlayerQueue: (index) =>
        set((state) => {
            if (index < 0 || index >= state.playerQueue.length) return state;
            const nextQueue = state.playerQueue.filter((_, i) => i !== index);
            // Emptying the queue ends the session outright (same shape as clear)
            // and requests the close itself: the panel's own `requestPlayerClose`
            // was a no-op once this had nulled the target while docked, so the
            // dock and sheet unmounted and the engine played on with no UI.
            if (nextQueue.length === 0) {
                return {
                    playerCloseRequestToken: state.playerCloseRequestToken + 1,
                    playerQueue: [],
                    playerQueueUnshuffled: null,
                    playerQueueIndex: 0,
                    playerTarget: null,
                    playerShouldAutoplay: false,
                    playerPositionMs: 0,
                    playerDurationMs: 0,
                    playerIsPlaying: false,
                };
            }
            let nextIndex = state.playerQueueIndex;
            let shouldAutoplay = state.playerShouldAutoplay;
            if (index < state.playerQueueIndex) {
                // Something above the playhead left — the current item shifts up one.
                nextIndex = state.playerQueueIndex - 1;
            } else if (index === state.playerQueueIndex) {
                // Removed the item that was playing: the slot now holds the next
                // track. Keep the index (clamped) and carry the play/pause state.
                nextIndex = Math.min(state.playerQueueIndex, nextQueue.length - 1);
                shouldAutoplay = state.playerIsPlaying;
            }
            const nextTarget = nextQueue[nextIndex] ?? null;
            return {
                ...playbackStateForTarget(state.playerTarget, nextTarget),
                playerQueue: nextQueue,
                playerQueueIndex: nextIndex,
                playerTarget: nextTarget,
                playerShouldAutoplay: shouldAutoplay,
            };
        }),
    advancePlayerQueue: (direction, shouldAutoplay = true) =>
        set((state) => {
            if (state.playerQueue.length === 0) return state;
            const delta = direction === "next" ? 1 : -1;
            const nextIndex = state.playerQueueIndex + delta;
            if (nextIndex < 0 || nextIndex >= state.playerQueue.length) return state;
            const nextTarget = state.playerQueue[nextIndex] ?? null;
            return {
                ...playbackStateForTarget(state.playerTarget, nextTarget),
                playerQueueIndex: nextIndex,
                playerTarget: nextTarget,
                playerShouldAutoplay: shouldAutoplay,
            };
        }),
    playerQueueUnshuffled: null,
    togglePlayerQueueShuffle: () =>
        set((state) => {
            if (state.playerQueue.length === 0) return state;
            // The playing item doesn't change, so the engine keeps playing it:
            // only the queue and the index pointing at it move.
            if (state.playerQueueUnshuffled) {
                const restored = unshuffleQueue(
                    state.playerQueueUnshuffled,
                    state.playerQueue,
                    state.playerQueueIndex
                );
                return {
                    playerQueue: restored.queue,
                    playerQueueIndex: restored.index,
                    playerQueueUnshuffled: null,
                };
            }
            const shuffled = shuffleQueue(state.playerQueue, state.playerQueueIndex);
            return {
                playerQueue: shuffled.queue,
                playerQueueIndex: shuffled.index,
                playerQueueUnshuffled: state.playerQueue,
            };
        }),
    setPlayerQueueShuffled: (queue, shouldAutoplay = false) => {
        if (queue.length === 0) return;
        const shuffled = shuffleQueue(queue, randomQueueStart(queue));
        const nextTarget = shuffled.queue[shuffled.index] ?? null;
        set((state) => ({
            ...playbackStateForTarget(state.playerTarget, nextTarget),
            playerQueue: shuffled.queue,
            playerQueueIndex: shuffled.index,
            playerQueueUnshuffled: queue,
            playerTarget: nextTarget,
            playerShouldAutoplay: shouldAutoplay,
        }));
    },
    consumePlayerAutoplay: () => set({ playerShouldAutoplay: false }),
    isPlayerScreenMounted: false,
    playerOpenIntent: null,
    // Layout/presence setters skip identical values: a no-op `set` still runs every
    // selector in the app and the persist partialize (2026-09-29).
    setPlayerOpenIntent: (intent) =>
        set((state) => (state.playerOpenIntent === intent ? state : { playerOpenIntent: intent })),
    setPlayerScreenMounted: (mounted) =>
        set((state) => {
            const isListeningOpen = mounted ? false : state.isListeningOpen;
            return state.isPlayerScreenMounted === mounted && state.isListeningOpen === isListeningOpen
                ? state
                : { isPlayerScreenMounted: mounted, isListeningOpen };
        }),
    isListeningOpen: false,
    setListeningOpen: (open) =>
        set((state) => {
            const isPlayerScreenMounted = open ? false : state.isPlayerScreenMounted;
            return state.isListeningOpen === open && state.isPlayerScreenMounted === isPlayerScreenMounted
                ? state
                : { isListeningOpen: open, isPlayerScreenMounted };
        }),
    playerDockHeight: 0,
    setPlayerDockHeight: (height) =>
        set((state) => (state.playerDockHeight === height ? state : { playerDockHeight: height })),
    importBannerHeight: 0,
    setImportBannerHeight: (height) =>
        set((state) => (state.importBannerHeight === height ? state : { importBannerHeight: height })),
    playerDockPresentationHold: false,
    setPlayerDockPresentationHold: (hold) =>
        set((state) => (state.playerDockPresentationHold === hold ? state : { playerDockPresentationHold: hold })),
    activeSelectionDockHeight: 0,
    setActiveSelectionDockHeight: (height) =>
        set((state) => (state.activeSelectionDockHeight === height ? state : { activeSelectionDockHeight: height })),

    inlineTarget: null,
    setInlineTarget: (target) =>
        set((state) =>
            state.inlineTarget === target ||
            (state.inlineTarget != null &&
                target != null &&
                state.inlineTarget.ideaId === target.ideaId &&
                state.inlineTarget.clipId === target.clipId)
                ? state
                : { inlineTarget: target }
        ),
    inlinePositionMs: 0,
    inlineDurationMs: 0,
    inlineIsPlaying: false,
    setInlinePlaybackState: ({ positionMs, durationMs, isPlaying }) =>
        set((state) => {
            if (
                state.inlinePositionMs === positionMs &&
                state.inlineDurationMs === durationMs &&
                state.inlineIsPlaying === isPlaying
            ) {
                return state;
            }
            return {
                inlinePositionMs: positionMs,
                inlineDurationMs: durationMs,
                inlineIsPlaying: isPlaying,
            };
        }),
    inlineStopRequestToken: 0,
    requestInlineStop: () =>
        set((state) =>
            // Nothing previewing: nothing to stop, nobody to notify.
            state.inlineTarget == null && !state.inlineIsPlaying
                ? state
                : {
                      inlineStopRequestToken: state.inlineStopRequestToken + 1,
                      inlineTarget: null,
                      inlinePositionMs: 0,
                      inlineDurationMs: 0,
                      inlineIsPlaying: false,
                  }
        ),
});
