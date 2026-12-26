import { sanitizeAutomaticBackupPrefs } from "../domain/automaticBackupPrefs";
import { isPracticeMode, isRandomSilence, sanitizePractice } from "../domain/metronomePractice";
import { AppState } from "react-native";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { DataSlice, createDataSlice } from "./dataSlice";
import { SelectionSlice, createSelectionSlice } from "./selectionSlice";
import { RecordingSlice, createRecordingSlice } from "./recordingSlice";
import { PlayerSlice, createPlayerSlice } from "./playerSlice";
import {
    createInitialWorkspace,
    normalizeActivityEvents,
    normalizePlaylists,
    normalizeSongbooks,
    normalizeSetlists,
    normalizeWorkspaces,
    resolvePrimaryCollectionIdByWorkspace,
    resolvePrimaryWorkspaceId,
} from "./dataSlice";
import type { ActivityEvent } from "../types";
import { isIdeaSort } from "../domain/ideaSort";
import { isIdeasGroup } from "../domain/ideaGrouping";
import { firstWritableWorkspaceId, isReadOnlyWorkspace } from "../domain/workspaceVisibility";
import {
    DEFAULT_BACKUP_REMINDER_FREQUENCY,
    isBackupReminderFrequency,
} from "../domain/backupPreferences";
import {
    DEFAULT_WORKSPACE_LIST_ORDER,
    DEFAULT_WORKSPACE_STARTUP_PREFERENCE,
    isWorkspaceListOrder,
    isWorkspaceStartupPreference,
} from "../domain/libraryNavigation";
import { startManifestSync } from "../services/manifestSync";
import { rebaseDeletedItemsManagedMedia, rebaseWorkspacesManagedMedia } from "./rebaseManagedMedia";
import { sanitizeDeletedItems } from "./recentlyDeleted";
import { createShardedPersistStorage } from "./shardedPersistStorage";
import { consumeIntentionalEmptyStateWrite } from "../services/stateIntegrity";
import {
    DEFAULT_METRONOME_BEEP_LEVEL,
    DEFAULT_METRONOME_BPM,
    DEFAULT_METRONOME_CLICK_VOICE,
    DEFAULT_METRONOME_COUNT_IN_BARS,
    DEFAULT_METRONOME_HAPTIC_LEVEL,
    DEFAULT_METRONOME_METER_ID,
    DEFAULT_METRONOME_OUTPUTS,
    clampMetronomeBpm,
    clampMetronomeCountInBars,
    clampMetronomeLevel,
    clampMetronomeSubdivision,
    getMetronomeFeel,
    isMetronomeClickVoice,
    isMetronomeMeterId,
    isValidAccentPattern,
    isValidGrouping,
} from "../domain/metronome";
import { normalizeBluetoothMonitoringCalibrations } from "../domain/bluetoothMonitoring";
import { sanitizeWordLadders } from "../domain/wordLadder";
import { sanitizeCutUpSparks } from "../domain/cutUp";
import { sanitizeMagpieSparks } from "../domain/magpie";
import {
    getLastPersistedIdeaCount,
    isHydrationComplete,
    isPersistBlocked,
    reportPersistBlocked,
    setHydrationComplete,
    setLastPersistedIdeaCount,
    setPersistBlocked,
} from "./persistRuntime";
import { describeError, persistLog } from "../services/persistLog";
import { createPassivePersistScheduler } from "./passivePersistScheduler";
import { persistedSnapshotChanged } from "./persistChangeDetection";
import {
    buildPersistedAppStoreSnapshot,
    persistAppStoreSnapshot,
    PersistSkippedError,
    setSnapshotFlusher,
    STORE_NAME,
    STORE_VERSION,
} from "./persistedSnapshot";
import { isNewerStoreVersion } from "./storeVersion";
import type { AppStore, PersistedAppStore } from "./storeTypes";
import { setHapticsEnabled } from "../design/haptics";
import { NAME_IDEA_LANGUAGES, setIdeaNameLanguage, type NameIdeaLanguage } from "../utils";
import { sanitizeWordLanguagePref } from "../domain/wordLanguage";
import { i18n } from "../i18n/instance";

export { buildPersistedAppStoreSnapshot, MERGE_MIN_STORE_VERSION, STORE_NAME, STORE_VERSION } from "./persistedSnapshot";
export type { AppStore, PersistedAppStore } from "./storeTypes";

