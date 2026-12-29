import { useAudioPlayer } from "expo-audio";
import { useThrottledAudioPlayerStatus } from "./useThrottledAudioPlayerStatus";
import { useTransportClock } from "./useTransportClock";
import { useEffect, useMemo, useRef, useState } from "react";
import { ClipVersion, InlinePlayerClock, InlinePreviewNeighbours, InlineTarget } from "../types";
import { getClipPlaybackUri } from "../domain/clipPresentation";
import { resolvePreviousAction } from "../domain/transportPrevious";
import { createTransportPositionChannel } from "../domain/transportPosition";
import { activateAndPlay, replacePlaybackSource } from "../services/transportPlayback";
import { getLockScreenArtworkUrl } from "../services/lockScreenArtwork";
import { buildClipLockScreenMetadata } from "../services/lockScreenMetadata";
import { useStore } from "../state/useStore";
import { appActions } from "../state/actions";
import { i18n } from "../i18n/instance";

type Args = {
  onBeforePlayNew?: () => Promise<void> | void;
};

type ResetInlinePlayerOptions = {
  awaitPause?: boolean;
};

type SourceSwitchHold = {
  requestId: number;
  startedAtMs: number;
  previousPositionMs: number;
  previousDurationMs: number;
};

type PendingPlayTarget = {
  requestId: number;
  ideaId: string;
  clipId: string;
};

/** Where a preview stood when it was stopped, for the full player that opens
 *  the same clip next (founder, 2026-11-13: it must not start from 0:00). */
type PreviewHandoff = {
  clipId: string;
  positionMs: number;
  wasPlaying: boolean;
  at: number;
};

/** The full player opens right after the preview stops; past this the stop was
 *  its own decision and the clip opens from the start. */
const PREVIEW_HANDOFF_WINDOW_MS = 10_000;
/** A second press this soon after pressing play is the same press again, not a
 *  pause: it used to leave the card live and silent at 0:00. */
const DOUBLE_PRESS_GUARD_MS = 500;

const SOURCE_SWITCH_READY_POSITION_MS = 500;
const SOURCE_SWITCH_LOAD_TIMEOUT_MS = 2500;

function durationToleranceMs(durationMs: number) {
  return Math.max(750, durationMs * 0.2);
}

