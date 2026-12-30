import { setLoadedSource } from "../services/loadedSource";
import { useAudioPlayer, type AudioStatus } from "expo-audio";
import { useThrottledAudioPlayerStatus } from "./useThrottledAudioPlayerStatus";
import {
  createTransportPositionChannel,
  resolveSourcePositionHold,
  type SourcePositionHold,
} from "../domain/transportPosition";
import { resolvePreviousAction } from "../domain/transportPrevious";
import * as FileSystem from "expo-file-system/legacy";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import { ClipVersion, PlayerTarget } from "../types";
import {
  getClipPlaybackDurationMs,
  getClipPlaybackUri,
} from "../domain/clipPresentation";
import { activateAndPlay, replacePlaybackSource, waitForSwappedSource } from "../services/transportPlayback";
import { mixHasLateLayer } from "../services/mixInputHeads";
import { isSoloMixUri } from "../services/soloMix";
import { getLockScreenArtworkUrl, prefetchLockScreenArtwork } from "../services/lockScreenArtwork";
import { beginForegroundAudioLoad, endForegroundAudioLoad } from "../services/audioForegroundActivity";
import {
  BACKGROUND_STATUS_INTERVAL_MS,
  isBackgroundPositionHeld,
  subscribeBackgroundPositionHold,
} from "../services/backgroundPosition";
import { appActions, isClipOverdubMixPending } from "../state/actions";
import { buildClipOverdubMixInputs } from "../domain/overdub";
import { useStore } from "../state/useStore";

/** Clips whose stale rendered mix is already being healed — don't double-schedule. */
const mixSelfHealInFlight = new Set<string>();

/**
 * Resolve the URI the player should actually load, with loud diagnostics. A layered
 * clip's rendered mix is a derived FILE that can go stale (e.g. the app died between a
 * mix swap's file cleanup and the state persist) — a dangling reference makes that one
 * clip silently unplayable. Log exactly what we chose and whether it exists on disk; a
 * missing rendered mix SELF-HEALS: clear the stale reference (so playback resolves to
 * the base take immediately) and queue a fresh background render so the layers return.
 */
async function resolvePlayableUriWithDiagnostics(
  ideaId: string,
  clip: ClipVersion
): Promise<string | null> {
  const mixUri = clip.overdub?.renderedMixUri ?? null;
  const playbackUri = getClipPlaybackUri(clip);
  if (!playbackUri) {
    console.warn(
      `[playback] clip ${clip.id} ("${clip.title}") has NO playable source ` +
        `(renderedMixUri=${mixUri ?? "none"}, audioUri=${clip.audioUri ?? "none"})`
    );
    return null;
  }

  const usingMix = playbackUri === mixUri;
  const info = await FileSystem.getInfoAsync(playbackUri).catch(() => null);
  console.log(
    `[playback] clip ${clip.id} ("${clip.title}") source=${usingMix ? "rendered-mix" : "base"} ` +
      `exists=${info ? String(info.exists) : "unknown"}` +
      `${info?.exists && "size" in info ? ` size=${info.size}` : ""} uri=${playbackUri}`
  );

  // A solo mix stands in for the clip's mix (services/soloMix.ts); a missing one is
  // scratch gone, never a reason to clear the clip's real mix.
  if (info && !info.exists && isSoloMixUri(playbackUri)) {
    return null;
  }

  if (info && !info.exists && usingMix && clip.audioUri) {
    console.warn(
      `[playback] rendered mix file MISSING for clip ${clip.id} — playing the base take ` +
        `and re-rendering the layer mix in the background (self-heal)`
    );
    if (!mixSelfHealInFlight.has(clip.id)) {
      mixSelfHealInFlight.add(clip.id);
      try {
        // Drop the dangling reference first so every consumer resolves to the base take,
        // then rebuild the mix from the (intact) base + stem files.
        useStore.getState().clearClipOverdubRenderedMix(ideaId, clip.id);
        void appActions
          .rerenderClipOverdubMix(ideaId, clip.id)
          .catch((error) => {
            console.warn(`[playback] mix self-heal re-render failed for clip ${clip.id}`, error);
          })
          .finally(() => {
            mixSelfHealInFlight.delete(clip.id);
          });
      } catch (error) {
        mixSelfHealInFlight.delete(clip.id);
        console.warn(`[playback] mix self-heal failed for clip ${clip.id}`, error);
      }
    }
    return clip.audioUri;
  }

  // Mixes made before 2026-12-30 on Android hold their layers ~45 ms late; made again
  // once, behind the one that plays now.
  if (usingMix && mixHasLateLayer(clip) && !mixSelfHealInFlight.has(clip.id)) {
    mixSelfHealInFlight.add(clip.id);
    void appActions
      .rerenderClipOverdubMix(ideaId, clip.id)
      .catch((error) => console.warn(`[playback] mix refresh failed for clip ${clip.id}`, error))
      .finally(() => mixSelfHealInFlight.delete(clip.id));
  }

  // Layers that can be heard but were never mixed (the app closed while it was being made,
  // or making it failed): without this the take plays bare for good.
  if (
    !usingMix &&
    clip.overdub &&
    buildClipOverdubMixInputs(clip).length > 1 &&
    !isClipOverdubMixPending(ideaId, clip.id) &&
    !mixSelfHealInFlight.has(clip.id)
  ) {
    mixSelfHealInFlight.add(clip.id);
    void appActions
      .rerenderClipOverdubMix(ideaId, clip.id)
      .catch((error) => console.warn(`[playback] missing mix not made for clip ${clip.id}`, error))
      .finally(() => mixSelfHealInFlight.delete(clip.id));
  }

  return playbackUri;
}

