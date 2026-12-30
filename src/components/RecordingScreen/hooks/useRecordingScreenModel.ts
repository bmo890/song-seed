import { lateCaptureStartMs, steadyStartEpochMs, trustedGuideStartShiftMs, type PositionReading } from "../../../domain/guideStart";
import { watchForStalls } from "../../../services/stallWatch";
import { getMicDelayMs, rememberMicDelay } from "../../../services/micDelay";
import { returnHome } from "../../../navigation";
import { keepPlaceWithClip, notePlaceForTake } from "../../../services/recordedPlaces";
import { useNavigation } from "@react-navigation/native";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { audioDeviceManager, type AudioDevice } from "@siteed/audio-studio";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import { runAfterInteractionsWithDeadline } from "../../../services/interactionGate";
import { beginRecordTrace, endRecordTrace, noteRecordTrace } from "../../../services/recordTrace";
import { AppAlert } from "../../common/AppAlert";
import { actionIcons } from "../../common/actionIcons";
import { toast } from "../../common/toastStore";
import {
  buildBluetoothMonitoringRouteKey,
  getBluetoothMonitoringCalibrationForRoute,
  calibrationNeedsRedo,
  isBluetoothLikeAudioDevice,
} from "../../../domain/bluetoothMonitoring";
import { getClipPlaybackDurationMs, getClipPlaybackWaveformPeaks } from "../../../domain/clipPresentation";
import { getLatestLyricsVersion, lyricsDocumentToText } from "../../../domain/lyrics";
import {
  blankRecorderLyrics,
  hasRecorderLyricsText,
  recorderLyricsLeaveOffer,
  recorderLyricsName,
  type RecorderLyrics,
} from "../../../domain/recorderLyrics";
import { useRecorderLyricsPrefsStore } from "../../../state/useRecorderLyricsPrefsStore";
import { pendingRecorderLyrics } from "../../../services/pendingRecorderLyrics";
import { recentListen } from "../../../services/recentListen";
import { afterOverlayCloses } from "../../common/afterOverlayCloses";
import { useRecording } from "../../../hooks/useRecording";
import { useMetronome } from "../../../hooks/useMetronome";
import {
  formatLatencyProfileLog,
  resolveCurrentRouteLatencyProfile,
  type RouteLatencyProfile,
} from "../../../services/latencyModel";
import { persistLog } from "../../../services/persistLog";
import { settleWithin } from "../../../services/settleWithin";
import SongNookMetronomeModule from "../../../../modules/songnook-metronome";
import { appActions } from "../../../state/actions";
import { useStore } from "../../../state/useStore";
import { useHasProAccess } from "../../../domain/entitlements";
import { useProLocked } from "../../common/ProMark";
import { openProUpsell } from "../../common/proUpsell";
import { shouldTellStereoSpace, useStereoSupport } from "../../../services/stereoSupport";
import { ideaWorkspaceId } from "../../../state/dataSlice";
import type { ClipVersion, PracticeMarker, RecordingGrid } from "../../../types";
import { clampPinLabel } from "../../../domain/practicePinLayout";
import { placeLivePins } from "../../../domain/livePins";
import { looksMachineNamed } from "../../../domain/titleNaming";
import { findIdeaInLibrary } from "../../../state/librarySelectors";
import { haptic } from "../../../design/haptics";
import {
  getActiveRecordingTakeSession,
  takeHoldsRecorder,
  useTakeLiveGrid,
  useTakeLivePins,
  type LiveTakeGrid,
} from "../../../services/recordingTakeSession";
import { selfAlignRecordedLayer } from "../../../services/layerSelfAlignment";
import { clampPunchInMs, getDefaultOverdubStemTitle, getRecordingGridBarMs, punchPhaseInBarMs } from "../../../domain/overdub";
import {
  feelIdForGrid,
  getMetronomeAccentPattern,
  getMetronomeMeterPreset,
  isSameGrouping,
} from "../../../domain/metronome";
import {
  barStartMs,
  gridTempoMap,
  normalizeTempoMap,
  TEMPO_MAP_SCHEMA_VERSION,
  type TempoMap,
} from "../../../domain/tempoMap";
import { nativeTempoMapSegments } from "../../../domain/playbackClick";
import { describeGridPosition, resolveResumeClickPhase } from "../../../domain/resumeClickPhase";
import { buildSaveDestinations, resolveSaveDestinationLabel, type SaveDestination } from "../../../domain/collectionManagement";
import { writableWorkspaces } from "../../../domain/workspaceVisibility";
import { authorizeIntentionalEmptyStateWrite } from "../../../services/stateIntegrity";
import { selfAlignClipGrid } from "../../../services/gridSelfAlignment";
import { planDownbeatHeadTrim } from "../../../domain/clickGridAlignment";
import { ensureWaveformSidecar } from "../../../services/waveformSidecar";
import { maybeRequestReviewAfterSave } from "../../../services/reviewPrompt";
import {
  buildDefaultIdeaTitle,
  ensureUniqueCountedTitle,
  ensureUniqueIdeaTitle,
  fmtDuration,
  genChildClipTitle,
  genRootClipTitle,
  isDefaultIdeaTitle,
} from "../../../utils";
import { useTranslation } from "react-i18next";

/** Trim slightly early rather than late: the capture-start estimate is biased late by
 *  bridge delivery latency (~10-20 ms), and cutting into the downbeat transient is worse
 *  than keeping a few ms of pre-roll. */
const HEAD_TRIM_SAFETY_EARLY_MS = 15;
/** Fallback lead for the guide's play() when its start latency couldn't be measured.
 *  The primary path measures the real latency with a muted warm-start instead. */
const GUIDE_DOWNBEAT_LEAD_MS = 80;
/** BT latency drifts with codec renegotiation and firmware — nudge a re-check when the
 *  ear calibration is older than this. */
const CALIBRATION_STALE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

// Guide-player resume latency measured by the most recent phase-locked start (a device
// property, stable within an app session — logs show ~35–70 ms). Cached at module level
// so a take WITHOUT a count-in can schedule a locked guide start with a much shorter
// lead: the rehearsal that measures this needs time the count-in normally donates.
let sessionGuideResumeLatencyMs: number | null = null;

/** Lead time a phase-locked guide start needs from "now": one muted warm cycle always
 *  runs (cold-start the player, measure, rewind); the second cycle that measures resume
 *  latency is skipped when a cached measurement exists. */
function guideLockLeadNeededMs() {
  return sessionGuideResumeLatencyMs != null ? 1200 : 1800;
}

export type RecordingTimingWarning = {
  kind: "uncalibrated-bt" | "stale-calibration" | "bt-mic" | "route-changed";
  message: string;
  showCalibrateAction: boolean;
};

/** How long a take's start may wait on one guide-player call (a seek, a reload). */
const GUIDE_CALL_BOUND_MS = 1500;

/** One diagnostic-log line per take played against the guide: which delay the head
 *  trim used (music, after the 2026-10-18 fix) beside the click's, so a phone log
 *  shows whether a Bluetooth layer was lined up on the right pipeline. */
/** What the last take against the song was heard on: the mic delay is kept per output. */
let lastGuidedRoute: string | null = null;

function logGuidedTiming(path: string, profile: (RouteLatencyProfile & { routeType?: string }) | null, headMs?: number) {
  lastGuidedRoute = profile?.routeType ?? null;
  if (!profile) {
    persistLog("record.timing", `guided ${path}: no latency profile, trim keeps pre-roll`);
    return;
  }
  persistLog(
    "record.timing",
    `guided ${path}: music ${Math.round(profile.guidePlayerOutputMs)} click ${Math.round(profile.outputMs)} ` +
      `input ${Math.round(profile.inputMs)} drift ${Math.round(profile.btDriftMs)} ` +
      `advance ${Math.round(profile.guideStartAdvanceMs)} ` +
      `→ trim +${Math.round(profile.guideRecordingCorrectionMs)}ms (music)` +
      ` · route ${profile.routeType ?? "?"} out ${profile.sources.output} in ${profile.sources.input}` +
      (headMs != null ? ` · head ${Math.round(headMs)}ms` : "")
  );
}

const ANOTHER_TAKE_HINT = "anotherTakeAsk";

