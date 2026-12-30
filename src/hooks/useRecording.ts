import { softenStartLevels } from "../domain/liveWaveform";
import { StepTimeoutError, timedStep } from "../services/stepTiming";
import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  useSharedAudioRecorder,
  ExpoAudioStreamModule,
  audioDeviceManager,
  type RecordingConfig,
  type SampleRate,
} from "@siteed/audio-studio";
import * as FileSystem from "expo-file-system/legacy";
import { waitForFinalWavHeader } from "../services/wavHeaderReady";
import { Linking, Platform } from "react-native";
import { AppAlert } from "../components/common/AppAlert";
import { haptic } from "../design/haptics";
import { metersToWaveformPeaks } from "../utils";
import {
  activateRecordingAudioSession,
  createAudioSessionOwner,
  releaseAudioSessionOwner,
  setRecordingInputPending,
} from "../services/audioSession";
import { importRecordedAudioAsset, MANAGED_WAVEFORM_PEAK_COUNT } from "../services/audioStorage";
import { writeWaveformSidecar, WAVEFORM_DETAIL_BINS } from "../services/waveformSidecar";
import {
  clearPendingRecordingSession,
  importTakeIntoLibrary,
  persistAttachedRecordingJournal,
  persistPendingRecordingSession,
  recoverPendingRecordingSession,
} from "../services/recordingRecovery";
import { trimAudioRanges } from "../services/audioTrim";
import { beginRecordTrace, endRecordTrace } from "../services/recordTrace";
import { colors } from "../design/tokens";
import { useRecordingDisplayElapsed } from "./useRecordingDisplayElapsed";
import {
  getActiveRecordingTakeSession,
  getRecordingTakeSession,
  RECORDING_FILE_FORMAT,
  RECORDING_TAKE_SHAPE,
  takeHoldsRecorder,
  useTakeHeadTrim,
  useTakeInterruption,
  type RecordingDestination,
} from "../services/recordingTakeSession";
import { finishOnsetEnvelope, type OnsetEnvelope } from "../domain/onsetEnvelope";
import { effectiveRecordingInputId } from "../domain/recordingInput";
import { createStereoMeter, downmixInterleaved, judgeStereo, meterStereo } from "../domain/stereoDownmix";
import { toast } from "../components/common/toastStore";
import { hasProAccess } from "../domain/entitlements";
import { getStereoSupport, noteStereoTake, refreshStereoSupport } from "../services/stereoSupport";
import { flushPersistedSnapshot, useStore } from "../state/useStore";
import { recordingBlockedBy, tellRecordingWaits } from "../services/libraryOperationGate";
import { getRestoreRestartState } from "../state/restoreRuntime";
import { deleteManagedAudioUris } from "../services/managedMedia";
import { describeError, persistLog } from "../services/persistLog";
import { useTranslation } from "react-i18next";
import { i18n } from "../i18n/instance";
import {
  createStorageFullAnnouncer,
  createTakeStorageWatch,
  STORAGE_FULL_REASON,
} from "../services/takeStorageWatch";

type OnRecorded = (
  payload: {
    audioUri: string;
    durationMs?: number;
    waveformPeaks?: number[];
    /** ms cut from the front of the take at save (count-in/pre-roll head). 0 = untrimmed. */
    headTrimmedMs?: number;
    /** The cut that was asked for (0 = the musical start was never measured). Differs from
     *  headTrimmedMs when the trim was skipped or failed: the file then still holds the
     *  pre-roll, and a layer must be placed knowing it. */
    headTrimRequestedMs?: number;
    /**
     * 1ms high-passed onset envelope of the take, already shifted into FILE ms (the trimmed
     * head is dropped). This is the signal the beat grid is verified against — see
     * `domain/onsetEnvelope.ts` for why the waveform sidecar cannot serve.
     */
    onsetEnvelope?: OnsetEnvelope | null;
    /** Where beat 1 sits in the saved file, in ms, when the cut was placed on the downbeat
     *  the mic recorded (`planHeadTrim`). 0 up to rounding; absent when nothing measured. */
    downbeatInFileMs?: number;
  }
) => void | boolean | Promise<void | boolean>;

/**
 * Re-place the head cut on what the take actually recorded. Given the committed cut and
 * the raw capture (count-in still attached), return the measured downbeat in capture ms,
 * or null to keep the committed cut. The caller knows the take's grid; this hook doesn't.
 */
export type PlanHeadTrim = (take: {
  committedTrimMs: number;
  /** The onset envelope on the capture clock: nothing trimmed. */
  captureEnvelope: OnsetEnvelope | null;
  rawDurationMs: number;
}) => { downbeatCaptureMs: number } | null;

// Dev used to throttle the stream to 120ms because each delivery cost a React re-render
// plus an UNBOUNDED Skia path rebuild, and dev-mode JS couldn't keep up. Both costs are
// gone (the rebuild is bounded to the visible tape; the scroll is UI-thread) — and the
// throttle itself had become the visible problem: at 8 deliveries/second the live tape's
// wave trails the playhead by a whole chunk, which reads as "built left of the playhead".
// Dev now streams at the production cadence, so what the founder tests is what ships.
/** Capture format. The onset envelope's bin duration is derived from this, so a mismatch
 *  between what the recorder is configured with and what the envelope assumes would put a
 *  proportional error into every beat grid — named once, used everywhere. */
const CAPTURE_SAMPLE_RATE = RECORDING_TAKE_SHAPE.sampleRate;
const CAPTURE_CHANNELS = RECORDING_TAKE_SHAPE.channels;
const LIVE_WAVEFORM_SEGMENT_MS = RECORDING_TAKE_SHAPE.segmentDurationMs;
const LIVE_STREAM_INTERVAL_MS = 40;
const ANALYSIS_SEGMENT_MS = 75;
/** Below this the head trim is noise, not a count-in — skip the re-render. */
const MIN_HEAD_TRIM_MS = 24;

/** Ask the recorder for stereo: the take's own choice (the recorder screen's Stereo key,
 *  else the Settings default), with Pro access, on a phone that can. The native recorder
 *  still decides per take (built-in mic only) and says so in the stream (`songNookChannels`). */
function wantsStereoTake(forTake: boolean | null): boolean {
  return (
    (forTake ?? useStore.getState().recordInStereo) &&
    hasProAccess("stereo-recording") &&
    getStereoSupport() !== "no"
  );
}
/** Ignore absurd trim values (a count-in head is at most a few bars). */
const MAX_HEAD_TRIM_MS = 30_000;