type SourceSwap = {
  operationId: number;
  clipId: string;
  play: boolean;
  /** Where someone moved the song while it was being swapped. */
  seekMs: number | null;
};

type Args = {
  onBeforePlayNew?: () => Promise<void> | void;
};

type LockScreenMetadata = {
  title?: string;
  artist?: string;
  albumTitle?: string;
};

// Lock-screen "previous" follows the universal media convention (Spotify, Apple
// Music, media3's default): pressing it past this position restarts the clip;
// pressing it within the threshold goes to the previous queue item. 3000ms is
// media3's own maxSeekToPreviousPositionMs default.

// Lock-screen button config derives from the live queue: next is grayed out at
// the end of the queue (or with no queue), previous stays tappable because it
// always at least restarts the clip.
const buildLockScreenOptions = () => {
  const { playerQueue, playerQueueIndex } = useStore.getState();
  return {
    // The native scrubber handles in-clip seeking; the button slots go to
    // queue navigation instead (mirrors the mini player's prev/next).
    showSeekBackward: false,
    showSeekForward: false,
    showPreviousTrack: true,
    showNextTrack: true,
    nextTrackEnabled: playerQueueIndex < playerQueue.length - 1,
    previousTrackEnabled: true,
  };
};

// How long a reported position may be held at a gate target (source swap or seek)
// before we give up waiting for the native clock to converge. Seeks inside long files
// (30+ min) can take well over a second under load — a short gate lets stale pre-seek
// positions leak through and the playhead visibly "jumps back and around" before
// landing. Convergence releases the gate early, so fast seeks pay nothing.
const SOURCE_POSITION_GATE_MS = 2500;
// How close the native clock must land to the seek target before the gate releases and
// resumes showing the real position. Must be wide enough to count a normal landing as
// "arrived" — m4a/AAC seeks snap to the nearest keyframe (often 150–300ms off the request),
// and a resumed playhead moves further away each frame. Too tight (the old 120ms) meant a
// keyframe-off or playing seek never converged, so the gate froze the display at the target
// for the full timeout and then snapped — the "jumps away then returns" scrub glitch. A
// backward/forward scrub's STALE pre-seek report is seconds away, so this still rejects it.
const SOURCE_POSITION_GATE_TOLERANCE_MS = 320;