export function useRecordingScreenModel() {
  const { t } = useTranslation();
  const navigation = useNavigation();

  const recordingIdeaId = useStore((s) => s.recordingIdeaId);
  const recordingParentClipId = useStore((s) => s.recordingParentClipId);
  const recordingOverdubClipId = useStore((s) => s.recordingOverdubClipId);
  const recordingGuideMixUri = useStore((s) => s.recordingGuideMixUri);
  const recordingPunchInMs = useStore((s) => s.recordingPunchInMs);
  const recordingSaveRequestToken = useStore((s) => s.recordingSaveRequestToken);
  const workspaces = useStore((s) => s.workspaces);
  const activeWorkspaceId = useStore((s) => s.activeWorkspaceId);
  const quickNameModalVisible = useStore((s) => s.quickNameModalVisible);
  const quickNameDraft = useStore((s) => s.quickNameDraft);
  const quickNamingIdeaId = useStore((s) => s.quickNamingIdeaId);
  const setQuickNameModalVisible = useStore((s) => s.setQuickNameModalVisible);
  const setQuickNameDraft = useStore((s) => s.setQuickNameDraft);

  // Pins dropped while the tape rolls (founder, 2026-10-12): one tap marks the
  // moment, no typing until the name sheet. Kept in a ref as well so the save
  // callback (built once) reads the pins of THIS take, not a stale render's.
  // The pins, the take's grid, its punch and its metronome live in the app-wide take
  // session: minimise-and-reopen used to drop them without a word (audit 2026-11-02,
  // 12d D-M1). The refs below read and write the session.
  const takeSession = getActiveRecordingTakeSession();
  const livePins = useTakeLivePins(takeSession);
  const livePinsRef = useMemo(
    () => ({
      get current() {
        return takeSession.livePins.get();
      },
      set current(next: PracticeMarker[]) {
        takeSession.livePins.set(next);
      },
    }),
    [takeSession]
  );
  const setLivePins = useCallback(
    (update: (prev: PracticeMarker[]) => PracticeMarker[]) => takeSession.livePins.set(update(takeSession.livePins.get())),
    [takeSession]
  );
  const clearLivePins = useCallback(() => {
    takeSession.livePins.set([]);
  }, [takeSession]);
  const setLivePinLabel = useCallback((pinId: string, label: string) => {
    setLivePins((prev) => prev.map((pin) => (pin.id === pinId ? { ...pin, label: clampPinLabel(label) } : pin)));
  }, [setLivePins]);
  // Reopened on a take that holds the recorder: the store's recording context follows
  // that take, whatever a record button did meanwhile (D-H2).
  useEffect(() => {
    if (takeHoldsRecorder()) {
      useStore.getState().adoptHeldTakeContext();
      return;
    }
    // A fresh recorder starts clean: nothing of an earlier take rides into this one.
    takeSession.livePins.set([]);
    takeSession.liveTakeGrid.set(null);
    takeSession.facts.takeGrid = null;
    takeSession.facts.punchInMs = null;
  }, [takeSession]);
  const setQuickNamingIdeaId = useStore((s) => s.setQuickNamingIdeaId);
  const preferredRecordingInputId = useStore((s) => s.preferredRecordingInputId);
  const bluetoothMonitoringCalibrations = useStore((s) => s.bluetoothMonitoringCalibrations);
  const setPreferredRecordingInputId = useStore((s) => s.setPreferredRecordingInputId);
  const updateIdeas = useStore((s) => s.updateIdeas);
  const clearRecordingContext = useStore((s) => s.clearRecordingContext);

  // The take goes where its idea lives: a sketch opened from a visited collection,
  // the player's Layer key or the dock may target an idea outside the active
  // workspace. An active-only lookup made Save do nothing and Discard leave the mic
  // running (data-safety audit 12d D-H1, 12a A-M1).
  const recordingWorkspaceId = useMemo(
    () => ideaWorkspaceId(workspaces, recordingIdeaId) ?? activeWorkspaceId,
    [workspaces, recordingIdeaId, activeWorkspaceId]
  );
  const recordingIdea = useMemo(
    () => workspaces.find((w) => w.id === recordingWorkspaceId)?.ideas.find((i) => i.id === recordingIdeaId),
    [workspaces, recordingWorkspaceId, recordingIdeaId]
  );
  const recordingOverdubClip = useMemo(
    () =>
      recordingOverdubClipId && recordingIdea
        ? recordingIdea.clips.find((clip) => clip.id === recordingOverdubClipId) ?? null
        : null,
    [recordingIdea, recordingOverdubClipId]
  );

  // ── Punch-in (spot layers) ────────────────────────────────────────────────
  // The punch point (bar-snapped at arm time; store holds the snapped value) is where
  // the saved stem sits on the master's timeline. Lead-in policy: WITH a count-in the
  // clicks are the lead-in and the master enters exactly at the punch on the downbeat;
  // WITHOUT one, the guide monitors from one bar earlier so the performer hears the
  // previous bar of the actual song as a grid-true lead-in (fixed fallback when the
  // master has no tempo grid). 0 = classic full-length layer — every code path below
  // reduces to the pre-punch behavior exactly.
  const punchInMs = recordingGuideMixUri ? recordingPunchInMs ?? 0 : 0;
  // Without a grid the lead-in is SECONDS of the actual song — the point is to
  // hear where you are and where you're punching in, and 1.5s wasn't a run-up,
  // it was a stumble. With a grid, one bar stays the musical lead-in.
  const punchLeadInMs =
    punchInMs > 0
      ? Math.min(punchInMs, getRecordingGridBarMs(recordingOverdubClip?.recordingGrid) ?? 3000)
      : 0;
  // Arriving via a take's "New version" action: the header names the take being
  // versioned, not just the sketch — the recorder finally says which path you took.
  const recordingParentClip = useMemo(
    () =>
      recordingParentClipId && recordingIdea
        ? recordingIdea.clips.find((clip) => clip.id === recordingParentClipId) ?? null
        : null,
    [recordingIdea, recordingParentClipId]
  );
  const headerTitlePlaceholder =
    !recordingOverdubClip &&
    !recordingParentClip &&
    !!recordingIdea &&
    isDefaultIdeaTitle(recordingIdea.title, recordingIdea.createdAt);
  // Earned serif: the take being layered or versioned keeps Lora only when its
  // title reads as a name; a timestamp stays in quiet tabular Jakarta.
  const headerTitleMachineNamed =
    headerTitlePlaceholder ||
    (!!(recordingOverdubClip ?? recordingParentClip) &&
      looksMachineNamed((recordingOverdubClip ?? recordingParentClip)!.title));
  const headerEyebrow = recordingOverdubClip
    ? punchInMs > 0
      ? t("recording.layerFrom", { time: fmtDuration(punchInMs) })
      : t("recording.layer")
    : recordingParentClip
      ? t("recording.newVersionOf")
      : recordingIdea
        ? headerTitlePlaceholder
          ? t("recording.newRecording")
          : t("recording.recordingInto")
        : null;
  // One word for the collapsed header, where the destination has to share the
  // nav row with the caret and the utility glyphs.
  const headerEyebrowShort = recordingOverdubClip
    ? t("recording.overShort")
    : recordingParentClip
      ? t("recording.versionShort")
      : recordingIdea
        ? t("recording.intoShort")
        : null;
  const latestLyricsVersion = recordingIdea?.kind === "project" ? getLatestLyricsVersion(recordingIdea) : null;
  const latestLyricsText = lyricsDocumentToText(latestLyricsVersion?.document);
  const hasProjectLyrics = recordingIdea?.kind === "project" && latestLyricsText.trim().length > 0;

  // A save-destination choice only makes sense for a fresh standalone take — overdubs and
  // project variations/children must attach to their existing parent idea/clip, so their
  // location is fixed.
  const canPickSaveDestination =
    !!recordingIdea && recordingIdea.kind === "clip" && !recordingOverdubClip && !recordingParentClipId;
  const saveDestinations = useMemo(
    // Creation surface: recordings may only target the user's OWN workspaces —
    // a received package must never be offered as a save destination.
    () => (canPickSaveDestination ? buildSaveDestinations(writableWorkspaces(workspaces), recordingWorkspaceId) : []),
    [canPickSaveDestination, workspaces, recordingWorkspaceId]
  );
  const defaultDestinationLabel = recordingIdea
    ? resolveSaveDestinationLabel(workspaces, recordingWorkspaceId, recordingIdea.collectionId)
    : null;
  const guideMixSource = useMemo(
    () => (recordingGuideMixUri ? { uri: recordingGuideMixUri } : null),
    [recordingGuideMixUri]
  );
  const guideMixPlayer = useAudioPlayer(guideMixSource, { updateInterval: 250 });
  const guideMixStatus = useAudioPlayerStatus(guideMixPlayer);

  const [isPrimaryDraft, setIsPrimaryDraft] = useState(false);
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [metronomeSheetVisible, setMetronomeSheetVisible] = useState(false);
  // Reopened mid-take, the toggle shows what the take is using (it is locked while it rolls).
  const [recordingMetronomeEnabled, setRecordingMetronomeEnabled] = useState(() =>
    takeHoldsRecorder() ? takeSession.facts.metronomeEnabled : false
  );
  takeSession.facts.metronomeEnabled = recordingMetronomeEnabled;
  // Stereo for this take (founder, 2026-11-22): starts from the Settings default each
  // time the recorder opens, can be flipped before a take, holds through a Redo (the
  // screen stays), and a Discard leaves the screen, so the next open is the default again.
  // Reopened mid-take, it shows what the take is using (locked while it rolls).
  const [stereoForTake, setStereoForTake] = useState(() =>
    takeHoldsRecorder()
      ? takeSession.facts.stereoForTake ?? useStore.getState().recordInStereo
      : useStore.getState().recordInStereo
  );
  takeSession.facts.stereoForTake = stereoForTake;
  const stereoAllowed = useHasProAccess("stereo-recording");
  const stereoProLocked = useProLocked("stereo-recording");
  const stereoSupport = useStereoSupport();
  const [isArmingRecording, setIsArmingRecording] = useState(false);
  const [currentRecordingInput, setCurrentRecordingInput] = useState<AudioDevice | null>(null);
  const [currentMonitoringOutput, setCurrentMonitoringOutput] = useState<{
    name: string;
    type: string;
    profile?: string | null;
  } | null>(null);
  // Take position at which the audio route changed mid-take (null = it didn't). The grid
  // is only trustworthy up to that point — surfaced as a warning and stamped on the grid.
  const [midTakeRouteChangeMs, setMidTakeRouteChangeMs] = useState<number | null>(null);
  const [guideMonitoringLeadInMs, setGuideMonitoringLeadInMs] = useState(0);
  /** While a no-count-in overdub waits for the master to join at the next bar line,
   *  this drives the on-screen countdown — the "implicit count-in" was invisible and
   *  read as a ghost bar imposed on the take. Null when no join is pending. */
  const [guideJoinInfo, setGuideJoinInfo] = useState<{ joinAtEpochMs: number; beatMs: number } | null>(null);
  const [overdubReviewLocked, setOverdubReviewLocked] = useState(false);
  // A page read while recording (domain/recorderLyrics.ts): a Lyric Pad page, a
  // spark's lines or a blank page. Kept in the take session so a minimised and
  // reopened recorder still has it; a fresh recorder starts with none.
  const [attachedLyrics, setAttachedLyrics] = useState<RecorderLyrics | null>(() =>
    takeHoldsRecorder() ? takeSession.facts.attachedLyrics : pendingRecorderLyrics.peek()
  );
  // A page handed over by "Record with it" is on screen now: let it go.
  useEffect(() => pendingRecorderLyrics.clear(), []);
  // The clip listened to just before Record (4C), kept for this session's save.
  const [listenedIdeaId] = useState(() => recentListen.peek());
  useEffect(() => recentListen.clear(), []);
  takeSession.facts.attachedLyrics = attachedLyrics;
  const attachedLyricsRef = useRef(attachedLyrics);
  attachedLyricsRef.current = attachedLyrics;
  // A layer reads the song's own lyrics or none: no page of its own.
  const canAttachLyrics = !recordingOverdubClipId && !hasProjectLyrics;
  const showsAttachedLyrics = canAttachLyrics && attachedLyrics !== null;
  const hasLyricsPanel = hasProjectLyrics || showsAttachedLyrics;
  const panelLyricsText = hasProjectLyrics ? latestLyricsText : attachedLyrics?.text ?? "";
  const [lyricsPickerVisible, setLyricsPickerVisible] = useState(false);
  const [lyricsEditing, setLyricsEditing] = useState(false);
  // The words were answered for (saved with the take, kept, or let go): leaving
  // the screen has nothing left to keep for them.
  const lyricsSettledRef = useRef(false);
  // A sketch's lyrics start open (founder, 2026-11-30): a tester never found the
  // folded row. Folding them is remembered for that sketch. A layer keeps its
  // reel first, as before.
  const [lyricsExpanded, setLyricsExpandedState] = useState(() => {
    if (takeHoldsRecorder() && takeSession.facts.lyricsOpen !== null) return takeSession.facts.lyricsOpen;
    if (!takeHoldsRecorder() && pendingRecorderLyrics.peek()) return true;
    if (!hasProjectLyrics || recordingOverdubClipId || !recordingIdeaId) return false;
    return !useRecorderLyricsPrefsStore.getState().foldedIdeaIds.includes(recordingIdeaId);
  });
  takeSession.facts.lyricsOpen = lyricsExpanded;
  const setLyricsExpanded = useCallback(
    (next: boolean) => {
      setLyricsExpandedState(next);
      if (hasProjectLyrics && !recordingOverdubClipId && recordingIdeaId) {
        useRecorderLyricsPrefsStore.getState().setFolded(recordingIdeaId, !next);
      }
    },
    [hasProjectLyrics, recordingOverdubClipId, recordingIdeaId]
  );
  const [lyricsAutoscrollMode, setLyricsAutoscrollMode] = useState<"off" | "follow" | "manual">("off");

  /** Words the pad doesn't hold would be lost by a swap or a leave: they go to the
   *  pad first, quietly (the explicit ask is Discard's; see recorderLyricsLeaveOffer). */
  function keepUnsavedRecorderLyrics(lyrics: RecorderLyrics | null, mode: "keep-only" | "as-offered") {
    const offer = recorderLyricsLeaveOffer(lyrics);
    if (!offer || !lyrics) return false;
    appActions.keepRecorderLyricsInPad(lyrics, mode === "keep-only" ? { kind: "keep" } : offer);
    return true;
  }

  /** The Lyrics key: a page already here folds or opens; none yet opens the picker. */
  function handleLyricsKey() {
    if (hasLyricsPanel) {
      setLyricsExpanded(!lyricsExpanded);
      return;
    }
    setLyricsPickerVisible(true);
  }

  function pickRecorderLyrics(next: RecorderLyrics | null) {
    setLyricsPickerVisible(false);
    // Swapping pages never loses words written here: they wait in the pad.
    if (keepUnsavedRecorderLyrics(attachedLyricsRef.current, "keep-only")) {
      toast(t("recording.lyricsKept", { place: t("navigation.lyricsPad") }), "document-text-outline");
    }
    setAttachedLyrics(next);
    lyricsSettledRef.current = false;
    setLyricsEditing(next?.kind === "blank");
    if (next) setLyricsExpandedState(true);
  }

  const pickBlankRecorderLyrics = () => pickRecorderLyrics(blankRecorderLyrics());

  function changeRecorderLyricsText(text: string) {
    setAttachedLyrics((current) => (current ? { ...current, text } : current));
  }
  const [lyricsAutoscrollSpeedMultiplier, setLyricsAutoscrollSpeedMultiplier] = useState(1);
  const [saveDestinationOverride, setSaveDestinationOverride] = useState<SaveDestination | null>(null);
  const [saveDestinationPickerVisible, setSaveDestinationPickerVisible] = useState(false);

  const effectiveDestinationWorkspaceTitle =
    saveDestinationOverride?.workspaceTitle ?? defaultDestinationLabel?.workspaceTitle ?? undefined;
  const effectiveDestinationCollectionLabel =
    saveDestinationOverride?.pathLabel ??
    saveDestinationOverride?.label ??
    defaultDestinationLabel?.collectionLabel ??
    undefined;
  const effectiveDestinationCollectionId =
    saveDestinationOverride?.collectionId ?? (defaultDestinationLabel ? recordingIdea?.collectionId : undefined);
  const effectiveDestinationWorkspaceColor = saveDestinationOverride
    ? saveDestinationOverride.workspaceColor
    : defaultDestinationLabel?.workspaceColor;
  const effectiveDestinationWorkspaceAvatarKey = saveDestinationOverride
    ? saveDestinationOverride.workspaceAvatarKey
    : defaultDestinationLabel?.workspaceAvatarKey;

  const handledSaveRequestRef = useRef<number | null>(null);
  // Beat grid the in-flight take is being recorded against, snapshotted when the take
  // starts (the global metronome settings can change afterwards). Attached to the saved
  // clip/stem as `recordingGrid`; null when the take doesn't use the metronome at all.
  // Lives in the take session (D-M1), so a reopened recorder saves it with the take.
  const takeGridRef = useMemo(
    () => ({
      get current(): RecordingGrid | null {
        return takeSession.facts.takeGrid;
      },
      set current(next: RecordingGrid | null) {
        takeSession.facts.takeGrid = next;
      },
    }),
    [takeSession]
  );
  /** The measured beat grid of the RUNNING take, in capture-file ms — drives the live
   *  tape's beat ruler so the lines the performer records against are the same lines
   *  playback will draw. Null when no metronome is in the take or nothing is measured. */
  const liveTakeGrid = useTakeLiveGrid(takeSession);
  const setLiveTakeGrid = useCallback(
    (next: LiveTakeGrid | null) => takeSession.liveTakeGrid.set(next),
    [takeSession]
  );
  /** Mirror for imperative readers (the resume handler) — a press handler must not depend
   *  on having re-rendered since the grid was measured. */
  const liveTakeGridRef = useMemo(
    () => ({
      get current() {
        return takeSession.liveTakeGrid.get();
      },
    }),
    [takeSession]
  );
  const takeGridChangeTimersRef = useRef<
    { handle: ReturnType<typeof setTimeout>; gridMs: number }[]
  >([]);
  /** True while the running take's changes are scheduled by the native map engine. */
  const takeUsesNativeMapRef = useRef(false);
  const countInPendingRef = useRef(false);
  // The metronome's completion token only ever counts up and is never reset, so after a
  // Redo the completion effect would otherwise see last take's token and fire at once
  // (before the native count-in has even started). Remember the token at arm time and
  // only act once it moves past it.
  const countInTokenAtArmRef = useRef(0);
  const countInModeRef = useRef<"start" | "resume">("start");
  const initializedMetronomeRef = useRef(false);
  const pendingOverdubSaveRef = useRef<{ ideaId: string; clipId: string; title: string } | null>(null);
  const autoStoppingOverdubRef = useRef(false);
  /** The start a punched take was armed with (see the save). */
  const takePunchInMsRef = useMemo(
    () => ({
      get current() {
        return takeSession.facts.punchInMs;
      },
      set current(next: number | null) {
        takeSession.facts.punchInMs = next;
      },
    }),
    [takeSession]
  );
  const abandonedPlaceholderCleanupRef = useRef<() => void>(() => {});
  // The recorder's beat bar and breath draw from `beatCount` (the onBeat stream);
  // the pulse token was a second render per pulse it never read.
  const metronome = useMetronome({ visualPulse: false });
  const monitoringDelayTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Phase-locked guide start scheduled during the count-in (overdubs). The token
  // invalidates an in-flight schedule when the guide is stopped/cancelled; the promise
  // resolves with the guide's measured start epoch for the head-trim math.
  const guideStartShiftRef = useRef<number | null>(null);
  /** The capture start the head cut was worked out from. */
  const captureStartUsedRef = useRef<number | null>(null);
  const guideScheduleRef = useRef<{ token: number; promise: Promise<number | null> | null }>({
    token: 0,
    promise: null,
  });

  const recording = useRecording(
    async (payload) => {
      // A trimmed head means the file now starts at the musical start (downbeat for solo
      // takes, guide t=0 for overdubs) — record that certainty in the grid metadata.
      //
      // Not at zero, though: the cut is deliberately placed HEAD_TRIM_SAFETY_EARLY_MS
      // before the musical start so a rounding error can never clip the first transient.
      // Stamping 0 threw that margin away and told everything downstream a lie the size of
      // the margin — small, but permanent, in the same direction every take, and inherited
      // by every overdub and every export. The file starts early; say so.
      //
      // When the cut was placed on the downbeat the mic recorded, the file starts ON beat 1
      // (downbeatInFileMs ≈ 0): no margin, and nothing left for the self-check to correct.
      const takeGrid = takeGridRef.current
        ? {
            ...takeGridRef.current,
            firstDownbeatMs:
              payload.downbeatInFileMs != null
                ? payload.downbeatInFileMs
                : payload.headTrimmedMs != null && payload.headTrimmedMs > 0
                  ? HEAD_TRIM_SAFETY_EARLY_MS
                  : takeGridRef.current.firstDownbeatMs,
          }
        : undefined;

      // Warm the detail-waveform sidecar in the background NOW, while the user is still
      // on the save sheet — otherwise the first full-player open of this clip decodes
      // the whole file on the spot, which is the visible "reel takes a moment to load".
      void ensureWaveformSidecar(payload.audioUri, payload.durationMs).catch(() => {});

      const pendingOverdubSave = pendingOverdubSaveRef.current;
      if (pendingOverdubSave) {
        // A punch take's file t=0 IS the punch point (head-trimmed to the guide's
        // measured punch epoch), so the stem sits on the master at that offset.
        // The start this take was recorded against, not whatever the store holds by
        // the time it saves (a quick record while minimised rewrites it).
        const punchMs = takePunchInMsRef.current ?? useStore.getState().recordingPunchInMs ?? 0;
        // Place the layer by what its FILE holds, not by the punch alone. The head is cut
        // HEAD_TRIM_SAFETY_EARLY_MS before the measured start, so the punch sits that far
        // into the file, and further when the trim was skipped. Placing the file at the
        // punch made every layer late by the margin (2026-10-22, measured +15 ms of a
        // +47 ms total with scripts/layer-truth.py).
        const requestedTrimMs = payload.headTrimRequestedMs ?? 0;
        const punchInFileMs =
          requestedTrimMs > 0 ? requestedTrimMs + HEAD_TRIM_SAFETY_EARLY_MS - (payload.headTrimmedMs ?? 0) : 0;
        // Only a take cut to the song's start was placed by that reading.
        const startShiftMs = requestedTrimMs > 0 ? trustedGuideStartShiftMs(guideStartShiftRef.current) : 0;
        const guidedRoute = lastGuidedRoute;
        const micDelayMs = requestedTrimMs > 0 ? await getMicDelayMs(guidedRoute) : 0;
        const captureStart = takeSession.facts.captureStartNative;
        const lateCaptureMs =
          requestedTrimMs > 0 ? lateCaptureStartMs(captureStartUsedRef.current, captureStart?.epochMs ?? null) : 0;
        const punchOffsetMs = punchMs - punchInFileMs - startShiftMs - lateCaptureMs - micDelayMs;
        persistLog(
          "record.timing",
          `layer saved: start ${Math.round(punchMs)}ms, cut ${Math.round(payload.headTrimmedMs ?? 0)} of ` +
            `${Math.round(requestedTrimMs)}ms, steady start ${Math.round(startShiftMs)}ms, mic began ${lateCaptureMs}ms sooner than guessed (${captureStart?.source ?? "never said"}), mic delay ${micDelayMs}ms, placed at ${Math.round(punchOffsetMs)}ms`
        );
        const guideUriAtSave = useStore.getState().recordingGuideMixUri;
        const stemId = await appActions.attachRecordedOverdubStem(
          pendingOverdubSave.ideaId,
          pendingOverdubSave.clipId,
          { ...payload, recordingGrid: takeGrid, offsetMs: punchOffsetMs },
          pendingOverdubSave.title
        );
        // Then measure it against the song it heard and move it where it was really
        // played (services/layerSelfAlignment.ts). In the background: the layer is
        // already in place by the model; a certain measurement refines it.
        watchForStalls("a layer was saved");
        if (stemId && guideUriAtSave) {
          const guideDurationMs = guideMixDurationMs;
          void selfAlignRecordedLayer({
            ideaId: pendingOverdubSave.ideaId,
            clipId: pendingOverdubSave.clipId,
            stemId,
            guideUri: guideUriAtSave,
            guideDurationMs,
            layerEnvelope: payload.onsetEnvelope,
            offsetMs: punchOffsetMs,
          })
            .then((measured) =>
              measured && requestedTrimMs > 0
                ? rememberMicDelay(guidedRoute, micDelayMs + measured.residualMs)
                : undefined
            )
            .catch((error) => console.warn("Layer self-align failed", error))
            // Where it belongs is known now: mix it.
            .finally(() =>
              appActions.settleClipOverdubMix(pendingOverdubSave.ideaId, pendingOverdubSave.clipId).catch(() => {})
            );
        }
        // Pins dropped while layering mark moments of the song: they land on the
        // take the layer rides, at the layer's place on it (they used to vanish).
        if (livePinsRef.current.length > 0) {
          const store = useStore.getState();
          const master = findIdeaInLibrary(store.workspaces, pendingOverdubSave.ideaId)?.clips.find(
            (clip) => clip.id === pendingOverdubSave.clipId
          );
          const placed = placeLivePins(livePinsRef.current, {
            headTrimmedMs: payload.headTrimmedMs,
            offsetMs: punchOffsetMs,
            durationMs: master?.durationMs,
          });
          store.setClipPracticeMarkers(pendingOverdubSave.ideaId, pendingOverdubSave.clipId, [
            ...(master?.practiceMarkers ?? []),
            ...placed,
          ]);
        }
        return;
      }

      const state = useStore.getState();
      const currentWorkspaceId = ideaWorkspaceId(state.workspaces, recordingIdeaId);
      const targetIdea =
        recordingIdeaId && currentWorkspaceId
          ? state.workspaces
              .find((workspace) => workspace.id === currentWorkspaceId)
              ?.ideas.find((idea) => idea.id === recordingIdeaId) ?? null
          : null;
      // Signal non-attachment so saveRecording preserves the take for recovery instead of
      // clearing the session and silently orphaning the audio.
      if (!recordingIdeaId || !targetIdea) return false;

      const parentClip = recordingParentClipId
        ? targetIdea.clips.find((clip) => clip.id === recordingParentClipId) ?? null
        : null;

      const title = parentClip
        ? genChildClipTitle(targetIdea.clips, parentClip)
        : genRootClipTitle(targetIdea.clips);

      // Stamp the lyrics version the singer had in front of them — the take's
      // page. The reader honors this stamp; editing the lyrics later can never
      // rewrite what this take shows.
      const lyricsVersionAtRecord =
        targetIdea.kind === "project" ? getLatestLyricsVersion(targetIdea)?.id : undefined;

      const clip: ClipVersion = {
        id: `clip-${Date.now()}`,
        title,
        isTitleAutoGenerated: true,
        notes: "",
        createdAt: Date.now(),
        isPrimary: targetIdea.kind === "project" ? isPrimaryDraft : true,
        parentClipId: recordingParentClipId ?? undefined,
        audioUri: payload.audioUri,
        durationMs: payload.durationMs,
        waveformPeaks: payload.waveformPeaks,
        recordingGrid: takeGrid,
        lyricsVersionId: lyricsVersionAtRecord,
        unheard: true,
        tags: parentClip?.tags?.length ? [...parentClip.tags] : undefined,
        // Pins dropped during the take land on it as they are; the name sheet
        // that follows can still name them (saveQuickClipName).
        // Placed on the saved file's clock: a count-in's trimmed pre-roll comes off.
        practiceMarkers:
          livePinsRef.current.length > 0
            ? placeLivePins(livePinsRef.current, {
                headTrimmedMs: payload.headTrimmedMs,
                durationMs: payload.durationMs,
              })
            : undefined,
      };

      const attached = updateIdeas((ideas) =>
        ideas.map((idea) => {
          if (idea.id !== recordingIdeaId) return idea;

          const nextClips = idea.clips.map((existingClip) =>
            isPrimaryDraft ? { ...existingClip, isPrimary: false } : existingClip
          );

          return { ...idea, clips: [clip, ...nextClips] };
        }),
        { workspaceId: currentWorkspaceId }
      );
      // Refused (a read-only target): keep the take for recovery, never drop it.
      if (!attached) return false;
      keepPlaceWithClip(clip.id);

      // The stamped grid is built from SCHEDULED click epochs; align it to the clicks the
      // mic actually recorded (device latency, or a failed record-time measurement). A take
      // already cut at its recorded downbeat was measured before the cut.
      if (takeGrid?.clickThroughTake && payload.downbeatInFileMs == null) {
        void selfAlignClipGrid({
          ideaId: recordingIdeaId,
          clipId: clip.id,
          audioUri: payload.audioUri,
          durationMs: payload.durationMs ?? clip.durationMs ?? 0,
          grid: takeGrid,
          onsetEnvelope: payload.onsetEnvelope,
        });
      }
    },
    preferredRecordingInputId,
    {
      // A solo count-in take: the cut was aimed HEAD_TRIM_SAFETY_EARLY_MS before the
      // predicted downbeat. Re-aim it at the downbeat the recorded clicks show. Layers keep
      // their own placement (services/layerSelfAlignment.ts): their file t=0 is the punch.
      planHeadTrim: ({ committedTrimMs, captureEnvelope, rawDurationMs }) => {
        const grid = takeGridRef.current;
        if (!grid?.clickThroughTake || pendingOverdubSaveRef.current || !captureEnvelope) return null;
        const predictedDownbeatMs = committedTrimMs + HEAD_TRIM_SAFETY_EARLY_MS;
        const plan = planDownbeatHeadTrim({
          grid,
          signal: { kind: "onset", bins: captureEnvelope.bins, binMs: captureEnvelope.binMs },
          rawDurationMs,
          predictedDownbeatMs,
        });
        // Into the shared diagnostic log too: a phone's take is then measurable from a
        // log the founder can send, not only from a cable and a console.
        const line = plan
          ? `downbeat cut ${grid.bpm}bpm ${grid.meterId}: recorded ${plan.downbeatMs.toFixed(1)}ms, ` +
            `predicted ${predictedDownbeatMs}ms, contrast ${plan.measurement.contrast.toFixed(1)}`
          : `downbeat cut ${grid.bpm}bpm ${grid.meterId}: not measurable, predicted cut kept`;
        console.log(`[timing] ${line}`);
        persistLog("record.timing", line);
        return plan ? { downbeatCaptureMs: plan.downbeatMs } : null;
      },
    }
  );

  // Where the take is being made, when that was asked for. A layer rides a take that
  // has its own place.
  useEffect(() => {
    const startedAt = takeSession.facts.recordingStartedAt;
    if (recording.isRecording && startedAt != null && !recordingOverdubClipId) notePlaceForTake(startedAt);
  }, [recording.isRecording, recordingOverdubClipId, takeSession]);

  const addLivePin = useCallback(() => {
    if (!recording.isRecording || recording.isPaused) return;
    // Stamp the moment the tape is showing at the playhead — the newest captured
    // audio — not the wall clock, which runs a delivery latency ahead of it and
    // would draw the flag a step to the right of where the sound is.
    const captureMs = getActiveRecordingTakeSession().liveWaveform.get().durationMs;
    const atMs = Math.max(0, Math.round(captureMs > 0 ? captureMs : recording.elapsedMs));
    const pin: PracticeMarker = { id: `pin-${Date.now()}`, label: "", atMs };
    // The pin key fires the haptic (light, a mark dropped) through Press.
    setLivePins((prev) => [...prev, pin]);
  }, [recording.elapsedMs, recording.isPaused, recording.isRecording]);

  // The name sheet lists the pins at the times they will be saved at: on the
  // take's own clock, or on the master's for a layer.
  const sheetPins = useMemo(
    () =>
      placeLivePins(livePins, {
        headTrimmedMs: recording.headTrimMs,
        offsetMs: recordingOverdubClip ? punchInMs : 0,
      }),
    [livePins, punchInMs, recording.headTrimMs, recordingOverdubClip]
  );

  const recordingControlsDisabled = isArmingRecording || (recording.isRecording && !recording.isPaused);
  /**
   * The metronome is fixed for the duration of a take — including while PAUSED.
   *
   * Everything downstream of a take's grid assumes one set of click settings anchored at one
   * downbeat: the head trim, the live ruler, the saved grid, self-alignment. Letting the
   * meter or tempo change mid-take would mean the grid stamped at the downbeat stops
   * describing the audio from the change onward, with nothing anchoring the later segments.
   * Supporting that properly is a bigger piece of work than it looks; until then the honest
   * thing is to make it impossible rather than to let it half-work.
   */
  /** Preview ruler for an armed-but-not-yet-recording metronome. Single-tempo by design:
   *  before the downbeat, bar 1's spacing is the only honest thing to show. */
  const previewTakeGrid = useMemo(() => {
    if (!recordingMetronomeEnabled || !metronome.isNativeAvailable) return null;
    if (!(metronome.beatIntervalMs > 0)) return null;
    return {
      firstBeatCaptureMs: 0,
      beatMs: metronome.beatIntervalMs,
      pulsesPerBar: metronome.meterPreset.pulsesPerBar,
      tempoMap: null,
    };
  }, [
    metronome.beatIntervalMs,
    metronome.isNativeAvailable,
    metronome.meterPreset.pulsesPerBar,
    recordingMetronomeEnabled,
  ]);

  const metronomeLockedForTake =
    isArmingRecording || recording.isRecording || recording.isPaused;
  /** The Stereo key, or null where the phone's mics can't do stereo. Without Pro it reads
   *  off and opens the Pro page. */
  const stereoKey =
    stereoSupport === "no"
      ? null
      : {
          on: stereoForTake && stereoAllowed,
          locked: metronomeLockedForTake,
          pro: stereoProLocked,
          onToggle: () => {
            if (metronomeLockedForTake) return;
            if (!stereoAllowed) {
              openProUpsell("stereo-recording");
              return;
            }
            // The first time it is ever switched on, say what it costs (toast, once).
            if (!stereoForTake && shouldTellStereoSpace()) {
              toast(t("recording.stereoSpaceNote"), "information-circle-outline");
            }
            setStereoForTake((current) => !current);
          },
        };
  const guideMixDurationMs =
    Math.round((guideMixStatus.duration ?? 0) * 1000) ||
    (recordingOverdubClip ? getClipPlaybackDurationMs(recordingOverdubClip) ?? 0 : 0);
  const rawGuideMixPositionMs = Math.round((guideMixStatus.currentTime ?? 0) * 1000);
  // Before the take starts, a punched-in layer shows the guide parked AT the
  // punch point (founder, 2026-10-13): parked at 0:00 it read as a layer over
  // the whole track, with only the eyebrow saying otherwise.
  const guideWaiting =
    !recording.isRecording && !recording.isPaused && !isArmingRecording && rawGuideMixPositionMs === 0;
  // A paused or finished take reads where the take stands on the song, not
  // where the guide player happens to be: iOS tears the guide down on a
  // recorder pause, and its 0:00 parked the tape at the top.
  const takeHeldOnSong =
    !!recordingOverdubClip && (recording.isPaused || overdubReviewLocked) && recording.elapsedMs > 0;
  const guideMixPositionMs = takeHeldOnSong
    ? punchInMs + recording.elapsedMs
    : guideWaiting && punchInMs > 0
      ? punchInMs
      : Math.max(0, rawGuideMixPositionMs - guideMonitoringLeadInMs);
  const guideMixWaveformPeaks = recordingOverdubClip
    ? getClipPlaybackWaveformPeaks(recordingOverdubClip)
    : undefined;

  // ── Choosing where the layer starts (founder, 2026-10-22) ─────────────────
  // Before the take the guide is the performer's: drag it to move the start (bar-
  // snapped, the same number the save uses), Listen plays from that spot and comes
  // back to it. Once arming starts it is read-only again — seeking mid-take would
  // break the measured alignment.
  const [isListeningToGuide, setIsListeningToGuide] = useState(false);
  const guideMovable =
    !!recordingOverdubClip &&
    !!recordingGuideMixUri &&
    !recording.isRecording &&
    !recording.isPaused &&
    !isArmingRecording &&
    !overdubReviewLocked;

  const stopGuideListening = useCallback(() => {
    setIsListeningToGuide(false);
    try {
      guideMixPlayer.pause();
      void Promise.resolve(guideMixPlayer.seekTo(0)).catch(() => {});
    } catch {
      // Released during teardown — nothing to stop.
    }
  }, [guideMixPlayer]);

  const setGuideStart = useCallback(
    async (requestedMs: number) => {
      if (!guideMovable || !recordingOverdubClip) return;
      const startMs = clampPunchInMs(requestedMs, guideMixDurationMs > 0 ? guideMixDurationMs : undefined);
      useStore.getState().setRecordingPunchInMs(startMs > 0 ? startMs : null);
      if (isListeningToGuide) {
        try {
          await guideMixPlayer.seekTo(startMs / 1000);
        } catch {
          stopGuideListening();
        }
      }
    },
    [guideMovable, recordingOverdubClip, guideMixDurationMs, isListeningToGuide, guideMixPlayer, stopGuideListening]
  );

  const toggleGuideListening = useCallback(async () => {
    if (!guideMovable) return;
    // The Listen key fires its own `tap`.
    if (isListeningToGuide) {
      stopGuideListening();
      return;
    }
    try {
      setIsListeningToGuide(true);
      guideMixPlayer.volume = 1;
      await guideMixPlayer.seekTo(punchInMs / 1000);
      guideMixPlayer.play();
    } catch (error) {
      console.warn("Guide listen failed", error);
      haptic.error(); // Vocabulary: failures fire error.
      stopGuideListening();
    }
  }, [guideMovable, isListeningToGuide, guideMixPlayer, punchInMs, stopGuideListening]);

  // Back from a minimised take (2026-10-22): this screen's guide player is new and
  // parked at 0 while the take kept recording, so you played on without the song.
  // Put the song back where the take is. Monitoring only: the layer's place on the
  // song was fixed when the take started.
  const guideResyncedRef = useRef(false);
  useEffect(() => {
    if (guideResyncedRef.current) return;
    if (!recordingOverdubClip || !recordingGuideMixUri || !guideMixStatus.isLoaded) return;
    guideResyncedRef.current = true;
    const take = recordingRef.current;
    if (isArmingRecording || !(take.isRecording || take.isPaused)) return;
    const atMs = punchInMs + take.readElapsedMs();
    void (async () => {
      try {
        await guideMixPlayer.seekTo(atMs / 1000);
        if (!take.isPaused) guideMixPlayer.play();
      } catch (error) {
        console.warn("Guide resync after minimise failed", error);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guideMixStatus.isLoaded, recordingOverdubClip, recordingGuideMixUri]);

  // A take began by any path: the take owns the guide player from here.
  useEffect(() => {
    if (!guideMovable && isListeningToGuide) setIsListeningToGuide(false);
  }, [guideMovable, isListeningToGuide]);

  // The guide ran out while listening: back to the start point.
  useEffect(() => {
    if (isListeningToGuide && guideMixStatus.didJustFinish) {
      stopGuideListening();
    }
  }, [isListeningToGuide, guideMixStatus.didJustFinish, stopGuideListening]);
  const isBluetoothRecordingInput = useMemo(() => isBluetoothLikeAudioDevice(currentRecordingInput), [currentRecordingInput]);
  const isBluetoothMonitoringOutput = useMemo(
    () => isBluetoothLikeAudioDevice(currentMonitoringOutput),
    [currentMonitoringOutput]
  );
  const bluetoothRouteKey = useMemo(
    () => buildBluetoothMonitoringRouteKey(currentMonitoringOutput),
    [currentMonitoringOutput]
  );
  const activeBluetoothCalibration = useMemo(
    () =>
      getBluetoothMonitoringCalibrationForRoute(
        bluetoothMonitoringCalibrations,
        isBluetoothMonitoringOutput ? bluetoothRouteKey : null
      ),
    [bluetoothMonitoringCalibrations, bluetoothRouteKey, isBluetoothMonitoringOutput]
  );
  const activeBluetoothCalibrationMs = activeBluetoothCalibration?.offsetMs ?? null;
  const monitoringCompensationMs =
    isBluetoothMonitoringOutput && activeBluetoothCalibrationMs != null ? activeBluetoothCalibrationMs : 0;
  // Visual and haptic beat cues wait for the first CLICK to be heard, so the click's
  // own delay, not the song's (2026-10-18; the music number held them back by the gap).
  const clickCueDelayMs =
    isBluetoothMonitoringOutput && activeBluetoothCalibration
      ? activeBluetoothCalibration.clickOffsetMs ?? activeBluetoothCalibration.offsetMs
      : 0;
  const activeMonitoringCompensationMs =
    monitoringCompensationMs > 0 &&
    (Boolean(recordingGuideMixUri) || (recordingMetronomeEnabled && metronome.isNativeAvailable))
      ? monitoringCompensationMs
      : 0;

  const recordingInputLabel = currentRecordingInput?.name?.trim() || null;
  const monitoringOutputLabel = currentMonitoringOutput?.name?.trim() || null;
  // The guide sounds from the phone's own speaker: the mic hears it too.
  const guideOnPhoneSpeaker = currentMonitoringOutput?.type === "speaker";

  // A swiped-away warning stays away for this recorder session — the condition it named
  // usually can't change without leaving the screen, so re-nagging is pure noise. A NEW
  // kind (e.g. a mid-take route change) still appears.
  const [dismissedWarningKinds, setDismissedWarningKinds] = useState<
    RecordingTimingWarning["kind"][]
  >([]);
  const dismissTimingWarning = useCallback((kind: RecordingTimingWarning["kind"]) => {
    setDismissedWarningKinds((current) =>
      current.includes(kind) ? current : [...current, kind]
    );
  }, []);

  // Honesty layer: surface every situation where timing can't be trusted BEFORE the user
  // wastes a take on it, with a one-tap path to fix what's fixable.
  const timingWarnings = useMemo<RecordingTimingWarning[]>(() => {
    const warnings: RecordingTimingWarning[] = [];
    const outputName = monitoringOutputLabel ?? t("recording.theseHeadphones");

    // The headset's mic puts it in call mode, whose delay can't be calibrated (the
    // calibration screen measures listening mode). Offering Calibrate there was a
    // promise the screen can't keep: the mic warning below says it once, honestly.
    // Android builds before 2026-10-26 could report the headset's call entry while it
    // played in listening mode; only a Bluetooth mic actually puts it there.
    const onCallProfile =
      currentMonitoringOutput?.profile === "hfp" && (Platform.OS !== "android" || isBluetoothRecordingInput);
    if (isBluetoothMonitoringOutput && !onCallProfile) {
      if (!activeBluetoothCalibration) {
        warnings.push({
          kind: "uncalibrated-bt",
          message: t("recording.uncalibrated", { name: outputName }),
          showCalibrateAction: true,
        });
      } else if (calibrationNeedsRedo(activeBluetoothCalibration)) {
        // Saved before taps were timed at touch-down: its delays read high, so takes
        // would land early. One redo fixes it for good.
        warnings.push({
          kind: "stale-calibration",
          message: t("recording.recalibrate", { name: outputName }),
          showCalibrateAction: true,
        });
      } else if (Date.now() - activeBluetoothCalibration.updatedAt > CALIBRATION_STALE_AFTER_MS) {
        warnings.push({
          kind: "stale-calibration",
          message: t("recording.staleCalibration", { name: outputName }),
          showCalibrateAction: true,
        });
      }
    }

    if (isBluetoothRecordingInput || (isBluetoothMonitoringOutput && onCallProfile)) {
      warnings.push({
        kind: "bt-mic",
        message: t("recording.bluetoothMicWarning"),
        showCalibrateAction: false,
      });
    }

    if (midTakeRouteChangeMs != null) {
      warnings.push({
        kind: "route-changed",
        message: t("recording.routeChanged", { seconds: Math.round(midTakeRouteChangeMs / 1000) }),
        showCalibrateAction: false,
      });
    }

    return warnings.filter((warning) => !dismissedWarningKinds.includes(warning.kind));
  }, [
    activeBluetoothCalibration,
    currentMonitoringOutput?.profile,
    dismissedWarningKinds,
    isBluetoothMonitoringOutput,
    isBluetoothRecordingInput,
    midTakeRouteChangeMs,
    monitoringOutputLabel,
    t,
  ]);

  function openBluetoothCalibration() {
    // Calibration claims the audio session exclusively (mic released, so the headset
    // can leave the phone-call profile) — entering it mid-take would cut the recorder's
    // input. The banner stays visible while recording, so answer the tap honestly.
    if (recording.isRecording || recording.isPaused) {
      toast(t("recording.finishTakeFirst"), "timer-outline");
      return;
    }
    navigation.navigate("BluetoothCalibration" as never);
  }

  const fallbackClipTitle = () => buildDefaultIdeaTitle();

  // Memoized: this model re-renders on the take clock, and the clip branch walks
  // every idea title in the workspace.
  // A loose clip recorded with a named page saves as a sketch of that name (founder,
  // 2026-11-30): the name sheet offers it, and anything typed there wins.
  const attachedPageName =
    recordingIdea?.kind === "clip" && canAttachLyrics && hasRecorderLyricsText(attachedLyrics)
      ? recorderLyricsName(attachedLyrics)
      : "";
  const recordingPlaceholderTitle = useMemo(() => {
    if (recordingOverdubClip) return getDefaultOverdubStemTitle(recordingOverdubClip);
    if (attachedPageName) {
      return ensureUniqueIdeaTitle(
        attachedPageName,
        (workspaces.find((w) => w.id === recordingWorkspaceId)?.ideas ?? [])
          .filter((idea) => idea.id !== recordingIdea?.id)
          .map((idea) => idea.title)
      );
    }
    if (!recordingIdea) return fallbackClipTitle();
    if (recordingIdea.kind === "project") {
      const parentClip = recordingParentClipId
        ? recordingIdea.clips.find((c) => c.id === recordingParentClipId) ?? null
        : null;
      const suggested = parentClip
        ? genChildClipTitle(recordingIdea.clips, parentClip)
        : genRootClipTitle(recordingIdea.clips);
      return ensureUniqueCountedTitle(suggested, recordingIdea.clips.map((c) => c.title));
    }
    return ensureUniqueCountedTitle(
      recordingIdea.title || fallbackClipTitle(),
      (workspaces.find((w) => w.id === recordingWorkspaceId)?.ideas ?? [])
        .filter((idea) => idea.kind === "clip" && idea.id !== recordingIdea.id)
        .map((idea) => idea.title)
    );
    // fallbackClipTitle is a stable local; a timestamp title only needs to be fresh per take.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordingOverdubClip, recordingIdea, recordingParentClipId, workspaces, recordingWorkspaceId, attachedPageName]);

  function clearMonitoringDelayTimer() {
    if (monitoringDelayTimeoutRef.current) {
      clearTimeout(monitoringDelayTimeoutRef.current);
      monitoringDelayTimeoutRef.current = null;
    }
  }

  async function waitForMonitoringCompensation(delayMs: number) {
    if (delayMs <= 0) {
      return;
    }

    await new Promise<void>((resolve) => {
      monitoringDelayTimeoutRef.current = setTimeout(() => {
        monitoringDelayTimeoutRef.current = null;
        resolve();
      }, delayMs);
    });
  }

  async function waitForGuideMixPlaybackStart() {
    if (!recordingGuideMixUri) {
      return;
    }

    const activationDeadline = Date.now() + 1200;

    while (Date.now() < activationDeadline) {
      if (guideMixPlayer.playing && !guideMixPlayer.isBuffering) {
        return;
      }

      await new Promise<void>((resolve) => {
        setTimeout(resolve, 16);
      });
    }
  }

  async function stopGuideMix() {
    guideScheduleRef.current.token += 1;
    guideScheduleRef.current.promise = null;
    clearMonitoringDelayTimer();
    setGuideMonitoringLeadInMs(0);
    setGuideJoinInfo(null);
    if (!recordingGuideMixUri) return;
    try {
      guideMixPlayer.volume = 1;
      await guideMixPlayer.pause();
      await guideMixPlayer.seekTo(0);
    } catch (error) {
      // Screen teardown can release the player before this stop runs; that race is
      // harmless. Only surface real failures.
      const message = error instanceof Error ? error.message : String(error);
      if (!/released/i.test(message)) {
        console.warn("Guide mix stop failed", error);
      }
    }
  }

  async function waitPlainMs(ms: number) {
    if (ms <= 0) return;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    });
  }

  /** The click runs the song's own tempo and meter, so its bar lines can be the song's. */
  function clickFollowsMasterGrid() {
    const grid = recordingOverdubClip?.recordingGrid;
    return !!grid && grid.bpm === metronome.bpm && grid.meterId === metronome.meterId;
  }

  /** Epoch time the guide's audio passed `basePositionMs`, anchored off its reported
   *  position. Base 0 = classic "when did playback start"; a punch take passes the seek
   *  position (the player idles AT the seek point, so only motion past it counts). */
  async function measureGuideAnchorEpochMs(
    timeoutMs: number,
    basePositionMs = 0
  ): Promise<number | null> {
    const baseSec = basePositionMs / 1000;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const positionSec = guideMixPlayer.currentTime ?? 0;
      if (guideMixPlayer.playing && !guideMixPlayer.isBuffering && positionSec > baseSec + 0.005) {
        return Date.now() - (positionSec - baseSec) * 1000;
      }
      await waitPlainMs(16);
    }
    return null;
  }

  /** The start is read off the player's first moving position, the least settled one it
   *  gives. Read it again once playback is steady and log the difference: a layer placed
   *  on a wrong first reading is off by exactly that much, so the save places it by this one
   *  (domain/guideStart.ts; every Android layer in the log of 2026-12-30 was 14-34 ms off). */
  function checkGuideAnchorLater(anchorEpochMs: number, basePositionMs: number) {
    guideStartShiftRef.current = null;
    const token = guideScheduleRef.current.token;
    const read = async () => {
      const readings: PositionReading[] = [];
      for (let i = 0; i < 9; i += 1) {
        if (guideScheduleRef.current.token !== token || !guideMixPlayer.playing || guideMixPlayer.isBuffering) return;
        const askedAt = Date.now();
        const positionMs = (guideMixPlayer.currentTime ?? 0) * 1000 - basePositionMs;
        readings.push({ askedAt, answeredAt: Date.now(), positionMs });
        await waitPlainMs(37);
      }
      const startEpochMs = steadyStartEpochMs(readings);
      if (startEpochMs != null) guideStartShiftRef.current = startEpochMs - anchorEpochMs;
      const slowest = Math.max(...readings.map((r) => r.answeredAt - r.askedAt));
      persistLog(
        "record.timing",
        `guide start read again after 2 s: ${startEpochMs != null ? `${Math.round(startEpochMs - anchorEpochMs)}ms later` : "too busy to say"} (slowest answer ${slowest}ms)`
      );
    };
    // The player may be released with the screen; then there is nothing to compare.
    setTimeout(() => void read().catch(() => {}), 2000);
  }

  /**
   * Phase-lock the guide to the live metronome grid without any mid-flight seek (device
   * logs showed a corrective seek stalls playback 50–200 ms — worse than the error it
   * fixed). Instead, during the count-in: warm-start the guide MUTED to measure this
   * device's real play() latency, rewind, then fire the audible start pre-compensated by
   * the measured latency so the guide's recorded clicks land on the grid.
   *
   * `targetStartEpochMs` is when the guide's ANCHOR position should play. For a classic
   * take both positions are 0 (byte-identical to the pre-punch behavior); a punch take
   * seeks to `seekPositionMs` (punch minus the audible lead-in) and anchors trim math at
   * `anchorPositionMs` (the punch point itself). Resolves with the measured epoch of the
   * anchor position (what the head-trim math needs), or null on failure.
   */
  function schedulePhaseLockedGuideStart(
    targetStartEpochMs: number,
    opts?: { seekPositionMs?: number; anchorPositionMs?: number }
  ): Promise<number | null> {
    const seekPositionMs = Math.max(0, opts?.seekPositionMs ?? 0);
    const anchorLeadMs = Math.max(0, (opts?.anchorPositionMs ?? seekPositionMs) - seekPositionMs);
    const token = ++guideScheduleRef.current.token;
    const task = (async (): Promise<number | null> => {
      try {
        setGuideMonitoringLeadInMs(activeMonitoringCompensationMs);
        guideMixPlayer.volume = 0;
        await guideMixPlayer.seekTo(seekPositionMs / 1000);
        const coldPlayCallAtMs = Date.now();
        guideMixPlayer.play();
        const coldAnchorEpochMs = await measureGuideAnchorEpochMs(1200, seekPositionMs);
        if (guideScheduleRef.current.token !== token) return null;
        const coldStartLatencyMs =
          coldAnchorEpochMs != null
            ? Math.max(0, Math.min(600, coldAnchorEpochMs - coldPlayCallAtMs))
            : GUIDE_DOWNBEAT_LEAD_MS;
        await guideMixPlayer.pause();
        await guideMixPlayer.seekTo(seekPositionMs / 1000);
        if (guideScheduleRef.current.token !== token) return null;

        // The REAL start is a resume-from-pause, which is far faster than the cold start
        // (device logs: cold 233–518ms vs resume ~35–70ms — scheduling with the cold
        // number fired the guide up to half a second EARLY, before the count-in ended).
        // Resume latency jitters shot-to-shot, so a single muted measurement inherits
        // that jitter whole (device logs: a 157ms rehearsal against a ~136ms real start
        // = an audible 21ms flam). Take up to three muted cycles while the count-in
        // leaves time and use the median; when there's no time (no-count-in takes), a
        // measurement cached from any earlier take this session beats the capped cold
        // number.
        let startLatencyMs = sessionGuideResumeLatencyMs ?? Math.min(coldStartLatencyMs, 80);
        const audibleStartEpochMs = targetStartEpochMs - anchorLeadMs;
        const resumeSamplesMs: number[] = [];
        while (resumeSamplesMs.length < 3 && audibleStartEpochMs - Date.now() > 700) {
          const resumePlayCallAtMs = Date.now();
          guideMixPlayer.play();
          const resumeAnchorEpochMs = await measureGuideAnchorEpochMs(800, seekPositionMs);
          if (guideScheduleRef.current.token !== token) return null;
          const sampleOk = resumeAnchorEpochMs != null;
          if (sampleOk) {
            resumeSamplesMs.push(Math.max(0, Math.min(600, resumeAnchorEpochMs - resumePlayCallAtMs)));
          }
          await guideMixPlayer.pause();
          await guideMixPlayer.seekTo(seekPositionMs / 1000);
          if (guideScheduleRef.current.token !== token) return null;
          if (!sampleOk) break;
        }
        if (resumeSamplesMs.length > 0) {
          const sorted = [...resumeSamplesMs].sort((a, b) => a - b);
          startLatencyMs = sorted[Math.floor(sorted.length / 2)];
          sessionGuideResumeLatencyMs = startLatencyMs;
        }
        console.log(
          `[timing] guide start latency: cold=${Math.round(coldStartLatencyMs)}ms ` +
            `resume=${Math.round(startLatencyMs)}ms` +
            (resumeSamplesMs.length > 1
              ? ` (median of ${resumeSamplesMs.map((v) => Math.round(v)).join("/")})`
              : "")
        );

        await waitPlainMs(audibleStartEpochMs - startLatencyMs - Date.now());
        if (guideScheduleRef.current.token !== token) return null;
        guideMixPlayer.volume = 1;
        guideMixPlayer.play();
        const seekAnchorEpochMs = await measureGuideAnchorEpochMs(1500, seekPositionMs);
        if (guideScheduleRef.current.token !== token) return null;
        if (seekAnchorEpochMs == null) {
          return null;
        }
        // Project the measured start forward to the anchor position (= punch point; 0 for
        // a classic take, where this is the identity).
        const anchorEpochMs = seekAnchorEpochMs + anchorLeadMs;
        const phaseErrorMs = anchorEpochMs - targetStartEpochMs;
        // Close the loop: the miss IS the difference between the rehearsed latency and
        // the real one, so fold it into the session cache — the next take this session
        // schedules with the corrected number instead of repeating the same miss.
        const correctedLatencyMs = Math.max(0, Math.min(600, startLatencyMs + phaseErrorMs));
        persistLog(
          "record.timing",
          `guide start: ${Math.round(phaseErrorMs)}ms off the grid, ` +
            `rehearsed ${resumeSamplesMs.map((v) => Math.round(v)).join("/") || "none"}, used ${Math.round(startLatencyMs)}ms`
        );
        checkGuideAnchorLater(seekAnchorEpochMs, seekPositionMs);
        sessionGuideResumeLatencyMs = correctedLatencyMs;
        console.log(
          `[timing] guide phase vs metronome grid: ${Math.round(phaseErrorMs)}ms ` +
            `(+ = guide late, next-take latency ${Math.round(correctedLatencyMs)}ms)`
        );
        return anchorEpochMs;
      } catch (error) {
        console.warn("Phase-locked guide start failed", error);
        // Restore volume ONLY if this schedule still owns the player — a stale failure
        // unmuting while a NEWER schedule runs its muted rehearsal would make that
        // rehearsal audible (a ghost blast of the master during the count-in).
        if (guideScheduleRef.current.token === token) {
          try {
            guideMixPlayer.volume = 1;
          } catch {
            // Player may already be released during teardown.
          }
        }
        return null;
      }
    })();
    guideScheduleRef.current.promise = task;
    return task;
  }

  /** Start the guide (from t=0, or from a punch take's seek position) and return the
   *  measured epoch of its ANCHOR position — playback start for a classic take, the
   *  punch point for a punch take (anchored off the player's reported position, same
   *  technique as the calibration baseline fix). Null when the anchor couldn't be
   *  established. */
  async function startGuideMixFromBeginningAnchored(opts?: {
    seekPositionMs?: number;
    anchorPositionMs?: number;
  }): Promise<number | null> {
    if (!recordingGuideMixUri) return null;
    const seekPositionMs = Math.max(0, opts?.seekPositionMs ?? 0);
    const anchorLeadMs = Math.max(0, (opts?.anchorPositionMs ?? seekPositionMs) - seekPositionMs);
    try {
      setGuideMonitoringLeadInMs(activeMonitoringCompensationMs);
      // Every call on the guide is bounded (settleWithin): capture is already rolling,
      // and each second spent waiting here is a second of run-up in the take.
      const seekAnswered = await settleWithin(guideMixPlayer.seekTo(seekPositionMs / 1000), GUIDE_CALL_BOUND_MS);
      let playCallAtMs = Date.now();
      guideMixPlayer.play();
      // Starting the recorder can leave the guide player dead on iOS (see
      // resumeGuideMix): if it has not started, load it again. The anchor below is
      // measured off the guide's own position, so a late start stays exact.
      await waitForGuideMixPlaybackStart();
      if (!seekAnswered || !guideMixPlayer.playing) {
        console.warn("[timing] guide did not start — reloading it");
        persistLog("record.timing", `guide stalled at take start (seek ${seekAnswered ? "ok" : "silent"}) — reloaded`);
        await settleWithin(guideMixPlayer.replace({ uri: recordingGuideMixUri }), GUIDE_CALL_BOUND_MS);
        await settleWithin(guideMixPlayer.seekTo(seekPositionMs / 1000), GUIDE_CALL_BOUND_MS);
        playCallAtMs = Date.now();
        guideMixPlayer.play();
      }
      // A cold guide (the first take after opening) can take well over a second
      // to report motion; the run-up gives the time to wait for it.
      const seekAnchorEpochMs = await measureGuideAnchorEpochMs(Math.max(1500, anchorLeadMs), seekPositionMs);
      if (seekAnchorEpochMs != null) {
        checkGuideAnchorLater(seekAnchorEpochMs, seekPositionMs);
        return seekAnchorEpochMs + anchorLeadMs;
      }
      if (guideMixPlayer.playing) {
        // Unmeasured start: keeping the pre-roll would keep everything captured before
        // the guide sounded. A punch take kept its whole run-up and sounded recorded
        // from the top (founder, 2026-10-22); a full-length layer kept a stalled
        // start's wait (2026-10-26). An estimate is off by a start latency at most.
        const latencyMs = sessionGuideResumeLatencyMs ?? GUIDE_DOWNBEAT_LEAD_MS;
        console.warn(`[timing] guide start unmeasured — estimating it from play() + ${latencyMs}ms`);
        persistLog("record.timing", `guide start unmeasured — estimated from play() + ${latencyMs}ms`);
        return playCallAtMs + latencyMs + anchorLeadMs;
      }
    } catch (error) {
      console.warn("Guide mix anchored start failed", error);
    }
    return null;
  }

  async function resumeGuideMix() {
    if (!recordingGuideMixUri) return;
    try {
      setGuideMonitoringLeadInMs(activeMonitoringCompensationMs);
      // A recorder pause stops its audio engine, and on iOS that leaves the guide
      // player dead: it forgets its place and ignores play (2026-10-22: the song came
      // back at 0:00, or not at all, under a resumed layer). Put it where the take is,
      // and if it will not start, load it again and try once more.
      const atSec = recordingOverdubClip ? (punchInMs + recording.readElapsedMs()) / 1000 : null;
      if (atSec != null) await settleWithin(guideMixPlayer.seekTo(atSec), GUIDE_CALL_BOUND_MS);
      guideMixPlayer.play();
      await waitForGuideMixPlaybackStart();
      if (!guideMixPlayer.playing) {
        console.warn("[timing] guide did not resume — reloading it");
        await settleWithin(guideMixPlayer.replace({ uri: recordingGuideMixUri }), GUIDE_CALL_BOUND_MS);
        if (atSec != null) await settleWithin(guideMixPlayer.seekTo(atSec), GUIDE_CALL_BOUND_MS);
        guideMixPlayer.play();
        await waitForGuideMixPlaybackStart();
      }
    } catch (error) {
      console.warn("Guide mix resume failed", error);
    }
  }

  async function pauseGuideMix() {
    guideScheduleRef.current.token += 1;
    guideScheduleRef.current.promise = null;
    clearMonitoringDelayTimer();
    if (!recordingGuideMixUri) return;
    try {
      await guideMixPlayer.pause();
    } catch (error) {
      console.warn("Guide mix pause failed", error);
    }
  }

  async function stopRecordingMetronome() {
    clearMonitoringDelayTimer();
    clearTakeGridChangeTimers();
    if (!metronome.isRunning && !metronome.isCountIn) {
      return;
    }

    try {
      await metronome.stop();
    } catch (error) {
      console.warn("Recording metronome stop failed", error);
    }
  }

  /**
   * Programmed tempo/meter changes during the take (pre-Phase-E): the engine can't
   * follow a map natively yet, so each segment boundary gets a JS-scheduled partial
   * configure() — a structural change restarts the engine with its phase at the bar
   * line, which is exactly the boundary's downbeat. Seam = JS-timer + restart
   * latency, once per change; the scheduled-click engine removes it entirely.
   */
  function clearTakeGridChangeTimers() {
    for (const timer of takeGridChangeTimersRef.current) {
      clearTimeout(timer.handle);
    }
    // Any change that never fired makes the stamped grid a lie past its bar line —
    // mark the grid honest-up-to-there. A boundary past the file's end is inert
    // (readers only honour gridValidToMs when it lands inside the audio).
    const earliestPending = takeGridChangeTimersRef.current[0];
    if (earliestPending && takeGridRef.current) {
      takeGridRef.current = {
        ...takeGridRef.current,
        gridValidToMs: Math.min(
          takeGridRef.current.gridValidToMs ?? Infinity,
          Math.max(0, Math.round(earliestPending.gridMs))
        ),
      };
    }
    takeGridChangeTimersRef.current = [];
  }

  function scheduleTakeGridChanges(downbeatEpochMs: number) {
    clearTakeGridChangeTimers();
    const grid = takeGridRef.current;
    const map = grid?.tempoMap;
    if (!grid || !map || map.segments.length < 2 || !grid.clickThroughTake) {
      return;
    }

    for (const segment of map.segments.slice(1)) {
      const gridMs = barStartMs(map, segment.atBar);
      const waitMs = downbeatEpochMs + gridMs - Date.now();
      if (waitMs <= 0) {
        continue;
      }
      const preset = getMetronomeMeterPreset(segment.meterId);
      const accentPattern =
        segment.meterId === grid.meterId
          ? grid.accentPattern ?? getMetronomeAccentPattern(segment.meterId, grid.grouping ?? null)
          : getMetronomeAccentPattern(segment.meterId);
      const handle = setTimeout(() => {
        takeGridChangeTimersRef.current = takeGridChangeTimersRef.current.filter(
          (entry) => entry.handle !== handle
        );
        console.log(
          `[timing] take grid change: bar ${segment.atBar} → ${segment.bpm} · ${segment.meterId}`
        );
        // Partial configure: both engines keep absent keys (volume, cues, latency,
        // subdivision, click voice) from the running config, so only the structure
        // changes — the take keeps the voice it started with.
        void SongNookMetronomeModule?.configure({
          bpm: segment.bpm,
          meterId: segment.meterId,
          pulsesPerBar: preset.pulsesPerBar,
          denominator: preset.denominator,
          accentPattern,
          clickEnabled: true,
        }).catch((error) => {
          console.warn("[timing] take grid change failed — grid marked untrusted", error);
          if (takeGridRef.current) {
            takeGridRef.current = {
              ...takeGridRef.current,
              gridValidToMs: Math.min(
                takeGridRef.current.gridValidToMs ?? Infinity,
                Math.max(0, Math.round(gridMs))
              ),
            };
          }
          clearTakeGridChangeTimers();
        });
      }, waitMs);
      takeGridChangeTimersRef.current.push({ handle, gridMs });
    }
    if (takeGridChangeTimersRef.current.length > 0) {
      console.log(
        `[timing] take grid: ${takeGridChangeTimersRef.current.length} change(s) scheduled off the downbeat anchor`
      );
    }
  }

  // Persistent "use the metronome in the take" flag. Stays put regardless of
  // whether the preview is currently sounding — stopping the preview must not
  // disable the click during recording. Turning it off silences any preview.
  function setMetronomeEnabledForTake(nextEnabled: boolean) {
    setRecordingMetronomeEnabled(nextEnabled);
    if (!nextEnabled && !isArmingRecording && !recording.isRecording && !recording.isPaused) {
      void stopRecordingMetronome();
    }
  }

  // Start/stop only the audible preview while idle, without changing whether the
  // metronome is enabled for the take. Lets you silence the preview but still
  // have the click during recording (or audition without committing).
  async function toggleMetronomeSound() {
    if (isArmingRecording || recording.isRecording || recording.isPaused) {
      return;
    }
    if (!metronome.isNativeAvailable) {
      return;
    }

    if (metronome.isRunning && !metronome.isCountIn) {
      await stopRecordingMetronome();
      return;
    }

    try {
      await metronome.start({ manageAudioSession: true });
    } catch (error) {
      console.warn("Metronome preview start failed", error);
    }
  }

  async function cancelPendingRecordingStart() {
    takeGridRef.current = null;
    setLiveTakeGrid(null);
    setMidTakeRouteChangeMs(null);
    countInPendingRef.current = false;
    setIsArmingRecording(false);
    setOverdubReviewLocked(false);
    clearMonitoringDelayTimer();
    await stopGuideMix();
    await stopRecordingMetronome();
    await recording.cancelPreparedRecording();
  }

  async function cancelRecording() {
    // Never return before the recorder is stopped: with no resolvable target the
    // old early return left the mic capturing behind a closed screen (12d D-H1).
    if (isArmingRecording) {
      await cancelPendingRecordingStart();
    } else {
      takeGridRef.current = null;
      setOverdubReviewLocked(false);
      clearMonitoringDelayTimer();
      await stopGuideMix();
      await stopRecordingMetronome();
      await recording.discardRecording();
      clearLivePins();
    }
    if (!appActions.discardEmptyRecordingIdea()) {
      clearRecordingContext();
    }
  }

  /** Scrap the in-flight take and reset to Ready WITHOUT leaving the screen: the file is
   *  discarded, but the session — settings, guide, metronome grid, one-shot count-in —
   *  stays armed exactly as it was, so the next attempt is one tap away. */
  async function redoTake() {
    if (!isArmingRecording && !recording.isRecording && !recording.isPaused) {
      return;
    }
    // The count-in completion effect consumes countInBars (one-shot); a redo should run
    // the next attempt identically, so restore it from the take's grid snapshot.
    const takeCountInBars = takeGridRef.current?.countInBars ?? 0;
    if (isArmingRecording) {
      await cancelPendingRecordingStart();
    } else {
      takeGridRef.current = null;
      setMidTakeRouteChangeMs(null);
      setOverdubReviewLocked(false);
      autoStoppingOverdubRef.current = false;
      clearMonitoringDelayTimer();
      let at = Date.now();
      await stopGuideMix();
      noteRecordTrace(`guide ${Date.now() - at}`);
      at = Date.now();
      await stopRecordingMetronome();
      noteRecordTrace(`metro ${Date.now() - at}`);
      await recording.discardRecording();
      clearLivePins();
    }
    if (takeCountInBars > 0) {
      metronome.setCountInBarsValue(takeCountInBars);
    }
  }

  // Swipe-back and the Android back button pop this screen with no handler. If no
  // take was in flight at that moment, the placeholder idea goes with the screen.
  // (Mid-take, the recovery marker owns the file — nothing is deleted here.)
  const takeInFlightRef = useRef(false);
  takeInFlightRef.current =
    isArmingRecording || recording.isRecording || recording.isPaused || recording.elapsedMs > 0;
  useEffect(
    () => () => {
      if (takeInFlightRef.current) return;
      // A swipe-back asks nothing: words written here that the pad doesn't hold
      // go there as a new page rather than vanish with the screen.
      if (!lyricsSettledRef.current) keepUnsavedRecorderLyricsRef.current(attachedLyricsRef.current, "keep-only");
      appActions.discardEmptyRecordingIdea();
    },
    []
  );
  const keepUnsavedRecorderLyricsRef = useRef(keepUnsavedRecorderLyrics);
  keepUnsavedRecorderLyricsRef.current = keepUnsavedRecorderLyrics;
  // The page locks while a take is in flight (founder, 2026-11-30): typing is for
  // before the take, singing is for during it.
  const takeInFlight = takeInFlightRef.current;
  useEffect(() => {
    if (takeInFlight) setLyricsEditing(false);
  }, [takeInFlight]);

  // Pre-warm (2026-10-17 latency pass): once the open transition settles, ready
  // the recorder so the record tap starts a prepared engine instead of building
  // one (~350 ms). Released when the recorder closes or the app leaves the
  // foreground. The full prepare is iOS only: Android's recorder cannot be
  // un-prepared (its stop refuses a recorder that never started), so a stale
  // prepare would outlive an input change there. Android warms the input alone.
  const recordingRef = useRef(recording);
  recordingRef.current = recording;
  const prewarmLiveRef = useRef(false);
  const prewarmIfIdle = useCallback(() => {
    const current = recordingRef.current;
    if (!prewarmLiveRef.current || current.isRecording || current.isPaused) return;
    void current.prewarmRecording();
  }, []);
  useEffect(() => {
    if (Platform.OS !== "ios") {
      // Android warms only the input (see warmInput in useRecording).
      let mounted = true;
      runAfterInteractionsWithDeadline(() => {
        if (mounted) void recordingRef.current.warmInput();
      }, 800);
      return () => {
        mounted = false;
      };
    }
    let mounted = true;
    runAfterInteractionsWithDeadline(() => {
      if (!mounted) return;
      prewarmLiveRef.current = true;
      prewarmIfIdle();
    }, 800);
    const appState = AppState.addEventListener("change", (next) => {
      if (next === "active") prewarmIfIdle();
      else if (next === "background") void recordingRef.current.releasePrewarm();
    });
    return () => {
      mounted = false;
      prewarmLiveRef.current = false;
      appState.remove();
      void recordingRef.current.releasePrewarm();
    };
  }, [prewarmIfIdle]);
  // Back to idle (a Redo, a save that stays): ready the next take.
  const recorderIdle = !recording.isRecording && !recording.isPaused && !isArmingRecording;
  useEffect(() => {
    if (!recorderIdle) return;
    endRecordTrace("redo");
    prewarmIfIdle();
  }, [recorderIdle, prewarmIfIdle]);
  // The record trace ends when capture is live.
  useEffect(() => {
    if (recording.isRecording) endRecordTrace("rec");
  }, [recording.isRecording]);
  // A take flipped to stereo or mono needs a recorder prepared that way (iOS prepares
  // ahead; Android reads the choice at the tap).
  const prewarmedStereoRef = useRef(stereoForTake);
  useEffect(() => {
    if (prewarmedStereoRef.current === stereoForTake) return;
    prewarmedStereoRef.current = stereoForTake;
    if (Platform.OS !== "ios" || !prewarmLiveRef.current) return;
    const current = recordingRef.current;
    if (current.isRecording || current.isPaused) return;
    void current.releasePrewarm().then(prewarmIfIdle);
  }, [stereoForTake, prewarmIfIdle]);
  // A different input needs a recorder prepared on it.
  const prewarmedInputRef = useRef(preferredRecordingInputId);
  useEffect(() => {
    if (prewarmedInputRef.current === preferredRecordingInputId) return;
    prewarmedInputRef.current = preferredRecordingInputId;
    if (Platform.OS !== "ios") {
      void recordingRef.current.warmInput();
      return;
    }
    if (!prewarmLiveRef.current) return;
    const current = recordingRef.current;
    if (current.isRecording || current.isPaused) return;
    void current.releasePrewarm().then(prewarmIfIdle);
  }, [preferredRecordingInputId, prewarmIfIdle]);

  /**
   * The words on a discard (founder, 2026-11-30): only when the pad doesn't hold them
   * (written here, or a pad page edited here), one line on the question, on by
   * default, so a tap on Discard never loses words. Returns the dialog's option and
   * the step that honours it, or nothing when there is nothing to ask.
   */
  function lyricsLeaveChoice() {
    const lyrics = attachedLyricsRef.current;
    const offer = canAttachLyrics ? recorderLyricsLeaveOffer(lyrics) : null;
    if (!offer || !lyrics) return null;
    let keep = true;
    const place = t("navigation.lyricsPad");
    return {
      offer,
      option: {
        label:
          offer.kind === "update"
            ? t("recording.updateLyricsIn", { title: offer.title || t("common.untitled"), place })
            : t("recording.keepLyricsIn", { place }),
        initial: true,
        onChange: (on: boolean) => {
          keep = on;
        },
      },
      /** Run once the leave is answered. */
      settle: () => {
        lyricsSettledRef.current = true;
        if (keep) appActions.keepRecorderLyricsInPad(lyrics, offer);
      },
    };
  }

  function confirmDiscardAndExit() {
    const hasRecordingToDiscard =
      isArmingRecording || recording.isRecording || recording.isPaused || recording.elapsedMs > 0;
    const lyricsChoice = lyricsLeaveChoice();
    if (!hasRecordingToDiscard) {
      const leave = () => {
        // Nothing was recorded: the placeholder idea quick-record made for this
        // session must not survive as an empty 00:00 card (2026-09-08).
        appActions.discardEmptyRecordingIdea();
        navigation.goBack();
      };
      if (!lyricsChoice) {
        lyricsSettledRef.current = true;
        leave();
        return;
      }
      // No take to lose, only the words: a plain keep-or-delete question.
      AppAlert.custom(
        lyricsChoice.offer.kind === "update" ? t("recording.keepEditsTitle") : t("recording.keepLyricsTitle"),
        lyricsChoice.offer.kind === "update"
          ? t("recording.keepEditsBody", {
              title: lyricsChoice.offer.title || t("common.untitled"),
              place: t("navigation.lyricsPad"),
            })
          : t("recording.keepLyricsBody", { place: t("navigation.lyricsPad") }),
        [
          {
            // Edits to a pad page are let go, not the page: "Discard", never "Delete".
            label: lyricsChoice.offer.kind === "update" ? t("recording.discard") : t("recording.deleteLyrics"),
            style: "destructive",
            icon: lyricsChoice.offer.kind === "update" ? actionIcons.discard : actionIcons.delete,
            onPress: () => {
              lyricsSettledRef.current = true;
              leave();
            },
          },
          {
            label: t("recording.keepLyrics"),
            style: "default",
            icon: actionIcons.confirm,
            onPress: () => {
              lyricsChoice.settle();
              leave();
            },
          },
          { label: t("common.cancel"), style: "cancel" },
        ]
      );
      return;
    }

    const resume = holdTakeWhileAsking();
    AppAlert.custom(
      t("recording.discardTitle"),
      t("recording.discardBody"),
      [
        { label: t("recording.keepRecording"), style: "cancel", onPress: resume },
        {
          label: t("recording.discard"),
          style: "destructive",
          icon: actionIcons.discard,
          onPress: () => {
            lyricsChoice?.settle();
            lyricsSettledRef.current = true;
            prewarmLiveRef.current = false;
            cancelRecording().then(() => navigation.goBack());
          },
        },
      ],
      { onDismiss: resume, option: lyricsChoice?.option }
    );
  }

  /** A question about the take holds it (founder, 2026-10-22): the song and the
   *  mic used to keep running behind "Discard take?". Returns how to carry on:
   *  resume only if this paused it. */
  function holdTakeWhileAsking(): () => void {
    const wasRunning = recording.isRecording && !recording.isPaused && !isArmingRecording;
    if (!wasRunning) return () => {};
    void handlePauseRecording();
    // The answer comes later, from a dialog holding this render's closures: resume
    // through the latest handler, or it acts on a take it still thinks is running.
    return () => {
      void resumeRecordingRef.current();
    };
  }

  // The dock's Discard (2026-10-15, founder picked A): one question, two
  // plain answers with their glyphs. Redo deletes the take and stays ready;
  // Discard deletes it and leaves. Either runs at once, no second confirm, so
  // both cost the same two taps they did when Redo had its own key.
  function confirmDiscardOrRedo() {
    const hasRecordingToDiscard =
      isArmingRecording || recording.isRecording || recording.isPaused || recording.elapsedMs > 0;
    if (!hasRecordingToDiscard) {
      confirmDiscardAndExit();
      return;
    }
    const resume = holdTakeWhileAsking();
    // Redo stays on the page with the words, so only Discard honours the line.
    const lyricsChoice = lyricsLeaveChoice();
    AppAlert.custom(t("recording.discardTitle"), undefined, [
      {
        label: t("recording.redo"),
        style: "default",
        icon: actionIcons.restore,
        onPress: () => {
          beginRecordTrace("redo");
          void redoTake();
        },
      },
      {
        label: t("recording.discard"),
        style: "destructive",
        // The dock's own glyph, so the answer looks like the key you pressed.
        icon: "trash-outline",
        onPress: () => {
          lyricsChoice?.settle();
          lyricsSettledRef.current = true;
          prewarmLiveRef.current = false;
          beginRecordTrace("discard");
          cancelRecording().then(() => {
            endRecordTrace("discard");
            navigation.goBack();
          });
        },
      },
      { label: t("recording.keepRecording"), style: "cancel", onPress: resume },
    ], { onDismiss: resume, option: lyricsChoice?.option });
  }

  async function requestSaveRecording() {
    if (!recordingIdea) return;
    if (isArmingRecording) return;
    if (quickNameModalVisible) return;
    if (!recording.isRecording && !recording.isPaused) return;
    if (recording.isRecording && !recording.isPaused) {
      await recording.pauseRecording();
      await pauseGuideMix();
      await stopRecordingMetronome();
    }

    setQuickNamingIdeaId(recordingIdea.id);
    setQuickNameDraft("");
    setIsPrimaryDraft(false);
    setSaveDestinationOverride(null);
    setQuickNameModalVisible(true);
  }

  function handleSelectSaveDestination(destination: SaveDestination) {
    setSaveDestinationOverride(destination);
    setSaveDestinationPickerVisible(false);
  }

  async function redoOverdubRecording() {
    // Same reset as the dock's Redo: the next attempt runs exactly like this one,
    // one-shot count-in included.
    const takeCountInBars = takeGridRef.current?.countInBars ?? 0;
    takeGridRef.current = null;
    setLiveTakeGrid(null);
    setMidTakeRouteChangeMs(null);
    autoStoppingOverdubRef.current = false;
    setQuickNameModalVisible(false);
    setQuickNameDraft("");
    setQuickNamingIdeaId(null);
    setOverdubReviewLocked(false);
    await stopGuideMix();
    await stopRecordingMetronome();
    await recording.discardRecording();
    clearLivePins();
    if (takeCountInBars > 0) {
      metronome.setCountInBarsValue(takeCountInBars);
    }
  }

  function handleQuickNameCancel() {
    if (recordingOverdubClip && overdubReviewLocked) {
      AppAlert.destructive(
        t("recording.reviewOverdub"),
        t("recording.reviewOverdubBody"),
        () => {
          void redoOverdubRecording();
        },
        { confirmLabel: t("recording.redoOverdub"), cancelLabel: t("recording.keepTake"), icon: actionIcons.restore }
      );
      return;
    }

    setQuickNameModalVisible(false);
  }

  async function saveQuickClipName() {
    if (!quickNamingIdeaId) return false;
    // The name sheet commits its draft on a pause and flushes before Save; read
    // the store now rather than the value this render closed over.
    const quickNameDraft = useStore.getState().quickNameDraft;
    const targetIdea = recordingIdea;
    const isStandaloneClipRecording = targetIdea?.kind === "clip";
    const overdubSaveTarget =
      recordingIdeaId && recordingOverdubClipId
        ? {
            ideaId: recordingIdeaId,
            clipId: recordingOverdubClipId,
            title:
              quickNameDraft.trim() ||
              (recordingOverdubClip ? getDefaultOverdubStemTitle(recordingOverdubClip) : t("recording.layerOne")),
          }
        : null;

    pendingOverdubSaveRef.current = overdubSaveTarget;

    const saved = await recording.saveRecording();
    pendingOverdubSaveRef.current = null;
    // The idle prewarm waited for the save; ready the next take now.
    prewarmIfIdle();
    if (!saved) {
      if (overdubSaveTarget) {
        setQuickNameModalVisible(false);
        setQuickNameDraft("");
        setQuickNamingIdeaId(null);
        setSaveDestinationOverride(null);
        clearRecordingContext();
      }
      return false;
    }
    await stopGuideMix();
    await stopRecordingMetronome();

    if (recordingOverdubClip) {
      setQuickNameModalVisible(false);
      setQuickNameDraft("");
      setQuickNamingIdeaId(null);
      setOverdubReviewLocked(false);
      setSaveDestinationOverride(null);
      clearRecordingContext();
      void maybeRequestReviewAfterSave();
      return true;
    }

    const suggestedTitle =
      recordingIdea?.kind === "project"
        ? (() => {
            const parentClip = recordingParentClipId
              ? recordingIdea.clips.find((c) => c.id === recordingParentClipId) ?? null
              : null;
            const suggested = parentClip
              ? genChildClipTitle(recordingIdea.clips, parentClip)
              : genRootClipTitle(recordingIdea.clips);
            return ensureUniqueCountedTitle(suggested, recordingIdea.clips.map((c) => c.title));
          })()
        : ensureUniqueCountedTitle(
            recordingIdea?.title || fallbackClipTitle(),
            (workspaces.find((w) => w.id === recordingWorkspaceId)?.ideas ?? [])
              .filter((idea) => idea.kind === "clip" && idea.id !== recordingIdea?.id)
              .map((idea) => idea.title)
          );
    // Recorded with a page on screen: a loose clip becomes a sketch (founder picked A,
    // 2026-11-30) and a sketch without lyrics takes the page as its lyrics. The name
    // sheet then names the SKETCH (the page's name is its suggestion); the take keeps
    // its machine name, as every take in a sketch does.
    const lyricsAtSave = canAttachLyrics ? attachedLyricsRef.current : null;
    const carriesLyrics = hasRecorderLyricsText(lyricsAtSave);
    const becomesSketch = carriesLyrics && isStandaloneClipRecording;
    const nextTitle = becomesSketch ? suggestedTitle : quickNameDraft.trim() || suggestedTitle;
    // A typed (or accepted) name is a name; an empty sheet keeps the machine title.
    const isTitleAutoGenerated = becomesSketch || quickNameDraft.trim().length === 0;
    // Names typed into the sheet's pin rows land on the take's pins now.
    const namedPins = livePinsRef.current;
    const withPinNames = (clip: ClipVersion): ClipVersion =>
      namedPins.length > 0 && clip.practiceMarkers?.length
        ? {
            ...clip,
            practiceMarkers: clip.practiceMarkers.map((marker) => {
              const named = namedPins.find((pin) => pin.id === marker.id);
              return named ? { ...marker, label: named.label } : marker;
            }),
          }
        : clip;
    clearLivePins();

    updateIdeas((prevIdeas) =>
      prevIdeas.map((idea) => {
        if (idea.id !== quickNamingIdeaId) return idea;
        const firstClipId = idea.clips[0]?.id;
        if (!firstClipId) return idea;

        if (idea.kind === "clip") {
          return {
            ...idea,
            title: nextTitle,
            isTitleAutoGenerated,
            clips: idea.clips.map((clip) =>
              clip.id === firstClipId ? withPinNames({ ...clip, title: nextTitle, isTitleAutoGenerated }) : clip
            ),
          };
        }

        return {
          ...idea,
          clips: idea.clips.map((clip) =>
            clip.id === firstClipId ? { ...clip, title: nextTitle, isTitleAutoGenerated } : clip
          ),
        };
      }),
      { workspaceId: ideaWorkspaceId(useStore.getState().workspaces, quickNamingIdeaId) }
    );

    let sketchUndo: { previousTitle: string; previousTitleAuto: boolean | undefined; versionCount: number } | null = null;
    if (carriesLyrics && lyricsAtSave) {
      if (becomesSketch) {
        const typed = quickNameDraft.trim();
        const pageName = recorderLyricsName(lyricsAtSave);
        sketchUndo = appActions.saveRecordedClipAsSketch(quickNamingIdeaId, {
          lyricsText: lyricsAtSave.text,
          // A page edited here keeps the page as it was as v1, the edit as v2.
          originalText: lyricsAtSave.kind === "blank" ? undefined : lyricsAtSave.baseText,
          title: typed || pageName || suggestedTitle,
          titleIsName: !!typed || !!pageName,
        });
      } else if (recordingIdea?.kind === "project") {
        // A sketch with no lyrics yet: the page becomes them, and this take is
        // stamped with that version like any take recorded over lyrics.
        if (lyricsAtSave.kind !== "blank" && lyricsAtSave.baseText.trim() && lyricsAtSave.baseText.trim() !== lyricsAtSave.text.trim()) {
          appActions.saveProjectLyricsAsNewVersion(quickNamingIdeaId, lyricsAtSave.baseText);
        }
        appActions.saveProjectLyricsAsNewVersion(quickNamingIdeaId, lyricsAtSave.text);
        const withLyrics = findIdeaInLibrary(useStore.getState().workspaces, quickNamingIdeaId);
        const versionId = withLyrics ? getLatestLyricsVersion(withLyrics)?.id : undefined;
        const takeId = withLyrics?.clips[0]?.id;
        if (versionId && takeId) {
          updateIdeas(
            (prevIdeas) =>
              prevIdeas.map((idea) =>
                idea.id === quickNamingIdeaId
                  ? {
                      ...idea,
                      clips: idea.clips.map((clip) =>
                        clip.id === takeId ? { ...clip, lyricsVersionId: versionId } : clip
                      ),
                    }
                  : idea
              ),
            { workspaceId: ideaWorkspaceId(useStore.getState().workspaces, quickNamingIdeaId) }
          );
        }
      }
    }
    lyricsSettledRef.current = true;

    // Where the take was saved: the collection it was recorded from, which need not
    // be in the active workspace (08-R1).
    const savedWorkspaceId = ideaWorkspaceId(useStore.getState().workspaces, quickNamingIdeaId);
    const savedIdeaBeforeRelocation = useStore
      .getState()
      .workspaces.find((workspace) => workspace.id === savedWorkspaceId)
      ?.ideas.find((idea) => idea.id === quickNamingIdeaId);

    if (
      isStandaloneClipRecording &&
      saveDestinationOverride &&
      savedWorkspaceId &&
      (saveDestinationOverride.workspaceId !== savedWorkspaceId ||
        saveDestinationOverride.collectionId !== savedIdeaBeforeRelocation?.collectionId)
    ) {
      appActions.relocateIdeaToCollection(
        quickNamingIdeaId,
        savedWorkspaceId,
        saveDestinationOverride.workspaceId,
        saveDestinationOverride.collectionId
      );
    }

    const finalWorkspaceId = saveDestinationOverride?.workspaceId ?? savedWorkspaceId;
    const savedIdea = useStore
      .getState()
      .workspaces.find((workspace) => workspace.id === finalWorkspaceId)
      ?.ideas.find((idea) => idea.id === quickNamingIdeaId);
    const savedClipId = savedIdea?.clips[0]?.id ?? null;
    if (savedIdea) {
      useStore
        .getState()
        .logIdeaActivity(
          savedIdea.id,
          isStandaloneClipRecording ? "created" : "updated",
          "recording",
          savedClipId
        );
    }

    setQuickNameModalVisible(false);
    setQuickNameDraft("");
    setQuickNamingIdeaId(null);
    setOverdubReviewLocked(false);
    setSaveDestinationOverride(null);
    clearRecordingContext();
    if (sketchUndo && lyricsAtSave) {
      // Said once, with the way back: Undo makes it the loose clip it would have been.
      const undo = sketchUndo;
      const ideaId = quickNamingIdeaId;
      const words = lyricsAtSave;
      toast(t("recording.savedAsSketch"), "albums-outline", {
        action: {
          label: t("collectionActions.undo"),
          onPress: () => {
            if (!appActions.revertRecordedSketchToClip(ideaId, undo)) {
              haptic.error();
              toast(t("recording.undoSketchFailed"), "alert-circle-outline");
              return;
            }
            // The words were only in the sketch if they were written here: they
            // go to the pad instead of going with it.
            if (keepUnsavedRecorderLyrics(words, "keep-only")) {
              toast(t("recording.lyricsKept", { place: t("navigation.lyricsPad") }), "document-text-outline");
            }
          },
        },
      });
    }
    if (!sketchUndo && isStandaloneClipRecording) maybeAskAnotherTake(quickNamingIdeaId);
    void maybeRequestReviewAfterSave();
    return true;
  }

  /**
   * Recorded right after listening to a clip (founder, 2026-11-30, 4C): asked after the
   * save, twice at most in the app's life. "Keep together" makes the two takes of one
   * sketch; "New clip" leaves both as they are.
   */
  function maybeAskAnotherTake(savedIdeaId: string) {
    const store = useStore.getState();
    const asked = store.seenHints.filter((hint) => hint.startsWith(ANOTHER_TAKE_HINT)).length;
    if (!listenedIdeaId || listenedIdeaId === savedIdeaId || asked >= 2) return;
    const listened = findIdeaInLibrary(store.workspaces, listenedIdeaId);
    const savedHome = ideaWorkspaceId(store.workspaces, savedIdeaId);
    if (!listened || listened.kind !== "clip" || ideaWorkspaceId(store.workspaces, listenedIdeaId) !== savedHome) return;
    store.markHintSeen(`${ANOTHER_TAKE_HINT}:${asked + 1}`);
    void afterOverlayCloses().then(() =>
      AppAlert.custom(t("explainSketch.anotherTakeTitle", { title: listened.title }), t("explainSketch.anotherTakeBody"), [
        { label: t("explainSketch.newClip"), style: "cancel" },
        {
          label: t("explainSketch.keepTogether"),
          style: "default",
          icon: "disc-outline",
          onPress: () => {
            if (!appActions.joinClipAsTakeOf(listened.id, savedIdeaId)) {
              haptic.error();
              return;
            }
            // Haptics vocabulary: success, a meaningful completion.
            haptic.success();
            toast(t("explainSketch.keptTogether"), "disc-outline");
          },
        },
      ])
    );
  }

  useEffect(() => {
    if (recordingSaveRequestToken === handledSaveRequestRef.current) return;
    handledSaveRequestRef.current = recordingSaveRequestToken;
    if (!recordingSaveRequestToken) return;
    void requestSaveRecording();
  }, [recordingSaveRequestToken]);

  // Latest take state for the device-change listener (it outlives renders).
  const takeStateRef = useRef({ capturing: false, readElapsedMs: recording.readElapsedMs });
  takeStateRef.current = {
    capturing: recording.isRecording || recording.isPaused,
    readElapsedMs: recording.readElapsedMs,
  };
  const lastMonitoringRouteKeyRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function refreshCurrentRecordingInput() {
      try {
        const device = await audioDeviceManager.getCurrentDevice();
        const outputRoute = await SongNookMetronomeModule?.getCurrentAudioOutputRoute?.();
        if (!cancelled) {
          setCurrentRecordingInput(device ?? null);
          setCurrentMonitoringOutput(outputRoute ?? null);

          // Mid-take route change (headphones died, BT reconnected…): every latency in
          // the model just changed, so the grid reference is broken from here on. Stamp
          // the take instead of silently pretending the grid survived.
          const routeKey = buildBluetoothMonitoringRouteKey(outputRoute ?? null);
          const previousRouteKey = lastMonitoringRouteKeyRef.current;
          lastMonitoringRouteKeyRef.current = routeKey;
          if (
            previousRouteKey !== null &&
            routeKey !== previousRouteKey &&
            takeStateRef.current.capturing
          ) {
            const atMs = Math.max(0, Math.round(takeStateRef.current.readElapsedMs()));
            console.warn(`[timing] audio route changed mid-take at ${atMs}ms — grid marked`);
            setMidTakeRouteChangeMs((current) => current ?? atMs);
            if (takeGridRef.current) {
              takeGridRef.current = {
                ...takeGridRef.current,
                gridValidToMs: Math.min(takeGridRef.current.gridValidToMs ?? Infinity, atMs),
              };
            }
          }
        }
      } catch {
        if (!cancelled) {
          setCurrentRecordingInput(null);
          setCurrentMonitoringOutput(null);
        }
      }
    }

    void refreshCurrentRecordingInput();
    const removeListener = audioDeviceManager.addDeviceChangeListener(() => {
      void refreshCurrentRecordingInput();
    });

    return () => {
      cancelled = true;
      removeListener();
    };
  }, []);

  // The overdub stops itself when the master ends. Armed as a timer from the
  // exact elapsed time (not polled on the readout's commits, which now land once
  // a second): it fires within a frame of the master's end, and re-arms on
  // resume.
  const requestSaveRecordingRef = useRef(requestSaveRecording);
  requestSaveRecordingRef.current = requestSaveRecording;
  const resumeRecordingRef = useRef(handleResumeRecording);
  resumeRecordingRef.current = handleResumeRecording;
  useEffect(() => {
    if (!recordingOverdubClip) {
      return;
    }
    if (!recording.isRecording || recording.isPaused || isArmingRecording || quickNameModalVisible) {
      return;
    }
    if (!guideMixDurationMs || guideMixDurationMs <= 0) {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    // A punched take's clock starts AT the punch (its head is trimmed there), so
    // the guide it has left is what follows the punch, not the whole guide. It
    // used to run punchInMs past the end, recording silence (2026-10-17).
    const guideAfterPunchMs = Math.max(0, guideMixDurationMs - punchInMs);
    const stopAtEnd = () => {
      const remainingMs = guideAfterPunchMs - recording.readElapsedMs();
      if (remainingMs > 0) {
        timer = setTimeout(stopAtEnd, Math.min(remainingMs, 1000));
        return;
      }
      if (autoStoppingOverdubRef.current) {
        return;
      }
      autoStoppingOverdubRef.current = true;
      setOverdubReviewLocked(true);
      void requestSaveRecordingRef.current().finally(() => {
        autoStoppingOverdubRef.current = false;
      });
    };
    stopAtEnd();
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [
    guideMixDurationMs,
    isArmingRecording,
    punchInMs,
    quickNameModalVisible,
    recording.isPaused,
    recording.isRecording,
    recording.readElapsedMs,
    recordingOverdubClip,
  ]);

  // Preset the metronome from the target clip's saved recording grid so overdubs and
  // variations line up with the take the original was actually recorded against —
  // regardless of what the global metronome was changed to since. The WHOLE grid is
  // mirrored: tempo, meter, count-in bars, and whether the click ran through the take,
  // so opening an overdub session lands ready-to-record with the master's settings.
  // Runs once per target clip; everything stays adjustable afterwards.
  const takeGridSourceClip = useMemo(
    () =>
      recordingOverdubClip ??
      (recordingParentClipId && recordingIdea
        ? recordingIdea.clips.find((clip) => clip.id === recordingParentClipId) ?? null
        : null),
    [recordingIdea, recordingOverdubClip, recordingParentClipId]
  );
  const restoredGridLabel = takeGridSourceClip?.recordingGrid
    ? t("recording.originalTake", {
        bpm: takeGridSourceClip.recordingGrid.bpm,
        meter: takeGridSourceClip.recordingGrid.meterId,
      })
    : null;

  // The sketch's programmed tempo/meter changes — editable only for fresh takes into a
  // sketch. Overdubs and variations inherit the MASTER's frozen grid instead; the plan
  // never rewrites, and is never edited from, an existing take's session.
  const canEditSongGrid = recordingIdea?.kind === "project" && !takeGridSourceClip;
  const songGrid = canEditSongGrid ? recordingIdea?.songGrid ?? null : null;
  const handleSongGridChange = useCallback(
    (next: TempoMap | null) => {
      if (!recordingIdea || recordingIdea.kind !== "project") {
        return;
      }
      useStore.getState().setSongGrid(recordingIdea.id, next ?? undefined);
    },
    [recordingIdea]
  );
  const restoredGridClipIdRef = useRef<string | null>(null);
  useEffect(() => {
    const grid = takeGridSourceClip?.recordingGrid;
    if (!takeGridSourceClip || !grid) {
      return;
    }
    if (restoredGridClipIdRef.current === takeGridSourceClip.id) {
      return;
    }
    restoredGridClipIdRef.current = takeGridSourceClip.id;
    metronome.setBpmValue(grid.bpm);
    metronome.setMeterIdValue(grid.meterId);
    // Not the master's count-in (founder, 2026-11-14): a count-in runs only when it is
    // set for this take. Tempo, meter, feel and click still come from the master.
    // The take's FEEL travels too: a 5/4 master recorded 3+2 must click 3+2 under
    // the overdub. No stored grouping = restore the meter's default feel.
    metronome.setGrouping(grid.meterId, grid.grouping ?? null);
    if (grid.accentPattern) metronome.setCustomPattern(grid.meterId, [...grid.accentPattern]);
    metronome.setFeel(grid.meterId, feelIdForGrid(grid.meterId, grid.grouping, grid.accentPattern));
    setRecordingMetronomeEnabled(grid.clickThroughTake);
  }, [metronome, takeGridSourceClip]);

  useEffect(() => {
    if (initializedMetronomeRef.current) {
      return;
    }
    initializedMetronomeRef.current = true;

    if (!recording.isRecording && !recording.isPaused && (metronome.isRunning || metronome.isCountIn)) {
      void stopRecordingMetronome();
    }
  }, [metronome.isCountIn, metronome.isRunning, recording.isPaused, recording.isRecording]);

  useEffect(() => {
    if (!countInPendingRef.current || metronome.countInCompletionToken === countInTokenAtArmRef.current) {
      return;
    }

    countInPendingRef.current = false;
    const mode = countInModeRef.current;
    void (async () => {
      let started = false;

      if (mode === "resume") {
        // Guide and capture restart together, as they stopped: the ear delay is on both
        // sides of the pause alike, so no wait (one used to shift the rest of the take).
        await resumeGuideMix();
        await recording.resumeRecording();
        started = true;
      } else {
        // Capture has been rolling since before the count-in (record-through). Nothing to
        // start here — instead, measure where the musical start lands in the capture and
        // commit that head for trimming at save. The completion event fires ON the last
        // count-in click, one beat interval before the actual downbeat, so the downbeat
        // epoch computed from the grid anchor is (correctly) in the near future.
        started = recording.isRecording;
        const captureStartEpochMs = recording.getCaptureStartEpochMs();
        const anchor = await SongNookMetronomeModule?.getGridAnchor?.().catch(() => null);

        // CRITICAL time-domain correction: the grid anchor and player positions live in
        // the RENDER domain, but the performer plays to what they PERCEIVE and the mic
        // stamps that another input-latency later. The latency model owns all of it:
        // route output latency (OS-reported, bar-stripped, or BT ear-calibration),
        // input latency, and the reference modality — an overdub locks to the audible
        // guide; a solo take locks to whichever met cue is active (audible > haptic >
        // visual), so a silent-click take no longer gets an audible-domain correction.
        const barMs =
          anchor?.msPerPulse != null
            ? anchor.msPerPulse * (anchor.pulsesPerBar ?? metronome.meterPreset.pulsesPerBar)
            : null;
        const latencyProfile = await resolveCurrentRouteLatencyProfile({
          calibrations: bluetoothMonitoringCalibrations,
          activeOutputs: recordingGuideMixUri
            ? { beep: true, visual: false, haptic: false }
            : metronome.outputs,
          clickLoopBarMs: barMs,
        });
        const audibleCorrectionMs = latencyProfile.recordingCorrectionMs;
        console.log(`[timing] latency profile: ${formatLatencyProfileLog(latencyProfile)}`);
        if (latencyProfile.sources.output === "unknown" && latencyProfile.referenceModality === "audible") {
          console.log("[timing] OUTPUT LATENCY UNKNOWN — trim stays render-domain");
        }
        const grid = takeGridRef.current;
        const countInPulses =
          (grid?.countInBars ?? 0) * (anchor?.pulsesPerBar ?? metronome.meterPreset.pulsesPerBar);
        const downbeatEpochMs =
          anchor?.isRunning && anchor.anchorEpochMs != null && anchor.msPerPulse != null
            ? anchor.anchorEpochMs + countInPulses * anchor.msPerPulse
            : null;

        let headMs = 0;
        if (recordingGuideMixUri) {
          // The guide start was phase-locked and scheduled during the count-in (measured
          // play() latency, no seek). Await its measured start epoch for the trim math.
          let guideStartEpochMs: number | null = null;
          const scheduledGuideStart = guideScheduleRef.current.promise;
          if (scheduledGuideStart) {
            guideStartEpochMs = await scheduledGuideStart;
          }
          if (guideStartEpochMs == null) {
            // Fallback (anchor unavailable / schedule invalidated): aim at the downbeat
            // with the fixed lead and measure after the fact — alignment of the RECORDED
            // stem stays exact either way; only live-click phase is coarser here.
            if (downbeatEpochMs != null) {
              const aimWaitMs = downbeatEpochMs - Date.now() - GUIDE_DOWNBEAT_LEAD_MS;
              if (aimWaitMs > 0) {
                await waitForMonitoringCompensation(aimWaitMs);
              }
            }
            guideStartEpochMs = await startGuideMixFromBeginningAnchored(
              punchInMs > 0 ? { seekPositionMs: punchInMs, anchorPositionMs: punchInMs } : undefined
            );
          }

          if (captureStartEpochMs != null && guideStartEpochMs != null) {
            // Played against the guide: its music delay, not the click's.
            headMs =
              guideStartEpochMs -
              captureStartEpochMs +
              latencyProfile.guideRecordingCorrectionMs -
              HEAD_TRIM_SAFETY_EARLY_MS;
            logGuidedTiming("count-in", latencyProfile, headMs);
          }
        } else if (captureStartEpochMs != null && downbeatEpochMs != null) {
          headMs =
            downbeatEpochMs -
            captureStartEpochMs +
            audibleCorrectionMs -
            HEAD_TRIM_SAFETY_EARLY_MS;
        }
        // headMs <= 0 or unmeasurable → commit 0: the take keeps its pre-roll instead of
        // guessing a cut (never trim on a guess).
        console.log(
          `[timing] head trim committed: ${Math.round(headMs)}ms ` +
            `(captureStart=${captureStartEpochMs != null ? "measured" : "MISSING"}, ` +
            `anchor=${downbeatEpochMs != null ? "measured" : "MISSING"})`
        );
        captureStartUsedRef.current = captureStartEpochMs;
        recording.commitHeadTrim(headMs);
        if (downbeatEpochMs != null && captureStartEpochMs != null && anchor?.msPerPulse) {
          setLiveTakeGrid({
            firstBeatCaptureMs: downbeatEpochMs - captureStartEpochMs + audibleCorrectionMs,
            clickLeadMs: audibleCorrectionMs,
            beatMs: anchor.msPerPulse,
            pulsesPerBar: anchor.pulsesPerBar ?? metronome.meterPreset.pulsesPerBar,
            tempoMap: takeGridRef.current?.tempoMap ?? null,
          });
        }

        // Programmed tempo/meter changes: the map-native engine already schedules them
        // sample-exactly; the JS scheduler is the fallback for older binaries only.
        if (downbeatEpochMs != null && !takeUsesNativeMapRef.current) {
          scheduleTakeGridChanges(downbeatEpochMs);
        }
      }

      setIsArmingRecording(false);
      if (!started) {
        await stopRecordingMetronome();
        await stopGuideMix();
        await recording.cancelPreparedRecording();
        return;
      }

      // Count-in is one-shot: clear it so the next take doesn't auto-count-in unless the
      // user explicitly re-enables it.
      metronome.setCountInBarsValue(0);

      // If the metronome wasn't meant to click through the take, silence it now that the
      // count-in is done and recording has begun.
      if (!recordingMetronomeEnabled) {
        await stopRecordingMetronome();
      }
    })();
  }, [
    activeMonitoringCompensationMs,
    metronome.countInCompletionToken,
    metronome.meterPreset.pulsesPerBar,
    metronome.setCountInBarsValue,
    bluetoothMonitoringCalibrations,
    metronome.outputs,
    recording,
    recordingGuideMixUri,
    recordingMetronomeEnabled,
    recordingOverdubClip,
  ]);

  // Each interruption is handled ONCE. The token lives for the whole app session,
  // so without this guard every later recorder mount (and every count-in state
  // change) re-ran the stop, killing the click and guide at the next take.
  const handledInterruptionTokenRef = useRef(0);
  useEffect(() => {
    if (recording.interruptionToken === 0) {
      return;
    }
    if (handledInterruptionTokenRef.current === recording.interruptionToken) return;
    handledInterruptionTokenRef.current = recording.interruptionToken;

    countInPendingRef.current = false;
    setIsArmingRecording(false);

    void (async () => {
      await stopGuideMix();
      if (metronome.isRunning || metronome.isCountIn) {
        try {
          await metronome.stop();
        } catch (error) {
          console.warn("Recording metronome stop after interruption failed", error);
        }
      }
    })();
  }, [metronome.isCountIn, metronome.isRunning, metronome.stop, recording.interruptionToken]);

  async function handleStartRecording() {
    if (isArmingRecording) {
      return;
    }
    if (overdubReviewLocked) {
      return;
    }
    takePunchInMsRef.current = recordingOverdubClip ? punchInMs : null;
    if (isListeningToGuide) {
      // The take's own guide start seeks and plays this player; listening ends here.
      setIsListeningToGuide(false);
      try {
        guideMixPlayer.pause();
      } catch {
        // Released — the take starts it fresh.
      }
    }
    const traceMode =
      metronome.countInBars > 0 && metronome.isNativeAvailable
        ? "countin"
        : recordingMetronomeEnabled && metronome.isNativeAvailable
          ? "click"
          : "plain";
    beginRecordTrace("rec", `${traceMode} ${recording.prewarmState()}`);

    autoStoppingOverdubRef.current = false;
    setMidTakeRouteChangeMs(null);
    setSettingsVisible(false);
    setMetronomeSheetVisible(false);
    clearLivePins();
    setLiveTakeGrid(null);

    // Count-in is independent of whether the metronome clicks through the take: a count-in
    // can run (using the metronome's bpm/meter/cues) even when the metronome itself is "off",
    // in which case the click is silenced the moment recording begins (see the count-in
    // completion effect). The click only continues into the take when the metronome is enabled.
    const wantsCountIn = metronome.countInBars > 0 && metronome.isNativeAvailable;
    const wantsClickDuringTake = recordingMetronomeEnabled && metronome.isNativeAvailable;

    // The timebase this take will be played to. Programmed changes need the measured
    // downbeat anchor to schedule from, so a multi-segment map is only stamped on
    // count-in takes (v1); without one the take stays a single-tempo grid.
    const takeTempoMap = (() => {
      if (!wantsCountIn || !wantsClickDuringTake) {
        return undefined;
      }
      const masterGrid = takeGridSourceClip?.recordingGrid;
      if (masterGrid) {
        // Overdub/variation: the master's map is the truth — but only while the
        // sheet still matches its segment 1. A deliberately changed tempo means
        // the musician left the master's grid; stamp their single-tempo choice.
        const masterMap = gridTempoMap(masterGrid);
        const first = masterMap.segments[0];
        return masterMap.segments.length > 1 &&
          first.bpm === metronome.bpm &&
          first.meterId === metronome.meterId
          ? masterMap
          : undefined;
      }
      const plan = recordingIdea?.kind === "project" ? recordingIdea.songGrid : undefined;
      if (!plan || plan.segments.length === 0) {
        return undefined;
      }
      // The sheet's live tempo/meter IS segment 1; the plan contributes the changes.
      const merged = normalizeTempoMap({
        schemaVersion: TEMPO_MAP_SCHEMA_VERSION,
        segments: [
          { atBar: 1, bpm: metronome.bpm, meterId: metronome.meterId },
          ...plan.segments.filter((segment) => segment.atBar > 1),
        ],
      });
      return merged.segments.length > 1 ? merged : undefined;
    })();

    // Snapshot the beat grid this take is recorded against before anything can mutate the
    // global metronome settings (the count-in completion effect resets countInBars to 0).
    takeGridRef.current =
      wantsCountIn || wantsClickDuringTake
        ? {
            bpm: metronome.bpm,
            meterId: metronome.meterId,
            countInBars: wantsCountIn ? metronome.countInBars : 0,
            clickThroughTake: wantsClickDuringTake,
            firstDownbeatMs: null,
            source: "metronome",
            ...(takeTempoMap ? { tempoMap: takeTempoMap } : {}),
            // The feel is part of the grid: only a customised grouping is stored
            // (absent = the meter's default, per the RecordingGrid contract).
            ...(isSameGrouping(metronome.grouping, metronome.meterPreset.defaultGrouping)
              ? {}
              : { grouping: [...metronome.grouping] }),
            // Rests and custom edits can't be rebuilt from the grouping alone.
            ...(metronome.explicitAccentPattern ? { accentPattern: [...metronome.accentPattern] } : {}),
          }
        : null;

    if (wantsCountIn) {
      const prepared = await recording.prepareRecording();
      if (!prepared) {
        return;
      }

      setIsArmingRecording(true);
      try {
        // If the metronome was already clicking as a pre-recording preview, restart it cleanly
        // for the count-in rather than layering the count-in on top of the running loop.
        const alreadyPreviewing = metronome.isRunning && !metronome.isCountIn;
        if (alreadyPreviewing) {
          const at = Date.now();
          await metronome.stop();
          noteRecordTrace(`previewStop ${Date.now() - at}`);
        }

        // Record THROUGH the count-in: capture rolls before the first click, the count-in
        // completion effect measures where the musical start (downbeat / guide start)
        // landed in the capture, and the head is trimmed at save. Starting capture at the
        // completion event instead used to leave a random ~half-beat of pre-roll (the JS
        // chain raced the final count-in beat). The preview's settle gap runs alongside
        // the capture start (2026-10-17): it guards the click engine's restart, not the
        // recorder, and whatever the pre-roll catches is measured and trimmed.
        const [started] = await Promise.all([
          recording.startPreparedRecording(),
          alreadyPreviewing ? waitPlainMs(180) : Promise.resolve(),
        ]);
        if (!started) {
          setIsArmingRecording(false);
          return;
        }
        recording.armHeadTrim();

        countInModeRef.current = "start";
        countInTokenAtArmRef.current = metronome.countInCompletionToken;
        countInPendingRef.current = true;
        // Map-capable binaries schedule the take's tempo/meter changes natively
        // (sample-exact, seamless); the JS boundary scheduler stays as the fallback.
        const nativeMapSegments =
          takeGridRef.current?.tempoMap &&
          takeGridRef.current.tempoMap.segments.length > 1 &&
          SongNookMetronomeModule?.supportsTempoMap?.()
            ? nativeTempoMapSegments(takeGridRef.current)
            : null;
        takeUsesNativeMapRef.current = !!nativeMapSegments;
        await metronome.startCountIn(metronome.countInBars, {
          manageAudioSession: false,
          cueDelayMs: clickCueDelayMs,
          tempoMapSegments: nativeMapSegments ?? undefined,
        });

        // Overdub: use the count-in itself to phase-lock the guide — measure its play()
        // latency muted, then schedule the audible start pre-compensated to land the
        // guide's t=0 (its measured downbeat) exactly on the live metronome's downbeat.
        if (recordingGuideMixUri) {
          void (async () => {
            await waitPlainMs(120); // let the engine's audio clock settle before anchoring
            const anchor = await SongNookMetronomeModule?.getGridAnchor?.().catch(() => null);
            if (!anchor?.isRunning || anchor.anchorEpochMs == null || anchor.msPerPulse == null) {
              console.log("[timing] grid anchor unavailable — guide falls back to aim-at-completion");
              return;
            }
            const grid = takeGridRef.current;
            const countInPulses =
              (grid?.countInBars ?? 0) * (anchor.pulsesPerBar ?? metronome.meterPreset.pulsesPerBar);
            const downbeatEpochMs = anchor.anchorEpochMs + countInPulses * anchor.msPerPulse;
            const masterFirstDownbeatMs =
              recordingOverdubClip?.recordingGrid?.firstDownbeatMs ?? null;
            if (punchInMs === 0 && masterFirstDownbeatMs == null) {
              console.log(
                "[timing] master has no measured downbeat (recorded before trimming) — " +
                  "starting guide at the live downbeat; its internal pre-roll cannot be locked"
              );
            }
            if (punchInMs === 0 && masterFirstDownbeatMs != null && masterFirstDownbeatMs > 0) {
              // Untrimmed master (e.g. recorded over a running preview): the guide is
              // deliberately started EARLY so its internal downbeat lands on the live
              // one — its pre-roll plays DURING the count-in, which sounds like a
              // "ghost count-in". Log it so on-device reports are diagnosable.
              console.log(
                `[timing] master pre-roll: guide enters ${Math.round(masterFirstDownbeatMs)}ms ` +
                  "before the downbeat (master audio starts before its own first bar line)"
              );
            }
            // The guide rides the MEDIA PLAYER pipeline, which reaches the ear later
            // than the click pipeline (ExoPlayer buffering). Start it early by the
            // measured difference so guide and click land together in the ear.
            const profile = await resolveCurrentRouteLatencyProfile({
              calibrations: bluetoothMonitoringCalibrations,
              activeOutputs: { beep: true, visual: false, haptic: false },
              clickLoopBarMs: anchor.msPerPulse * (anchor.pulsesPerBar ?? 4),
            }).catch(() => null);
            const guideAdvanceMs = profile?.guideStartAdvanceMs ?? 0;
            if (guideAdvanceMs > 0) {
              console.log(`[timing] guide start advanced ${Math.round(guideAdvanceMs)}ms (player vs click pipeline)`);
            }
            if (punchInMs > 0) {
              // Punch take: the count-in clicks ARE the lead-in; the master enters at the
              // punch point, at its own place in the bar, so the song's bar lines land on
              // the click's (a start dragged off the bar used to enter ON the downbeat,
              // putting the click up to half a bar off the song).
              const phaseMs = clickFollowsMasterGrid()
                ? punchPhaseInBarMs(punchInMs, recordingOverdubClip?.recordingGrid, anchor.msPerPulse * (anchor.pulsesPerBar ?? metronome.meterPreset.pulsesPerBar))
                : 0;
              console.log(
                `[timing] punch-in: master enters at ${Math.round(punchInMs)}ms, ${Math.round(phaseMs)}ms after the downbeat`
              );
              void schedulePhaseLockedGuideStart(downbeatEpochMs + phaseMs - guideAdvanceMs, {
                seekPositionMs: punchInMs,
                anchorPositionMs: punchInMs,
              });
            } else {
              void schedulePhaseLockedGuideStart(
                downbeatEpochMs - (masterFirstDownbeatMs ?? 0) - guideAdvanceMs
              );
            }
          })();
        }
      } catch (error) {
        console.warn("Recording count-in start failed", error);
        countInPendingRef.current = false;
        await stopGuideMix();
        await stopRecordingMetronome();
        await recording.cancelPreparedRecording();
        setIsArmingRecording(false);
      }
      return;
    }

    if (!wantsClickDuringTake) {
      if (recordingGuideMixUri) {
        // Overdub without count-in: same record-through + measured-trim discipline as the
        // count-in path. Capture rolls FIRST, the guide's actual audio start is measured
        // off its playback position, and the head is cut so file t=0 lands on the guide's
        // t=0. The recorder is never sleep-gated on the BT monitoring compensation
        // anymore — that shifted the whole file by an EAR-delay (cue-domain) number, and
        // left uncalibrated routes to a JS race.
        const prepared = await recording.prepareRecording();
        if (!prepared) {
          return;
        }

        setIsArmingRecording(true);
        try {
          const started = await recording.startPreparedRecording();
          if (!started) {
            return;
          }
          recording.armHeadTrim();
          // Punch take: monitor from a bar before the punch (grid-true lead-in); the
          // trim anchors at the punch point itself.
          const guideStartEpochMs = await startGuideMixFromBeginningAnchored(
            punchInMs > 0
              ? {
                  seekPositionMs: Math.max(0, punchInMs - punchLeadInMs),
                  anchorPositionMs: punchInMs,
                }
              : undefined
          );
          const captureStartEpochMs = recording.getCaptureStartEpochMs();
          const profile = await resolveCurrentRouteLatencyProfile({
            calibrations: bluetoothMonitoringCalibrations,
            activeOutputs: { beep: true, visual: false, haptic: false },
          }).catch(() => null);
          if (profile) {
            console.log(`[timing] latency profile: ${formatLatencyProfileLog(profile)}`);
          }
          // Unmeasurable → commit 0: keep the pre-roll instead of guessing a cut.
          let headMs = 0;
          if (guideStartEpochMs != null && captureStartEpochMs != null) {
            // Played against the guide: its music delay, not the click's.
            headMs =
              guideStartEpochMs -
              captureStartEpochMs +
              (profile?.guideRecordingCorrectionMs ?? 0) -
              HEAD_TRIM_SAFETY_EARLY_MS;
            logGuidedTiming("guide-only", profile, headMs);
          }
          console.log(
            `[timing] no-count-in overdub head trim: ${Math.round(headMs)}ms ` +
              `(guideStart=${guideStartEpochMs != null ? "measured" : "MISSING"}, ` +
              `captureStart=${captureStartEpochMs != null ? "measured" : "MISSING"})`
          );
          captureStartUsedRef.current = captureStartEpochMs;
          recording.commitHeadTrim(headMs);
        } finally {
          setIsArmingRecording(false);
        }
        return;
      }

      await recording.startRecording();
      return;
    }

    const prepared = await recording.prepareRecording();
    if (!prepared) {
      return;
    }

    setIsArmingRecording(true);

    try {
      const alreadyPreviewing = metronome.isRunning && !metronome.isCountIn;

      // Record-through, no count-in: capture starts BEFORE the click/guide so the musical
      // start can be measured and trimmed (overdubs and fresh click starts) or stamped
      // (record hit over a running preview). No sleep-gating of the recorder.
      const started = await recording.startPreparedRecording();
      if (!started) {
        await stopRecordingMetronome();
        return;
      }

      const trimming = Boolean(recordingGuideMixUri) || !alreadyPreviewing;
      if (trimming) {
        recording.armHeadTrim();
      }

      if (!alreadyPreviewing) {
        await metronome.start({
          manageAudioSession: false,
          cueDelayMs: clickCueDelayMs,
        });
      }
      // Let the engine's audio clock settle before anchoring — but a single fixed wait
      // raced it: when the anchor query landed early the grid saved with a NULL downbeat
      // and the player silently drew no bar lines. Poll until the engine reports running.
      type GridAnchorReport = {
        isRunning?: boolean;
        anchorEpochMs?: number | null;
        msPerPulse?: number | null;
        pulsesPerBar?: number | null;
      };
      let anchor: GridAnchorReport | null = null;
      for (let attempt = 0; attempt < 8; attempt += 1) {
        await waitPlainMs(attempt === 0 ? 120 : 80);
        anchor = (await SongNookMetronomeModule?.getGridAnchor?.().catch(() => null)) ?? null;
        if (anchor?.isRunning && anchor.anchorEpochMs != null && anchor.msPerPulse != null) {
          break;
        }
      }
      if (!(anchor?.isRunning && anchor?.anchorEpochMs != null)) {
        console.warn("[timing] grid anchor unavailable after retries — grid will rely on click self-align");
      }
      const anchorEpochMs =
        anchor?.isRunning && anchor.anchorEpochMs != null && anchor.msPerPulse != null
          ? anchor.anchorEpochMs
          : null;
      const barMs =
        anchor?.msPerPulse != null
          ? anchor.msPerPulse * (anchor.pulsesPerBar ?? metronome.meterPreset.pulsesPerBar)
          : null;
      const profile = await resolveCurrentRouteLatencyProfile({
        calibrations: bluetoothMonitoringCalibrations,
        activeOutputs: recordingGuideMixUri
          ? { beep: true, visual: false, haptic: false }
          : metronome.outputs,
        clickLoopBarMs: barMs,
      }).catch(() => null);
      const correctionMs = profile?.recordingCorrectionMs ?? 0;
      if (profile) {
        console.log(`[timing] latency profile: ${formatLatencyProfileLog(profile)}`);
      }

      // Guide + click with no count-in: still phase-lock them. The guide joins at the
      // earliest bar line far enough out to run the muted rehearsal — effectively an
      // implicit one-bar count-in with the click running (shorter when a resume-latency
      // measurement is already cached from an earlier take this session).
      let guideStartEpochMs: number | null = null;
      if (recordingGuideMixUri) {
        if (anchorEpochMs != null && barMs != null && barMs > 0) {
          const masterFirstDownbeatMs =
            recordingOverdubClip?.recordingGrid?.firstDownbeatMs ?? null;
          const guideAdvanceMs = profile?.guideStartAdvanceMs ?? 0;
          // Punch take: the guide's audible entry is a bar BEFORE the punch (the lead-in),
          // so the muted rehearsal window must clear that much earlier too.
          const barsAhead = Math.max(
            1,
            Math.ceil((Date.now() + guideLockLeadNeededMs() + punchLeadInMs - anchorEpochMs) / barMs)
          );
          // A punch off the song's bar line joins at its place in the bar, so the song's
          // bar lines (not the punch) land on the click's.
          const punchPhaseMs =
            punchInMs > 0 && clickFollowsMasterGrid()
              ? punchPhaseInBarMs(punchInMs, recordingOverdubClip?.recordingGrid, barMs)
              : 0;
          const targetEpochMs = anchorEpochMs + barsAhead * barMs + punchPhaseMs;
          console.log(
            `[timing] no-count-in guide lock: joining at the bar line ` +
              `${Math.round(targetEpochMs - Date.now())}ms out` +
              (punchInMs > 0
                ? ` (punch at ${Math.round(punchInMs)}ms, lead-in ${Math.round(punchLeadInMs)}ms)`
                : "") +
              (guideAdvanceMs > 0 ? ` (guide advanced ${Math.round(guideAdvanceMs)}ms)` : "")
          );
          // The countdown targets the join as the performer HEARS it, not as the app
          // renders it — the click correction is the same delay their ears live behind.
          // For a punch take the master becomes audible a lead-in bar before the punch.
          setGuideJoinInfo({
            joinAtEpochMs: targetEpochMs - punchLeadInMs + correctionMs,
            beatMs: barMs / (anchor?.pulsesPerBar ?? metronome.meterPreset.pulsesPerBar),
          });
          guideStartEpochMs = await schedulePhaseLockedGuideStart(
            punchInMs > 0
              ? targetEpochMs - guideAdvanceMs
              : targetEpochMs - (masterFirstDownbeatMs ?? 0) - guideAdvanceMs,
            punchInMs > 0
              ? {
                  seekPositionMs: Math.max(0, punchInMs - punchLeadInMs),
                  anchorPositionMs: punchInMs,
                }
              : undefined
          );
          setGuideJoinInfo(null);
        }
        if (guideStartEpochMs == null) {
          // Anchor unavailable or the schedule was invalidated: unlocked measured start.
          // The recorded stem still trims exactly; only live click↔guide phase is loose.
          guideStartEpochMs = await startGuideMixFromBeginningAnchored(
            punchInMs > 0
              ? {
                  seekPositionMs: Math.max(0, punchInMs - punchLeadInMs),
                  anchorPositionMs: punchInMs,
                }
              : undefined
          );
        }
      }
      const captureStartEpochMs = recording.getCaptureStartEpochMs();

      if (trimming) {
        // Musical start: the guide's measured t=0 for overdubs, else the engine's first
        // click (pulse 0 — a fresh start has no count-in pulses in front of it).
        const musicalStartEpochMs = guideStartEpochMs ?? anchorEpochMs;
        // Against the guide, its music delay; against the click alone, the click's.
        const startCorrectionMs =
          guideStartEpochMs != null ? profile?.guideRecordingCorrectionMs ?? correctionMs : correctionMs;
        if (guideStartEpochMs != null) logGuidedTiming("guide+click", profile);
        let headMs = 0;
        if (captureStartEpochMs != null && musicalStartEpochMs != null) {
          headMs =
            musicalStartEpochMs - captureStartEpochMs + startCorrectionMs - HEAD_TRIM_SAFETY_EARLY_MS;
        }
        console.log(
          `[timing] no-count-in head trim: ${Math.round(headMs)}ms ` +
            `(target=${guideStartEpochMs != null ? "guide" : "pulse0"}, ` +
            `captureStart=${captureStartEpochMs != null ? "measured" : "MISSING"})`
        );
        captureStartUsedRef.current = captureStartEpochMs;
        recording.commitHeadTrim(headMs);
        if (musicalStartEpochMs != null && captureStartEpochMs != null && anchor?.msPerPulse) {
          setLiveTakeGrid({
            firstBeatCaptureMs: musicalStartEpochMs - captureStartEpochMs + startCorrectionMs,
            // Against the guide the guide's music delay stamped the grid, but the guide was
            // started early by (music − click), so the click's render grid leads the capture
            // by the click correction either way.
            clickLeadMs: correctionMs,
            beatMs: anchor.msPerPulse,
            pulsesPerBar: anchor.pulsesPerBar ?? metronome.meterPreset.pulsesPerBar,
            tempoMap: takeGridRef.current?.tempoMap ?? null,
          });
        }
      } else if (
        captureStartEpochMs != null &&
        anchorEpochMs != null &&
        barMs != null &&
        barMs > 0 &&
        takeGridRef.current
      ) {
        // Record hit over a running preview: never chop the take, but stamp where the
        // next bar line falls in the file so downstream beat grids stay honest.
        const barsSinceAnchor = Math.max(
          0,
          Math.ceil((captureStartEpochMs - anchorEpochMs) / barMs)
        );
        const firstDownbeatMs = Math.max(
          0,
          Math.round(anchorEpochMs + barsSinceAnchor * barMs - captureStartEpochMs + correctionMs)
        );
        takeGridRef.current = { ...takeGridRef.current, firstDownbeatMs };
        if (anchor?.msPerPulse) {
          setLiveTakeGrid({
            firstBeatCaptureMs: firstDownbeatMs,
            clickLeadMs: correctionMs,
            beatMs: anchor.msPerPulse,
            pulsesPerBar: anchor.pulsesPerBar ?? metronome.meterPreset.pulsesPerBar,
            tempoMap: takeGridRef.current?.tempoMap ?? null,
          });
        }
        console.log(`[timing] preview take: first bar line stamped at ${firstDownbeatMs}ms in-file`);
      }
    } catch (error) {
      console.warn("Recording metronome start failed", error);
      recording.abortHeadTrim();
      await stopGuideMix();
      await stopRecordingMetronome();
      await recording.cancelPreparedRecording();
    } finally {
      setIsArmingRecording(false);
    }
  }

  async function handlePauseRecording() {
    await recording.pauseRecording();
    await pauseGuideMix();
    await stopRecordingMetronome();
  }

  async function handleResumeRecording() {
    if (overdubReviewLocked) {
      return;
    }
    autoStoppingOverdubRef.current = false;

    // The recording audio session has to be live before the click starts: the metronome's
    // engine plays into it with manageAudioSession:false, and starting it against a session
    // that a pause left inactive is why the metronome failed outright on iOS after
    // pause-and-continue. Claiming it here covers both resume paths below.
    await recording.claimAudioSession().catch((error) => {
      console.warn("Recording audio session claim before resume failed", error);
    });

    // If count-in was (re)enabled while paused, run a fresh count-in before resuming. The
    // completion effect handles the actual resume (mode "resume") and one-shot reset.
    const wantsCountIn = metronome.countInBars > 0 && metronome.isNativeAvailable;
    if (wantsCountIn) {
      setIsArmingRecording(true);
      try {
        const alreadyPreviewing = metronome.isRunning && !metronome.isCountIn;
        if (alreadyPreviewing) {
          await metronome.stop();
          await new Promise((resolve) => setTimeout(resolve, 180));
        }
        countInModeRef.current = "resume";
        countInTokenAtArmRef.current = metronome.countInCompletionToken;
        countInPendingRef.current = true;
        await metronome.startCountIn(metronome.countInBars, {
          manageAudioSession: false,
          cueDelayMs: clickCueDelayMs,
        });
      } catch (error) {
        console.warn("Recording count-in resume failed", error);
        countInPendingRef.current = false;
        await stopRecordingMetronome();
        setIsArmingRecording(false);
      }
      return;
    }

    await resumeGuideMix();
    if (recordingMetronomeEnabled && metronome.isNativeAvailable) {
      // The click must come back in ON the take's grid, not on a fresh downbeat. Capture ms
      // is frozen while paused, so the grid position we left off at is still exactly where
      // capture will resume — see domain/resumeClickPhase for why restarting from pulse 0
      // put the take's second half off the grid its first half was played to.
      const liveGrid = liveTakeGridRef.current;
      const phase = liveGrid
        ? resolveResumeClickPhase({
            captureMs: recording.getCaptureDurationMs(),
            firstBeatCaptureMs: liveGrid.firstBeatCaptureMs,
            beatMs: liveGrid.beatMs,
            pulsesPerBar: liveGrid.pulsesPerBar,
            tempoMap: liveGrid.tempoMap ?? null,
            renderLeadMs: liveGrid.clickLeadMs ?? 0,
          })
        : null;
      const at = liveGrid
        ? describeGridPosition({
            captureMs: recording.getCaptureDurationMs(),
            firstBeatCaptureMs: liveGrid.firstBeatCaptureMs,
            beatMs: liveGrid.beatMs,
            pulsesPerBar: liveGrid.pulsesPerBar,
            tempoMap: liveGrid.tempoMap ?? null,
          })
        : null;
      console.log(
        `[timing] resume click: ` +
          (phase
            ? `phase ${Math.round(phase.offsetMs)}ms (${phase.unit})` +
              (at ? ` — bar ${at.bar} beat ${at.beat}` : "")
            : "fresh downbeat (no measured grid to continue)")
      );
      try {
        await metronome.start({
          manageAudioSession: false,
          cueDelayMs: clickCueDelayMs,
          phaseOffsetMs: phase?.offsetMs,
        });
      } catch (error) {
        console.warn("Recording metronome resume failed", error);
      }
    }
    // No ear-delay wait (2026-10-18): the guide, the click and the capture all stopped
    // together and restart together, so the Bluetooth delay sits on both sides of the
    // pause alike and the head trim already accounts for it. Waiting it out shifted
    // everything after the pause by the wait (a few hundred ms over Bluetooth).
    await recording.resumeRecording();
  }

  function minimizeRecording() {
    if (isArmingRecording) {
      void cancelPendingRecordingStart().then(() => navigation.goBack());
      return;
    }
    if (navigation.canGoBack()) {
      navigation.goBack();
      return;
    }
    returnHome(navigation);
  }

  // Keep an always-current cleanup closure so the unmount effect (which runs with empty deps)
  // sees the latest state instead of a stale snapshot from first render.
  useEffect(() => {
    abandonedPlaceholderCleanupRef.current = () => {
      // Quick Record inserts an empty placeholder "clip" idea up front, before any audio is
      // captured. If the screen is left without ever recording (back button, minimize, hardware
      // back, or swipe gesture), remove that placeholder so it doesn't linger in the collection
      // as a ghost clip. Guarded to only touch an empty standalone-clip placeholder with no take
      // in progress — never a project or an idea that already has clips.
      const nothingCaptured =
        !recording.isRecording && !recording.isPaused && !isArmingRecording && recording.elapsedMs <= 0;
      // A layer that was opened and left before anything was recorded: forget the
      // set-up (founder, 2026-10-13: backing out left the layer card waiting in
      // the next recording). The sketch and its takes are untouched.
      if (recordingOverdubClipId && nothingCaptured && !quickNameModalVisible) {
        clearRecordingContext();
        return;
      }
      if (!recordingIdea) return;
      if (recordingIdea.kind !== "clip" || recordingIdea.clips.length > 0) return;
      if (!nothingCaptured) return;
      if (quickNameModalVisible) return;

      // This can legitimately take the library from one idea to zero (e.g. the user's very
      // first quick-record, abandoned before anything was captured) — authorize it so the
      // persist guard doesn't mistake it for unannounced data loss.
      authorizeIntentionalEmptyStateWrite(6);
      updateIdeas((prevIdeas) => prevIdeas.filter((idea) => idea.id !== recordingIdea.id), { workspaceId: ideaWorkspaceId(useStore.getState().workspaces, recordingIdea.id) });
      clearRecordingContext();
    };
  });

  useEffect(() => {
    return () => {
      try {
        guideMixPlayer.pause();
      } catch {
        // Ignore teardown noise during unmount.
      }
      clearMonitoringDelayTimer();
    };
  }, [guideMixPlayer]);

  // Unmount-only: drop an abandoned empty placeholder idea. Empty deps so it fires solely on
  // screen teardown, not when guideMixPlayer is recreated mid-session.
  useEffect(() => {
    return () => {
      abandonedPlaceholderCleanupRef.current();
    };
  }, []);

  return {
    recordingIdea,
    recordingOverdubClip,
    headerEyebrow,
    headerEyebrowShort,
    headerTitlePlaceholder,
    headerTitleMachineNamed,
    guideOnPhoneSpeaker,
    recordingParentClip,
    latestLyricsVersion,
    latestLyricsText,
    hasProjectLyrics,
    attachedLyrics,
    attachedPageName,
    canAttachLyrics,
    showsAttachedLyrics,
    hasLyricsPanel,
    panelLyricsText,
    savesAsSketch: recordingIdea?.kind === "clip" && canAttachLyrics && hasRecorderLyricsText(attachedLyrics),
    lyricsPickerVisible,
    setLyricsPickerVisible,
    lyricsEditing,
    // Typing is for before the take: a page locks while one is in flight.
    lyricsEditable: showsAttachedLyrics && !takeInFlight,
    setLyricsEditing,
    handleLyricsKey,
    pickRecorderLyrics,
    pickBlankRecorderLyrics,
    changeRecorderLyricsText,
    recording,
    recordingControlsDisabled,
    metronomeLockedForTake,
    stereoKey,
    recordingPlaceholderTitle,
    quickNameModalVisible,
    quickNameDraft,
    isPrimaryDraft,
    settingsVisible,
    metronomeSheetVisible,
    preferredRecordingInputId,
    recordingMetronomeEnabled,
    /**
     * What the tape's ruler draws.
     *
     * Prefers the take's MEASURED grid, and falls back to a preview built from the
     * metronome's current settings the moment it is armed. The reel used to keep drawing
     * decorative second ticks until record was pressed, so the surface only became
     * metronome-shaped at the least welcome moment — and any meter or tempo change made
     * before recording showed nothing at all. Anchored at capture 0 because that is where
     * an idle tape is parked; the spacing is already what the count-in will sound like, so
     * when the measured grid lands only the phase moves.
     */
    liveTakeGrid: liveTakeGrid ?? previewTakeGrid,
    isArmingRecording,
    overdubReviewLocked,
    guideMixIsPlaying: !!guideMixStatus.playing,
    guideMovable,
    isListeningToGuide,
    // A layer stops itself when the song ends: its last ten seconds say so
    // (founder, 2026-10-22), so the end is expected rather than a surprise.
    layerTimeLeftMs: (() => {
      if (!recordingOverdubClip || !recording.isRecording || recording.isPaused || recording.inHead) return null;
      if (!(guideMixDurationMs > 0)) return null;
      const leftMs = guideMixDurationMs - punchInMs - recording.elapsedMs;
      return leftMs > 0 && leftMs <= 10000 ? Math.ceil(leftMs / 1000) * 1000 : null;
    })(),
    // A punched layer's run-up: the song plays toward the start point, nothing kept yet.
    isPreRoll:
      !!recordingOverdubClip && punchInMs > 0 && recording.isRecording && !recording.isPaused && recording.inHead,
    guideStartMs: punchInMs,
    setGuideStart,
    toggleGuideListening,
    guideMixPositionMs,
    guideJoinInfo,
    guideMixDurationMs,
    guideMixWaveformPeaks,
    isBluetoothRecordingInput,
    isBluetoothMonitoringOutput,
    recordingInputLabel,
    monitoringOutputLabel,
    activeBluetoothCalibrationMs,
    timingWarnings,
    dismissTimingWarning,
    openBluetoothCalibration,
    lyricsExpanded,
    lyricsAutoscrollMode,
    lyricsAutoscrollSpeedMultiplier,
    metronome,
    restoredGridLabel,
    songGrid,
    canEditSongGrid,
    handleSongGridChange,
    canPickSaveDestination,
    saveDestinations,
    saveDestinationPickerVisible,
    saveDestinationOverride,
    effectiveDestinationWorkspaceTitle,
    effectiveDestinationCollectionLabel,
    effectiveDestinationCollectionId,
    effectiveDestinationWorkspaceColor,
    effectiveDestinationWorkspaceAvatarKey,
    setSaveDestinationPickerVisible,
    handleSelectSaveDestination,
    setQuickNameDraft,
    setQuickNameModalVisible,
    setIsPrimaryDraft,
    setSettingsVisible,
    setMetronomeSheetVisible,
    setPreferredRecordingInputId,
    setRecordingMetronomeEnabled,
    setMetronomeEnabledForTake,
    toggleMetronomeSound,
    setLyricsExpanded,
    setLyricsAutoscrollMode,
    setLyricsAutoscrollSpeedMultiplier,
    confirmDiscardAndExit,
    confirmDiscardOrRedo,
    handleQuickNameCancel,
    minimizeRecording,
    requestSaveRecording,
    saveQuickClipName,
    handlePauseRecording,
    handleResumeRecording,
    handleStartRecording,
    livePins,
    sheetPins,
    addLivePin,
    setLivePinLabel,
  };
}