// Corruption guard thresholds: an unauthorized idea-count drop is treated as
// suspected data loss only when it is BOTH large in absolute terms and a large
// fraction of the library, so ordinary edits and small-library deletes never
// trip the persist lock.
const GUARD_MIN_ABS_DROP = 10;
const GUARD_MIN_DROP_FRACTION = 0.4;

function sanitizeTimestampMap(value: unknown, validIds: Set<string>) {
    if (!value || typeof value !== "object") return {};

    const next: Record<string, number> = {};
    Object.entries(value as Record<string, unknown>).forEach(([id, timestamp]) => {
        if (!validIds.has(id) || !Number.isFinite(timestamp)) return;
        next[id] = timestamp as number;
    });
    return next;
}

export function sanitizePersistedState(state?: Partial<PersistedAppStore>): PersistedAppStore {
    const fallbackWorkspace = createInitialWorkspace();
    const normalizedWorkspaces = Array.isArray(state?.workspaces) && state.workspaces.length > 0
        ? normalizeWorkspaces(state.workspaces)
        : [fallbackWorkspace];
    // A received parcel or an archive is never "where you work" (decision B, 12c C-M1):
    // with no workspace of your own, a fresh empty one is seeded.
    const baseWorkspaces = normalizedWorkspaces.some((workspace) => !isReadOnlyWorkspace(workspace))
        ? normalizedWorkspaces
        : [fallbackWorkspace, ...normalizedWorkspaces];
    // Heal managed audio URIs against the live document directory so absolute paths
    // that embedded a stale container prefix (notably iOS after reinstall/restore)
    // keep resolving. No-op on Android and after normal updates.
    const workspaces = rebaseWorkspacesManagedMedia(baseWorkspaces);
    const workspaceIds = new Set(workspaces.map((workspace) => workspace.id));
    const activeWorkspaceIds = new Set(
        workspaces.filter((workspace) => !isReadOnlyWorkspace(workspace)).map((workspace) => workspace.id)
    );
    const collectionIds = new Set(
        workspaces.flatMap((workspace) => workspace.collections.map((collection) => collection.id))
    );
    const topLevelCollectionIdsByWorkspace = new Map(
        workspaces.map((workspace) => [
            workspace.id,
            new Set(
                workspace.collections
                    .filter((collection) => !collection.parentCollectionId)
                    .map((collection) => collection.id)
            ),
        ])
    );

    const activeWorkspaceId =
        state?.activeWorkspaceId && activeWorkspaceIds.has(state.activeWorkspaceId)
            ? state.activeWorkspaceId
            : firstWritableWorkspaceId(workspaces);

    return {
        workspaces,
        activityEvents: normalizeActivityEvents(state?.activityEvents as ActivityEvent[] | undefined),
        activeWorkspaceId,
        primaryWorkspaceId: resolvePrimaryWorkspaceId(
            workspaces,
            typeof state?.primaryWorkspaceId === "string" && activeWorkspaceIds.has(state.primaryWorkspaceId)
                ? state.primaryWorkspaceId
                : null
        ),
        primaryCollectionIdByWorkspace: resolvePrimaryCollectionIdByWorkspace(
            workspaces,
            state?.primaryCollectionIdByWorkspace && typeof state.primaryCollectionIdByWorkspace === "object"
                ? Object.fromEntries(
                    Object.entries(state.primaryCollectionIdByWorkspace).filter(([workspaceId, collectionId]) => {
                        if (typeof collectionId !== "string") return false;
                        return topLevelCollectionIdsByWorkspace.get(workspaceId)?.has(collectionId) ?? false;
                    })
                )
                : {}
        ),
        lastUsedWorkspaceId:
            typeof state?.lastUsedWorkspaceId === "string" && workspaceIds.has(state.lastUsedWorkspaceId)
                ? state.lastUsedWorkspaceId
                : null,
        workspaceStartupPreference: isWorkspaceStartupPreference(state?.workspaceStartupPreference)
            ? state.workspaceStartupPreference
            : DEFAULT_WORKSPACE_STARTUP_PREFERENCE,
        workspaceListOrder: isWorkspaceListOrder(state?.workspaceListOrder)
            ? state.workspaceListOrder
            : DEFAULT_WORKSPACE_LIST_ORDER,
        workspaceLastOpenedAt: sanitizeTimestampMap(state?.workspaceLastOpenedAt, workspaceIds),
        collectionLastOpenedAt: sanitizeTimestampMap(state?.collectionLastOpenedAt, collectionIds),
        playlists: normalizePlaylists(state?.playlists),
        songbooks: normalizeSongbooks(state?.songbooks),
        setlists: normalizeSetlists(state?.setlists),
        preferredRecordingInputId:
            typeof state?.preferredRecordingInputId === "string" ? state.preferredRecordingInputId : null,
        bluetoothMonitoringCalibrations: normalizeBluetoothMonitoringCalibrations(
            state?.bluetoothMonitoringCalibrations
        ),
        metronomeBpm:
            typeof state?.metronomeBpm === "number" && Number.isFinite(state.metronomeBpm)
                ? clampMetronomeBpm(state.metronomeBpm)
                : DEFAULT_METRONOME_BPM,
        metronomeMeterId: isMetronomeMeterId(state?.metronomeMeterId)
            ? state.metronomeMeterId
            : DEFAULT_METRONOME_METER_ID,
        // Each stored grouping is re-validated against its meter — a preset
        // whose pulse count changed must not leave a bar mis-accented.
        metronomeGroupingByMeterId: Object.fromEntries(
            Object.entries(state?.metronomeGroupingByMeterId ?? {}).filter(
                ([meterId, grouping]) => isMetronomeMeterId(meterId) && isValidGrouping(meterId, grouping)
            )
        ),
        metronomeOutputs:
            state?.metronomeOutputs && typeof state.metronomeOutputs === "object"
                ? {
                    beep:
                        typeof state.metronomeOutputs.beep === "boolean"
                            ? state.metronomeOutputs.beep
                            : DEFAULT_METRONOME_OUTPUTS.beep,
                    visual:
                        typeof state.metronomeOutputs.visual === "boolean"
                            ? state.metronomeOutputs.visual
                            : DEFAULT_METRONOME_OUTPUTS.visual,
                    haptic:
                        typeof state.metronomeOutputs.haptic === "boolean"
                            ? state.metronomeOutputs.haptic
                            : DEFAULT_METRONOME_OUTPUTS.haptic,
                }
                : DEFAULT_METRONOME_OUTPUTS,
        metronomeBeepLevel:
            typeof state?.metronomeBeepLevel === "number" && Number.isFinite(state.metronomeBeepLevel)
                ? clampMetronomeLevel(state.metronomeBeepLevel)
                : DEFAULT_METRONOME_BEEP_LEVEL,
        metronomeHapticLevel:
            typeof state?.metronomeHapticLevel === "number" && Number.isFinite(state.metronomeHapticLevel)
                ? clampMetronomeLevel(state.metronomeHapticLevel)
                : DEFAULT_METRONOME_HAPTIC_LEVEL,
        playbackClickLevel:
            typeof state?.playbackClickLevel === "number" && Number.isFinite(state.playbackClickLevel)
                ? clampMetronomeLevel(state.playbackClickLevel)
                : DEFAULT_METRONOME_BEEP_LEVEL,
        metronomeCountInBars:
            typeof state?.metronomeCountInBars === "number" && Number.isFinite(state.metronomeCountInBars)
                ? clampMetronomeCountInBars(state.metronomeCountInBars)
                : DEFAULT_METRONOME_COUNT_IN_BARS,
        metronomeSubdivision: clampMetronomeSubdivision(state?.metronomeSubdivision),
        // Feels and custom patterns are re-validated per meter like groupings.
        metronomeFeelByMeterId: Object.fromEntries(
            Object.entries(state?.metronomeFeelByMeterId ?? {}).filter(
                ([meterId, feelId]) =>
                    isMetronomeMeterId(meterId) && typeof feelId === "string" && !!getMetronomeFeel(meterId, feelId)
            )
        ),
        metronomeCustomPatternByMeterId: Object.fromEntries(
            Object.entries(state?.metronomeCustomPatternByMeterId ?? {}).filter(
                ([meterId, pattern]) => isMetronomeMeterId(meterId) && isValidAccentPattern(meterId, pattern)
            )
        ),
        metronomeClickVoice: isMetronomeClickVoice(state?.metronomeClickVoice)
            ? state.metronomeClickVoice
            : DEFAULT_METRONOME_CLICK_VOICE,
        metronomePractice: sanitizePractice(state?.metronomePractice),
        metronomePracticeOn: state?.metronomePracticeOn === true,
        metronomePracticeMode: isPracticeMode(state?.metronomePracticeMode) ? state.metronomePracticeMode : "pattern",
        metronomeRandomSilence: isRandomSilence(state?.metronomeRandomSilence) ? state.metronomeRandomSilence : "some",
        metronomeScreenFlash: state?.metronomeScreenFlash === true,
        metronomeVisualDots: state?.metronomeVisualDots !== false,
        playbackClickHaptic: state?.playbackClickHaptic === true,
        globalCustomClipTags: Array.isArray(state?.globalCustomClipTags) ? state.globalCustomClipTags : [],
        notes: Array.isArray(state?.notes) ? state.notes : [],
        // Recently deleted, its audio paths healed like the library's (decision A).
        recentlyDeleted: rebaseDeletedItemsManagedMedia(sanitizeDeletedItems(state?.recentlyDeleted)),
        wordLadders: sanitizeWordLadders(state?.wordLadders),
        cutUpSparks: sanitizeCutUpSparks(state?.cutUpSparks),
        magpieSparks: sanitizeMagpieSparks(state?.magpieSparks),
        backupReminderFrequency: isBackupReminderFrequency(state?.backupReminderFrequency)
            ? state.backupReminderFrequency
            : DEFAULT_BACKUP_REMINDER_FREQUENCY,
        hapticsEnabled: state?.hapticsEnabled !== false,
        // The Classic reel switch left Settings (founder, 2026-10-21): whoever had it
        // on comes back to the lanes reel, with no switch left to find their way.
        classicReel: false,
        promptForClipName: state?.promptForClipName !== false,
        recordInStereo: state?.recordInStereo === true,
        nameLanguage: NAME_IDEA_LANGUAGES.find((code) => code === state?.nameLanguage) ?? "auto",
        wordLanguage: sanitizeWordLanguagePref(state?.wordLanguage),
        // Default true whenever ANY persisted state exists — this sanitize only runs via
        // zustand's migrate/merge, which fire only when getItem returned non-null (a
        // genuinely fresh install returns null and never reaches here, keeping the initial
        // `false`). Inferring from workspace COUNT was wrong: a degraded hydration with
        // empty/missing workspace shards would re-show the intro to a returning user.
        hasSeenWelcome:
            typeof state?.hasSeenWelcome === "boolean" ? state.hasSeenWelcome : state != null,
        seenHints: Array.isArray(state?.seenHints)
            ? state.seenHints.filter((hint): hint is string => typeof hint === "string")
            : [],
        firstLaunchAt:
            typeof state?.firstLaunchAt === "number" && Number.isFinite(state.firstLaunchAt)
                ? state.firstLaunchAt
                : null,
        reviewPromptShownAt:
            typeof state?.reviewPromptShownAt === "number" && Number.isFinite(state.reviewPromptShownAt)
                ? state.reviewPromptShownAt
                : null,
        lastSuccessfulBackupAt:
            typeof state?.lastSuccessfulBackupAt === "number" && Number.isFinite(state.lastSuccessfulBackupAt)
                ? state.lastSuccessfulBackupAt
                : null,
        lastSuccessfulBackupFileName:
            typeof state?.lastSuccessfulBackupFileName === "string" &&
            state.lastSuccessfulBackupFileName.trim().length > 0
                ? state.lastSuccessfulBackupFileName
                : null,
        backupReminderLastPromptedAt:
            typeof state?.backupReminderLastPromptedAt === "number" &&
            Number.isFinite(state.backupReminderLastPromptedAt)
                ? state.backupReminderLastPromptedAt
                : null,
        automaticBackup: sanitizeAutomaticBackupPrefs(state?.automaticBackup),
        ideasFilter: state?.ideasFilter ?? "all",
        ideasTagFilter: Array.isArray(state?.ideasTagFilter)
            ? state.ideasTagFilter.filter((tag: unknown): tag is string => typeof tag === "string")
            : [],
        ideasSort: isIdeaSort(state?.ideasSort) ? state.ideasSort : "newest",
        ideasGroup: isIdeasGroup(state?.ideasGroup) ? state.ideasGroup : "date",
        primaryFilter: state?.primaryFilter ?? "all",
        primarySort: isIdeaSort(state?.primarySort) ? state.primarySort : "newest",
    };
}