export function useFullPlayer({ onBeforePlayNew }: Args = {}) {
  const [playerTarget, setPlayerTarget] = useState<PlayerTarget>(null);
  const [finishedPlaybackToken, setFinishedPlaybackToken] = useState(0);
  const [finishedPlaybackClipId, setFinishedPlaybackClipId] = useState<string | null>(null);
  // Bumped whenever a load operation SETTLES (success, failure, or mid-flight abort).
  // Screens key their load-reconciliation effects on this so an aborted open — which
  // otherwise changes no React state — still triggers a re-check instead of leaving
  // the engine silently pointed at the previous clip while the UI shows the new one.
  const [engineOpNonce, setEngineOpNonce] = useState(0);
  const operationIdRef = useRef(0);
  const isMountedRef = useRef(true);
  // Ref mirror so stable callbacks (togglePlayer) can read the engine's loaded
  // target at call time without depending on the state value.
  const playerTargetRef = useRef<PlayerTarget>(null);
  playerTargetRef.current = playerTarget;
  // The clip currently being loaded, and whether it should play once loaded. Repeated
  // opens of the SAME clip coalesce onto the in-flight load instead of restarting it —
  // without this, mashing play during a slow load (big library) makes each press abort
  // the previous load via a new operation id, so nothing ever finishes (a livelock that
  // only clears after you stop pressing). A different clip still supersedes normally.
  const openingClipIdRef = useRef<string | null>(null);
  const autoplayWhenLoadedRef = useRef(false);
  // Whether the source swap under way ends playing. The engine is paused while its audio is
  // replaced, so a second swap started then (a nudge, then another; Solo right after Mute)
  // read "paused" and the song stopped for good (2026-12-30). The answer is carried over,
  // and a play or pause pressed meanwhile changes it.
  const swapRef = useRef<SourceSwap | null>(null);
  /** Counts pauses: a play still waiting for the audio session gives way to a later one. */
  const pausesRef = useRef(0);
  const previousDidJustFinishRef = useRef(false);
  const lastPublishedPlaybackRef = useRef({
    at: 0,
    positionMs: 0,
    durationMs: 0,
    isPlaying: false,
  });
  const setPlayerPlaybackState = useStore((s) => s.setPlayerPlaybackState);

  const playerOptions = useMemo(() => ({ updateInterval: 50 }), []);
  const player = useAudioPlayer(null, playerOptions);
  /** The rate last asked for: what an idle player's 0 stands for. */
  const [requestedRate, setRequestedRate] = useState(1);
  const sourcePositionGateRef = useRef<SourcePositionHold | null>(null);
  /**
   * How position reaches the reel: straight off the native status event, no React commit
   * in between. The reel's visual clock subscribes to this. Rendering at the report
   * cadence is what tore the reel's overlays off its canvas — any commit landing
   * mid-animation does, at any rate (docs/product-plan/reel-smoothness-findings.md).
   */
  const positionChannel = useRef(createTransportPositionChannel()).current;
  /** Latest believed position, kept fresh off the raw status stream for imperative readers. */
  const playerPositionRef = useRef(0);

  // Runs ~20×/second on the JS thread, before any render. This is the ONLY place the
  // source-position hold is allowed to change state, so the render path below can consult
  // the same rule without the two disagreeing about when the engine arrived.
  const handleRawStatus = useCallback(
    (next: AudioStatus) => {
      const rawMs = Math.round((next.currentTime ?? 0) * 1000);
      const gate = sourcePositionGateRef.current;
      const resolved = resolveSourcePositionHold(
        rawMs,
        gate,
        Date.now(),
        SOURCE_POSITION_GATE_TOLERANCE_MS
      );
      if (resolved.shouldAccept && gate) {
        gate.accepted = true;
      }
      // Imperative readers (seekBy, record-a-layer punch-in) read this at call time. It
      // used to be mirrored from a render, so slowing the commit cadence would have let it
      // go up to a second stale; taken from the raw event it is fresher than it ever was.
      playerPositionRef.current = resolved.positionMs;
      positionChannel.publish({
        positionMs: resolved.positionMs,
        isPlaying: !!next.playing && !next.didJustFinish,
        // Same falsy-zero guard as `playbackRate` below — an idle 0 here would
        // stall the reel's between-sample extrapolation.
        playbackRate:
          typeof next.playbackRate === "number" && next.playbackRate > 0 ? next.playbackRate : 1,
        seekLanded: resolved.shouldAccept,
      });
    },
    [positionChannel]
  );

  // Throttled: transitions commit immediately; pure position ticks re-render at ~5Hz
  // instead of the native 20Hz. Nothing in the React tree needs position at speed — the
  // reel takes it from `positionChannel` above — but plenty of it needs a periodically
  // fresh value (lock screen metadata, near-end checks, the store's playback state).
  const { status, statusRef } = useThrottledAudioPlayerStatus(player, {
    positionIntervalMs: 200,
    onRawStatus: handleRawStatus,
  });
  // Android: with the app off screen the engine reports once a second instead of
  // twenty times, unless a loop or the click still reads the position. The setter
  // exists only in builds carrying the expo-audio patch that adds it — hence `?.`.
  useEffect(() => {
    const apply = () => {
      try {
        (
          player as unknown as { setBackgroundUpdateInterval?: (intervalMs: number) => void }
        ).setBackgroundUpdateInterval?.(isBackgroundPositionHeld() ? 0 : BACKGROUND_STATUS_INTERVAL_MS);
      } catch {
        // ignore released player cleanup races
      }
    };
    apply();
    return subscribeBackgroundPositionHold(apply);
  }, [player]);

  const rawPlayerPosition = Math.round((status.currentTime ?? 0) * 1000);
  const playerDuration = Math.round((status.duration ?? 0) * 1000);
  // Read-only against the hold: `handleRawStatus` owns accepting it.
  const playerPosition = resolveSourcePositionHold(
    rawPlayerPosition,
    sourcePositionGateRef.current,
    Date.now(),
    SOURCE_POSITION_GATE_TOLERANCE_MS
  ).positionMs;
  const isPlayerPlaying = !!status.playing && !status.didJustFinish;
  const didPlayerJustFinish = !!status.didJustFinish;
  // `?? 1` was not enough: a paused/idle player reports rate 0, and 0 is not
  // nullish. That zero reached the practice speed dial, which clamps into its
  // range and so read 0.5× — the floor — as if the musician had chosen it.
  // Only a positive rate is a real rate; anything else means "the rate last asked
  // for", not "normal": a take that plays to its end reports 0, and reading that as
  // 1× put a slowed take back to full speed every time it finished (2026-10-31).
  const playbackRate =
    typeof status.playbackRate === "number" && status.playbackRate > 0 ? status.playbackRate : requestedRate;
  // Keep transport callbacks stable. PlayerScreen is always mounted, so function identity churn
  // here can retrigger effect chains and store updates on every render.
  const playerDurationRef = useRef(playerDuration);
  const lockScreenMetadataRef = useRef<LockScreenMetadata | undefined>(undefined);
  const isLockScreenActiveRef = useRef(false);
  const appStateRef = useRef(AppState.currentState);
  const currentSourceUriRef = useRef<string | null>(null);
  const twinMutedRef = useRef(false);

  const holdSourcePositionAt = useCallback((targetMs: number, sourceMs?: number | null) => {
    const safeTargetMs = Math.max(0, targetMs);
    sourcePositionGateRef.current = {
      targetMs: safeTargetMs,
      // Where we came from, so a short seek's stale reports can't pass for a landing.
      sourceMs: sourceMs ?? playerPositionRef.current,
      until: Date.now() + SOURCE_POSITION_GATE_MS,
      accepted: false,
    };
    playerPositionRef.current = safeTargetMs;
  }, []);

  const releaseSourcePositionHold = useCallback(() => {
    sourcePositionGateRef.current = null;
  }, []);

  useEffect(() => {
    playerPositionRef.current = playerPosition;
    playerDurationRef.current = playerDuration;
  }, [playerDuration, playerPosition]);

  useEffect(() => {
    const justFinishedNow = didPlayerJustFinish && !previousDidJustFinishRef.current;
    if (justFinishedNow) {
      setFinishedPlaybackClipId(playerTarget?.clipId ?? null);
      setFinishedPlaybackToken((prev) => prev + 1);
    }
    previousDidJustFinishRef.current = didPlayerJustFinish;
  }, [didPlayerJustFinish, playerTarget?.clipId]);

  useEffect(() => {
    // While a DIFFERENT clip is loading, the engine's status still describes the
    // previous clip (a paused source emits no fresh ticks, and pause/replace land
    // several awaits into openPlayer). Publishing it would stomp the zeroed state
    // openPlayer just wrote for the incoming clip — stand down until the load
    // settles; the finally block's engineOpNonce keeps screens reconciled.
    if (
      openingClipIdRef.current !== null &&
      openingClipIdRef.current !== playerTargetRef.current?.clipId
    ) {
      return;
    }
    // The muted twin's clock is not the one the musician hears.
    if (twinMutedRef.current) return;
    const now = Date.now();
    const lastPublished = lastPublishedPlaybackRef.current;
    const shouldPublish =
      lastPublished.isPlaying !== isPlayerPlaying ||
      lastPublished.durationMs !== playerDuration ||
      now - lastPublished.at >= 150 ||
      Math.abs(playerPosition - lastPublished.positionMs) >= 250;

    if (!shouldPublish) {
      return;
    }

    // Diagnostic: an unexplained playing→paused flip (no user pause, no clip end)
    // is the signature of native-side interference — codec starvation from a decode,
    // audio-focus loss, an interruption. Keep it visible so field reports of "it
    // paused by itself" can be correlated against the surrounding [waveform]/
    // [hydration] log lines.
    if (lastPublished.isPlaying && !isPlayerPlaying && !didPlayerJustFinish) {
      console.log(
        `[playback] playing→paused at ${playerPosition}ms (not end-of-clip — user pause or native interruption)`
      );
    }

    setPlayerPlaybackState({
      positionMs: playerPosition,
      durationMs: playerDuration,
      isPlaying: isPlayerPlaying,
    });
    lastPublishedPlaybackRef.current = {
      at: now,
      positionMs: playerPosition,
      durationMs: playerDuration,
      isPlaying: isPlayerPlaying,
    };
  }, [didPlayerJustFinish, isPlayerPlaying, playerDuration, playerPosition, setPlayerPlaybackState]);

  // Resolve the bundled artwork before the first activation so the lock screen
  // never appears artless while the asset is still being materialized.
  useEffect(() => {
    prefetchLockScreenArtwork();
  }, []);

  // Lock-screen prev/next drive the queue exactly like the mini player's buttons
  // (GlobalMediaDock): stop any inline preview, then move the queue index.
  // Previous follows `resolvePreviousAction` — the same rule every other surface with
  // the button uses; next is a guarded no-op at the queue end (the button is also
  // grayed out natively via nextTrackEnabled).
  useEffect(() => {
    const subscription = player.addListener("lockScreenCommand", ({ command }) => {
      // Android ended the session on its own (task swiped away, service killed):
      // the native slot is gone, so the next play must claim it again.
      if (command === "sessionEnded") {
        isLockScreenActiveRef.current = false;
        return;
      }

      const { playerQueue, playerQueueIndex } = useStore.getState();

      if (command === "previousTrack") {
        const action = resolvePreviousAction({
          positionMs: player.currentTime * 1000,
          hasPreviousItem: playerQueue.length > 0 && playerQueueIndex > 0,
        });
        if (action === "restart") {
          player.seekTo(0);
          return;
        }
        useStore.getState().requestInlineStop();
        useStore.getState().advancePlayerQueue("previous", true);
        return;
      }

      if (playerQueueIndex + 1 >= playerQueue.length) return;
      useStore.getState().requestInlineStop();
      useStore.getState().advancePlayerQueue("next", true);
    });

    return () => {
      subscription.remove();
    };
  }, [player]);

  // Keep the native next-button enabled state in step with the queue: gray it
  // out on the last item, light it back up when something is queued behind it.
  useEffect(() => {
    let lastNextEnabled: boolean | null = null;
    const unsubscribe = useStore.subscribe((state) => {
      const nextEnabled = state.playerQueueIndex < state.playerQueue.length - 1;
      if (nextEnabled === lastNextEnabled) return;
      lastNextEnabled = nextEnabled;
      if (!isLockScreenActiveRef.current) return;
      try {
        player.updateLockScreenOptions(buildLockScreenOptions());
      } catch {
        // ignore released player cleanup races
      }
    });

    return unsubscribe;
  }, [player]);

  const activateLockScreenControls = useCallback((metadata?: LockScreenMetadata) => {
    try {
      player.setActiveForLockScreen(
        true,
        {
          ...metadata,
          artist: metadata?.artist ?? "SongNook",
          artworkUrl: getLockScreenArtworkUrl(useStore.getState().playerTarget?.ideaId),
        },
        buildLockScreenOptions()
      );
      isLockScreenActiveRef.current = true;
    } catch (error) {
      isLockScreenActiveRef.current = false;
      const message = error instanceof Error ? error.message : String(error);
      const isBackgroundStartRestriction =
        Platform.OS === "android" &&
        message.includes("ForegroundServiceStartNotAllowedException");

      if (!isBackgroundStartRestriction) {
        console.warn("FULL lock screen activate error", error);
      }
    }
  }, [player]);

  // Android may only start its media service while the app is on screen (a
  // background start is refused), so a claim waits for the app to come back.
  // iOS has no such rule: a queue that moves on with the phone locked, or a take
  // that ends in the background, gets its card and headset controls at once.
  const canClaimLockScreenNow = useCallback(
    () => Platform.OS === "ios" || appStateRef.current === "active",
    []
  );

  const clearLockScreenControls = useCallback(() => {
    try {
      player.clearLockScreenControls();
    } catch {
      // ignore released player cleanup races
    }
    isLockScreenActiveRef.current = false;
  }, [player]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      appStateRef.current = nextState;

      if (nextState === "active" && isPlayerPlaying && !isLockScreenActiveRef.current) {
        activateLockScreenControls(lockScreenMetadataRef.current);
      }
    });

    return () => {
      subscription.remove();
    };
  }, [activateLockScreenControls, isPlayerPlaying]);

  useEffect(() => {
    return () => {
      isMountedRef.current = false;
      operationIdRef.current += 1;
      setPlayerPlaybackState({
        positionMs: 0,
        durationMs: 0,
        isPlaying: false,
      });
      clearLockScreenControls();
    };
  }, [clearLockScreenControls, setPlayerPlaybackState]);

  // The media session persists across pauses (standard media behavior: a paused
  // card stays up, with pause reflected natively). It is only torn down when the
  // playback session truly ends — closePlayer and unmount. Skipping re-activation
  // while already active avoids the native session rebuild that made the card
  // blink on every pause/play and scrub. (History: clear-on-pause came from
  // b7949d0 as an implicit handoff with the inline preview player; the handoff
  // is now explicit — see the inline-claim effect below.)
  useEffect(() => {
    if (!isPlayerPlaying) return;
    if (isLockScreenActiveRef.current) return;
    // Sound with no card is the worse state, so a start of playback asks even in
    // the background. Android may refuse (the service then answers "sessionEnded"
    // and the claim waits for the app to come back, as before).
    if (!canClaimLockScreenNow() && Platform.OS !== "android") return;
    activateLockScreenControls(lockScreenMetadataRef.current);
  }, [activateLockScreenControls, isPlayerPlaying]);

  // Explicit handoff with the inline preview player (it claims the lock screen
  // for background audio during previews — f63302c). When inline claims, our
  // native slot is gone regardless of what our ref says; when inline releases,
  // re-claim on behalf of the still-loaded full-player session so the card
  // survives previews instead of vanishing with them.
  useEffect(() => {
    let lastInlineTarget = useStore.getState().inlineTarget;
    const unsubscribe = useStore.subscribe((state) => {
      const previous = lastInlineTarget;
      lastInlineTarget = state.inlineTarget;

      if (!previous && state.inlineTarget) {
        isLockScreenActiveRef.current = false;
        return;
      }

      if (previous && !state.inlineTarget && state.playerTarget) {
        if (!canClaimLockScreenNow()) return;
        activateLockScreenControls(lockScreenMetadataRef.current);
      }
    });

    return unsubscribe;
  }, [activateLockScreenControls]);

  // Recording is a third claimant of the OS media-control surface: while a
  // recording runs, siteed owns the headset play/pause gestures (its own
  // MediaSession on Android; on iOS it re-targets the shared remote command
  // center, wiping ours). Mirror the inline handoff — mark our claim stale on
  // record start, re-claim for the loaded session when the recording ends.
  useEffect(() => {
    let lastRecordingActive = Boolean(useStore.getState().recordingIdeaId);
    const unsubscribe = useStore.subscribe((state) => {
      const recordingActive = Boolean(state.recordingIdeaId);
      if (recordingActive === lastRecordingActive) return;
      lastRecordingActive = recordingActive;

      if (recordingActive) {
        isLockScreenActiveRef.current = false;
        return;
      }

      if (state.playerTarget && canClaimLockScreenNow()) {
        activateLockScreenControls(lockScreenMetadataRef.current);
      }
    });

    return unsubscribe;
  }, [activateLockScreenControls]);

  const isOperationActive = useCallback(
    (operationId: number) => isMountedRef.current && operationIdRef.current === operationId,
    []
  );

  const closePlayer = useCallback(async () => {
    const operationId = ++operationIdRef.current;
    try {
      await player.pause();
    } catch {
      // ignore stale player shutdown errors
    }
    if (!isOperationActive(operationId)) return;
    clearLockScreenControls();
    setPlayerPlaybackState({
      positionMs: 0,
      durationMs: 0,
      isPlaying: false,
    });
    lastPublishedPlaybackRef.current = { at: Date.now(), positionMs: 0, durationMs: 0, isPlaying: false };
    setPlayerTarget(null);
    currentSourceUriRef.current = null;
    releaseSourcePositionHold();
  }, [clearLockScreenControls, isOperationActive, player, releaseSourcePositionHold, setPlayerPlaybackState]);

  const openPlayer = useCallback(async (
    ideaId: string,
    clip: ClipVersion,
    metadata?: LockScreenMetadata,
    autoPlay = false,
    /** Open at this position instead of the start: where a card's preview of
     *  this clip stood when the player took over. Ignored near the end. */
    startAtMs = 0
  ) => {
    // Already loading THIS clip: coalesce onto the in-flight load rather than aborting
    // and restarting it (that's the mash-play-during-load livelock). Only ever upgrade
    // to autoplay — a later plain open must not cancel an autoplay a play-press asked for.
    if (openingClipIdRef.current === clip.id) {
      if (autoPlay) autoplayWhenLoadedRef.current = true;
      return;
    }
    openingClipIdRef.current = clip.id;
    autoplayWhenLoadedRef.current = autoPlay;
    // Claim the operation BEFORE the first await so a DIFFERENT clip supersedes this one
    // in user-intent order (claiming after the async URI resolution let a slow early tap
    // cancel a fast later one mid-flight).
    const operationId = ++operationIdRef.current;
    const clipDurationMs = getClipPlaybackDurationMs(clip) ?? 0;
    const startMs =
      startAtMs > 0 && (clipDurationMs <= 0 || startAtMs < clipDurationMs - 1000) ? startAtMs : 0;
    // Zero the visible position BEFORE the first await. The old clip's position lives on
    // in the native player and the throttled status cache (a paused player emits no new
    // ticks), so every render between now and the source swap would otherwise show the
    // PREVIOUS clip's playhead on the new clip. Gate + refs + store all go to 0 up front.
    if (playerTargetRef.current?.clipId !== clip.id) {
      holdSourcePositionAt(startMs);
      const zeroed = {
        positionMs: startMs,
        durationMs: clipDurationMs,
        isPlaying: false,
      };
      setPlayerPlaybackState(zeroed);
      // Keep the throttled publisher's cache in step with the direct write, so its
      // next run doesn't see a phantom delta and republish stale engine status.
      lastPublishedPlaybackRef.current = { at: Date.now(), ...zeroed };
    }
    // Signal foreground load so background hydration stands clear of the codec.
    beginForegroundAudioLoad();
    try {
      const playbackUri = await resolvePlayableUriWithDiagnostics(ideaId, clip);
      if (!playbackUri) {
        // Load never started: the zeroed state above described a clip that won't
        // arrive. Release the hold so the publisher (which resumes after finally)
        // can restore the engine's real status, and let engineOpNonce reconcile
        // the screens.
        releaseSourcePositionHold();
        return;
      }
      if (!isOperationActive(operationId)) return;
      lockScreenMetadataRef.current = metadata;

      if (onBeforePlayNew) await onBeforePlayNew();
      if (!isOperationActive(operationId)) return;

      try {
        holdSourcePositionAt(startMs);
        await player.pause();
        if (!isOperationActive(operationId)) return;

        if (startMs > 0) {
          // Load paused, land on the position, then play: the same order a
          // source swap uses (syncPlayerSource), so nothing is heard from 0:00.
          await replacePlaybackSource(player, playbackUri, false, { seekToStart: false });
          await waitForSwappedSource(player);
          if (!isOperationActive(operationId)) return;
          holdSourcePositionAt(startMs);
          await player.seekTo(startMs / 1000);
          if (!isOperationActive(operationId)) return;
          if (autoplayWhenLoadedRef.current) {
            await player.play();
            if (!isOperationActive(operationId)) return;
          }
        } else {
          // Read the autoplay intent as late as possible so a play-press that arrived
          // during the (slow) load window is honored on this same load.
          const playsOnLoad = autoplayWhenLoadedRef.current;
          await replacePlaybackSource(player, playbackUri, playsOnLoad, {
            shouldStillPlay: () => isOperationActive(operationId) && autoplayWhenLoadedRef.current,
          });
          if (!isOperationActive(operationId)) return;
          // Pressed while it loaded, after the line above had already decided.
          if (!playsOnLoad && autoplayWhenLoadedRef.current) {
            await waitForSwappedSource(player);
            if (!isOperationActive(operationId)) return;
            if (autoplayWhenLoadedRef.current) await player.play();
          }
        }
        currentSourceUriRef.current = playbackUri;
        setLoadedSource(playbackUri);
        // Publish the active target only after the source has loaded. That keeps the UI and
        // persisted player state from pointing at a clip that never actually became playable.
        setPlayerTarget({ ideaId, clipId: clip.id });
      } catch (err) {
        releaseSourcePositionHold();
        setPlayerPlaybackState({
          positionMs: 0,
          durationMs: 0,
          isPlaying: false,
        });
        lastPublishedPlaybackRef.current = { at: Date.now(), positionMs: 0, durationMs: 0, isPlaying: false };
        useStore.getState().clearPlayerQueue();
        setPlayerTarget(null);
        currentSourceUriRef.current = null;
        console.warn(
          `[playback] FULL open error for clip ${clip.id} ("${clip.title}") uri=${playbackUri}`,
          err
        );
      }
    } finally {
      endForegroundAudioLoad();
      // Only the owning open clears the in-flight marker (a superseding different-clip
      // open has already claimed it).
      if (openingClipIdRef.current === clip.id) {
        openingClipIdRef.current = null;
        autoplayWhenLoadedRef.current = false;
      }
      // Settle signal — aborted opens change no other state, and without this the
      // screen's load effect never re-runs and the engine stays on the OLD clip
      // while every store-driven surface shows the new one.
      if (isMountedRef.current) setEngineOpNonce((n) => n + 1);
    }
  }, [holdSourcePositionAt, isOperationActive, onBeforePlayNew, player, releaseSourcePositionHold, setPlayerPlaybackState]);

  const syncPlayerSource = useCallback(async (
    ideaId: string,
    clip: ClipVersion,
    metadata?: LockScreenMetadata,
    resumeAtMs = 0,
    shouldPlay = false
  ) => {
    const underWay = swapRef.current;
    const takesOver = underWay?.operationId === operationIdRef.current && underWay.clipId === clip.id;
    const operationId = ++operationIdRef.current;
    const swap: SourceSwap = {
      operationId,
      clipId: clip.id,
      play: takesOver ? underWay.play : shouldPlay,
      seekMs: takesOver ? underWay.seekMs : null,
    };
    swapRef.current = swap;
    beginForegroundAudioLoad();
    try {
      const playbackUri = await resolvePlayableUriWithDiagnostics(ideaId, clip);
      if (!playbackUri) return;
      if (!takesOver && currentSourceUriRef.current === playbackUri) return;
      if (!isOperationActive(operationId)) return;
      lockScreenMetadataRef.current = metadata;

      try {
        const clipDurationMs = getClipPlaybackDurationMs(clip) ?? resumeAtMs;
        // The same clip with new audio under it (a Solo set, a Mute, a re-rendered mix):
        // carry on from where the audio IS, read from the engine, not from the last
        // published report. That report trails by up to a report interval, and the swap
        // itself takes time; resuming from it rewound the song a little on every Solo or
        // Mute press (founder, 2026-10-26).
        const swapStartedAt = Date.now();
        const sameClip = playerTargetRef.current?.clipId === clip.id;
        const engineMs = sameClip ? (player.currentTime ?? 0) * 1000 : NaN;
        const fromMs = Number.isFinite(engineMs) && engineMs > 0 ? engineMs : resumeAtMs;
        const clampMs = (ms: number) => Math.max(0, Math.min(ms, clipDurationMs));
        holdSourcePositionAt(clampMs(fromMs));
        await player.pause();
        if (!isOperationActive(operationId)) return;

        await replacePlaybackSource(player, playbackUri, false);
        await waitForSwappedSource(player);
        if (!isOperationActive(operationId)) return;

        // While playing, the song kept time through the swap: land where it would be now.
        // Someone who moved it meanwhile chose the place themselves.
        const safeResumeAtMs = clampMs(
          swap.seekMs ?? (sameClip && swap.play ? fromMs + (Date.now() - swapStartedAt) : fromMs)
        );
        holdSourcePositionAt(safeResumeAtMs);
        await player.seekTo(safeResumeAtMs / 1000);
        if (!isOperationActive(operationId)) return;

        if (swap.play) {
          await activateAndPlay(
            player,
            {
              duration: (getClipPlaybackDurationMs(clip) ?? 0) / 1000,
              currentTime: safeResumeAtMs / 1000,
            },
            getClipPlaybackDurationMs(clip) ?? 0,
            safeResumeAtMs,
            { keepPlace: true, shouldStillPlay: () => isOperationActive(operationId) && swap.play }
          );
          if (!isOperationActive(operationId)) return;
        }

        currentSourceUriRef.current = playbackUri;
        setLoadedSource(playbackUri);
        setPlayerTarget({ ideaId, clipId: clip.id });
      } catch (err) {
        releaseSourcePositionHold();
        console.warn(
          `[playback] FULL sync source error for clip ${clip.id} ("${clip.title}") uri=${playbackUri}`,
          err
        );
      }
    } finally {
      if (swapRef.current === swap) swapRef.current = null;
      endForegroundAudioLoad();
      if (isMountedRef.current) setEngineOpNonce((n) => n + 1);
    }
  }, [holdSourcePositionAt, isOperationActive, player, releaseSourcePositionHold]);

  const updateLockScreenMetadata = useCallback((metadata?: LockScreenMetadata) => {
    lockScreenMetadataRef.current = metadata;
    if (!isLockScreenActiveRef.current) {
      return;
    }
    player.updateLockScreenMetadata({
      ...metadata,
      artist: metadata?.artist ?? "SongNook",
      artworkUrl: getLockScreenArtworkUrl(useStore.getState().playerTarget?.ideaId),
    });
  }, [player]);

  // The last line of defense against the "UI shows clip B, audio plays clip A" state:
  // if the loaded source doesn't match the session's intended target (a canceled or
  // silently-failed load left them desynced), don't play the stale audio — load the
  // right clip (with autoplay) instead. Returns true when it took over the play.
  const reconcileToStoreTargetBeforePlay = useCallback(async (): Promise<boolean> => {
    const storeTarget = useStore.getState().playerTarget;
    if (!storeTarget) return false;
    const engineClipId = playerTargetRef.current?.clipId ?? null;
    // An IDLE engine has no prepared source (something called stop() — the OS
    // does on Android when a media card is swiped away): play() would be a
    // silent no-op. Forget the source so the reload below actually reloads.
    const engineIdle = statusRef.current.playbackState === "idle";
    if (engineIdle && currentSourceUriRef.current) {
      console.warn("[playback] engine is idle with a target — reloading before play");
      currentSourceUriRef.current = null;
    }
    if (engineClipId === storeTarget.clipId && currentSourceUriRef.current) return false;
    const idea = useStore
      .getState()
      .workspaces.flatMap((workspace) => workspace.ideas)
      .find((candidate) => candidate.id === storeTarget.ideaId);
    const clip = idea?.clips.find((candidate) => candidate.id === storeTarget.clipId);
    if (!idea || !clip) return false;
    console.warn(
      `[playback] engine/target desync (engine=${engineClipId ?? "none"} target=${storeTarget.clipId}) — reloading before play`
    );
    await openPlayer(idea.id, clip, { title: clip.title, albumTitle: idea.title }, true);
    return true;
  }, [openPlayer]);

  const togglePlayer = useCallback(async () => {
    const latestStatus = statusRef.current;
    try {
      // While a source is being swapped the engine reads paused though the song goes on;
      // what was last asked for is what the key shows.
      if (swapRef.current ? swapRef.current.play : latestStatus.playing) {
        pausesRef.current += 1;
        if (swapRef.current) swapRef.current.play = false;
        await player.pause();
        return;
      }
      if (swapRef.current) swapRef.current.play = true;
      const pauses = pausesRef.current;

      if (await reconcileToStoreTargetBeforePlay()) return;

      await activateAndPlay(
        player,
        latestStatus,
        playerDurationRef.current,
        playerPositionRef.current,
        {
          shouldStillPlay: () => pausesRef.current === pauses,
          onRestartFromEnd: () => {
            playerPositionRef.current = 0;
          },
        }
      );
    } catch (err) {
      console.warn("FULL play error", err);
    }
  }, [player, reconcileToStoreTargetBeforePlay]);

  const pausePlayer = useCallback(async () => {
    // A pause while a clip is still loading holds: it must not start once ready.
    autoplayWhenLoadedRef.current = false;
    pausesRef.current += 1;
    if (swapRef.current) swapRef.current.play = false;
    try {
      await player.pause();
    } catch (err) {
      console.warn("FULL pause error", err);
    }
  }, [player]);

  const playPlayer = useCallback(async () => {
    const latestStatus = statusRef.current;
    if (swapRef.current) swapRef.current.play = true;
    const pauses = pausesRef.current;
    try {
      if (await reconcileToStoreTargetBeforePlay()) return;

      await activateAndPlay(
        player,
        latestStatus,
        playerDurationRef.current,
        playerPositionRef.current,
        {
          shouldStillPlay: () => pausesRef.current === pauses,
          onRestartFromEnd: () => {
            playerPositionRef.current = 0;
          },
        }
      );
    } catch (err) {
      console.warn("FULL resume error", err);
    }
  }, [player, reconcileToStoreTargetBeforePlay]);

  const seekTo = useCallback(async (ms: number) => {
    const latestStatus = statusRef.current;
    const durationMs = playerDurationRef.current || Math.round((latestStatus.duration ?? 0) * 1000);
    const targetMs = Math.max(0, Math.min(ms, durationMs || ms));
    // Hold the reported position AT the target until the native clock converges.
    // Seeks inside long files land slowly; without the gate, stale pre-seek ticks
    // keep flowing out and the playhead visibly jumps back before settling.
    if (swapRef.current) swapRef.current.seekMs = targetMs;
    holdSourcePositionAt(targetMs);
    await player.seekTo(targetMs / 1000);
    playerPositionRef.current = targetMs;
  }, [holdSourcePositionAt, player]);

  const seekBy = useCallback(async (delta: number) => {
    await seekTo(playerPositionRef.current + delta);
  }, [seekTo]);

  /**
   * The muted twin (2026-10-21). While the pitch/sound engine plays a clip, this
   * player keeps running the same clip silently in step with it, so the dock,
   * the lock screen and headphone buttons (which all drive THIS player) keep
   * working: what they do here is mirrored onto the engine. Muted, it stops
   * publishing its position; the engine publishes instead.
   */
  const setMuted = useCallback((muted: boolean) => {
    twinMutedRef.current = muted;
    try {
      player.volume = muted ? 0 : 1;
    } catch (err) {
      console.warn("FULL setMuted error", err);
    }
  }, [player]);

  /** Fresh off the raw status: the player is loading, neither playing nor paused. */
  const getIsBuffering = useCallback(() => !!statusRef.current?.isBuffering, [statusRef]);

  const setPlaybackRate = useCallback((rate: number) => {
    const nextRate = Math.max(0.5, Math.min(rate, 2));
    setRequestedRate(nextRate);
    try {
      player.setPlaybackRate(nextRate);
    } catch (err) {
      console.warn("FULL setPlaybackRate error", err);
    }
  }, [player]);

  // One object per real change. The provider's context value is built from this,
  // and every consumer (the always-mounted PlayerScreen above all) re-renders when
  // it changes — a fresh literal per render made every provider render, including
  // inline-preview commits and root re-renders on navigation, a player render.
  const currentPlaybackSourceUri = currentSourceUriRef.current;
  return useMemo(
    () => ({
      playerTarget,
      playerPosition,
      /** Position at the engine's own cadence, delivered without a render. */
      positionChannel,
      playerDuration,
      isPlayerPlaying,
      didPlayerJustFinish,
      playbackRate,
      finishedPlaybackToken,
      finishedPlaybackClipId,
      engineOpNonce,
      currentPlaybackSourceUri,
      syncPlayerSource,
      openPlayer,
      closePlayer,
      togglePlayer,
      pausePlayer,
      playPlayer,
      seekTo,
      seekBy,
      setPlaybackRate,
      setMuted,
      getIsBuffering,
      updateLockScreenMetadata,
    }),
    [
      playerTarget,
      playerPosition,
      positionChannel,
      playerDuration,
      isPlayerPlaying,
      didPlayerJustFinish,
      playbackRate,
      finishedPlaybackToken,
      finishedPlaybackClipId,
      engineOpNonce,
      currentPlaybackSourceUri,
      syncPlayerSource,
      openPlayer,
      closePlayer,
      togglePlayer,
      pausePlayer,
      playPlayer,
      seekTo,
      seekBy,
      setPlaybackRate,
      setMuted,
      getIsBuffering,
      updateLockScreenMetadata,
    ]
  );
}
