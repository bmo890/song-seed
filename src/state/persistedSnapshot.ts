import { persistRawSnapshot } from "./db/storage";
import { persistLog } from "../services/persistLog";
import {
    isHydrationReadAuthoritative,
    isPersistBlocked,
    setHydrationReadOutcome,
} from "./persistRuntime";
import type { AppStore, PersistedAppStore } from "./storeTypes";

import { STORE_VERSION } from "./storeVersion";

export const STORE_NAME = "songnook-store";
export { MERGE_MIN_STORE_VERSION, STORE_VERSION, isNewerStoreVersion } from "./storeVersion";

export function buildPersistedAppStoreSnapshot(state: AppStore): PersistedAppStore {
    return {
        workspaces: state.workspaces,
        activityEvents: state.activityEvents,
        recentlyDeleted: state.recentlyDeleted,
        activeWorkspaceId: state.activeWorkspaceId,
        primaryWorkspaceId: state.primaryWorkspaceId,
        primaryCollectionIdByWorkspace: state.primaryCollectionIdByWorkspace,
        lastUsedWorkspaceId: state.lastUsedWorkspaceId,
        workspaceStartupPreference: state.workspaceStartupPreference,
        workspaceListOrder: state.workspaceListOrder,
        workspaceLastOpenedAt: state.workspaceLastOpenedAt,
        collectionLastOpenedAt: state.collectionLastOpenedAt,
        playlists: state.playlists,
        songbooks: state.songbooks,
        setlists: state.setlists,
        preferredRecordingInputId: state.preferredRecordingInputId,
        bluetoothMonitoringCalibrations: state.bluetoothMonitoringCalibrations,
        metronomeBpm: state.metronomeBpm,
        metronomeMeterId: state.metronomeMeterId,
        metronomeGroupingByMeterId: state.metronomeGroupingByMeterId,
        metronomeOutputs: state.metronomeOutputs,
        metronomeBeepLevel: state.metronomeBeepLevel,
        playbackClickLevel: state.playbackClickLevel,
        metronomeHapticLevel: state.metronomeHapticLevel,
        metronomeCountInBars: state.metronomeCountInBars,
        metronomeSubdivision: state.metronomeSubdivision,
        metronomeFeelByMeterId: state.metronomeFeelByMeterId,
        metronomeCustomPatternByMeterId: state.metronomeCustomPatternByMeterId,
        metronomeClickVoice: state.metronomeClickVoice,
        metronomePractice: state.metronomePractice,
        metronomePracticeOn: state.metronomePracticeOn,
        metronomePracticeMode: state.metronomePracticeMode,
        metronomeRandomSilence: state.metronomeRandomSilence,
        metronomeScreenFlash: state.metronomeScreenFlash,
        metronomeVisualDots: state.metronomeVisualDots,
        playbackClickHaptic: state.playbackClickHaptic,
        globalCustomClipTags: state.globalCustomClipTags,
        backupReminderFrequency: state.backupReminderFrequency,
        hapticsEnabled: state.hapticsEnabled,
        classicReel: state.classicReel,
        promptForClipName: state.promptForClipName,
        recordInStereo: state.recordInStereo,
        nameLanguage: state.nameLanguage,
        wordLanguage: state.wordLanguage,
        hasSeenWelcome: state.hasSeenWelcome,
        seenHints: state.seenHints,
        firstLaunchAt: state.firstLaunchAt,
        reviewPromptShownAt: state.reviewPromptShownAt,
        lastSuccessfulBackupAt: state.lastSuccessfulBackupAt,
        lastSuccessfulBackupFileName: state.lastSuccessfulBackupFileName,
        backupReminderLastPromptedAt: state.backupReminderLastPromptedAt,
        automaticBackup: state.automaticBackup,
        notes: state.notes,
        wordLadders: state.wordLadders,
        cutUpSparks: state.cutUpSparks,
        magpieSparks: state.magpieSparks,
        ideasFilter: state.ideasFilter,
        ideasTagFilter: state.ideasTagFilter,
        ideasSort: state.ideasSort,
        ideasGroup: state.ideasGroup,
        primaryFilter: state.primaryFilter,
        primarySort: state.primarySort,
    };
}

/**
 * Thrown when a requested snapshot write was refused by a safety gate (persist lock or
 * missing hydration authority). Callers that flush BECAUSE they need durability before a
 * destructive follow-up (trashing audio, reporting success) must treat this as "not
 * durable" and skip the follow-up — a resolved skip used to let media get trashed while
 * metadata was frozen (2026-08-26 audit F3).
 */
export class PersistSkippedError extends Error {
    constructor(reason: string) {
        super(`snapshot write skipped: ${reason}`);
        this.name = "PersistSkippedError";
    }
}

type SnapshotFlusher = (value: { state: PersistedAppStore; version: number }) => Promise<void>;
let snapshotFlusher: SnapshotFlusher | null = null;

/** The store registers its guarded, sharded flush here at module init. Until then
 *  (tests, tooling) the durable flush falls back to the raw monolithic write. */
export function setSnapshotFlusher(flusher: SnapshotFlusher | null): void {
    snapshotFlusher = flusher;
}

/**
 * The durable flush behind a take save and a delete: resolves only once SQLite took
 * the snapshot, rejects when the write was refused or failed. It goes through the
 * sharded planner, so it writes the meta row plus the workspaces that changed —
 * it used to write the whole library as one legacy blob (≈1 MB at 337 ideas),
 * which the next passive write then re-sharded in full (2026-09-30).
 */
export async function persistAppStoreSnapshot(state: AppStore): Promise<void> {
    if (isPersistBlocked()) throw new PersistSkippedError("persist is blocked");
    // Raw writes bypass the sharded adapter's write-authority gate — apply the same
    // rule here: state not derived from a successful disk read must never land.
    if (!isHydrationReadAuthoritative()) {
        console.warn("[PersistAuthority] skipped raw snapshot write — hydration never read the disk");
        throw new PersistSkippedError("hydration never read the disk");
    }
    const snapshot = buildPersistedAppStoreSnapshot(state);
    if (snapshotFlusher) {
        const startedAt = Date.now();
        await snapshotFlusher({ state: snapshot, version: STORE_VERSION });
        persistLog("flush.ok", { ms: Date.now() - startedAt });
        return;
    }
    await persistRawSnapshot(STORE_NAME, JSON.stringify({ state: snapshot, version: STORE_VERSION }));
}

/**
 * Restore-only: commit a snapshot the user explicitly chose to restore (disaster-recovery
 * prompt). Deliberately skips the persist lock and the hydration-authority check — the
 * restored snapshot IS the new authoritative disk state, and committing it re-arms the
 * write-authority gate for the rest of the session.
 */
export async function persistRestoredAppStoreSnapshot(state: AppStore): Promise<void> {
    const snapshot = buildPersistedAppStoreSnapshot(state);
    await persistRawSnapshot(STORE_NAME, JSON.stringify({ state: snapshot, version: STORE_VERSION }));
    setHydrationReadOutcome("data");
}