/**
 * Guarded AsyncStorage adapter that ACTUALLY blocks writes when data
 * loss is detected. This is the real safety net — `partialize` alone
 * can't skip writes because zustand always calls setItem with the result.
 */
// Passive persist writes are DEBOUNCED: zustand's persist middleware calls setItem on
// every set(), and each write serializes the whole library (waveform peak arrays and
// all) on the JS thread — with a real library that per-keystroke cost was the app-wide
// "tap → stutter" lag. Coalescing to a trailing write keeps the durability story (SQLite
// is the safety net; the crash window is under a second, and explicit flushes before
// destructive operations still write through immediately via flushPersistedSnapshot,
// which discards any pending passive write it supersedes).
const PERSIST_WRITE_DEBOUNCE_MS = 800;
// A continuous stream of writes (e.g. playback position ticking into the store every
// ~100ms) would reset a pure trailing debounce forever — cap how long a pending write
// can be postponed so passive persistence can't starve during playback.
const PERSIST_WRITE_MAX_WAIT_MS = 4_000;

/** The storage layer reports its own outcomes; a rejection here (queue timeout) must
 *  never surface as an unhandled promise — it is logged and the health signal carries it. */
function runPassiveWrite(write: () => unknown) {
    void Promise.resolve()
        .then(write)
        .catch((err) => persistLog("write.failed", `passive write: ${describeError(err)}`));
}