export function useInlinePlayer({ onBeforePlayNew }: Args = {}) {
  const [inlineTarget, setInlineTarget] = useState<InlineTarget>(null);
  const [inlinePlayingOverride, setInlinePlayingOverride] = useState<boolean | null>(null);
  const [inlinePositionOverrideMs, setInlinePositionOverrideMs] = useState<number | null>(null);
  const [inlineDurationOverrideMs, setInlineDurationOverrideMs] = useState<number | null>(null);
  const [sourceSwitchToken, setSourceSwitchToken] = useState<number | null>(null);
  const playRequestIdRef = useRef(0);
  const sourceSwitchHoldRef = useRef<SourceSwitchHold | null>(null);
  const pendingPlayTargetRef = useRef<PendingPlayTarget | null>(null);
  const previewHandoffRef = useRef<PreviewHandoff | null>(null);
  const lastPlayPressRef = useRef<{ clipId: string; at: number } | null>(null);
  // The list the preview was started from (a collection's cards, a sketch's
  // takes). A headset's or the lock screen's next / previous walks it, so a
  // preview on Bluetooth is not stuck on one clip (founder, 2026-12-26).
  const neighboursRef = useRef<InlinePreviewNeighbours | null>(null);
  // The last card previewed: where "next" starts from once a clip has played out.
  const lastTargetRef = useRef<{ ideaId: string; clipId: string } | null>(null);
  const keepLockScreenOnceRef = useRef(false);
  const stopRequestToken = useStore((s) => s.inlineStopRequestToken);
  const setStoreInlineTarget = useStore((s) => s.setInlineTarget);
  const setInlinePlaybackState = useStore((s) => s.setInlinePlaybackState);
  const handledStopTokenRef = useRef(stopRequestToken);

  const playerOptions = useMemo(() => ({ updateInterval: 100, keepAudioSessionActive: true }), []);
  const player = useAudioPlayer(null, playerOptions);
  // Position for the VISUAL playhead travels engine → channel → shared value with no
  // render in between (the same path the reel uses). React only commits on transitions
  // and once per displayed second — the whole app re-renders under the root provider
  // on these commits, so cadence matters.
  const positionChannel = useMemo(createTransportPositionChannel, []);
  const { status } = useThrottledAudioPlayerStatus(player, {
    positionIntervalMs: 200,
    onRawStatus: (raw) => {
      // While a source switch is held the engine still reports the OUTGOING clip's
      // position; publish the reset (0) the React override shows, not that.
      const held = sourceSwitchHoldRef.current !== null;
      positionChannel.publish({
        positionMs: held ? 0 : Math.round((raw.currentTime ?? 0) * 1000),
        isPlaying: !!raw.playing && !raw.didJustFinish,
        playbackRate: 1,
      });
    },
  });
  const rawInlinePosition = Math.round((status.currentTime ?? 0) * 1000);
  const rawInlineDuration = Math.round((status.duration ?? 0) * 1000);
  const inlinePosition = inlinePositionOverrideMs ?? rawInlinePosition;
  const inlineDuration = inlineDurationOverrideMs ?? rawInlineDuration;
  const nativeInlinePlaying = !!status.playing && !status.didJustFinish;
  const isInlinePlaying = inlinePlayingOverride ?? nativeInlinePlaying;

  const transportClock = useTransportClock({
    positionMs: inlinePosition,
    durationMs: inlineDuration,
    isPlaying: isInlinePlaying,
    playbackRate: 1,
    // A new target parks the visual playhead at 0 and holds off the outgoing clip's
    // stale reports while the source settles.
    resetKey: inlineTarget ? `${inlineTarget.ideaId}:${inlineTarget.clipId}` : null,
    positionChannel,
    channelDriven: true,
  });
  const inlineClock = useMemo<InlinePlayerClock>(
    () => ({
      sharedPositionMs: transportClock.sharedCurrentTimeMs,
      sharedDurationMs: transportClock.sharedDurationMs,
      sharedIsPlaying: transportClock.sharedIsPlaying,
      setDisplayPositionMs: transportClock.setDisplayPositionMs,
    }),
    [transportClock]
  );

  // Latest player-load state, read by the source-switch timeout below (whose
  // closure would otherwise capture stale values when it fires).
  const latestStateRef = useRef({
    rawDurationMs: rawInlineDuration,
    nativePlaying: nativeInlinePlaying,
    playbackState: status.playbackState ?? "",
    isLoaded: !!status.isLoaded,
  });
  latestStateRef.current = {
    rawDurationMs: rawInlineDuration,
    nativePlaying: nativeInlinePlaying,
    playbackState: status.playbackState ?? "",
    isLoaded: !!status.isLoaded,
  };

  function ignoreReleasedPlayerError(error: unknown) {
    const message = String(error);
    return message.includes("already released") || message.includes("cannot be cast");
  }

  function callPlayerSafely(action: () => void | Promise<void>, label: string) {
    try {
      return Promise.resolve(action()).catch((error) => {
        if (!ignoreReleasedPlayerError(error)) {
          console.warn(`INLINE ${label} error`, error);
        }
      });
    } catch (error) {
      if (!ignoreReleasedPlayerError(error)) {
        console.warn(`INLINE ${label} error`, error);
      }
      return Promise.resolve();
    }
  }

  function releaseSourceSwitchHold() {
    sourceSwitchHoldRef.current = null;
    setSourceSwitchToken(null);
    setInlinePositionOverrideMs(null);
    setInlineDurationOverrideMs(null);
  }

  function failSourceSwitchLoad(hold = sourceSwitchHoldRef.current) {
    if (hold && playRequestIdRef.current !== hold.requestId) return;
    sourceSwitchHoldRef.current = null;
    pendingPlayTargetRef.current = null;
    setSourceSwitchToken(null);
    setInlinePositionOverrideMs(null);
    setInlineDurationOverrideMs(null);
    setInlinePlayingOverride(false);
    setInlineTarget(null);
    setStoreInlineTarget(null);
    setInlinePlaybackState({ positionMs: 0, durationMs: 0, isPlaying: false });
    void pauseNativePlayer({ awaitPause: false });
  }

  // Once native playback catches up to an optimistic play/pause override, drop
  // the override and let native status drive the UI again.
  useEffect(() => {
    if (inlinePlayingOverride === null) return;
    if (sourceSwitchToken !== null) return;
    if (nativeInlinePlaying !== inlinePlayingOverride) return;
    setInlinePlayingOverride(null);
  }, [inlinePlayingOverride, nativeInlinePlaying, sourceSwitchToken]);

  // While a source switch is held, watch for the new clip to load (release the
  // hold) or fail to load within the timeout (fail the switch).
  useEffect(() => {
    const hold = sourceSwitchHoldRef.current;
    if (!hold || sourceSwitchToken === null || inlinePositionOverrideMs === null) return;

    if (playRequestIdRef.current !== hold.requestId) {
      releaseSourceSwitchHold();
      return;
    }

    const elapsedMs = Date.now() - hold.startedAtMs;
    const expectedDurationMs = inlineDurationOverrideMs ?? 0;
    const nativeHasLoadedDuration = rawInlineDuration > 0;
    const durationChangedFromPrevious =
      Math.abs(rawInlineDuration - hold.previousDurationMs) > SOURCE_SWITCH_READY_POSITION_MS;
    const durationLooksLikeExpected =
      expectedDurationMs > 0 &&
      Math.abs(rawInlineDuration - expectedDurationMs) <= durationToleranceMs(expectedDurationMs);
    const nativePositionLooksReset =
      nativeHasLoadedDuration &&
      (rawInlinePosition <= SOURCE_SWITCH_READY_POSITION_MS ||
        rawInlinePosition + SOURCE_SWITCH_READY_POSITION_MS < hold.previousPositionMs ||
        (durationChangedFromPrevious && durationLooksLikeExpected));

    if (nativePositionLooksReset) {
      releaseSourceSwitchHold();
      return;
    }

    const sourceLooksUnableToLoad =
      rawInlineDuration === 0 &&
      !nativeInlinePlaying &&
      (status.playbackState === "idle" || status.playbackState === "buffering" || !status.isLoaded);
    if (elapsedMs >= SOURCE_SWITCH_LOAD_TIMEOUT_MS && sourceLooksUnableToLoad) {
      failSourceSwitchLoad(hold);
      return;
    }

    const remainingTimeoutMs = SOURCE_SWITCH_LOAD_TIMEOUT_MS - elapsedMs;
    if (!sourceLooksUnableToLoad || remainingTimeoutMs <= 0) return;

    const timeout = setTimeout(() => {
      if (playRequestIdRef.current !== hold.requestId) return;
      const latest = latestStateRef.current;
      const latestStillUnableToLoad =
        latest.rawDurationMs === 0 &&
        !latest.nativePlaying &&
        (latest.playbackState === "idle" ||
          latest.playbackState === "buffering" ||
          !latest.isLoaded);
      if (!latestStillUnableToLoad) return;
      failSourceSwitchLoad(hold);
    }, remainingTimeoutMs);

    return () => clearTimeout(timeout);
  }, [
    inlineDurationOverrideMs,
    inlinePositionOverrideMs,
    nativeInlinePlaying,
    rawInlineDuration,
    rawInlinePosition,
    sourceSwitchToken,
    status.isLoaded,
    status.playbackState,
  ]);

  // Clip finished playing — clear the active target (unless a source switch is
  // mid-flight, in which case didJustFinish is from the outgoing clip).
  useEffect(() => {
    if (status.didJustFinish && inlineTarget) {
      if (
        sourceSwitchToken !== null ||
        sourceSwitchHoldRef.current ||
        inlinePositionOverrideMs !== null
      ) {
        return;
      }
      setInlineTarget(null);
      setInlinePlayingOverride(false);
    }
  }, [inlinePositionOverrideMs, inlineTarget, sourceSwitchToken, status.didJustFinish]);

  // Publish target + playback state to the store so leaf views can subscribe.
  useEffect(() => {
    setStoreInlineTarget(inlineTarget);
  }, [inlineTarget, setStoreInlineTarget]);

  // Bank the duration the engine loaded, back onto the clip — so previewing a
  // freshly-imported clip (whose stored durationMs is still missing) fills its
  // "0:00" card instead of discarding the number. Once per target; only when the
  // source has settled and a real duration is available.
  const durationWrittenTargetRef = useRef<string | null>(null);
  useEffect(() => {
    if (!inlineTarget) {
      durationWrittenTargetRef.current = null;
      return;
    }
    if (sourceSwitchToken !== null || !status.isLoaded || rawInlineDuration <= 0) return;
    const key = `${inlineTarget.ideaId}:${inlineTarget.clipId}`;
    if (durationWrittenTargetRef.current === key) return;

    const state = useStore.getState();
    for (const workspace of state.workspaces) {
      const idea = workspace.ideas.find((candidate) => candidate.id === inlineTarget.ideaId);
      const clip = idea?.clips.find((candidate) => candidate.id === inlineTarget.clipId);
      if (!clip) continue;
      durationWrittenTargetRef.current = key; // handled — don't rescan this target
      if (!clip.durationMs || clip.durationMs <= 0) {
        appActions.hydrateClipAudioMetadata(workspace.id, inlineTarget.ideaId, inlineTarget.clipId, {
          durationMs: rawInlineDuration,
        });
      }
      break;
    }
  }, [inlineTarget, sourceSwitchToken, status.isLoaded, rawInlineDuration]);

  useEffect(() => {
    setInlinePlaybackState({
      positionMs: inlinePosition,
      durationMs: inlineDuration,
      isPlaying: isInlinePlaying,
    });
  }, [inlineDuration, inlinePosition, isInlinePlaying, setInlinePlaybackState]);

  // App-wide "stop any preview" event (e.g. recording, opening the full player).
  useEffect(() => {
    if (stopRequestToken === handledStopTokenRef.current) return;
    handledStopTokenRef.current = stopRequestToken;
    void resetInlinePlayer();
  }, [stopRequestToken]);

  function clearInlineUiState() {
    // A move the lock screen itself asked for keeps the card it was asked on:
    // dropping it would end Android's media service, which may not be started
    // again while the app is in the background.
    const keepCard = keepLockScreenOnceRef.current;
    keepLockScreenOnceRef.current = false;
    if (!keepCard) {
      try {
        player.clearLockScreenControls();
      } catch {}
    }
    sourceSwitchHoldRef.current = null;
    setSourceSwitchToken(null);
    setInlinePositionOverrideMs(null);
    setInlineDurationOverrideMs(null);
    setInlinePlayingOverride(false);
    setInlineTarget(null);
    setStoreInlineTarget(null);
    setInlinePlaybackState({ positionMs: 0, durationMs: 0, isPlaying: false });
  }

  async function pauseNativePlayer(options?: { awaitPause?: boolean }) {
    const pausePromise = callPlayerSafely(() => player.pause(), "pause");
    if (options?.awaitPause === false) return;
    await pausePromise;
  }

  /** Note where the preview stands before it is cleared. A source that is still
   *  loading has no position of its own yet (the engine reports the last clip's). */
  function rememberPreviewForHandoff() {
    if (!inlineTarget || sourceSwitchHoldRef.current !== null) return;
    let positionMs = inlinePosition;
    try {
      const engineMs = (player.currentTime ?? 0) * 1000;
      if (Number.isFinite(engineMs) && engineMs > 0) positionMs = Math.round(engineMs);
    } catch {}
    previewHandoffRef.current = {
      clipId: inlineTarget.clipId,
      positionMs,
      wasPlaying: isInlinePlaying,
      at: Date.now(),
    };
  }

  /** The stopped preview's position, once, for the full player opening `clipId`. */
  function takePreviewHandoff(clipId: string) {
    const handoff = previewHandoffRef.current;
    previewHandoffRef.current = null;
    if (!handoff || handoff.clipId !== clipId) return null;
    if (Date.now() - handoff.at > PREVIEW_HANDOFF_WINDOW_MS) return null;
    return { positionMs: handoff.positionMs, wasPlaying: handoff.wasPlaying };
  }

  async function resetInlinePlayer(options?: ResetInlinePlayerOptions) {
    rememberPreviewForHandoff();
    neighboursRef.current = null;
    lastTargetRef.current = null;
    playRequestIdRef.current += 1;
    pendingPlayTargetRef.current = null;
    clearInlineUiState();
    await pauseNativePlayer({ awaitPause: options?.awaitPause });
  }

  async function toggleActiveInlinePlayback() {
    try {
      if (isInlinePlaying) {
        setInlinePlayingOverride(false);
        void pauseNativePlayer({ awaitPause: false });
        return;
      }
      if (inlineTarget) lastPlayPressRef.current = { clipId: inlineTarget.clipId, at: Date.now() };
      setInlinePlayingOverride(true);
      await activateAndPlay(player, status, inlineDuration, inlinePosition);
    } catch (err) {
      setInlinePlayingOverride(false);
      console.warn("INLINE toggle error", err);
    }
  }

  /** Where the preview stands in the list it came from, and what lies either side. */
  function readNeighbourhood() {
    const current = inlineTargetRef.current ?? lastTargetRef.current;
    let list: ReturnType<InlinePreviewNeighbours> = [];
    try {
      list = (neighboursRef.current?.() ?? []).filter((item) => !!getClipPlaybackUri(item.clip));
    } catch {
      list = [];
    }
    const index = current
      ? list.findIndex((item) => item.ideaId === current.ideaId && item.clip.id === current.clipId)
      : -1;
    return {
      hasList: list.length > 1 && index >= 0,
      previous: index > 0 ? list[index - 1] : null,
      next: index >= 0 && index < list.length - 1 ? list[index + 1] : null,
    };
  }

  function buildPreviewLockScreenOptions() {
    const { hasList, next } = readNeighbourhood();
    return {
      // The native scrubber covers seeking. With a list around the card, the
      // button slots go to next / previous, as they do for a queue.
      showSeekBackward: false,
      showSeekForward: false,
      showPreviousTrack: hasList,
      showNextTrack: hasList,
      nextTrackEnabled: !!next,
      previousTrackEnabled: true,
    };
  }

  async function toggleInlinePlayback(
    ideaId: string,
    clip: ClipVersion,
    neighbours?: InlinePreviewNeighbours
  ) {
    const playbackUri = getClipPlaybackUri(clip);
    if (!playbackUri) return;

    const pendingPlayTarget = pendingPlayTargetRef.current;
    if (pendingPlayTarget?.ideaId === ideaId && pendingPlayTarget.clipId === clip.id) {
      return;
    }

    if (inlineTarget && inlineTarget.ideaId === ideaId && inlineTarget.clipId === clip.id) {
      const sameTargetStillStarting =
        inlinePlayingOverride === true &&
        !nativeInlinePlaying &&
        (sourceSwitchToken !== null ||
          status.isBuffering ||
          !status.isLoaded ||
          status.playbackState === "idle");
      if (sameTargetStillStarting) {
        const sameTargetLooksStuck =
          sourceSwitchToken === null &&
          !status.isBuffering &&
          !status.isLoaded &&
          status.playbackState === "idle";
        if (!sameTargetLooksStuck) {
          return;
        }
      } else {
        const lastPlayPress = lastPlayPressRef.current;
        if (
          isInlinePlaying &&
          lastPlayPress?.clipId === clip.id &&
          Date.now() - lastPlayPress.at < DOUBLE_PRESS_GUARD_MS
        ) {
          return;
        }
        await toggleActiveInlinePlayback();
        return;
      }
    }

    let requestId: number | null = null;
    try {
      requestId = playRequestIdRef.current + 1;
      playRequestIdRef.current = requestId;
      pendingPlayTargetRef.current = { requestId, ideaId, clipId: clip.id };
      lastPlayPressRef.current = { clipId: clip.id, at: Date.now() };
      // A new preview ends any claim the last one had on the full player.
      previewHandoffRef.current = null;
      neighboursRef.current = neighbours ?? null;
      lastTargetRef.current = { ideaId, clipId: clip.id };

      // Optimistic UI FIRST: the card flips to "playing" on the same tick as the tap.
      // Waiting for the other transport to pause before flipping (the old order) added a
      // visible native-roundtrip delay between pressing play and any visual response.
      clearInlineUiState();
      sourceSwitchHoldRef.current = {
        requestId,
        startedAtMs: Date.now(),
        previousPositionMs: rawInlinePosition,
        previousDurationMs: rawInlineDuration,
      };
      setSourceSwitchToken(requestId);
      setInlinePositionOverrideMs(0);
      setInlineDurationOverrideMs(clip.durationMs ?? 0);
      setInlineTarget({ ideaId, clipId: clip.id });
      setInlinePlayingOverride(true);

      if (onBeforePlayNew) await onBeforePlayNew();
      if (playRequestIdRef.current !== requestId) {
        return;
      }
      await replacePlaybackSource(player, playbackUri, true, {
        seekToStart: false,
        shouldStillPlay: () => playRequestIdRef.current === requestId,
      });
      if (playRequestIdRef.current !== requestId) {
        return;
      }
      void callPlayerSafely(
        () => {
          const idea = useStore
            .getState()
            .workspaces.flatMap((workspace) => workspace.ideas)
            .find((candidate) => candidate.id === ideaId);
          player.setActiveForLockScreen(
            true,
            {
              ...(idea
                ? buildClipLockScreenMetadata(idea, clip)
                : { title: clip.title || i18n.t("common.untitled"), artist: "SongNook" }),
              artworkUrl: getLockScreenArtworkUrl(ideaId),
            },
            buildPreviewLockScreenOptions()
          );
        },
        "lock screen"
      );
    } catch (err) {
      if (requestId !== null && playRequestIdRef.current === requestId) {
        releaseSourceSwitchHold();
        setInlineTarget(null);
        setInlinePlayingOverride(false);
      }
      console.warn("INLINE play error", err);
    } finally {
      if (requestId !== null && pendingPlayTargetRef.current?.requestId === requestId) {
        pendingPlayTargetRef.current = null;
      }
    }
  }

  // Next / previous from a headset or the lock screen, while a preview holds the
  // card. Previous follows the rule every other surface uses: past three seconds
  // it restarts the clip, before that it goes back one.
  const inlineTargetRef = useRef(inlineTarget);
  inlineTargetRef.current = inlineTarget;
  const toggleInlinePlaybackRef = useRef(toggleInlinePlayback);
  toggleInlinePlaybackRef.current = toggleInlinePlayback;
  useEffect(() => {
    const subscription = player.addListener("lockScreenCommand", ({ command }) => {
      if (command !== "nextTrack" && command !== "previousTrack") return;
      const neighbours = neighboursRef.current;
      if (!neighbours) return;
      const { previous, next } = readNeighbourhood();
      if (command === "previousTrack") {
        let positionMs = 0;
        try {
          positionMs = (player.currentTime ?? 0) * 1000;
        } catch {}
        const action = resolvePreviousAction({
          positionMs: inlineTargetRef.current ? positionMs : 0,
          hasPreviousItem: !!previous,
        });
        if (action === "restart" || !previous) {
          if (inlineTargetRef.current) void callPlayerSafely(() => player.seekTo(0), "seek");
          return;
        }
        keepLockScreenOnceRef.current = true;
        void toggleInlinePlaybackRef.current(previous.ideaId, previous.clip, neighbours);
        return;
      }
      if (!next) return;
      keepLockScreenOnceRef.current = true;
      void toggleInlinePlaybackRef.current(next.ideaId, next.clip, neighbours);
    });
    return () => subscription.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player]);

  async function seekInline(ms: number) {
    const durationMs = inlineDuration || Math.round((status.duration ?? 0) * 1000);
    const targetMs = Math.max(0, Math.min(ms, durationMs || ms));
    await callPlayerSafely(() => player.seekTo(targetMs / 1000), "seek");
  }

  // Scrub gesture hooks for the MiniProgress contract. Inline preview seeks while
  // playing (no pause needed), so begin/cancel have no extra work; the seek lands
  // on release via endInlineScrub.
  async function beginInlineScrub() {}

  async function endInlineScrub(ms: number) {
    // Land the visual playhead on release, before the engine gets there — and veto
    // the reports that still read as the position we came from.
    transportClock.setDisplayPositionMs(ms);
    await seekInline(ms);
  }

  async function cancelInlineScrub() {}

  useEffect(() => {
    return () => {
      setStoreInlineTarget(null);
      setInlinePlaybackState({ positionMs: 0, durationMs: 0, isPlaying: false });
      try {
        player.clearLockScreenControls();
      } catch {}
      void callPlayerSafely(() => player.pause(), "pause");
    };
  }, [player, setInlinePlaybackState, setStoreInlineTarget]);

  return {
    inlineTarget,
    inlinePosition,
    inlineDuration,
    isInlinePlaying,
    inlineClock,
    toggleInlinePlayback,
    beginInlineScrub,
    endInlineScrub,
    cancelInlineScrub,
    seekInline,
    resetInlinePlayer,
    takePreviewHandoff,
  };
}
