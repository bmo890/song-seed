import { deleteWithUndo } from "../../common/deleteFeedback";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import { AppAlert } from "../../common/AppAlert";
import { actionIcons } from "../../common/actionIcons";
import { clipHasOverdubs, getClipPlaybackUri } from "../../../domain/clipPresentation";
import { MANAGED_WAVEFORM_PEAK_COUNT, loadManagedAudioMetadata, shareAudioFile } from "../../../services/audioStorage";
import { createCardsShareLink, createTakesShareLink } from "../../../services/parcelShare";
import { ideaParts, sketchSharedParts, takeParts } from "../../../domain/parcelContents";
import { createClipsShareLink } from "../../../services/clipShareLink";
import { canExportForDaw, exportClipForDaw } from "../../../services/dawExport";
import { openSendSheet } from "../../../state/useSendSheetStore";
import { isSendServiceConfigured } from "../../../config/sendService";
import { isForegroundAudioBusy, waitForForegroundAudioIdle } from "../../../services/audioForegroundActivity";
import { buildClipLockScreenMetadata } from "../../../services/lockScreenMetadata";
import { appActions } from "../../../state/actions";
import { ideaWorkspaceId } from "../../../state/dataSlice";
import { isIdeaReadOnly } from "../../../domain/itemLocator";
import { useStore } from "../../../state/useStore";
import { openShelf, openSketchPage, returnHome } from "../../../navigation";
import { toast } from "../../common/toastStore";
import { haptic } from "../../../design/haptics";
import { getHierarchyIconName } from "../../../domain/hierarchy";
import { SKETCH_DOOR_HINT } from "../components/PlayerArtifactDoors";
import type { ClipVersion } from "../../../types";
import { useTranslation } from "react-i18next";
import { openIdeaPhoto } from "../../../services/ideaPhotoActions";
import { findIdeaInLibrary } from "../../../state/librarySelectors";
import { isSoloMixUri } from "../../../services/soloMix";
import { UserFacingError, userFacingMessage } from "../../../i18n/userFacingError";
import { ensurePro } from "../../common/proUpsell";

type UsePlayerScreenLifecycleArgs = {
  navigation: any;
  isFocused: boolean;
  playerIdea: { id: string; title: string } | null;
  playerClip: ClipVersion | null;
  playbackAudioUri: string | null;
  /** What the engine should hold when it is not the clip itself: the clip with a solo
   *  mix standing in for its mix (services/soloMix.ts). */
  playbackClip?: ClipVersion | null;
  currentPlaybackSourceUri: string | null;
  activeWorkspaceId: string | null;
  activePlayerTargetClipId?: string | null;
  /** Bumps whenever an engine load operation settles (success, failure, OR abort).
   *  Keys the load effect so an aborted open re-checks instead of dying silently. */
  engineOpNonce: number;
  playerPosition: number;
  playerDuration: number;
  displayDuration: number;
  isPlayerPlaying: boolean;
  finishedPlaybackToken: number;
  finishedPlaybackClipId: string | null;
  hasNextTrack: boolean;
  repeatEnabled: boolean;
  replayClip: () => Promise<void>;
  playerQueue: { ideaId: string; clipId: string }[];
  playerToggleRequestToken: number;
  playerCloseRequestToken: number;
  mode: "player" | "practice";
  suppressAutoplayOnOpen?: boolean;
  speedPanelVisible: boolean;
  openPlayer: (ideaId: string, clip: any, metadata?: { title?: string; artist?: string; albumTitle?: string }, autoplay?: boolean) => Promise<void>;
  syncPlayerSource: (
    ideaId: string,
    clip: any,
    metadata?: { title?: string; artist?: string; albumTitle?: string },
    resumeAtMs?: number,
    shouldPlay?: boolean
  ) => Promise<void>;
  closePlayer: () => Promise<void>;
  pausePlayer: () => Promise<void>;
  updateLockScreenMetadata: (metadata: { title?: string; artist?: string; albumTitle?: string }) => void;
  beginScrub: () => Promise<void>;
  endScrub: () => Promise<void>;
  cancelScrub: () => Promise<void>;
  cancelPendingPracticeSeek: () => void;
  handleTransportToggle: () => Promise<void>;
  setSpeedPanelVisible: (visible: boolean) => void;
  prepareTransportForClose: () => void;
};