// Ordering (a stale snapshot can never land after a newer one) is the scheduler's
// invariant — see passivePersistScheduler.ts and its tests.
const passivePersist = createPassivePersistScheduler({
    debounceMs: PERSIST_WRITE_DEBOUNCE_MS,
    maxWaitMs: PERSIST_WRITE_MAX_WAIT_MS,
    run: runPassiveWrite,
});

function createGuardedStorage() {
    // Sharded storage: the library persists as a small meta row + one row per workspace, so
    // an edit rewrites only the workspaces it touched. It's the authoritative SQLite store
    // (imports a legacy AsyncStorage/monolithic blob on first read, falls back to
    // AsyncStorage on SQLite failure), and carries the persist timing telemetry.
    const baseStorage = createShardedPersistStorage();

    // Guard + serialize + write. Runs when the debounced write fires (with the LATEST
    // value), so the corruption checks always inspect exactly what hits disk. A
    // strict run (the durable flush) rejects where the passive one returns silently.
    const runGuardedWrite = (name: string, value: any, strict = false) => {
        if (isPersistBlocked()) {
            console.warn(
                `[PersistGuard] BLOCKED write to "${name}" — persist is locked due to suspected data corruption.`
            );
            persistLog("write.blocked");
            if (strict) throw new PersistSkippedError("persist is blocked");
            return; // The lock itself was announced when it was set (banner + log).
        }

        // Inspect the idea count before writing. The count advances only here, once a
        // write passes (partialize used to advance it inside set(), ahead of this
        // compare, which disarmed the partial-loss gate — 2026-10-22 sweep), and from 0
        // too, so a first-session library is guarded before its first restart.
        if (isHydrationComplete()) {
            try {
                const parsed = typeof value === "string" ? JSON.parse(value) : value;
                const state = (parsed as { state?: PersistedAppStore })?.state;
                if (state?.workspaces) {
                    const lastCount = getLastPersistedIdeaCount();
                    const newIdeaCount = state.workspaces.reduce(
                        (sum: number, ws) => sum + (ws.ideas?.length ?? 0), 0
                    );
                    if (lastCount <= 0) {
                        // Nothing to lose yet (fresh install, or an authorized empty).
                    } else if (newIdeaCount === 0) {
                        // A deliberate last-item delete is the only valid reason to
                        // transition the persisted library from >0 ideas to 0 ideas.
                        if (!consumeIntentionalEmptyStateWrite()) {
                            setPersistBlocked(true);
                            console.warn(
                                `[PersistGuard] BLOCKED and LOCKED: attempted to write 0 ideas when last known count was ${lastCount}. ` +
                                `All future writes blocked until app restart.`
                            );
                            // A session-long freeze must never be silent (2026-09-07).
                            persistLog("guard.locked", `0 ideas, last known ${lastCount}`);
                            reportPersistBlocked("guard");
                            if (strict) throw new PersistSkippedError("guard: empty write");
                            return; // Block the write
                        }
                    } else {
                        // Catastrophic partial loss: a large, proportionally significant
                        // drop that wasn't authorized by a deliberate bulk delete. Thresholds
                        // are conservative (both absolute and fractional) so ordinary editing
                        // and small-library deletes never trip the lock.
                        const lost = lastCount - newIdeaCount;
                        if (
                            lost >= GUARD_MIN_ABS_DROP &&
                            lost / lastCount >= GUARD_MIN_DROP_FRACTION &&
                            !consumeIntentionalEmptyStateWrite()
                        ) {
                            setPersistBlocked(true);
                            console.warn(
                                `[PersistGuard] BLOCKED and LOCKED: idea count dropped from ${lastCount} to ${newIdeaCount} (−${lost}) ` +
                                `without an authorized bulk delete. All future writes blocked until app restart.`
                            );
                            persistLog("guard.locked", `${lastCount} → ${newIdeaCount}`);
                            reportPersistBlocked("guard");
                            if (strict) throw new PersistSkippedError("guard: partial loss");
                            return; // Block the write
                        }
                    }

                    setLastPersistedIdeaCount(newIdeaCount);
                }
            } catch (err) {
                if (err instanceof PersistSkippedError) throw err;
                // If we can't parse it, let it through — better than blocking valid writes
            }
        }

        return strict ? baseStorage.flushNow(name, value as any) : baseStorage.setItem(name, value as any);
    };

    return {
        getItem: baseStorage.getItem.bind(baseStorage),
        removeItem: baseStorage.removeItem.bind(baseStorage),
        setItem: (name: string, value: any) => {
            // Transient-only updates (playback position, selection…) leave every
            // persisted field reference-identical — skip them entirely so playback
            // never touches the serializer or SQLite.
            if (!persistedSnapshotChanged(value)) return;
            passivePersist.schedule(() => runGuardedWrite(name, value));
        },
        /** The durable flush: same guard, same sharded planner, but it rejects when
         *  the write cannot land and it lands NOW. Feeds the change detector so the
         *  passive write that follows an identical snapshot is skipped. */
        flushNow: async (name: string, value: any) => {
            persistedSnapshotChanged(value);
            await runGuardedWrite(name, value, true);
        },
    };
}