/** Locate the clip the attach step just created, by the managed file it references. */
function findClipByAudioUri(audioUri: string) {
  for (const workspace of useStore.getState().workspaces) {
    for (const idea of workspace.ideas) {
      const clip = idea.clips.find((candidate) => candidate.audioUri === audioUri);
      if (clip) {
        return {
          ideaId: idea.id,
          ideaTitle: idea.title,
          ideaTitleAutoGenerated: idea.isTitleAutoGenerated !== false,
          clip,
        };
      }
    }
  }
  return null;
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function isNotificationPermissionError(error: unknown) {
  const message = getErrorMessage(error).toLowerCase();
  return message.includes("notification permission") || message.includes("post_notifications");
}

// After a save that ended in "kept for recovery" the take lives only as the recorder's
// temp file plus its marker. Each take keeps its own marker (services/recordingRecovery),
// so a new take can never orphan it; landing it in the library before the next take is
// a courtesy, and a failed attempt leaves it for the next try or the next launch.
let unrecoveredTakeThisSession = false;

async function recoverKeptTakeBeforeNewOne() {
  if (!unrecoveredTakeThisSession) return;
  // A take thrown away a moment ago must be gone before recovery looks: its file and its
  // marker are dropped in the background.
  await discardCleanup;
  unrecoveredTakeThisSession = false;
  try {
    const result = await recoverPendingRecordingSession({ lightweight: true });
    if (result.status === "failed") {
      unrecoveredTakeThisSession = true;
      persistLog("recording.flushFailed", `in-session recovery: ${result.message}`);
    }
  } catch (error) {
    unrecoveredTakeThisSession = true;
    persistLog("recording.flushFailed", `in-session recovery: ${describeError(error)}`);
  }
}

// ── A full disk mid-take (audit 2026-11-02, 09-H2 / 10-M1) ─────────────────────────
// The take stops where it is (paused: nothing captured is lost, Save is right there),
// the person hears `error` and reads why. Module-level: the take outlives the recorder
// screen, and on Android outlives the React tree itself.
/** The shared recorder as the last recorder screen saw it: how the watch pauses a take. */
let latestRecorderPause: (() => Promise<unknown>) | null = null;
let latestRecorderState = { isRecording: false, isPaused: false };

function nativeTakeIsRolling(): boolean {
  try {
    const status = ExpoAudioStreamModule.status?.() as { isRecording?: boolean; isPaused?: boolean } | undefined;
    if (status && typeof status.isRecording === "boolean") return status.isRecording && !status.isPaused;
  } catch {
    // Fall back to what the screen last saw.
  }
  return latestRecorderState.isRecording && !latestRecorderState.isPaused;
}

const storageFullAnnouncer = createStorageFullAnnouncer(() => {
  // haptics.ts vocabulary: `error` — a failure the person has to deal with (AppAlert.error).
  AppAlert.error(i18n.t("recording.storageFullTitle"), i18n.t("recording.storageFullBody"));
});

async function stopTakeForFullStorage(source: "poll" | "native") {
  if (!takeHoldsRecorder()) return;
  persistLog("recording.storageFull", source);
  // The native recorder pauses itself on a failed write; the poll pauses it here.
  if (nativeTakeIsRolling()) await latestRecorderPause?.().catch(() => {});
  if (storageFullAnnouncer.announce()) {
    // The recorder screen stops its click and guide on an interruption.
    getActiveRecordingTakeSession().noteInterruption(STORAGE_FULL_REASON);
  }
}

const takeStorageWatch = createTakeStorageWatch({
  readFreeBytes: () => FileSystem.getFreeDiskStorageAsync(),
  isCapturing: nativeTakeIsRolling,
  isHeld: takeHoldsRecorder,
  onLow: () => void stopTakeForFullStorage("poll"),
});

let storageFullListenerInstalled = false;
/** Hears the patched recorders' "storageFull" even after the recorder's provider was
 *  rebuilt (its per-take callback is gone then). Older binaries never send it. */
function listenForStorageFullOnce() {
  if (storageFullListenerInstalled) return;
  storageFullListenerInstalled = true;
  try {
    const nativeModule = ExpoAudioStreamModule as unknown as {
      addListener?: (event: string, listener: (payload: { reason?: string }) => void) => unknown;
    };
    if (typeof nativeModule.addListener !== "function") return;
    nativeModule.addListener("onRecordingInterrupted", (event) => {
      if (event?.reason === STORAGE_FULL_REASON) void stopTakeForFullStorage("native");
    });
  } catch {
    storageFullListenerInstalled = false;
  }
}

/** The recording context the store holds right now: where a take started now lands. */
function readRecordingDestination(): RecordingDestination {
  const state = useStore.getState();
  return {
    ideaId: state.recordingIdeaId ?? null,
    parentClipId: state.recordingParentClipId ?? null,
    overdubClipId: state.recordingOverdubClipId ?? null,
    guideMixUri: state.recordingGuideMixUri ?? null,
    punchInMs: state.recordingPunchInMs ?? null,
  };
}

// One owner for the recording role app-wide: the take outlives the screen that
// started it, and the instance that saves it must release the SAME claim.
const RECORDING_AUDIO_SESSION_OWNER = createAudioSessionOwner("recording");

// The input last applied to the session ("default" or a device id). Re-selecting
// the same input cost 110–240 ms on every take (2026-10-17 latency pass), so it is
// skipped while the recording session stays claimed and nothing changed. Any
// device event or session release forgets it, and the next take re-applies.
let appliedInputKey: string | null = null;
// The selection in flight, so an early warm-up and a record tap never both pay for it.
let inputApplying: { key: string; promise: Promise<string> } | null = null;
let deviceWatchInstalled = false;
function watchDevicesOnce() {
  if (deviceWatchInstalled) return;
  deviceWatchInstalled = true;
  try {
    audioDeviceManager.addDeviceChangeListener(() => {
      appliedInputKey = null;
    });
  } catch {
    // No device events: always re-apply (the old behaviour).
    deviceWatchInstalled = false;
  }
}

// Discard's housekeeping (delete the file, clear the recovery marker, release the
// session) runs after the screen has already moved on. The next take waits for it
// before writing its own recovery marker, so a late clear can never wipe it.
// A preparation waits only for the housekeeping queued BEFORE it began (captured
// synchronously): a prewarm release queued later waits on that preparation, and
// waiting on it back would deadlock the recorder.
let discardCleanup: Promise<void> = Promise.resolve();

export function useRecording(
  onRecorded: OnRecorded,
  preferredInputId: string | null,
  options?: { planHeadTrim?: PlanHeadTrim }
) {
  const { t } = useTranslation();
  const planHeadTrimRef = useRef(options?.planHeadTrim);
  planHeadTrimRef.current = options?.planHeadTrim;
  const recorder = useSharedAudioRecorder();
  latestRecorderPause = recorder.pauseRecording;
  latestRecorderState = { isRecording: recorder.isRecording, isPaused: recorder.isPaused };
  listenForStorageFullOnce();
  // Every per-take fact (live tape, onset envelope, head trim, capture start, flags)
  // lives in the app-wide take session, not in this instance: the recorder screen can
  // be minimized and reopened mid-take, and the dock reads the same take.
  const take = getRecordingTakeSession(RECORDING_TAKE_SHAPE);
  const headTrim = useTakeHeadTrim(take);
  // The live tape is NOT subscribed here: it re-renders ~25×/s during a take, and
  // subscribing the whole recorder to it re-rendered the entire screen at that rate.
  // The tape leaf subscribes to the session itself (LiveTakeTape).
  const { token: interruptionToken, reason: lastInterruptionReason } = useTakeInterruption(take);
  const permissionRequestRef = useRef<Promise<boolean> | null>(null);
  const prepareInFlightRef = useRef<Promise<boolean> | null>(null);
  // The prepared recorder came from a prewarm, not this tap: if it went stale
  // while waiting (a route or media-services change), the tap retries from scratch.
  const prewarmedRef = useRef(false);
  // A save still reads the take (file, trims, envelope) after the recorder stops;
  // a prewarm must not begin the next take under it.
  const saveInFlightRef = useRef(false);
  const startInFlightRef = useRef(false);
  const recordingIdeaId = useStore((s) => s.recordingIdeaId);
  const setPreferredRecordingInputId = useStore((s) => s.setPreferredRecordingInputId);
  const elapsedLiveRef = useRef(0);
  const displayElapsedMs = useRecordingDisplayElapsed(
    {
      durationMs: recorder.durationMs,
      isRecording: recorder.isRecording,
      isPaused: recorder.isPaused,
    },
    { liveRef: elapsedLiveRef }
  );
  const headTrimRef = useRef(headTrim);
  headTrimRef.current = headTrim;
  /** The exact elapsed time right now (no render), with the head trim applied
   *  like `elapsedMs`. For the moments that need precision between the
   *  once-a-second readout commits. */
  const readElapsedMs = useCallback(() => {
    const trim = headTrimRef.current;
    return trim.pending ? 0 : Math.max(0, elapsedLiveRef.current - trim.ms);
  }, []);

  useEffect(() => {
    if (!recorder.isRecording || recorder.isPaused) {
      return;
    }
    take.observeDuration(recorder.durationMs);
  }, [recorder.durationMs, recorder.isPaused, recorder.isRecording, take]);

  const resetOnsetEnvelope = take.resetOnsetEnvelope;
  const resetLiveWaveform = take.resetLiveWaveform;
  const resetCaptureStartEstimate = take.resetCaptureStart;

  /** When capture began (epoch ms): the native recorder's measured sample-0 time when
   *  the patched binary reports one, else the duration-based estimate, else the JS-side
   *  stamp taken just before the native start call. Null when nothing is recording. */
  const getCaptureStartEpochMs = take.getCaptureStartEpochMs;

  /** Mark the in-flight take as record-through: elapsed reads 0 until the head is known. */
  function armHeadTrim() {
    take.headTrim.set({ pending: true, ms: 0 });
  }

  /** Fix the head length (ms of pre-roll to cut at save). Ends the pending state, so the
   *  live tape starts drawing at the musical start.
   *
   *  It deliberately does NOT reset the live waveform. The tape's time axis is capture ms
   *  (ms since sample 0) and the beat grid is stamped in the same axis; re-zeroing the
   *  clock here put the two on different origins, which is why the live ruler bore no
   *  relation to the beats. The count-in audio is hidden by not retaining its points, not
   *  by rewinding the clock. */
  function commitHeadTrim(ms: number) {
    const safeMs = Number.isFinite(ms) && ms > 0 && ms <= MAX_HEAD_TRIM_MS ? Math.round(ms) : 0;
    take.headTrim.set({ pending: false, ms: safeMs });
  }

  /** Drop any head-trim bookkeeping (interruption/cancel paths). */
  function abortHeadTrim() {
    take.headTrim.set({ pending: false, ms: 0 });
  }
  // Single-line card by design: "● Recording… • 0:42". One fixed title.
  const recordingNotificationTitle = t("recordingErrors.notificationLiveTitle");
  async function claimRecordingAudioSession() {
    await activateRecordingAudioSession({ ownerId: RECORDING_AUDIO_SESSION_OWNER });
    // The session is the recorder's now; its owner keeps the input's link.
    setRecordingInputPending(false);
    // iOS can see the mic's stereo patterns only now the session allows input.
    refreshStereoSupport();
  }

  async function releaseRecordingAudioSession() {
    // iOS: a released session can lose its preferred input, so the next take
    // re-applies. Android's input rides the recorder config, not the session, and
    // re-selecting the default mic cost ~500 ms per take on the founder's phone
    // (diagnostic trace 2026-10-17); only a device event re-applies there.
    if (Platform.OS !== "android") appliedInputKey = null;
    setRecordingInputPending(false);
    await releaseAudioSessionOwner(RECORDING_AUDIO_SESSION_OWNER);
  }

  /** The writer's input, or the phone's mic under a wired headset (domain/recordingInput). */
  function inputIdToRecordFrom(): string | null {
    return effectiveRecordingInputId(preferredInputId, audioDeviceManager.getRawDevices(), Platform.OS, {
      stereo: wantsStereoTake(take.facts.stereoForTake),
    });
  }

  async function applyPreferredInput() {
    watchDevicesOnce();
    // Until the session is claimed (or the attempt is dropped), the input's
    // link is the recorder's: see audioSession.setRecordingInputPending.
    setRecordingInputPending(true);
    if (Platform.OS === "android" && audioDeviceManager.getRawDevices().length === 0) {
      await audioDeviceManager.getAvailableDevices().catch(() => []);
    }
    const key = inputIdToRecordFrom() ?? "default";
    // A Bluetooth mic is selected afresh for every take: its call route is given
    // back whenever no take is running (audioSession), so a remembered selection
    // would record from a link that is no longer there.
    const isBluetoothInput = audioDeviceManager
      .getRawDevices()
      .some((device) => device.id === key && device.type === "bluetooth");
    if (appliedInputKey === key && !isBluetoothInput) return;
    let applying = inputApplying?.key === key ? inputApplying : null;
    if (!applying) {
      const started = { key, promise: applyPreferredInputNow() };
      inputApplying = applying = started;
      void started.promise
        .finally(() => {
          if (inputApplying === started) inputApplying = null;
        })
        .catch(() => {});
    }
    appliedInputKey = await applying.promise;
  }

  /** Whether a Bluetooth device is listed (a record-ready route would move it
   *  to its call profile before the writer chose to record). */
  async function bluetoothInReach() {
    const known = audioDeviceManager.getRawDevices();
    const devices = known.length > 0 ? known : await audioDeviceManager.getAvailableDevices();
    return devices.some((device) => device.type === "bluetooth");
  }

  /**
   * Android's half of the warm-up (2026-10-17): select the input while the
   * recorder opens instead of inside the first record tap (~500 ms on the
   * founder's phone). Only the input: the audio mode is left alone, so music
   * from other apps is untouched. Not with Bluetooth in reach (selecting there
   * can start the headset's call profile), and never under a take. The native
   * recorder is not prepared ahead here; Android's cannot be un-prepared.
   */
  async function warmInput() {
    if (recorder.isRecording || recorder.isPaused || take.facts.recordingStartedAt !== null) return;
    if ((inputIdToRecordFrom() ?? "default") === appliedInputKey) return;
    beginRecordTrace("warm");
    try {
      if (await bluetoothInReach()) {
        endRecordTrace("warm", "skip:bt");
        return;
      }
      await timedStep("record.prewarm.input", applyPreferredInput());
      // Input only, no session claim follows here.
      setRecordingInputPending(false);
      endRecordTrace("warm", "input");
    } catch {
      endRecordTrace("warm", "skip:fail");
    }
  }

  /** Applies the writer's input; returns the key it actually landed on. */
  async function applyPreferredInputNow(): Promise<string> {
    const inputId = inputIdToRecordFrom();
    if (inputId) {
      try {
        const selectionResult = await audioDeviceManager.selectDevice(inputId);
        if (selectionResult !== false) {
          return inputId;
        }
      } catch (selectionError) {
        console.warn("Preferred input selection failed", selectionError);
      }

      try {
        await audioDeviceManager.resetToDefaultDevice();
      } catch (resetError) {
        console.warn("Recording input reset after stale preference failed", resetError);
      }
      // Only the writer's own choice is forgotten; the headset rule re-checks every take.
      if (inputId === preferredInputId) setPreferredRecordingInputId(null);
      return "default";
    }

    try {
      await audioDeviceManager.resetToDefaultDevice();
    } catch (resetError) {
      console.warn("Recording input reset failed", resetError);
    }
    return "default";
  }

  async function requestMicrophonePermission() {
    const permission = await ExpoAudioStreamModule.requestPermissionsAsync();
    const granted = permission?.granted ?? permission?.status === "granted";

    if (granted) {
      return true;
    }

    // haptics.ts vocabulary: `error` — a failure the person has to deal with.
    haptic.error();
    if (permission?.canAskAgain === false) {
      AppAlert.custom(
        t("recordingErrors.micTitle"),
        t("recordingErrors.micBlocked"),
        [
          { label: t("recordingErrors.cancel"), style: "cancel" },
          {
            label: t("recordingErrors.openSettings"),
            style: "default",
            icon: "settings-outline",
            onPress: () => {
              void Linking.openSettings();
            },
          },
        ]
      );
    } else {
      AppAlert.info(t("recordingErrors.micTitle"), t("recordingErrors.micNeeded"));
    }

    return false;
  }

  function showNotificationPermissionAlert(blocked: boolean) {
    const message = blocked
      ? t("recordingErrors.notificationBlocked")
      : t("recordingErrors.notificationNeeded");

    if (!blocked) {
      AppAlert.info(t("recordingErrors.notificationTitle"), message);
      return;
    }

    AppAlert.custom(t("recordingErrors.notificationTitle"), message, [
      { label: t("recordingErrors.cancel"), style: "cancel" },
      {
        label: t("recordingErrors.openSettings"),
        style: "default",
        icon: "settings-outline",
        onPress: () => {
          void Linking.openSettings();
        },
      },
    ]);
  }

  async function requestRecordingNotificationPermission() {
    if (Platform.OS !== "android") {
      return true;
    }

    const currentPermission = await ExpoAudioStreamModule.getNotificationPermissionsAsync();
    const alreadyGranted =
      currentPermission?.granted ?? currentPermission?.status === "granted";
    if (alreadyGranted) {
      return true;
    }

    const permission = await ExpoAudioStreamModule.requestNotificationPermissionsAsync();
    const granted = permission?.granted ?? permission?.status === "granted";
    if (granted) {
      return true;
    }

    showNotificationPermissionAlert(permission?.canAskAgain === false);
    return false;
  }

  async function requestRecordingPermissions() {
    if (permissionRequestRef.current) {
      return permissionRequestRef.current;
    }

    const request = (async () => {
      if (!(await requestMicrophonePermission())) {
        return false;
      }
      return requestRecordingNotificationPermission();
    })();
    permissionRequestRef.current = request;

    try {
      return await request;
    } finally {
      if (permissionRequestRef.current === request) {
        permissionRequestRef.current = null;
      }
    }
  }

  function showRecordingFailure(error: unknown, fallback: string) {
    // haptics.ts vocabulary: `error` — a failure the person has to deal with.
    haptic.error();
    if (isNotificationPermissionError(error)) {
      showNotificationPermissionAlert(true);
      return;
    }
    AppAlert.error(t("recordingErrors.failed"), fallback);
  }

  /** The recorder named this take's file: hold it, and write its recovery marker. */
  async function holdTakeFile(fileUri: string, recordingStartedAt: number) {
    take.facts.sessionPersisted = true;
    take.facts.fileUri = fileUri;
    storageFullAnnouncer.reset();
    takeStorageWatch.start();
    await persistPendingRecordingSession(fileUri, recordingStartedAt, take.facts.destination?.ideaId ?? null);
  }

  async function rollbackFailedRecordingStart(
    nativeStartAttempted: boolean,
    audioSessionClaimed: boolean
  ) {
    // Only the marker THIS take wrote may go: another take's marker may still be the
    // only way back to a take kept for recovery (audit 2026-11-02, 03-2c).
    const heldFileUri = take.facts.fileUri;
    take.facts.prepared = false;
    take.facts.recordingStartedAt = null;
    take.facts.sessionPersisted = false;
    take.releaseTake();

    if (nativeStartAttempted || recorder.isRecording || recorder.isPaused) {
      try {
        take.facts.expectedStop = true;
        await recorder.stopRecording();
      } catch (stopError) {
        take.facts.expectedStop = false;
        console.warn("Recording rollback stop failed", stopError);
      }
    }

    if (nativeStartAttempted && heldFileUri) {
      await clearPendingRecordingSession(heldFileUri).catch((error) => {
        console.warn("Recording rollback recovery cleanup failed", error);
      });
    }
    if (audioSessionClaimed) {
      await releaseRecordingAudioSession().catch((error) => {
        console.warn("Recording audio session release after start failure failed", error);
      });
    }
  }

  function buildRecordingConfig(): RecordingConfig {
    take.facts.stereoAsked = wantsStereoTake(take.facts.stereoForTake);
    return {
      // Session-level selection (applyPreferredInput) covers iOS; Android's recorder only
      // honors the choice when the id rides the config into the native AudioRecord
      // (patched: AudioRecord.setPreferredDevice).
      deviceId: inputIdToRecordFrom() ?? undefined,
      sampleRate: CAPTURE_SAMPLE_RATE as SampleRate,
      // The live stream's shape stays mono (the take session's clock); a stereo file is
      // asked for separately and folded to mono on the stream (onAudioStream below).
      channels: CAPTURE_CHANNELS as 1,
      stereo: take.facts.stereoAsked,
      // 16-bit PCM WAV, named (decision F): see RECORDING_FILE_FORMAT.
      ...RECORDING_FILE_FORMAT,
      interval: LIVE_STREAM_INTERVAL_MS,
      intervalAnalysis: 75,
      segmentDurationMs: 75,
      streamFormat: "float32" as const,
      enableProcessing: true,
      features: { energy: true, rms: true },
      autoResumeAfterInterruption: true,
      bufferDurationSeconds: 0.15,
      // Must stay true. In this recorder it is what keeps capture running in the
      // background (iOS: false pauses the engine when the app leaves the foreground, the
      // screen locking included; Android: the wake lock). Decision E (the iPhone screen may
      // lock mid-take, like Voice Memos) is done natively: the patched iOS recorder no
      // longer holds the idle timer.
      keepAwake: true,
      showNotification: true,
      // Deliberately no waveform: the recording card stays a quiet two-line
      // notification (context title + destination) with the record-red accent.
      showWaveformInNotification: false,
      notification: {
        title: recordingNotificationTitle,
        android: {
          // v2: channel importance changed LOW -> DEFAULT for Android 16 Live
          // Updates eligibility; channels are immutable once created, so the id
          // must change for existing installs to pick it up.
          channelId: "songnook-recording-v2",
          channelName: t("recordingErrors.notificationChannel"),
          channelDescription: t("recordingErrors.notificationChannelHint"),
          notificationId: 4101,
          priority: "high" as const,
          accentColor: colors.record,
          showPauseResumeActions: true,
        },
        ios: {
          categoryIdentifier: "songnook-recording",
        },
      },
      android: {
        audioFocusStrategy: "background" as const,
      },
      ios: {
        audioSession: {
          category: "PlayAndRecord" as const,
          mode: "Measurement" as const,
          categoryOptions: ["MixWithOthers", "AllowBluetooth", "AllowBluetoothA2DP", "DefaultToSpeaker"] as const,
        },
      },
      onAudioStream: async (rawEvent: any) => {
        // A stereo take streams L R L R; the tape and the onset envelope count one
        // channel's samples, so fold it here (domain/stereoDownmix.ts).
        const streamChannels = (rawEvent as { songNookChannels?: unknown }).songNookChannels;
        const stereoStream = streamChannels === 2 && rawEvent?.data instanceof Float32Array;
        // Asked for stereo, and the recorder says this take is one channel (a headset is
        // the input, or the route would not open in stereo): say so once, quietly.
        if (take.facts.stereoAsked && streamChannels === 1 && !take.facts.monoFallbackTold) {
          take.facts.monoFallbackTold = true;
          toast(t("recording.monoThisTake"), "information-circle-outline");
        }
        if (stereoStream) {
          // Does this phone really give two different sides? (judged when the take ends)
          take.facts.stereoMeter ??= createStereoMeter();
          meterStereo(take.facts.stereoMeter, rawEvent.data);
        }
        const event = stereoStream ? { ...rawEvent, data: downmixInterleaved(rawEvent.data, 2) } : rawEvent;
        // Record-through: while the head is still pending (count-in / pre-roll), capture is
        // rolling but this audio will be trimmed off at save. Don't DRAW it on the live
        // tape — otherwise the tape shows a silent count-in lead that the saved (trimmed)
        // file doesn't have. The clock keeps running through it, so the tape and the beat
        // grid stay in one axis (capture ms); dropping these deliveries entirely is what
        // used to break that.
        // Once the head is known, audio before it stays hidden too: a punched layer's
        // run-up (the bar of song before the start point) is trimmed off just the same,
        // and drawing it read as "recording from the beginning" (founder, 2026-10-22).
        const trim = take.headTrim.get();
        take.appendAudioStream(event, { retainPoints: !trim.pending, hideBeforeMs: trim.pending ? 0 : trim.ms });
        // The click bleed's onset envelope, accumulated from the same buffers. This is the
        // signal the beat grid is verified against at save; measured against the waveform
        // sidecar the app used to comb, a click under real playing does not exist at all
        // (docs/qa/grid-truth.md). Built here because it costs one subtract per sample and
        // the samples are already in hand — nothing to decode, nothing to be preempted.
        if (event.streamFormat === "float32" && event.data instanceof Float32Array) {
          take.appendOnset(event.data);
        }
        const nativeCaptureStart = (event as { captureStartTimeEpochMs?: unknown })
          .captureStartTimeEpochMs;
        if (
          take.facts.captureStartNative === null &&
          typeof nativeCaptureStart === "number" &&
          Number.isFinite(nativeCaptureStart) &&
          nativeCaptureStart > 0
        ) {
          const source =
            typeof (event as { captureStartSource?: unknown }).captureStartSource === "string"
              ? ((event as { captureStartSource?: string }).captureStartSource as string)
              : "native";
          take.facts.captureStartNative = { epochMs: nativeCaptureStart, source };
          const estimated = take.facts.captureStartEstimate.epochMs;
          persistLog(
            "record.timing",
            `capture start: ${source}, estimate ${estimated !== null ? Math.round(estimated - nativeCaptureStart) : "?"}ms later`
          );
          console.log(
            `[timing] captureStart native=${Math.round(nativeCaptureStart)} (${source})` +
              (estimated !== null
                ? ` estimatorDelta=${Math.round(estimated - nativeCaptureStart)}ms`
                : "")
          );
        }
        if (!event.fileUri || take.facts.sessionPersisted) return;
        const recordingStartedAt = take.facts.recordingStartedAt ?? Date.now();
        void holdTakeFile(event.fileUri, recordingStartedAt);
      },
      onRecordingInterrupted: (event) => {
        const isExpectedStoppedEvent =
          event.reason === "recordingStopped" && take.facts.expectedStop;
        take.facts.expectedStop = false;
        if (isExpectedStoppedEvent) {
          return;
        }
        take.facts.prepared = false;
        // A committed head stays valid (the front of the file is unchanged); only a
        // mid-count-in interruption leaves an unmeasurable pending head to drop.
        if (take.headTrim.get().pending) take.headTrim.set({ pending: false, ms: 0 });
        take.noteInterruption(event.reason);
        appliedInputKey = null;
        void releaseAudioSessionOwner(RECORDING_AUDIO_SESSION_OWNER).catch((error) => {
          console.warn("Recording audio session release after interruption failed", error);
        });
      },
      onAudioAnalysis: async () => {},
    };
  }

  /** Get the recorder ready to start (input, session, native prepare). Callers
   *  share one in-flight preparation: a record tap that lands while the screen's
   *  prewarm is still preparing waits for it instead of failing. */
  function prepareRecording(): Promise<boolean> {
    if (recorder.isRecording || recorder.isPaused) return Promise.resolve(false);
    if (take.facts.prepared) return Promise.resolve(true);
    if (prepareInFlightRef.current) return prepareInFlightRef.current;
    const run = prepareRecordingNow(discardCleanup).finally(() => {
      prepareInFlightRef.current = null;
    });
    prepareInFlightRef.current = run;
    return run;
  }

  async function prepareRecordingNow(housekeeping: Promise<void>) {
    try {
      await housekeeping;
      const hasPermission = await requestRecordingPermissions();
      if (!hasPermission) {
        return false;
      }

      await timedStep("record.input", applyPreferredInput());

      await timedStep("record.session", claimRecordingAudioSession());
      take.beginTake();
      const config = buildRecordingConfig();
      await timedStep("record.prepare", recorder.prepareRecording(config));
      take.facts.preparedStereo = config.stereo === true;
      take.facts.prepared = true;
      return true;
    } catch (err) {
      await releaseRecordingAudioSession().catch((error) => {
        console.warn("Recording audio session release after prepare failure failed", error);
      });
      console.warn("Recording prepare failed", err);
      showRecordingFailure(err, t("recordingErrors.prepareFailed"));
      return false;
    }
  }

  /**
   * Prepare ahead of the record tap (2026-10-17 latency pass). An unprepared
   * start makes the native recorder reset the audio session (deactivate, a fixed
   * 100 ms sleep, reactivate) and build its engine inside the tap: ~350 ms on the
   * simulator, more with Bluetooth. Preparing does not open the microphone (the
   * engine is not started), and runs only when permission was already granted,
   * so opening the recorder never prompts. Failures are silent: the tap falls
   * back to preparing itself, exactly as before.
   *
   * Not with Bluetooth in reach: a record-ready session moves a headset to its
   * call profile, and the writer's music would drop to call quality before they
   * have chosen to record. Those takes prepare on the tap, as before.
   */
  function prewarmRecording(): Promise<boolean> {
    // A take that exists (even paused, or mid-flicker of the recorder's state)
    // owns the recorder; React state alone can lag it.
    const takeLive = () =>
      recorder.isRecording ||
      recorder.isPaused ||
      startInFlightRef.current ||
      saveInFlightRef.current ||
      take.facts.recordingStartedAt !== null;
    if (takeLive()) return Promise.resolve(false);
    if (take.facts.prepared) return Promise.resolve(true);
    if (prepareInFlightRef.current) return prepareInFlightRef.current;
    // Claimed before the first await, so a tap that lands mid-check waits for this.
    const housekeeping = discardCleanup;
    beginRecordTrace("warm");
    const run = (async () => {
      try {
        const mic = await ExpoAudioStreamModule.getPermissionsAsync();
        if (!(mic?.granted ?? mic?.status === "granted")) return skipWarm("perm");
        if (Platform.OS === "android") {
          const notif = await ExpoAudioStreamModule.getNotificationPermissionsAsync();
          if (!(notif?.granted ?? notif?.status === "granted")) return skipWarm("perm");
        }
        if (await bluetoothInReach()) return skipWarm("bt");
      } catch {
        return skipWarm("check");
      }
      try {
        await housekeeping;
        if (take.facts.recordingStartedAt !== null || saveInFlightRef.current) return skipWarm("busy");
        await timedStep("record.prewarm.input", applyPreferredInput());
        await timedStep("record.prewarm.session", claimRecordingAudioSession());
        take.beginTake();
        const config = buildRecordingConfig();
        await timedStep("record.prewarm.native", recorder.prepareRecording(config));
        take.facts.preparedStereo = config.stereo === true;
        take.facts.prepared = true;
        prewarmedRef.current = true;
        endRecordTrace("warm", "ok");
        return true;
      } catch (error) {
        console.warn("Recording prewarm failed", error);
        await releaseRecordingAudioSession().catch(() => {});
        return skipWarm("fail");
      }
    })().finally(() => {
      prepareInFlightRef.current = null;
    });
    prepareInFlightRef.current = run;
    return run;
  }

  function skipWarm(reason: string) {
    endRecordTrace("warm", `skip:${reason}`);
    return false;
  }

  /** For the record trace: whether the tap finds a ready recorder. */
  function prewarmState(): "ready" | "warming" | "cold" {
    if (take.facts.prepared) return "ready";
    return prepareInFlightRef.current ? "warming" : "cold";
  }

  /** Undo a prewarm the writer never used (leaving the recorder). Nothing was
   *  captured, so the recovery marker is left alone: it may still hold a kept
   *  take from before. Queued with discard's housekeeping, so the next prepare
   *  waits for it. */
  function releasePrewarm() {
    const inFlight = prepareInFlightRef.current;
    discardCleanup = discardCleanup.then(async () => {
      if (inFlight) await inFlight.catch(() => false);
      if (!take.facts.prepared || startInFlightRef.current) return;
      take.facts.prepared = false;
      prewarmedRef.current = false;
      try {
        take.facts.expectedStop = true;
        await recorder.stopRecording();
      } catch {
        take.facts.expectedStop = false;
      }
      await releaseRecordingAudioSession().catch(() => {});
    });
    return discardCleanup;
  }


  async function startRecording() {
    if (recorder.isRecording || recorder.isPaused || startInFlightRef.current) return false;
    // A take still holds the recorder (minimised, or the screen was rebuilt under it and
    // this instance's recorder state reads idle). Starting here used to stop that take
    // and clear its marker on the native "already recording" refusal (audit 10-H1).
    if (takeHoldsRecorder()) return false;
    // A heavy library operation (import, restore, archive, unarchive, recover, backup)
    // owns the library until it lands: a take begun under it could be overwritten by
    // its result, or cut off by a restore's restart (audit 2026-11-02, root cause 3).
    // The automatic backup yields instead. Haptics vocabulary `error`: the take can't
    // start; the toast says what it waits for.
    const blockingOperation = recordingBlockedBy();
    if (blockingOperation || getRestoreRestartState()) {
      tellRecordingWaits(blockingOperation ?? "restore");
      return false;
    }
    // Prepared ahead (prewarm) or mid-prepare: start the ready recorder.
    if (take.facts.prepared || prepareInFlightRef.current) return startPreparedRecording();
    startInFlightRef.current = true;
    let nativeStartAttempted = false;
    let audioSessionClaimed = false;
    try {
      // The checks run side by side, not one after another. A discard's
      // housekeeping must land before this take writes its recovery marker.
      const [hasPermission, roomLeft] = await Promise.all([
        timedStep("perm", requestRecordingPermissions()),
        hasRoomForATake(),
        recoverKeptTakeBeforeNewOne(),
        discardCleanup,
      ]);
      if (!hasPermission) {
        return false;
      }
      if (!roomLeft) {
        // Haptics vocabulary `error`: "Something failed" — the take can't start.
        haptic.error();
        AppAlert.info(t("recording.noSpaceTitle"), t("recording.noSpaceBody"));
        return false;
      }

      try {
        if (recorder.isRecording || recorder.isPaused) {
          take.facts.expectedStop = true;
          await recorder.stopRecording();
          await new Promise(r => setTimeout(r, 150));
        }
      } catch {}

      await timedStep("record.input", applyPreferredInput());

      await timedStep("record.session", claimRecordingAudioSession());
      audioSessionClaimed = true;
      take.facts.prepared = false;
      take.beginTake();

      const recordingStartedAt = Date.now();
      take.facts.recordingStartedAt = recordingStartedAt;
      take.facts.destination = readRecordingDestination();
      nativeStartAttempted = true;
      const startResult = await timedStep("record.start", recorder.startRecording(buildRecordingConfig()));
      if (startResult?.fileUri) await holdTakeFile(startResult.fileUri, recordingStartedAt);
      return true;
    } catch (err) {
      await rollbackFailedRecordingStart(nativeStartAttempted, audioSessionClaimed);
      console.warn("Recording start failed", err);
      showRecordingFailure(err, t("recordingErrors.startFailed"));
      return false;
    } finally {
      startInFlightRef.current = false;
    }
  }

  /** A full disk mid-take is the worst place to find out (2026-08-26 audit F5).
   *  The probe fails OPEN: an error never blocks a take. */
  async function hasRoomForATake() {
    try {
      const MIN_RECORDING_FREE_BYTES = 64 * 1024 * 1024;
      const freeBytes = await timedStep("record.diskCheck", FileSystem.getFreeDiskStorageAsync());
      return !(Number.isFinite(freeBytes) && freeBytes >= 0 && freeBytes < MIN_RECORDING_FREE_BYTES);
    } catch {
      return true;
    }
  }

  async function startPreparedRecording(): Promise<boolean> {
    if (recorder.isRecording || recorder.isPaused || startInFlightRef.current) return false;
    if (takeHoldsRecorder()) return false;
    // The recorder screen starts here directly (prewarmed takes): the same question as
    // startRecording — a heavy library operation refuses the take (root cause 3).
    const blockingOperation = recordingBlockedBy();
    if (blockingOperation || getRestoreRestartState()) {
      tellRecordingWaits(blockingOperation ?? "restore");
      return false;
    }
    startInFlightRef.current = true;
    let fromPrewarm = false;
    let nativeStartAttempted = false;
    let audioSessionClaimed = take.facts.prepared;
    try {
      // The checks run side by side, not one after another.
      const [permitted, roomLeft] = await Promise.all([
        timedStep("perm", requestRecordingPermissions()),
        hasRoomForATake(),
        recoverKeptTakeBeforeNewOne(),
        discardCleanup,
        prepareInFlightRef.current ?? Promise.resolve(true),
      ]);
      // A prewarm that finished meanwhile claimed the session for this take.
      audioSessionClaimed = take.facts.prepared;
      if (!permitted) {
        return false;
      }
      if (!roomLeft) {
        // Haptics vocabulary `error`: "Something failed" — the take can't start.
        haptic.error();
        AppAlert.info(t("recording.noSpaceTitle"), t("recording.noSpaceBody"));
        return false;
      }
      // The Stereo key was flipped after this recorder was prepared. The flip prepares a
      // fresh one itself, but a record tap that lands with it wins the race and would
      // start the old one: a take in the other channel count than its key shows.
      if (
        Platform.OS === "ios" &&
        take.facts.prepared &&
        take.facts.preparedStereo !== wantsStereoTake(take.facts.stereoForTake)
      ) {
        take.facts.prepared = false;
        prewarmedRef.current = false;
        try {
          take.facts.expectedStop = true;
          await recorder.stopRecording();
        } catch {
          take.facts.expectedStop = false;
        }
      }
      if (!take.facts.prepared) {
        const prepared = await prepareRecording();
        if (!prepared) {
          return false;
        }
        audioSessionClaimed = true;
      }
      fromPrewarm = prewarmedRef.current;
      prewarmedRef.current = false;

      const recordingStartedAt = Date.now();
      take.facts.recordingStartedAt = recordingStartedAt;
      take.facts.destination = readRecordingDestination();
      resetCaptureStartEstimate();
      take.headTrim.set({ pending: false, ms: 0 });
      nativeStartAttempted = true;
      const startResult = await timedStep("record.start", recorder.startRecording(buildRecordingConfig()));
      take.facts.prepared = false;
      if (startResult?.fileUri) await holdTakeFile(startResult.fileUri, recordingStartedAt);
      return true;
    } catch (err) {
      await rollbackFailedRecordingStart(nativeStartAttempted, audioSessionClaimed);
      if (fromPrewarm) {
        // A recorder prepared ahead went stale; prepare afresh, as an unwarmed tap would.
        console.warn("Prewarmed recording start failed; retrying cold", err);
        startInFlightRef.current = false;
        return startRecording();
      }
      console.warn("Prepared recording start failed", err);
      showRecordingFailure(err, t("recordingErrors.startFailed"));
      return false;
    } finally {
      startInFlightRef.current = false;
    }
  }

  async function cancelPreparedRecording() {
    // Read before the reset below: only the marker THIS take wrote may be cleared. A
    // prepared-but-not-started take wrote none, and the marker that is there may belong
    // to a take kept for recovery after a failed save (recovery runs only once the next
    // take actually starts) — clearing it unconditionally orphaned that take.
    const wroteSessionMarker = take.facts.sessionPersisted;
    const heldFileUri = take.facts.fileUri;
    take.facts.prepared = false;
    prewarmedRef.current = false;
    take.facts.recordingStartedAt = null;
    take.facts.sessionPersisted = false;
    abortHeadTrim();
    resetLiveWaveform();
      resetOnsetEnvelope();
    let fileUri: string | undefined;
    try {
      take.facts.expectedStop = true;
      const recordingData = await recorder.stopRecording();
      fileUri = recordingData?.fileUri;
    } catch {
      take.facts.expectedStop = false;
      // Ignore cleanup failures when a prepared recorder is canceled before capture begins.
    }
    if (fileUri) {
      // Record-through: capture was already rolling during the count-in, so a cancelled
      // count-in has a file nobody will ever reach (Data law) — drop it like discard does.
      await FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => {});
    }
    const markerUri = heldFileUri ?? fileUri;
    if (wroteSessionMarker && markerUri) await clearPendingRecordingSession(markerUri).catch(() => {});
    take.releaseTake();
    await releaseRecordingAudioSession().catch((error) => {
      console.warn("Recording audio session release after prepare cancel failed", error);
    });
  }

  async function pauseRecording() {
    if (!recorder.isRecording || recorder.isPaused) return;
    try {
      await recorder.pauseRecording();
    } catch {
      AppAlert.error(t("recordingErrors.pauseFailed"), t("recordingErrors.pauseFailedBody"));
    }
  }

  async function resumeRecording() {
    if (!recorder.isPaused) return;
    try {
      // Apply any input change the user made while paused.
      await applyPreferredInput();
      await claimRecordingAudioSession();
      await recorder.resumeRecording();
    } catch {
      AppAlert.error(t("recordingErrors.resumeFailed"), t("recordingErrors.resumeFailedBody"));
    }
  }

  /** A stop that timed out may still be capturing (mic indicator, wake lock, foreground
   *  service); nothing else would stop it until the next take. One follow-up stop, not
   *  awaited, so capture cannot continue unattended. */
  function stopLateRecorder() {
    void recorder.stopRecording().catch(() => {});
  }

  async function saveRecording() {
    // A second Save landing in the same frame would stop an already-stopped recorder and
    // read as "kept for recovery"; the render-gated buttons can't catch that one.
    if (saveInFlightRef.current) return false;
    saveInFlightRef.current = true;
    try {
      return await saveRecordingNow();
    } finally {
      saveInFlightRef.current = false;
    }
  }

  /** A stereo take has ended (saved or thrown away): what it showed about this phone.
   *  The first take that finds the phone copies one mic into both sides (or leaves one
   *  silent) hides the stereo switches here for good, and says so once. */
  function settleStereoFinding() {
    const meter = take.facts.stereoMeter;
    take.facts.stereoMeter = null;
    if (!meter) return;
    if (noteStereoTake(judgeStereo(meter))) toast(t("recording.monoOnly"), "information-circle-outline");
  }

  async function saveRecordingNow() {
    let managedAudioUriToCleanup: string | null = null;
    // The take's own file became the library's (moved, audit 03-6): it is never deleted
    // as a "partial copy"; its marker names where it is.
    let takeMovedIntoLibrary = false;
    let trimTempUriToCleanup: string | null = null;
    try {
      take.facts.expectedStop = true;
      const recordingData = await timedStep("stopRecording", recorder.stopRecording(), { timeoutMs: 15_000 });
      settleStereoFinding();
      take.facts.prepared = false;
      take.facts.recordingStartedAt = null;
      // Take the onset envelope before anything resets it — the head trim it has to be
      // shifted by isn't known yet, so keep the raw capture-axis state for now.
      const capturedOnsetState = take.getOnsetEnvelope();
      resetLiveWaveform();
      resetOnsetEnvelope();
      if (!recordingData || !recordingData.fileUri) {
        AppAlert.error(t("recordingErrors.failed"), t("recordingErrors.noFile"));
        return false;
      }

      // Record-through-count-in: cut the measured pre-roll head so the file starts at the
      // musical start (downbeat / guide start). The untrimmed recorder temp file and the
      // pending-session marker stay in place until the trimmed attach succeeds, so a
      // failure at any point still recovers the full take.
      const rawDurationMs = recordingData.durationMs ?? 0;
      // Nothing may read the file until its header states its real length: on iOS the
      // recorder returns first and finishes the header after (services/wavHeaderReady.ts).
      const headerFinal = await waitForFinalWavHeader(recordingData.fileUri);
      if (!headerFinal) console.warn("[timing] the take's WAV header never settled; keeping it untrimmed");
      const currentHeadTrim = take.headTrim.get();
      const headTrimMs = currentHeadTrim.pending ? 0 : currentHeadTrim.ms;
      take.headTrim.set({ pending: false, ms: 0 });
      // The committed cut is a PREDICTION (scheduled click + reported latency). When the
      // click ran through the take, its recorded clicks say where beat 1 really is: cut
      // there, so the file's sample 0 is the downbeat for every player and every DAW.
      let downbeatCaptureMs: number | null = null;
      if (headTrimMs > 0 && planHeadTrimRef.current) {
        try {
          downbeatCaptureMs =
            planHeadTrimRef.current({
              committedTrimMs: headTrimMs,
              captureEnvelope: finishOnsetEnvelope(capturedOnsetState, 0),
              rawDurationMs,
            })?.downbeatCaptureMs ?? null;
        } catch (planError) {
          console.warn("[timing] downbeat measurement failed; keeping the predicted cut", planError);
        }
      }
      const cutMs = downbeatCaptureMs != null ? Math.round(downbeatCaptureMs) : headTrimMs;
      let sourceAudioUri = recordingData.fileUri;
      let headTrimmedMs = 0;
      if (headerFinal && cutMs >= MIN_HEAD_TRIM_MS && rawDurationMs > cutMs + 250) {
        try {
          const trimmed = await trimAudioRanges({
            fileUri: recordingData.fileUri,
            mode: "single",
            startTimeMs: cutMs,
            endTimeMs: Math.max(rawDurationMs, cutMs + 1),
          });
          sourceAudioUri = trimmed.uri;
          trimTempUriToCleanup = trimmed.uri;
          headTrimmedMs = cutMs;
          console.log(
            downbeatCaptureMs != null
              ? `[timing] trimmed ${cutMs}ms head off the saved take, at the recorded downbeat ` +
                  `(predicted ${headTrimMs}ms)`
              : `[timing] trimmed ${cutMs}ms head off the saved take`
          );
        } catch (trimError) {
          console.warn("Recording head trim failed; keeping the untrimmed take", trimError);
        }
      } else if (headTrimMs > 0) {
        console.log(
          `[timing] head trim of ${headTrimMs}ms skipped (take too short or below threshold)`
        );
      }

      // Prefer the capture-time analysis (real RMS/peak per ~75ms segment of the
      // actual take) over a post-hoc re-decode — the re-decode path can fall back
      // to the synthetic placeholder waveform, which is what made stored waveforms
      // look unrelated to the audio. Only use managedAudio's peaks if the recorder
      // produced no analysis. The analysis covers the UNTRIMMED capture, so drop the
      // segments that fell inside the trimmed head to keep the waveform aligned.
      // Drop the analysis segments that fell inside the trimmed head, using the analysis's
      // OWN segment duration (not the assumed constant) so the kept peaks line up exactly
      // with the trimmed audio the clip references.
      const analysisSegmentMs =
        recordingData.analysisData?.segmentDurationMs && recordingData.analysisData.segmentDurationMs > 0
          ? recordingData.analysisData.segmentDurationMs
          : ANALYSIS_SEGMENT_MS;
      const headDropCount = headTrimmedMs > 0 ? Math.round(headTrimmedMs / analysisSegmentMs) : 0;
      const dataPoints = (recordingData.analysisData?.dataPoints ?? []).slice(headDropCount);
      // Same start guard the live tape applies — the switch-on transient must not
      // survive into the card and reel waveforms either.
      const levelsAsDb = softenStartLevels(
        dataPoints.map((p) =>
          Number.isFinite(p.dB) ? p.dB : p.amplitude > 0 ? 20 * Math.log10(p.amplitude) : -60
        )
      );
      const capturePeaks = levelsAsDb.length
        ? metersToWaveformPeaks(levelsAsDb, MANAGED_WAVEFORM_PEAK_COUNT)
        : null;
      // The recorder already measured this take (levels + length), so the save only
      // copies the file. Re-decoding it here queued the save behind every background
      // waveform job and then threw the result away (2026-09-21). With no capture
      // analysis, decode now — the user is waiting, so it must not idle-gate.
      const clipId = `clip-${Date.now()}`;
      const importOptions = capturePeaks ? { lightweight: true } : { decodeMode: "interactive" as const };
      // MOVED into the library, never copied (audit 03-6 / E12): a copy needed the take's
      // size free twice. The trimmed render is our own scratch file; the untrimmed take
      // moves only once its marker names the destination (else it is copied).
      const managedAudio = await timedStep(
        "save.importAsset",
        sourceAudioUri !== recordingData.fileUri
          ? importRecordedAudioAsset(sourceAudioUri, clipId, importOptions, "scratch").then((managed) => ({
              ...managed,
              moved: false,
            }))
          : importTakeIntoLibrary(sourceAudioUri, clipId, importOptions),
        {
          timeoutMs: 30_000,
          // Nobody is waiting for this copy any more — the take recovers from the
          // recorder temp file, so a late managed copy would only be an orphan. A moved
          // take is the take itself: its marker leads recovery to it.
          onLateResult: (late) => {
            if (!late.moved) void deleteManagedAudioUris([late.audioUri]).catch(() => {});
          },
        }
      );
      takeMovedIntoLibrary = managedAudio.moved;
      managedAudioUriToCleanup = managedAudio.audioUri;

      const waveformPeaks = capturePeaks ?? managedAudio.waveformPeaks;

      // Persist the high-res detail sidecar from the SAME capture data, so the
      // editor/player reels read it directly instead of re-decoding the saved m4a
      // (which produced a squished/low-detail waveform). Keyed to the managed audio
      // path the clip will reference.
      if (levelsAsDb.length) {
        // Derived data: a slow disk must not hold the save. The reel rebuilds a missing sidecar.
        await timedStep(
          "save.sidecar",
          writeWaveformSidecar(managedAudio.audioUri, metersToWaveformPeaks(levelsAsDb, WAVEFORM_DETAIL_BINS)),
          { timeoutMs: 5_000 }
        ).catch(() => {});
      }

      const attached = await timedStep("save.attach", async () => onRecorded({
        audioUri: managedAudio.audioUri,
        durationMs:
          managedAudio.durationMs ??
          (recordingData.durationMs != null
            ? Math.max(0, recordingData.durationMs - headTrimmedMs)
            : undefined),
        waveformPeaks,
        headTrimmedMs,
        headTrimRequestedMs: headTrimMs,
        onsetEnvelope: finishOnsetEnvelope(capturedOnsetState, headTrimmedMs),
        downbeatInFileMs:
          downbeatCaptureMs != null ? Math.max(0, downbeatCaptureMs - headTrimmedMs) : undefined,
      }));

      if (attached === false) {
        // The take could not be attached (e.g. its project was removed mid-recording).
        // Preserve the recording rather than silently orphaning it: keep the recorder temp
        // file AND the pending-session marker so the next launch salvages it into the Inbox.
        // Drop only the redundant managed copy (a moved take is the take: it stays, and
        // its marker leads there).
        if (managedAudioUriToCleanup && !takeMovedIntoLibrary) {
          await deleteManagedAudioUris([managedAudioUriToCleanup]).catch(() => {});
          managedAudioUriToCleanup = null;
        }
        unrecoveredTakeThisSession = true;
        AppAlert.info(t("recording.keptForRecoveryTitle"), t("recording.keptAttachBody"));
        return false;
      }

      managedAudioUriToCleanup = null;

      // The take is attached in memory. Make it durable NOW rather than trusting the
      // passive debounce — a session whose writes had silently stopped landing lost a
      // take, its title, and its sketch this way (2026-09-07). If the flush is refused
      // or fails, journal the attachment so the next launch re-attaches it instead of
      // showing a dead 0:00 idea.
      let durable = false;
      let journaled = false;
      try {
        await timedStep("save.flush", flushPersistedSnapshot());
        durable = true;
        persistLog("recording.attached");
      } catch (flushError) {
        persistLog("recording.flushFailed", describeError(flushError));
        const located = findClipByAudioUri(managedAudio.audioUri);
        if (located) {
          journaled = await persistAttachedRecordingJournal(
            {
              ideaId: located.ideaId,
              clipId: located.clip.id,
              audioUri: managedAudio.audioUri,
              ideaTitle: located.ideaTitle,
              ideaTitleAutoGenerated: located.ideaTitleAutoGenerated,
              clipTitle: located.clip.title,
              durationMs: located.clip.durationMs,
              waveformPeaks: located.clip.waveformPeaks,
              createdAt: located.clip.createdAt,
            },
            recordingData.fileUri
          ).then(
            () => true,
            () => false
          );
        }
      }

      // Neither the saved library nor a journal leads to the take: keep the recorder's
      // file and its marker, and the next launch lands it (if in doubt, keep the file).
      if (!durable && !journaled) {
        unrecoveredTakeThisSession = true;
        return true;
      }

      if (recordingData.fileUri && recordingData.fileUri !== managedAudio.audioUri) {
        // The managed import succeeded, so the recorder temp output is now redundant and should
        // be removed instead of silently accumulating across saves.
        // Housekeeping never holds the save sheet open.
        void FileSystem.deleteAsync(recordingData.fileUri, { idempotent: true }).catch(() => {});
      }
      if (trimTempUriToCleanup && trimTempUriToCleanup !== managedAudio.audioUri) {
        void FileSystem.deleteAsync(trimTempUriToCleanup, { idempotent: true }).catch(() => {});
        trimTempUriToCleanup = null;
      }
      // The marker now either is gone (durable) or points at the managed file (journal).
      if (durable) await clearPendingRecordingSession(recordingData.fileUri);
      return true;
    } catch (error) {
      take.facts.expectedStop = false;
      // Said in the log: this branch tells the writer "kept for recovery" and used to say
      // nothing here, so a save that failed left no trace of why (2026-11-23).
      console.warn("Recording save failed; take kept for recovery", error);
      if (error instanceof StepTimeoutError) stopLateRecorder();
      // Roll back the PARTIAL artifacts (the managed copy and the intermediate trim temp),
      // but PRESERVE the recorder temp file AND the pending-session marker — together they
      // are the recoverable take that recoverPendingRecordingSession restores on next
      // launch. Deleting the recorder temp here (as this used to) turned the marker into a
      // dangling pointer and lost the take whenever a step AFTER the managed import failed
      // (sidecar/attach) or on a disk-full save. clearPendingRecordingSession is NOT called,
      // so the marker survives. A take MOVED into the library is no partial copy: it
      // stays where its marker says.
      if (managedAudioUriToCleanup && !takeMovedIntoLibrary) {
        await deleteManagedAudioUris([managedAudioUriToCleanup]).catch(() => {});
      }
      if (trimTempUriToCleanup) {
        await FileSystem.deleteAsync(trimTempUriToCleanup, { idempotent: true }).catch(() => {});
      }
      unrecoveredTakeThisSession = true;
      AppAlert.info(t("recording.keptForRecoveryTitle"), t("recording.keptSaveBody"));
      return false;
    } finally {
      // Settled either way: in the library, or kept with its marker for recovery.
      take.releaseTake();
      await releaseRecordingAudioSession().catch((error) => {
        console.warn("Recording audio session release after save failed", error);
      });
    }
  }

  /**
   * Throw the take away. Only the native stop is awaited (the screen's state
   * follows it); deleting the file, clearing the recovery marker and releasing
   * the session continue in the background, so Discard and Redo answer at once
   * (2026-10-17). `keep` may hold on to the file (a take longer than a false
   * start waits in Recently deleted, 03-9); it answers true when it took the file.
   */
  async function discardRecording() {
    let fileUri: string | undefined;
    try {
      take.facts.expectedStop = true;
      const recordingData = await timedStep("stopRecording", recorder.stopRecording(), {
        timeoutMs: 15_000,
        // The user threw this take away; if the stop lands late, finish the job.
        onLateResult: (late) => {
          if (late?.fileUri) void FileSystem.deleteAsync(late.fileUri, { idempotent: true }).catch(() => {});
        },
      });
      fileUri = recordingData?.fileUri;
      settleStereoFinding();
    } catch (error) {
      take.facts.expectedStop = false;
      if (error instanceof StepTimeoutError) stopLateRecorder();
    }
    // The take's own file: what the recorder said at stop, else what it named at start.
    const discardedFileUri = fileUri ?? take.facts.fileUri ?? undefined;
    take.facts.prepared = false;
    prewarmedRef.current = false;
    take.facts.recordingStartedAt = null;
    take.releaseTake();
    abortHeadTrim();
    resetLiveWaveform();
    resetOnsetEnvelope();
    discardCleanup = discardCleanup.then(async () => {
      if (discardedFileUri) {
        // Discard and Redo delete the take outright (founder, 2026-11-14): Recently
        // deleted is for things in the library, not a take that never joined it.
        await FileSystem.deleteAsync(discardedFileUri, { idempotent: true }).catch(() => {});
        // A discarded take must not come back as "recovered" on the next launch. Only its
        // own marker: another take's may still be waiting to be recovered (03-2c).
        await clearPendingRecordingSession(discardedFileUri).catch(() => {});
      }
      await releaseRecordingAudioSession().catch((error) => {
        console.warn("Recording audio session release after discard failed", error);
      });
    });
  }

  return {
    isRecording: recorder.isRecording,
    isPaused: recorder.isPaused,
    // Record-through takes: the pre-roll head isn't part of the take, so elapsed reads 0
    // during the count-in and the head is subtracted once measured. Downstream consumers
    // (display clock, overdub auto-stop threshold) then need no head awareness.
    elapsedMs: headTrim.pending ? 0 : Math.max(0, displayElapsedMs - headTrim.ms),
    /** Capture is rolling but still inside the head the save will cut (pre-roll,
     *  count-in, a punched layer's run-up). Second-granular, like the readout. */
    inHead: headTrim.pending || displayElapsedMs < headTrim.ms,
    /** The pre-roll the save will cut (0 while unknown): capture ms minus this is take ms. */
    headTrimMs: headTrim.pending ? 0 : headTrim.ms,
    readElapsedMs,
    lastInterruptionReason,
    interruptionToken,
    prepareRecording,
    prewarmRecording,
    releasePrewarm,
    warmInput,
    prewarmState,
    startRecording,
    startPreparedRecording,
    cancelPreparedRecording,
    pauseRecording,
    resumeRecording,
    saveRecording,
    discardRecording,
    /** Re-activate the recording audio session without resuming capture. The metronome's
     *  engine plays into this session with manageAudioSession:false, so on resume it has to
     *  be live BEFORE the click starts — starting the click first is why it failed outright
     *  on iOS after a pause. */
    claimAudioSession: claimRecordingAudioSession,
    /** Raw captured audio in ms — the same axis the beat grid is stamped in, and frozen
     *  while paused, which is what makes it the right thing to phase a resumed click to. */
    getCaptureDurationMs: () => take.liveWaveform.get().durationMs,
    armHeadTrim,
    commitHeadTrim,
    abortHeadTrim,
    getCaptureStartEpochMs,
  };
}