/** Waveforms and durations are cached on the clip where it lives: the player holds
 *  clips from every workspace, and writing only the active one re-decoded the rest on
 *  every open (data-safety audit 12a A-L6). */
function clipHomeWorkspaceId(ideaId: string, fallback: string): string {
  return ideaWorkspaceId(useStore.getState().workspaces, ideaId) ?? fallback;
}

export function usePlayerScreenLifecycle({
  navigation,
  isFocused,
  playerIdea,
  playerClip,
  playbackAudioUri,
  playbackClip,
  currentPlaybackSourceUri,
  activeWorkspaceId,
  activePlayerTargetClipId,
  engineOpNonce,
  playerPosition,
  playerDuration,
  displayDuration,
  isPlayerPlaying,
  finishedPlaybackToken,
  finishedPlaybackClipId,
  hasNextTrack,
  repeatEnabled,
  replayClip,
  playerQueue,
  playerToggleRequestToken,
  playerCloseRequestToken,
  mode,
  suppressAutoplayOnOpen = false,
  speedPanelVisible,
  openPlayer,
  syncPlayerSource,
  closePlayer,
  pausePlayer,
  updateLockScreenMetadata,
  beginScrub,
  endScrub,
  cancelScrub,
  cancelPendingPracticeSeek,
  handleTransportToggle,
  setSpeedPanelVisible,
  prepareTransportForClose,
}: UsePlayerScreenLifecycleArgs) {
  const { t } = useTranslation();
  const handledToggleTokenRef = useRef(playerToggleRequestToken);
  const handledCloseTokenRef = useRef(playerCloseRequestToken);
  const handledFinishTokenRef = useRef(0);
  const hydratedWaveformClipIdsRef = useRef(new Set<string>());
  // Clip whose waveform decode is in flight RIGHT NOW — drives the reel's "Analyzing
  // waveform…" caption. Reported rather than inferred from (pending && !playing): the
  // decode also stands down between retries and while waiting out the idle gate, and
  // the caption must never claim work that isn't happening.
  const [analyzingWaveformClipId, setAnalyzingWaveformClipId] = useState<string | null>(null);
  const sourceSyncInFlightUriRef = useRef<string | null>(null);
  const openInFlightClipIdRef = useRef<string | null>(null);
  const pendingAutoplayClipIdRef = useRef<string | null>(null);
  const latestPlaybackRef = useRef({
    positionMs: playerPosition,
    isPlaying: isPlayerPlaying,
  });

  latestPlaybackRef.current = {
    positionMs: playerPosition,
    isPlaying: isPlayerPlaying,
  };

  useEffect(() => {
    if (!isFocused) return;
    if (!playerIdea || !playerClip) return;
    if (!getClipPlaybackUri(playerClip)) return;

    const isSameTarget = activePlayerTargetClipId === playerClip.id;
    if (isSameTarget && currentPlaybackSourceUri) {
      openInFlightClipIdRef.current = null;
      pendingAutoplayClipIdRef.current = null;
      return;
    }
    if (isSameTarget && !currentPlaybackSourceUri && playbackAudioUri == null) {
      return;
    }
    // One open per clip at a time — re-runs (including engineOpNonce settles from
    // superseded operations) must not stack duplicate opens that cancel each other.
    if (openInFlightClipIdRef.current === playerClip.id) return;
    openInFlightClipIdRef.current = playerClip.id;

    // Autoplay is consumed from the store up front; carry it per-clip so a retry
    // after an aborted open still autoplays instead of silently landing paused.
    let shouldAutoplay = useStore.getState().playerShouldAutoplay;
    if (shouldAutoplay) {
      useStore.getState().consumePlayerAutoplay();
      pendingAutoplayClipIdRef.current = playerClip.id;
    } else if (pendingAutoplayClipIdRef.current === playerClip.id) {
      shouldAutoplay = true;
    } else {
      pendingAutoplayClipIdRef.current = null;
    }

    const clipId = playerClip.id;
    void openPlayer(
      playerIdea.id,
      playerClip,
      buildClipLockScreenMetadata(playerIdea, playerClip),
      shouldAutoplay && !suppressAutoplayOnOpen
    ).finally(() => {
      if (openInFlightClipIdRef.current === clipId) {
        openInFlightClipIdRef.current = null;
      }
    });
  }, [
    activePlayerTargetClipId,
    currentPlaybackSourceUri,
    // Settle signal from the engine: an ABORTED open changes none of the other
    // deps, so without this the effect never re-checks and the engine stays on
    // the previous clip while the UI shows this one (play then plays the wrong
    // audio). Each settle re-runs the reconciliation until engine == target.
    engineOpNonce,
    isFocused,
    openPlayer,
    playbackAudioUri,
    playerClip,
    playerIdea,
    suppressAutoplayOnOpen,
  ]);

  // A solo mix must never outlive the full player: docked, the clip goes back to its
  // own mix, so this sync also runs unfocused while a solo file is loaded.
  const soloSourceLoaded = isSoloMixUri(currentPlaybackSourceUri);
  useEffect(() => {
    if (!isFocused && !soloSourceLoaded) return;
    if (!playerIdea || !playerClip || !playbackAudioUri) return;
    if (activePlayerTargetClipId !== playerClip.id) return;
    if (!currentPlaybackSourceUri) return;
    if (currentPlaybackSourceUri === playbackAudioUri) return;
    if (sourceSyncInFlightUriRef.current === playbackAudioUri) return;

    sourceSyncInFlightUriRef.current = playbackAudioUri;
    const playbackSnapshot = latestPlaybackRef.current;
    void syncPlayerSource(
      playerIdea.id,
      playbackClip ?? playerClip,
      buildClipLockScreenMetadata(playerIdea, playerClip),
      playbackSnapshot.positionMs,
      playbackSnapshot.isPlaying
    ).finally(() => {
      if (sourceSyncInFlightUriRef.current === playbackAudioUri) {
        sourceSyncInFlightUriRef.current = null;
      }
    });
  }, [
    activePlayerTargetClipId,
    isFocused,
    soloSourceLoaded,
    currentPlaybackSourceUri,
    playbackAudioUri,
    playbackClip,
    playerClip,
    playerIdea,
    syncPlayerSource,
  ]);

  useEffect(() => {
    if (!playerIdea || !playerClip) return;
    updateLockScreenMetadata(buildClipLockScreenMetadata(playerIdea, playerClip));
  }, [playerClip?.title, playerIdea?.title, updateLockScreenMetadata]);

  useEffect(() => {
    if (!activeWorkspaceId || !playerIdea || !playerClip || !playerDuration) return;
    if (playerClip.durationMs && playerClip.durationMs > 0) return;
    appActions.hydrateClipAudioMetadata(clipHomeWorkspaceId(playerIdea.id, activeWorkspaceId), playerIdea.id, playerClip.id, {
      durationMs: playerDuration,
    });
  }, [activeWorkspaceId, playerDuration, playerClip?.durationMs, playerClip?.id, playerIdea?.id]);

  useEffect(() => {
    if (!activeWorkspaceId || !playerIdea || !playerClip?.audioUri) return;
    if ((playerClip.waveformPeaks?.length ?? 0) >= MANAGED_WAVEFORM_PEAK_COUNT) return;
    if (hydratedWaveformClipIdsRef.current.has(playerClip.id)) return;
    // Decoding alongside playback is platform-forked:
    //  - ANDROID: never. The decoder shares the MediaCodec pool with the player and
    //    starves it mid-track ("plays a second then pauses"). Defer to the idle
    //    windows — re-checks on engineOpNonce (load settled) and isPlayerPlaying
    //    (pause/finish).
    //  - iOS: safe. AVAssetReader decoding doesn't contend with AVAudioPlayer, so
    //    the open clip analyzes IMMEDIATELY, even mid-autoplay — the user watches
    //    the waveform arrive a second into listening instead of waiting for a pause.
    const canDecodeDuringPlayback = Platform.OS === "ios";
    if (!canDecodeDuringPlayback && (isPlayerPlaying || isForegroundAudioBusy())) return;

    hydratedWaveformClipIdsRef.current.add(playerClip.id);
    const clipId = playerClip.id;
    const audioUri = playerClip.audioUri;
    const durationMs = playerClip.durationMs;
    const ideaId = playerIdea.id;

    void (async () => {
      if (!canDecodeDuringPlayback) {
        // Confirm the idle window is real (the render→effect gap can race a play
        // press), but BAIL if playback outlasts a short wait instead of holding the
        // claim through a long one. The old uncapped wait (45s) sat here silently —
        // claim held, caption off, retries blocked — while the user played; pausing
        // then took seconds-to-tens more before anything visibly happened. Now a
        // play press makes this return quickly, and the effect's isPlayerPlaying
        // re-run relaunches the decode the moment playback stops.
        await waitForForegroundAudioIdle({ maxWaitMs: 1500 });
        if (isForegroundAudioBusy()) {
          hydratedWaveformClipIdsRef.current.delete(clipId);
          return;
        }
      }
      setAnalyzingWaveformClipId(clipId);
      return loadManagedAudioMetadata(
        audioUri,
        `${ideaId}-${clipId}`,
        durationMs,
        // Android: background mode — idle-gated and preempted by a play press
        // (returns a placeholder → un-claimed below → retried on the next idle
        // window), so a play that lands mid-decode never stalls behind an
        // uncancellable decode. iOS: interactive — runs to completion alongside
        // playback; a play press must NOT cancel it (that was the "press play and
        // the waveform never arrives" hole).
        { decodeMode: canDecodeDuringPlayback ? "interactive" : "background" }
      );
    })()
      .then((metadata) => {
        if (!metadata) return;
        // Never overwrite the clip's stored peaks with a deterministic placeholder —
        // a skipped/failed decode returns one, and the 256-length result would pass
        // the "already hydrated" guard above forever. Un-claim so a later open retries.
        if (!metadata.usedDetailedAnalysis) {
          hydratedWaveformClipIdsRef.current.delete(clipId);
          if (metadata.durationMs && metadata.durationMs > 0) {
            appActions.hydrateClipAudioMetadata(clipHomeWorkspaceId(playerIdea.id, activeWorkspaceId), playerIdea.id, clipId, {
              durationMs: metadata.durationMs,
            });
          }
          return;
        }
        appActions.hydrateClipAudioMetadata(clipHomeWorkspaceId(playerIdea.id, activeWorkspaceId), playerIdea.id, clipId, {
          durationMs: metadata.durationMs,
          waveformPeaks: metadata.waveformPeaks,
        });
      })
      .catch((error) => {
        hydratedWaveformClipIdsRef.current.delete(clipId);
        console.warn("Player waveform hydration failed", error);
      })
      .finally(() => {
        // Clear only our own claim: a newer clip's decode may have started since.
        setAnalyzingWaveformClipId((current) => (current === clipId ? null : current));
      });
  }, [
    activeWorkspaceId,
    // Settle/idle signals: engineOpNonce re-runs this after an open completes (a
    // paused open is briefly "busy" behind beginForegroundAudioLoad while this
    // effect first fires); isPlayerPlaying re-runs it when playback pauses/ends.
    engineOpNonce,
    isPlayerPlaying,
    playerClip?.audioUri,
    playerClip?.durationMs,
    playerClip?.id,
    playerClip?.waveformPeaks?.length,
    playerIdea?.id,
  ]);

  useEffect(() => {
    if (!finishedPlaybackToken || finishedPlaybackToken === handledFinishTokenRef.current) return;
    // When the sheet is docked (pre-mounted but not the active surface) the root
    // provider owns queue auto-advance — bail so we don't advance twice. Still
    // consume the token so a later focus doesn't replay a stale finish.
    if (!isFocused) {
      handledFinishTokenRef.current = finishedPlaybackToken;
      return;
    }
    if (!playerClip?.id || finishedPlaybackClipId !== playerClip.id) return;
    // Consume this finish exactly once: each real end-of-clip carries a new token,
    // so this still fires per playthrough (incl. repeat), but unrelated dep changes
    // while the finished clip is still current (e.g. toggling Repeat at clip end)
    // can no longer re-trigger a replay or queue advance.
    handledFinishTokenRef.current = finishedPlaybackToken;
    // Repeat wins over queue advance — replay this clip from the top.
    if (repeatEnabled) {
      void replayClip();
      return;
    }
    if (hasNextTrack) {
      useStore.getState().advancePlayerQueue("next", true);
    }
    // Last clip, repeat off: paused at the end. The session (and the headset/lock
    // screen controls) stays; a play from anywhere restarts from the top.
  }, [finishedPlaybackClipId, finishedPlaybackToken, hasNextTrack, isFocused, playerClip?.id, repeatEnabled, replayClip]);

  useEffect(() => {
    if (mode !== "practice" && speedPanelVisible) {
      setSpeedPanelVisible(false);
    }
  }, [mode, setSpeedPanelVisible, speedPanelVisible]);

  useEffect(() => {
    if (playerToggleRequestToken === handledToggleTokenRef.current) return;
    handledToggleTokenRef.current = playerToggleRequestToken;
    void handleTransportToggle();
  }, [handleTransportToggle, playerToggleRequestToken]);

  useEffect(() => {
    if (playerCloseRequestToken === handledCloseTokenRef.current) return;
    handledCloseTokenRef.current = playerCloseRequestToken;
    // Exactly ONE owner per close: while the full player is (or is becoming) the
    // active surface, this screen acts; while docked, the root provider acts.
    // Both acting doubled every close into two racing engine operations.
    if (!useStore.getState().isPlayerScreenMounted) return;
    prepareTransportForClose();
    cancelPendingPracticeSeek();
    void cancelScrub();
    void closePlayer();
    useStore.getState().clearPlayerQueue();
    // A forced close (e.g. the playing clip was deleted elsewhere) also
    // dismisses the sheet — there is nothing left to show.
    useStore.getState().setPlayerScreenMounted(false);
  }, [
    cancelPendingPracticeSeek,
    cancelScrub,
    closePlayer,
    playerCloseRequestToken,
    prepareTransportForClose,
  ]);

  const handleScrubStateChange = useCallback(
    (scrubbing: boolean) => {
      if (scrubbing) {
        void beginScrub();
        return;
      }
      void endScrub();
    },
    [beginScrub, endScrub]
  );

  const popPlayerScreen = useCallback(() => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      returnHome(navigation, { screen: "Workspaces" });
    }
  }, [navigation]);

  // Explicit stop-and-leave, for flows where the session is over (deleting the
  // playing clip, or collapsing a finished single-clip audition).
  const stopSessionAndClose = useCallback(() => {
    prepareTransportForClose();
    cancelPendingPracticeSeek();
    void closePlayer();
    useStore.getState().clearPlayerQueue();
    popPlayerScreen();
  }, [cancelPendingPracticeSeek, closePlayer, popPlayerScreen, prepareTransportForClose]);

  // ONE session rule, zero cases: collapsing the player NEVER ends the session —
  // playing, paused, finished, or not-yet-played, it persists in the dock with
  // its position intact. Ending is always explicit: the dock's ✕. (An earlier
  // "audition" heuristic silently closed paused single-clip sessions; it read
  // as the player losing your place.)
  const minimizePlayer = useCallback(() => {
    popPlayerScreen();
  }, [popPlayerScreen]);

  const handleTogglePlayPress = useCallback(() => {
    void handleTransportToggle();
  }, [handleTransportToggle]);

  const handlePreviousTrack = useCallback(() => {
    useStore.getState().advancePlayerQueue("previous", true);
  }, []);

  const handleNextTrack = useCallback(() => {
    useStore.getState().advancePlayerQueue("next", true);
  }, []);

  // The Sketch door and the overflow's "Make sketch" share one commit: grow
  // the standalone clip into a sketch, then land on its page in the naming
  // step so it gets a title while the intent is fresh (same step the sketch
  // page's own "Make sketch" takes).
  const handleMakeSketch = useCallback(() => {
    if (!playerIdea) return;
    const ideaId = playerIdea.id;
    if (!appActions.convertClipIdeaToProject(ideaId)) return;
    const store = useStore.getState();
    store.markHintSeen(SKETCH_DOOR_HINT);
    store.setSelectedIdeaId(ideaId);
    // Haptic row: success — "a meaningful completion: save landed". The sketch
    // page arriving underneath is the confirmation; no toast.
    haptic.success();
    minimizePlayer();
    // The page opens in edit mode because the idea is a draft now — not via
    // `startInEdit`, which would re-open the sheet after Save or Discard.
    openSketchPage(navigation, { ideaId });
  }, [minimizePlayer, navigation, playerIdea]);

  const handleOverflowMenu = useCallback(() => {
    const hasOverdubs = !!playerClip && clipHasOverdubs(playerClip);
    // A parcel's take (until Keep) or an archived one: set it aside or send it;
    // no trims, combines, sketches or deletes (decision B).
    const readOnly = isIdeaReadOnly(useStore.getState().workspaces, playerIdea?.id);
    const isStandaloneClip =
      !!playerIdea &&
      useStore
        .getState()
        .workspaces.flatMap((workspace) => workspace.ideas)
        .find((idea) => idea.id === playerIdea.id)?.kind === "clip";

    const openFlattenedEditor = async () => {
      if (!playerIdea || !playerClip) return;
      if (isPlayerPlaying) {
        await pausePlayer();
      }

      const savedTarget = await appActions.saveCombinedClipAsNewClip(playerIdea.id, playerClip.id);
      if (!savedTarget) return;

      const savedIdea = useStore
        .getState()
        .workspaces.flatMap((workspace) => workspace.ideas)
        .find((idea) => idea.id === savedTarget.ideaId);
      const savedClip = savedIdea?.clips.find((clip) => clip.id === savedTarget.clipId) ?? null;
      if (!savedIdea || !savedClip?.audioUri) {
        throw new UserFacingError(t("player.combinedOpenFailed"));
      }

      navigation.navigate("Editor", {
        ideaId: savedIdea.id,
        clipId: savedClip.id,
        audioUri: savedClip.audioUri,
        durationMs: savedClip.durationMs || undefined,
      });
    };

    const hasPhoto = !!findIdeaInLibrary(useStore.getState().workspaces, playerIdea?.id)?.photo;
    // The menu is clip MANAGEMENT only. Recording verbs live on the recording
    // surfaces (the toolbar's Layer key) — no "Add overdub" here.
    AppAlert.menu(playerClip?.title ?? t("player.options"), [
      ...(readOnly
        ? []
        : hasOverdubs
        ? [
            {
              key: "player.saveCombinedNew",
              label: t("player.saveCombinedNew"),
              icon: actionIcons.add,
              onPress: async () => {
                if (!playerIdea || !playerClip) return;
                if (isPlayerPlaying) {
                  await pausePlayer();
                }
                try {
                  await appActions.saveCombinedClipAsNewClip(playerIdea.id, playerClip.id);
                  if (navigation.canGoBack()) {
                    navigation.goBack();
                    return;
                  }
                  AppAlert.info(t("player.combinedSaved"), t("player.combinedSavedBody"));
                } catch (error) {
                  const message =
                    userFacingMessage(error, t("player.combinedSaveBody"));
                  AppAlert.error(t("player.combinedSaveFailed"), message);
                }
              },
            },
            {
              key: "player.saveCombinedEdit",
              label: t("player.saveCombinedEdit"),
              icon: "cut-outline" as const,
              onPress: async () => {
                try {
                  await openFlattenedEditor();
                } catch (error) {
                  const message =
                    userFacingMessage(error, t("player.combinedOpenFailed"));
                  AppAlert.error(t("player.combinedSaveFailed"), message);
                }
              },
            },
          ]
        : [
            {
              // Scissors, not a pencil: the editor's job here is trimming the tape.
              key: "player.trimAudio",
              label: t("player.trimAudio"),
              icon: "cut-outline" as const,
              onPress: async () => {
                if (!playerIdea || !playerClip) return;
                if (isPlayerPlaying) {
                  await pausePlayer();
                }
                navigation.navigate("Editor", {
                  ideaId: playerIdea.id,
                  clipId: playerClip.id,
                  audioUri: playerClip.audioUri,
                  durationMs: displayDuration || undefined,
                });
              },
            },
          ]),
      ...(isStandaloneClip && !readOnly
        ? [
            {
              key: "songDetail.makeSong",
              label: t("songDetail.makeSong"),
              // The sketch glyph — the same one the door's eyebrow wears.
              icon: getHierarchyIconName("song"),
              onPress: handleMakeSketch,
            },
          ]
        : []),
      // A loose clip has no page of its own: its photo is set here. A sketch's is
      // on the sketch's menu.
      ...(isStandaloneClip && !readOnly && playerIdea
        ? [
            {
              key: "player.photo",
              label: t(hasPhoto ? "ideaPhoto.photo" : "ideaPhoto.add"),
              // Free since 2026-12-29; marked only if the Pro table says so.
              pro: hasPhoto ? undefined : ("idea-photo" as const),
              icon: "image-outline" as const,
              onPress: () => openIdeaPhoto(playerIdea.id),
            },
          ]
        : []),
      {
        key: "player.setAside",
              label: t("player.setAside"),
        // Same glyph the sidebar's Shelf wears — one icon per place.
        icon: "file-tray-outline",
        onPress: () => {
          if (!playerIdea) return;
          appActions.shelveIdeas([playerIdea.id]);
          haptic.success();
          toast(t("player.onShelf"), "file-tray-outline", {
            action: {
              label: t("player.viewShelf"),
              onPress: () => {
                // The full player floats above everything — tuck it into the
                // dock before jumping, like the queue's "go to song".
                minimizePlayer();
                openShelf(navigation);
              },
            },
          });
        },
      },
      {
        key: "player.share",
              label: t("player.share"),
        icon: actionIcons.share,
        onPress: () => {
          const playbackUri = playerClip ? getClipPlaybackUri(playerClip) : null;
          if (!playbackUri) return;
          const clipTitle = playerClip?.title ?? t("player.clip");
          const shareAudio = async () => {
            try {
              await shareAudioFile(playbackUri, clipTitle);
            } catch (error) {
              console.warn("Share audio error", error);
              const message = userFacingMessage(error, t("player.shareAudioFailed"));
              AppAlert.error(t("player.shareFailed"), message);
            }
          };
          // Share… holds the same exits as everywhere else: the audio by the OS
          // share sheet, or a SongNook Send link. A take recorded to the click adds
          // Export for DAW (a choice, never the default): a WAV on the bar lines.
          // With a single exit, go straight there.
          // SongNook Send carries what travels with the take (its notes, marks,
          // layers, and a sketch's lyrics and chart), each in or out on the sheet.
          const sendPlayerClip = (title: string, audioUri: string) => {
            const idea = playerIdea
              ? useStore.getState().workspaces.flatMap((w) => w.ideas).find((i) => i.id === playerIdea.id)
              : undefined;
            const clip = playerClip;
            const take = clip ? [{ key: "take", clip }] : [];
            if (idea && clip && idea.kind === "project") {
              openSendSheet({
                title,
                kind: "clips",
                emptyMessage: t("player.shareAudioFailed"),
                items: [{ key: "take", title, parts: takeParts(clip) }],
                shared: { label: idea.title, parts: sketchSharedParts(idea) },
                create: (parcel) => createTakesShareLink(idea, take, title, parcel),
              });
              return;
            }
            if (idea && clip) {
              const card = { ...idea, clips: [{ ...clip, isPrimary: true }] };
              openSendSheet({
                title,
                kind: "clips",
                emptyMessage: t("player.shareAudioFailed"),
                items: [{ key: "card", title, parts: ideaParts(card) }],
                create: (parcel) => createCardsShareLink([{ key: "card", idea: card }], title, parcel),
              });
              return;
            }
            openSendSheet({
              title,
              kind: "clips",
              emptyMessage: t("player.shareAudioFailed"),
              create: (parcel) => createClipsShareLink([{ title, audioUri }], title, parcel),
            });
          };
          const recordingGrid = playerClip?.recordingGrid;
          const dawGrid = canExportForDaw(recordingGrid) ? recordingGrid : null;
          const sendConfigured = __DEV__ || isSendServiceConfigured();
          if (!sendConfigured && !dawGrid) {
            void shareAudio();
            return;
          }
          const exportForDaw = async (grid: NonNullable<typeof dawGrid>) => {
            // Export for DAW is a Pro tool (domain/proCatalog.ts); sharing the audio stays free.
            if (!ensurePro("daw-export")) return;
            try {
              await exportClipForDaw(playbackUri, clipTitle, grid);
            } catch (error) {
              console.warn("Export for DAW error", error);
              const message = userFacingMessage(error, t("player.shareAudioFailed"));
              AppAlert.error(t("player.shareFailed"), message);
            }
          };
          AppAlert.menu(t("player.shareTitle"), [
            { key: "audio", label: t("player.shareAudio"), icon: "share-outline", exit: "audio", onPress: () => void shareAudio() },
            ...(dawGrid
              ? [
                  {
                    key: "player.exportForDaw",
                    label: t("player.exportForDaw"),
                    icon: "desktop-outline" as const,
                    exit: "daw" as const,
                    onPress: () => void exportForDaw(dawGrid),
                  },
                ]
              : []),
            ...(sendConfigured
              ? [
                  {
                    key: "player.songnookSend",
                    label: t("player.songnookSend"),
                    icon: "paper-plane-outline" as const,
                    exit: "send" as const,
                    onPress: () => sendPlayerClip(clipTitle, playbackUri),
                  },
                ]
              : []),
          ], clipTitle);
        },
      },
      ...(readOnly
        ? []
        : [
          {
            key: "player.deleteClip",
            label: t("player.deleteClip"),
            tone: "danger" as const,
            icon: "trash-outline" as const,
            onPress: () => {
              if (!playerIdea || !playerClip) return;
              const clipId = playerClip.id;
              const fullIdea = useStore
                .getState()
                .workspaces.flatMap((workspace) => workspace.ideas)
                .find((idea) => idea.id === playerIdea.id);
              const isProject = fullIdea?.kind === "project";
              // Deleting the idea's only clip would leave it empty — for a song we
              // delete the whole project (with clear wording); for a standalone clip
              // that just is the delete.
              const emptiesIdea = (fullIdea?.clips.length ?? 0) <= 1;
    
              const title = emptiesIdea && isProject ? t("player.deleteSongTitle") : t("player.deleteClipTitle");
              const message =
                emptiesIdea && isProject
                  ? t("player.deleteOnlySongBody", { title: playerIdea.title })
                  : emptiesIdea
                    ? t("player.deleteOnlyClipBody", { title: playerClip.title ?? playerIdea.title })
                    : t("player.removeClipBody");
    
              AppAlert.destructive(
                title,
                message,
                async () => {
                  if (isPlayerPlaying) {
                    await pausePlayer();
                  }
                  // Either way it waits in Recently deleted; the toast says so (04-H5).
                  deleteWithUndo(() => {
                    if (emptiesIdea) {
                      useStore.getState().deleteIdea(playerIdea.id);
                    } else {
                      appActions.deleteClipFromIdea(playerIdea.id, clipId);
                    }
                  });
                  // Close the player — it was pointed at the now-deleted clip.
                  // Exits no longer stop audio implicitly, so clean up explicitly.
                  stopSessionAndClose();
                },
                { confirmLabel: emptiesIdea && isProject ? t("player.deleteSong") : t("common.delete"), icon: "trash-outline" }
              );
            },
          },
          ]),
    ]);
  }, [displayDuration, handleMakeSketch, isPlayerPlaying, navigation, pausePlayer, playerClip, playerIdea, stopSessionAndClose, t]);

  return {
    /** True while THIS clip's waveform decode is actually in flight. */
    isAnalyzingWaveform: !!playerClip && analyzingWaveformClipId === playerClip.id,
    minimizePlayer,
    stopSessionAndClose,
    handleScrubStateChange,
    handleTogglePlayPress,
    handlePreviousTrack,
    handleNextTrack,
    handleOverflowMenu,
    handleMakeSketch,
  };
}