const guardedStorage = createGuardedStorage();
setSnapshotFlusher((value) => guardedStorage.flushNow(STORE_NAME, value));

// Don't sit on a coalesced write while the app leaves the foreground — flush it so a
// backgrounded/killed app keeps everything up to the last edit.
AppState.addEventListener("change", (nextState) => {
    if (nextState !== "active") {
        passivePersist.flushNow();
    }
});

/**
 * Hydration result channel. zustand's onFinishHydration never fires when hydration
 * FAILS (getItem threw), so App listens here to retry a transient read failure —
 * booting a writable empty library over an unread disk is never an option.
 */
type HydrationResultListener = (error: unknown | undefined) => void;
const hydrationResultListeners = new Set<HydrationResultListener>();
let lastHydrationResult: { error: unknown | undefined } | null = null;

function notifyHydrationResult(error: unknown | undefined) {
    lastHydrationResult = { error };
    // Snapshot before iterating: a listener subscribing mid-notify gets this result
    // via its subscribe-time replay, never twice.
    [...hydrationResultListeners].forEach((listener) => listener(error));
}

/**
 * Subscribe to hydration success/failure. Returns an unsubscribe function.
 * The most recent result (if any) is replayed immediately, so a listener that
 * subscribes after the initial auto-hydration settled still observes its outcome.
 * This is what lets App react to a pre-mount failure WITHOUT issuing a second
 * rehydrate "just in case" — two concurrent hydrations racing the same disk was
 * how a transient empty read could finish first and masquerade as an empty boot.
 */
export function onHydrationResult(listener: HydrationResultListener): () => void {
    hydrationResultListeners.add(listener);
    if (lastHydrationResult) listener(lastHydrationResult.error);
    return () => {
        hydrationResultListeners.delete(listener);
    };
}

export const useStore = create<AppStore>()(
    persist(
        (...a) => ({
            ...createDataSlice(...a),
            ...createSelectionSlice(...a),
            ...createRecordingSlice(...a),
            ...createPlayerSlice(...a),
        }),
        {
            name: STORE_NAME,
            version: STORE_VERSION,
            storage: guardedStorage,
            migrate: (persistedState, version) => {
                // Data saved by a NEWER SongNook (an OTA rolled back, the embedded bundle
                // running before an update applies): show it, never write it back —
                // this build would strip what it doesn't know (11-M1).
                if (isNewerStoreVersion(version)) {
                    setPersistBlocked(true);
                    persistLog("hydrate.newerData", `stored ${version}, app ${STORE_VERSION}`);
                    reportPersistBlocked("newer-data");
                }
                return sanitizePersistedState(persistedState as Partial<PersistedAppStore> | undefined);
            },
            // The last-persisted idea count is NOT advanced here: zustand calls partialize
            // synchronously inside every set(), before the debounced guard compares the
            // write against that count, so updating it here made the partial-loss gate
            // compare every write with itself (never fired, 2026-10-22 sweep). The count
            // is seeded on hydrate and advanced in runGuardedWrite once a write passes.
            partialize: (state) => buildPersistedAppStoreSnapshot(state),
            merge: (persistedState, currentState) => ({
                ...currentState,
                ...sanitizePersistedState(persistedState as Partial<PersistedAppStore> | undefined),
            }),
            onRehydrateStorage: () => {
                return (state, error) => {
                    if (error) {
                        // Hydration failed (disk unreadable — see KvReadFailedError). The
                        // store still holds its initial state, but it is NOT authoritative:
                        // leave hydrationComplete false and let App retry rehydration.
                        console.warn("[Persist] hydration failed — library not read:", error);
                        notifyHydrationResult(error);
                        return;
                    }

                    setHydrationComplete(true);

                    if (state) {
                        // Initialize the last known idea count from the hydrated state
                        setLastPersistedIdeaCount(state.workspaces.reduce(
                            (sum, ws) => sum + ws.ideas.length, 0
                        ));

                        // Start the manifest sync now that hydration is complete
                        startManifestSync(
                            useStore,
                            (s) => buildPersistedAppStoreSnapshot(s as AppStore)
                        );
                    }

                    notifyHydrationResult(undefined);
                };
            },
        }
    )
);

// Keep the fire-and-forget haptics module (src/design/haptics.ts) in step with the
// persisted preference — on boot, after rehydration, and whenever the toggle changes.
setHapticsEnabled(useStore.getState().hapticsEnabled);
useStore.subscribe((state) => setHapticsEnabled(state.hapticsEnabled));

// Mirror the persisted naming-language preference into the synchronous genIdea
// generator (src/utils.ts) — on boot, after rehydration, and on every change.
// "auto" resolves to whichever UI language is active, so a fresh Hebrew install
// gets Hebrew name ideas out of the box until the user pins a choice in Settings.
const resolveNameLanguage = (pref: "auto" | NameIdeaLanguage): NameIdeaLanguage =>
    pref !== "auto"
        ? pref
        : NAME_IDEA_LANGUAGES.includes(i18n.language as NameIdeaLanguage)
            ? (i18n.language as NameIdeaLanguage)
            : "en";
setIdeaNameLanguage(resolveNameLanguage(useStore.getState().nameLanguage));
useStore.subscribe((state) => setIdeaNameLanguage(resolveNameLanguage(state.nameLanguage)));

/**
 * Durably flush the current persisted snapshot to the authoritative store immediately,
 * rather than waiting for zustand's asynchronous persist. Used before media deletions so
 * the metadata change (the audio reference removed) is committed *before* the file is moved
 * to trash — closing the crash window between an in-memory delete and its file removal.
 */
export async function flushPersistedSnapshot(): Promise<void> {
    // The direct write below is built from the CURRENT state, so it supersedes any
    // coalesced passive write still waiting on the debounce — take it off the timer so
    // a stale snapshot can't land after (and overwrite) this newer one.
    const pending = passivePersist.take();
    try {
        await persistAppStoreSnapshot(useStore.getState());
    } catch (err) {
        // The flush was refused or failed. The edit it carried must still reach disk
        // the ordinary way — a discarded passive write used to mean the edit only
        // landed if some later, unrelated set() happened to schedule a new one. A
        // newer passive write scheduled while we awaited supersedes it.
        if (pending && !passivePersist.hasPending()) passivePersist.schedule(pending);
        persistLog("flush.failed", describeError(err));
        throw err;
    }
}
