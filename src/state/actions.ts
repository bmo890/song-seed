import { nextCover } from "../domain/collectionCovers";
import * as FileSystem from "expo-file-system/legacy";
import { recoverStrandedDraftIdeas, revertDraftToClipIdea } from "../domain/draftRecovery";
import {
    IdeaStatus,
    IdeaPhoto,
    SongIdea,
    ClipVersion,
    Workspace,
    Collection,
    EditRegion,
    PracticeMarker,
    ClipSection,
    ClipAnalysis,
    CustomTagDefinition,
    ClipOverdubState,
    ClipOverdubRootSettings,
    ClipOverdubStem,
    ReceivedMeta,
} from "../types";
import { useStore } from "./useStore";
import { useShelfStore } from "./useShelfStore";
import { createEmptyProjectLyrics, createEmptyWorkspaceIdeasListState, ideaWorkspaceId, normalizeWorkspaces } from "./dataSlice";
import { createLyricsVersion, lyricsTextToDocument } from "../domain/lyrics";
import { cloneChordSheet } from "../domain/chordSheet";
import { buildChordDisplay, clampChordIndex, graphemeCount, graphemeIndexToStringIndex, recordChordInPalette, type ChordParts } from "../domain/chords";
import type { ChordPlacement, ChordSheet, ContentDirection, LyricsDocument, LyricsLine, RecordingGrid } from "../types";
import { applyClipMetadataBatch, type ClipMetadataEntry } from "./clipMetadataBatch";
import { removeEmptyRecordingPlaceholder } from "../domain/recordingPlaceholder";
import { buildDefaultIdeaTitle, ensureUniqueCountedTitle, ensureUniqueIdeaTitle, genId } from "../utils";
import { archiveWorkspaceToDevice, mergeRestoredWorkspace, restoreWorkspaceFromDevice } from "../services/workspaceArchive";
import { saveArchiveToUserLocation } from "../services/archiveSave";
import type { ParsedSongNookArchive } from "../services/libraryImport";
import { materializeSongNookArchiveMerge } from "../services/libraryImport";
import { findOrphanedAudioFiles, enrichOrphanedClips, buildRecoveredIdeas, findWorkspaceArchives, restoreWorkspaceFromArchive, restoreFromManifest, matchOrphansToEmptyIdeas } from "../services/audioRecovery";
import { forceManifestWrite, readSafetyCopy, releaseHeldSafetyCopy } from "../services/manifestSync";
import { mergeRestoredLibrary } from "../services/libraryMergeRestore";
import { persistLog } from "../services/persistLog";
import { buildPersistedAppStoreSnapshot, flushPersistedSnapshot } from "./useStore";
import { persistRestoredAppStoreSnapshot } from "./persistedSnapshot";
import { buildRuntimeCleanupPatch } from "./runtimeCleanup";
import { trashFilesNoLongerUsed, trashFilesOfDroppedClips } from "./mediaCleanup";
import { captureDeletedIdeas, captureDeletedTakes } from "./recentlyDeleted";
import type { DeletedItem, Note } from "../types";
import {
    collectManagedClipAudioUris,
    collectManagedIdeaAudioUris,
    collectManagedIdeaPhotoUris,
    deleteManagedArchiveUri,
    deleteManagedAudioUris,
    filterUnreferencedManagedAudioUris,
} from "../services/managedMedia";
import { getClipPlaybackDurationMs, getClipPlaybackUri } from "../domain/clipPresentation";
import { normalizeBluetoothMonitoringCalibrations } from "../domain/bluetoothMonitoring";
import {
    assignNextOverdubStemColor,
    buildClipOverdubMixInputs,
    buildCombinedClipTitle,
    buildMergeLayerInputs,
    clampClipOverdubStemOffsetMs,
    clampOverdubGainDb,
    getClipOverdubRootSettings,
    isTonePresetNeutral,
    getDefaultOverdubStemTitle,
    snapPunchInMsToGrid,
    toggleToneFlag,
    type OverdubToneFlag,
} from "../domain/overdub";
import { ensurePreviewAudioDirectory, importAudioAsset, loadManagedAudioMetadata, MANAGED_WAVEFORM_PEAK_COUNT, renderImportToM4a } from "../services/audioStorage";
import { renderMixedFile } from "../services/pitchShift";
import { EXACT_MIX_MARK } from "../services/mixInputHeads";
import {
    clearPendingWorkspaceArchiveOperation,
    upsertPendingWorkspaceArchiveOperation,
} from "../services/workspaceArchiveRecovery";
import { authorizeIntentionalEmptyStateWrite } from "../services/stateIntegrity";
import { i18n } from "../i18n";
import { haptic } from "../design/haptics";
import { toast } from "../components/common/toastStore";
import { isLoadedSource } from "../services/loadedSource";
import { lineUpReadsDone } from "../services/lineUpWaves";
import { rehomeCompilations, relocateActivityEvents, relocatePlaylists } from "./relocationMetadata";
import { photoAfterGathering } from "../domain/ideaPhoto";
import { locateCollection, locateIdea } from "../domain/itemLocator";
import { finishedAtFor } from "../domain/howYouWrite";
import { writableWorkspaces } from "../domain/workspaceVisibility";
import { looksMachineNamed } from "../domain/titleNaming";
import { firstWritableWorkspaceId, isReadOnlyWorkspace, isWritableWorkspaceId } from "../domain/workspaceVisibility";
import { SONG_NOOK_PREVIEW_AUDIO_DIR } from "../services/storagePaths";
import { takeHoldsRecorder } from "../services/recordingTakeSession";
import { claimLibraryOperation } from "../services/libraryOperationGate";
import { clearPersistBlockedSignalFor } from "./persistRuntime";

const buildIdeaId = () => genId("idea");
const buildClipId = () => genId("clip");
const buildCollectionId = () => genId("col");
const buildLyricsVersionId = () => genId("lyrics-version");
const buildLyricsLineId = () => genId("line");
const buildChordPlacementId = () => genId("chord");
const buildChordPaletteId = () => genId("palette-chord");

/** Applies `updater` to a single lyric line within a single version of a project
 * idea, bumping the version's updatedAt. Returns the idea unchanged if anything
 * is missing, so callers stay safe against stale ids. */
function updateLyricsLineInVersion(
    idea: SongIdea,
    versionId: string,
    lineId: string,
    updater: (line: LyricsLine) => LyricsLine
): SongIdea {
    if (idea.kind !== "project" || !idea.lyrics) return idea;
    const now = Date.now();
    let touched = false;
    const versions = idea.lyrics.versions.map((version) => {
        if (version.id !== versionId) return version;
        const lines = version.document.lines.map((line) => {
            if (line.id !== lineId) return line;
            touched = true;
            return updater(line);
        });
        return touched ? { ...version, updatedAt: now, document: { ...version.document, lines } } : version;
    });
    if (!touched) return idea;
    return { ...idea, lyrics: { ...idea.lyrics, versions } };
}

function cloneClipTags(tags?: string[]) {
    return tags?.length ? [...tags] : undefined;
}

function cloneWaveformPeaks(waveformPeaks?: number[]) {
    return waveformPeaks?.length ? [...waveformPeaks] : undefined;
}

function cloneEditRegions(editRegions?: EditRegion[]) {
    return editRegions?.map((region) => ({ ...region }));
}

function clonePracticeMarkers(practiceMarkers?: PracticeMarker[]) {
    return practiceMarkers?.map((marker) => ({ ...marker }));
}

function cloneClipSections(sections?: ClipSection[]) {
    return sections?.map((section) => ({ ...section }));
}

function cloneClipAnalysis(analysis?: ClipAnalysis) {
    return analysis ? { ...analysis } : undefined;
}

function cloneOverdubStem(stem: ClipOverdubStem): ClipOverdubStem {
    return {
        ...stem,
        waveformPeaks: cloneWaveformPeaks(stem.waveformPeaks),
    };
}

function cloneOverdubState(overdub?: ClipOverdubState) {
    if (!overdub) return undefined;
    return {
        ...overdub,
        stems: overdub.stems.map(cloneOverdubStem),
    };
}

function cloneCustomTags(customTags?: CustomTagDefinition[]) {
    return customTags?.map((tag) => ({ ...tag }));
}

function findWorkspaceIdeaClip(
    workspaces: Workspace[],
    ideaId: string,
    clipId: string
): { workspace: Workspace; idea: SongIdea; clip: ClipVersion } | null {
    for (const workspace of workspaces) {
        const idea = workspace.ideas.find((candidate) => candidate.id === ideaId);
        if (!idea) continue;
        const clip = idea.clips.find((candidate) => candidate.id === clipId);
        if (!clip) continue;
        return { workspace, idea, clip };
    }
    return null;
}

/** Shared preamble of every overdub-stem action: resolve the target stem or throw. */
function resolveOverdubStem(ideaId: string, clipId: string, stemId: string) {
    const state = useStore.getState();
    const match = findWorkspaceIdeaClip(state.workspaces, ideaId, clipId);
    const stem = match?.clip.overdub?.stems.find((candidate) => candidate.id === stemId) ?? null;
    if (!match || !stem) {
        throw new Error("Overdub stem not found.");
    }
    return { state, match, stem };
}

type ImportedOverdubMix = {
    audioUri: string;
    durationMs?: number;
    waveformPeaks?: number[];
};

type ClipOverdubMixRenderResult = {
    nextMix: ImportedOverdubMix | null;
    previousMixUri: string | null;
};

const OVERDUB_PREVIEW_RENDER_DEBOUNCE_MS = 320;
const STALE_OVERDUB_MIX_DELETE_GRACE_MS = 60000;
const LAYER_MEASURE_WITHIN_MS = 6000;

type OverdubRenderWaiter = {
    resolve: (value: string | null) => void;
    reject: (error: unknown) => void;
};

type OverdubRenderQueueEntry = {
    timer: ReturnType<typeof setTimeout> | null;
    inFlight: boolean;
    rerenderQueued: boolean;
    waiters: OverdubRenderWaiter[];
};

const overdubRenderQueue = new Map<string, OverdubRenderQueueEntry>();

/** A replaced or cleared mix goes to the trash after a grace, unless a clip still
 *  uses it when the grace ends: a branch shares its source's mix, and the cleared
 *  branch used to trash it with no reference check (03-12). */
export function deleteManagedAudioUrisAfterGrace(uris: Array<string | null | undefined>) {
    const audioUris = uris.filter((uri): uri is string => Boolean(uri));
    if (audioUris.length === 0) {
        return;
    }

    setTimeout(() => {
        const unused = filterUnreferencedManagedAudioUris(audioUris, useStore.getState().workspaces);
        const loaded = unused.filter(isLoadedSource);
        if (loaded.length > 0) deleteManagedAudioUrisAfterGrace(loaded);
        const free = unused.filter((uri) => !isLoadedSource(uri));
        if (free.length === 0) return;
        void deleteManagedAudioUris(free).catch((error) => {
            console.warn("Deferred managed audio cleanup failed", error);
        });
    }, STALE_OVERDUB_MIX_DELETE_GRACE_MS);
}

function buildOverdubRenderQueueKey(ideaId: string, clipId: string) {
    return `${ideaId}:${clipId}`;
}

function getOrCreateOverdubRenderQueueEntry(queueKey: string) {
    const existing = overdubRenderQueue.get(queueKey);
    if (existing) {
        return existing;
    }

    const nextEntry: OverdubRenderQueueEntry = {
        timer: null,
        inFlight: false,
        rerenderQueued: false,
        waiters: [],
    };
    overdubRenderQueue.set(queueKey, nextEntry);
    return nextEntry;
}

/** A mix of this clip is being made or about to be. */
export function isClipOverdubMixPending(ideaId: string, clipId: string) {
    const entry = overdubRenderQueue.get(buildOverdubRenderQueueKey(ideaId, clipId));
    return Boolean(entry?.timer || entry?.inFlight || entry?.rerenderQueued);
}

function resolveCurrentClipPlaybackUri(ideaId: string, clipId: string) {
    const state = useStore.getState();
    const match = findWorkspaceIdeaClip(state.workspaces, ideaId, clipId);
    return match ? getClipPlaybackUri(match.clip) ?? null : null;
}

async function buildImportedClipOverdubMix(
    clip: ClipVersion,
    clipId: string
): Promise<ImportedOverdubMix | null> {
    const inputs = buildClipOverdubMixInputs(clip);
    if (inputs.length <= 1) {
        return null;
    }

    const rendered = await renderMixedFile({
        inputs,
        outputFileName: `${
            clip.title.replace(/[^a-zA-Z0-9-_ ]/g, "").trim().replace(/\s+/g, "-") || clipId
        }-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    });

    const extension = rendered.outputUri.match(/\.([a-zA-Z0-9]+)(?:\?|$)/)?.[1]?.toLowerCase() ?? "m4a";
    const previewUri = `${SONG_NOOK_PREVIEW_AUDIO_DIR}/${clipId}${EXACT_MIX_MARK}${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}.${extension}`;

    try {
        await ensurePreviewAudioDirectory();
        await FileSystem.copyAsync({ from: rendered.outputUri, to: previewUri });
        const metadata = await loadManagedAudioMetadata(
            previewUri,
            `${clipId}-preview-${Date.now()}`,
            undefined,
            { lightweight: true }
        );

        return {
            audioUri: previewUri,
            durationMs: metadata.durationMs,
            waveformPeaks: metadata.waveformPeaks,
        };
    } finally {
        await FileSystem.deleteAsync(rendered.outputUri, { idempotent: true }).catch(() => {});
    }
}

/**
 * A take WITHOUT layers has no rendered mix: its level and tone are applied live by the
 * player's engine, and its file is the recording (the mix above is only built for two or
 * more inputs). Saving that sound therefore renders it here: the one take through its own
 * level and tone, imported as a managed file. (Found 2026-11-23: Save's first build
 * copied the untouched recording.)
 */
/**
 * A render kept as a clip (Save, Combine). The iPhone's renderer writes uncompressed
 * 32-bit float WAV, ten times the size of an imported clip (measured 2026-11-23: 0.66 MB
 * became 6.8 MB), so it is made an M4A first, by the same whole-file pass every edited
 * clip already takes (the trim render: stereo and length kept, measured to the sample).
 * Android's renders are M4A already. If the pass fails or comes up short, the WAV is
 * kept: a save is never lost to its compression.
 */
async function importRenderAsClip(renderedUri: string, targetId: string) {
    let sourceUri = renderedUri;
    let compressedUri: string | null = null;
    if (/\.wav(\?|$)/i.test(renderedUri)) {
        compressedUri = await renderImportToM4a(renderedUri, targetId).catch((error) => {
            console.warn("[Save] M4A pass failed; keeping the WAV render.", error);
            return null;
        });
        if (compressedUri) sourceUri = compressedUri;
    }
    try {
        return await importAudioAsset(
            {
                uri: sourceUri,
                name: sourceUri.split("/").pop() ?? `${targetId}.m4a`,
                mimeType: compressedUri ? "audio/mp4" : /\.wav(\?|$)/i.test(sourceUri) ? "audio/wav" : "audio/mp4",
            },
            targetId,
            // The writer is waiting on it.
            { decodeMode: "interactive" }
        );
    } finally {
        if (compressedUri) await FileSystem.deleteAsync(compressedUri, { idempotent: true }).catch(() => {});
    }
}

async function importClipSoundRender(clip: ClipVersion, clipId: string, label: string) {
    const inputs = buildClipOverdubMixInputs(clip);
    if (inputs.length === 0) {
        throw new Error("This clip has no audio to save.");
    }
    const rendered = await renderMixedFile({
        inputs,
        outputFileName: `${clipId}-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    });
    try {
        return await importRenderAsClip(rendered.outputUri, `${clipId}-${label}-${Date.now()}`);
    } finally {
        await FileSystem.deleteAsync(rendered.outputUri, { idempotent: true }).catch(() => {});
    }
}

async function renderClipOverdubMixForRerender(
    ideaId: string,
    clipId: string
): Promise<ClipOverdubMixRenderResult> {
    const state = useStore.getState();
    const match = findWorkspaceIdeaClip(state.workspaces, ideaId, clipId);
    if (!match) {
        throw new Error("Clip not found.");
    }

    const previousMixUri = match.clip.overdub?.renderedMixUri ?? null;
    const startedAt = Date.now();
    const nextMix = await buildImportedClipOverdubMix(match.clip, clipId);
    persistLog("mix.made", `${Date.now() - startedAt}ms for ${Math.round((match.clip.durationMs ?? 0) / 1000)}s`);

    return { nextMix, previousMixUri };
}

async function publishClipOverdubMixRerender(
    ideaId: string,
    clipId: string,
    renderResult: ClipOverdubMixRenderResult
) {
    const state = useStore.getState();
    const match = findWorkspaceIdeaClip(state.workspaces, ideaId, clipId);
    if (!match) {
        throw new Error("Clip not found.");
    }

    const currentMixUri = match.clip.overdub?.renderedMixUri ?? renderResult.previousMixUri;
    const nextMix = renderResult.nextMix;

    if (!nextMix) {
        state.clearClipOverdubRenderedMix(ideaId, clipId);
        if (currentMixUri) {
            // Persist the cleared reference BEFORE the file goes — an app death between
            // the (debounced) persist and the deletion would otherwise leave the saved
            // state pointing at a file that no longer exists (an unplayable clip).
            // A skipped/failed flush means the reference is still on disk: keep the file.
            await flushPersistedSnapshot()
                .then(() => deleteManagedAudioUrisAfterGrace([currentMixUri]))
                .catch(() => {});
        }
        return null;
    }

    state.setClipOverdubRenderedMix(ideaId, clipId, {
        renderedMixUri: nextMix.audioUri,
        renderedMixDurationMs: nextMix.durationMs,
        renderedMixWaveformPeaks: nextMix.waveformPeaks,
        lastRenderedAt: Date.now(),
    });

    if (
        currentMixUri &&
        currentMixUri !== nextMix.audioUri &&
        filterUnreferencedManagedAudioUris([currentMixUri], useStore.getState().workspaces).length > 0
    ) {
        // Same discipline as the deletion flows: the state that stops referencing the
        // old mix file must be durable before that file is trashed. A skipped/failed
        // flush keeps the old file — persisted metadata may still point at it.
        await flushPersistedSnapshot()
            .then(() => deleteManagedAudioUrisAfterGrace([currentMixUri]))
            .catch(() => {});
    }

    return nextMix.audioUri;
}

async function runQueuedClipOverdubRerender(queueKey: string, ideaId: string, clipId: string) {
    const entry = getOrCreateOverdubRenderQueueEntry(queueKey);
    useStore.getState().setClipOverdubPreviewRenderActive(ideaId, clipId, true);
    if (entry.inFlight) {
        entry.rerenderQueued = true;
        return;
    }

    entry.inFlight = true;

    let renderResult: ClipOverdubMixRenderResult | null = null;
    let nextPlaybackUri: string | null = null;
    let nextError: unknown = null;

    try {
        // The phone does one of these at a time, and someone is looking at Line up.
        await lineUpReadsDone();
        renderResult = await renderClipOverdubMixForRerender(ideaId, clipId);
    } catch (error) {
        nextError = error;
    }

    if (entry.rerenderQueued) {
        entry.inFlight = false;
        if (renderResult?.nextMix?.audioUri) {
            void deleteManagedAudioUris([renderResult.nextMix.audioUri]).catch((error) => {
                console.warn("Discarded overdub render cleanup failed", error);
            });
        }
        entry.rerenderQueued = false;
        if (entry.timer) {
            clearTimeout(entry.timer);
        }
        entry.timer = setTimeout(() => {
            entry.timer = null;
            void runQueuedClipOverdubRerender(queueKey, ideaId, clipId);
        }, 0);
        return;
    }

    if (!nextError && renderResult) {
        try {
            nextPlaybackUri = await publishClipOverdubMixRerender(ideaId, clipId, renderResult);
        } catch (error) {
            nextError = error;
            if (renderResult.nextMix?.audioUri) {
                await deleteManagedAudioUris([renderResult.nextMix.audioUri]).catch((cleanupError) => {
                    console.warn("Failed overdub render cleanup failed", cleanupError);
                });
            }
        }
    }

    if (entry.rerenderQueued) {
        entry.inFlight = false;
        entry.rerenderQueued = false;
        if (entry.timer) {
            clearTimeout(entry.timer);
        }
        entry.timer = setTimeout(() => {
            entry.timer = null;
            void runQueuedClipOverdubRerender(queueKey, ideaId, clipId);
        }, 0);
        return;
    }

    entry.inFlight = false;

    const waiters = entry.waiters.splice(0);
    if (nextError) {
        waiters.forEach((waiter) => waiter.reject(nextError));
    } else {
        waiters.forEach((waiter) => waiter.resolve(nextPlaybackUri));
    }

    if (!entry.timer && !entry.inFlight && !entry.rerenderQueued && entry.waiters.length === 0) {
        overdubRenderQueue.delete(queueKey);
    }

    if (!entry.timer && !entry.inFlight && !entry.rerenderQueued) {
        useStore.getState().setClipOverdubPreviewRenderActive(ideaId, clipId, false);
    }
}

function scheduleClipOverdubRerender(
    ideaId: string,
    clipId: string,
    options?: { immediate?: boolean; force?: boolean; settleMs?: number }
) {
    const queueKey = buildOverdubRenderQueueKey(ideaId, clipId);
    const existing = overdubRenderQueue.get(queueKey);
    const hasPendingWork = Boolean(existing?.timer || existing?.inFlight || existing?.rerenderQueued);

    if (!options?.force && !hasPendingWork) {
        return Promise.resolve(resolveCurrentClipPlaybackUri(ideaId, clipId));
    }

    const entry = getOrCreateOverdubRenderQueueEntry(queueKey);

    return new Promise<string | null>((resolve, reject) => {
        entry.waiters.push({ resolve, reject });

        if (entry.inFlight) {
            if (options?.force) {
                entry.rerenderQueued = true;
            }
            return;
        }

        if (entry.timer) {
            clearTimeout(entry.timer);
        }

        entry.timer = setTimeout(() => {
            entry.timer = null;
            void runQueuedClipOverdubRerender(queueKey, ideaId, clipId);
        }, options?.immediate ? 0 : options?.settleMs ?? OVERDUB_PREVIEW_RENDER_DEBOUNCE_MS);
    });
}

type ClipTransferSource = {
    clip: ClipVersion;
    sourceIdea?: SongIdea | null;
};

function buildTransferredClip(source: ClipTransferSource) {
    const standaloneIdea = source.sourceIdea?.kind === "clip" ? source.sourceIdea : null;

    return {
        ...source.clip,
        title: standaloneIdea?.title || source.clip.title,
        notes: source.clip.notes || standaloneIdea?.notes || "",
        importedAt: source.clip.importedAt ?? standaloneIdea?.importedAt,
        sourceCreatedAt: source.clip.sourceCreatedAt ?? standaloneIdea?.sourceCreatedAt,
        waveformPeaks: cloneWaveformPeaks(source.clip.waveformPeaks),
        editRegions: cloneEditRegions(source.clip.editRegions),
        tags: cloneClipTags(source.clip.tags),
        practiceMarkers: clonePracticeMarkers(source.clip.practiceMarkers),
        sections: cloneClipSections(source.clip.sections),
        analysis: cloneClipAnalysis(source.clip.analysis),
        overdub: cloneOverdubState(source.clip.overdub),
    };
}

function cloneClipForCopy(
    source: ClipTransferSource,
    createdAt: number,
    isPrimary: boolean,
    options?: {
        nextId?: string;
        parentIdMap?: Map<string, string>;
        keepExternalParentIds?: boolean;
    }
) {
    const clip = buildTransferredClip(source);
    const originalParentId = clip.parentClipId;
    let nextParentId: string | undefined;

    if (originalParentId) {
        nextParentId = options?.parentIdMap?.get(originalParentId);
        if (!nextParentId && options?.keepExternalParentIds) {
            nextParentId = originalParentId;
        }
    }

    return {
        ...clip,
        id: options?.nextId ?? buildClipId(),
        createdAt,
        isPrimary,
        parentClipId: nextParentId,
        // Only the original waits to be heard.
        unheard: undefined,
    };
}

function cloneProjectClipsForCopy(clips: ClipVersion[], createdAt: number) {
    const nextIdBySourceId = new Map(
        clips.map((clip) => [clip.id, buildClipId()] as const)
    );

    return clips.map((clip, index) =>
        cloneClipForCopy({ clip }, createdAt + index, clip.isPrimary, {
            nextId: nextIdBySourceId.get(clip.id),
            parentIdMap: nextIdBySourceId,
        })
    );
}

function cloneLyricsForCopy(lyrics: SongIdea["lyrics"], baseTime: number) {
    if (!lyrics) return undefined;

    return {
        versions: lyrics.versions.map((version, versionIndex) => {
            const versionTime = baseTime + versionIndex;
            return {
                ...version,
                id: buildLyricsVersionId(),
                createdAt: versionTime,
                updatedAt: versionTime,
                document: {
                    lines: version.document.lines.map((line) => ({
                        ...line,
                        id: buildLyricsLineId(),
                        chords: line.chords.map((chord) => ({
                            ...chord,
                            id: buildChordPlacementId(),
                        })),
                    })),
                },
            };
        }),
    };
}

function cloneIdeaForCopy(idea: SongIdea, collectionId: string): SongIdea {
    const now = Date.now();

    if (idea.kind === "project") {
        return {
            ...idea,
            id: buildIdeaId(),
            collectionId,
            createdAt: now,
            lastActivityAt: now,
            clips: cloneProjectClipsForCopy(idea.clips, now),
            lyrics: cloneLyricsForCopy(idea.lyrics, now),
            chordPalette: idea.chordPalette ? idea.chordPalette.map((item) => ({ ...item })) : undefined,
            chordSheet: cloneChordSheet(idea.chordSheet),
            customTags: cloneCustomTags(idea.customTags),
        };
    }

    const sourceClip = idea.clips[0];
    return {
        ...idea,
        id: buildIdeaId(),
        collectionId,
        createdAt: now,
        lastActivityAt: now,
        clips: sourceClip ? [cloneClipForCopy({ clip: sourceClip, sourceIdea: idea }, now, true)] : [],
    };
}

function createStandaloneClipIdeaFromMove(source: ClipTransferSource, collectionId: string): SongIdea {
    const clip = buildTransferredClip(source);
    const standaloneIdea = source.sourceIdea?.kind === "clip" ? source.sourceIdea : null;

    return {
        // Its own id, never the take's: a sketch made from this clip keeps the idea
        // id, so a take moved out of it again would make a second idea with the
        // same id, and deleting one deleted both (audit 2026-11-02, 08 R2).
        id: buildIdeaId(),
        title: standaloneIdea?.title || clip.title,
        notes: standaloneIdea?.notes || clip.notes || "",
        status: "clip",
        completionPct: 0,
        kind: "clip",
        collectionId,
        photo: standaloneIdea?.photo,
        createdAt: standaloneIdea?.createdAt ?? clip.createdAt,
        importedAt: standaloneIdea?.importedAt ?? clip.importedAt,
        sourceCreatedAt: standaloneIdea?.sourceCreatedAt ?? clip.sourceCreatedAt,
        lastActivityAt: standaloneIdea?.lastActivityAt ?? clip.createdAt,
        clips: [{ ...clip, isPrimary: true, parentClipId: undefined }],
    };
}

function createStandaloneClipIdeaFromCopy(source: ClipTransferSource, collectionId: string): SongIdea {
    const now = Date.now();
    const clip = buildTransferredClip(source);
    const standaloneIdea = source.sourceIdea?.kind === "clip" ? source.sourceIdea : null;

    return {
        id: buildIdeaId(),
        title: standaloneIdea?.title || clip.title,
        notes: standaloneIdea?.notes || clip.notes || "",
        status: "clip",
        completionPct: 0,
        kind: "clip",
        collectionId,
        photo: standaloneIdea?.photo,
        createdAt: now,
        importedAt: standaloneIdea?.importedAt ?? clip.importedAt,
        sourceCreatedAt: standaloneIdea?.sourceCreatedAt ?? clip.sourceCreatedAt,
        lastActivityAt: now,
        clips: [cloneClipForCopy({ clip, sourceIdea: source.sourceIdea }, now, true)],
    };
}

function ensurePrimaryClip(clips: ClipVersion[]) {
    if (clips.length > 0 && !clips.some((clip) => clip.isPrimary)) {
        clips[0] = { ...clips[0], isPrimary: true };
    }
    return clips;
}

function repairDanglingClipParents(clips: ClipVersion[], removedClipIds: Iterable<string>) {
    const removedSet = new Set(removedClipIds);

    return clips.map((clip) =>
        clip.parentClipId && removedSet.has(clip.parentClipId)
            ? { ...clip, parentClipId: undefined }
            : clip
    );
}

function remapClipParentsForTarget(
    clips: ClipVersion[],
    allowedParentIds: Set<string>,
    parentIdMap?: Map<string, string>
) {
    return clips.map((clip) => {
        const originalParentId = clip.parentClipId;
        if (!originalParentId) {
            return clip;
        }

        const remappedParentId = parentIdMap?.get(originalParentId);
        if (remappedParentId) {
            return remappedParentId === originalParentId
                ? clip
                : { ...clip, parentClipId: remappedParentId };
        }

        if (allowedParentIds.has(originalParentId)) {
            return clip;
        }

        return { ...clip, parentClipId: undefined };
    });
}

function normalizeWorkspaceCollectionVisibility<T extends { collections: Array<{ id: string; ideasListState: { hiddenIdeaIds: string[]; hiddenDays: any[] } }>; ideas: SongIdea[] }>(
    workspace: T
): T {
    return {
        ...workspace,
        collections: workspace.collections.map((collection) => {
            const visibleIdeaIds = new Set(
                workspace.ideas
                    .filter((idea) => idea.collectionId === collection.id)
                    .map((idea) => idea.id)
            );

            return {
                ...collection,
                ideasListState: {
                    ...collection.ideasListState,
                    hiddenIdeaIds: collection.ideasListState.hiddenIdeaIds.filter((ideaId) =>
                        visibleIdeaIds.has(ideaId)
                    ),
                },
            };
        }),
    };
}

function buildIdeaRelocation(idea: SongIdea, workspaceId: string, collectionId = idea.collectionId) {
    return {
        ideaId: idea.id,
        workspaceId,
        collectionId,
        ideaKind: idea.kind === "project" ? "song" as const : "clip" as const,
        ideaTitle: idea.title,
    };
}

function buildClipRelocation(
    clip: ClipVersion,
    idea: SongIdea,
    workspaceId: string,
    collectionId = idea.collectionId
) {
    return {
        clipId: clip.id,
        ...buildIdeaRelocation(idea, workspaceId, collectionId),
    };
}

/** The fallback home: your own live workspace, never a parcel or an archive. */
function getFirstActiveWorkspaceId(workspaces: Workspace[], excludedWorkspaceId?: string) {
    return firstWritableWorkspaceId(workspaces, excludedWorkspaceId);
}

/**
 * Where an import may land: a collection in your own live workspace. A received
 * parcel takes imports only from the receive flow filling it (`intoReceivedParcel`);
 * an archive never does (its stub is replaced on unarchive — 12f F-H1).
 */
function findImportTargetWorkspace(
    workspaces: Workspace[],
    collectionId: string,
    options?: { intoReceivedParcel?: boolean }
): Workspace {
    const targetWorkspace = workspaces.find((workspace) =>
        workspace.collections.some((collection) => collection.id === collectionId)
    );
    if (!targetWorkspace) {
        throw new Error("Target collection not found.");
    }
    const parcelFill = !!options?.intoReceivedParcel && targetWorkspace.origin === "received";
    if (isReadOnlyWorkspace(targetWorkspace) && !parcelFill) {
        throw new Error("Target collection is read-only.");
    }
    return targetWorkspace;
}

function getCollectionDescendantIds(collections: Collection[], collectionId: string) {
    const ids = new Set<string>();
    const walk = (targetId: string) => {
        for (const collection of collections) {
            if (collection.parentCollectionId === targetId && !ids.has(collection.id)) {
                ids.add(collection.id);
                walk(collection.id);
            }
        }
    };
    walk(collectionId);
    return ids;
}

async function persistCurrentStoreSnapshot() {
    // Force the manifest/shadow snapshot after critical storage transitions so a crash cannot
    // leave disk files and persisted metadata describing different realities.
    await forceManifestWrite(buildPersistedAppStoreSnapshot(useStore.getState()));
}

/**
 * Before archive, unarchive or offload moves any file: make the LIBRARY durable, then the
 * shadow manifest. These used to write only the manifest, so a kill in the few seconds
 * before the debounced store write left the audio trashed while the library still pointed
 * at it (overnight check 2026-10-20). A failed flush throws, and the caller keeps every file.
 */
async function persistBeforeFileMoves() {
    await flushPersistedSnapshot();
    await persistCurrentStoreSnapshot();
}

const ARCHIVE_PACK_ATTEMPTS = 3;

/** What an archive package must hold: everything but derived waveform and duration
 *  data, which background hydration may refresh while the package is written. */
function archiveContentKey(workspace: Workspace): string {
    return JSON.stringify(workspace, (key, value) => (/waveform|duration/i.test(key) ? undefined : value));
}

function buildWorkspaceArchivalState(
    store: ReturnType<typeof useStore.getState>,
    archivedWorkspace: Workspace
) {
    const archivedIdeaIdSet = new Set(archivedWorkspace.ideas.map((idea) => idea.id));
    const workspaceId = archivedWorkspace.id;
    const selectedIdeaInWorkspace =
        !!store.selectedIdeaId && archivedIdeaIdSet.has(store.selectedIdeaId);
    const editingIdeaInWorkspace =
        !!store.editingIdeaId && archivedIdeaIdSet.has(store.editingIdeaId);
    const recordingIdeaInWorkspace =
        !!store.recordingIdeaId && archivedIdeaIdSet.has(store.recordingIdeaId);
    const quickNamingIdeaInWorkspace =
        !!store.quickNamingIdeaId && archivedIdeaIdSet.has(store.quickNamingIdeaId);
    const playerQueueTouchesWorkspace =
        store.playerQueue.some((item) => archivedIdeaIdSet.has(item.ideaId)) ||
        (!!store.playerTarget && archivedIdeaIdSet.has(store.playerTarget.ideaId));
    const inlineInWorkspace =
        !!store.inlineTarget && archivedIdeaIdSet.has(store.inlineTarget.ideaId);
    const selectedListIdeaIds = store.selectedListIdeaIds.filter((ideaId) => !archivedIdeaIdSet.has(ideaId));
    const clipClipboard = store.clipClipboard?.sourceWorkspaceId === workspaceId ? null : store.clipClipboard;
    const workspaces = store.workspaces.map((workspace) =>
        workspace.id === workspaceId ? archivedWorkspace : workspace
    );

    return {
        workspaces,
        activeWorkspaceId:
            store.activeWorkspaceId === workspaceId
                ? getFirstActiveWorkspaceId(workspaces, workspaceId)
                : store.activeWorkspaceId,
        selectedIdeaId: selectedIdeaInWorkspace ? null : store.selectedIdeaId,
        editingIdeaId: editingIdeaInWorkspace ? null : store.editingIdeaId,
        pendingPrimaryClipId:
            selectedIdeaInWorkspace || editingIdeaInWorkspace ? null : store.pendingPrimaryClipId,
        clipSelectionMode: selectedIdeaInWorkspace ? false : store.clipSelectionMode,
        selectedClipIds: selectedIdeaInWorkspace ? [] : store.selectedClipIds,
        listSelectionMode: selectedListIdeaIds.length > 0 ? store.listSelectionMode : false,
        selectedListIdeaIds,
        clipClipboard,
        movingClipId: selectedIdeaInWorkspace ? null : store.movingClipId,
        playerTarget: playerQueueTouchesWorkspace ? null : store.playerTarget,
        playerQueue: playerQueueTouchesWorkspace ? [] : store.playerQueue,
        playerQueueIndex: playerQueueTouchesWorkspace ? 0 : store.playerQueueIndex,
        playerShouldAutoplay: playerQueueTouchesWorkspace ? false : store.playerShouldAutoplay,
        playerPositionMs: playerQueueTouchesWorkspace ? 0 : store.playerPositionMs,
        playerDurationMs: playerQueueTouchesWorkspace ? 0 : store.playerDurationMs,
        playerIsPlaying: playerQueueTouchesWorkspace ? false : store.playerIsPlaying,
        inlineTarget: inlineInWorkspace ? null : store.inlineTarget,
        inlinePositionMs: inlineInWorkspace ? 0 : store.inlinePositionMs,
        inlineDurationMs: inlineInWorkspace ? 0 : store.inlineDurationMs,
        inlineIsPlaying: inlineInWorkspace ? false : store.inlineIsPlaying,
        recordingIdeaId: recordingIdeaInWorkspace ? null : store.recordingIdeaId,
        recordingParentClipId: recordingIdeaInWorkspace ? null : store.recordingParentClipId,
        recordingOverdubClipId: recordingIdeaInWorkspace ? null : store.recordingOverdubClipId,
        recordingGuideMixUri: recordingIdeaInWorkspace ? null : store.recordingGuideMixUri,
        recordingPunchInMs: recordingIdeaInWorkspace ? null : store.recordingPunchInMs,
        quickNamingIdeaId: quickNamingIdeaInWorkspace ? null : store.quickNamingIdeaId,
        quickNameModalVisible: quickNamingIdeaInWorkspace ? false : store.quickNameModalVisible,
    };
}

/** A paste never lands in a parcel or an archive, never moves anything out of one
 *  (Keep is how a parcel's songs become yours), and never copies an archive stub's
 *  audio-less clips. Copying out of a parcel is fine. */
function pasteAllowed(source: Workspace, target: Workspace, mode: "copy" | "move") {
    if (isReadOnlyWorkspace(target)) return false;
    if (source.isArchived) return false;
    if (mode === "move" && isReadOnlyWorkspace(source)) return false;
    return true;
}

/**
 * "Recover audio files": packages of workspaces that are gone, then audio files nothing
 * points at. It never replaces the library from the safety copy: that is its own,
 * asked-for restore (restoreLibraryFromSafetyCopy; audit 2026-11-02, 12e E-M1).
 */
async function recoverOrphanedAudioHoldingSlot(
    onProgress?: (phase: string, done: number, total: number) => void
): Promise<{ recoveredCount: number; restoredFromManifest: boolean; archivedWorkspacesRestored: number; orphanedClipsRecovered: number; warnings: string[] }> {
    const state = useStore.getState();
    const warnings: string[] = [];
    let archivedWorkspacesRestored = 0;
    let orphanedClipsRecovered = 0;

    // Phase 1: Restore any workspace archives found on disk
    onProgress?.("Scanning for workspace archives...", 0, 1);
    try {
        const archives = await findWorkspaceArchives();

        // Only packages whose workspace is gone (or is an empty live stand-in). An
        // archived workspace stays archived: its package is where the person put it,
        // and re-extracting it unasked doubled its storage (audit 12e E-M2).
        const existingWorkspaceIds = new Set(
            state.workspaces
                .filter((ws) => ws.ideas.length > 0 || (ws.isArchived && ws.archiveState))
                .map((ws) => ws.id)
        );

        const archivesToRestore = archives.filter(
            (a) => !existingWorkspaceIds.has(a.workspaceId)
        );

        for (let i = 0; i < archivesToRestore.length; i++) {
            const archive = archivesToRestore[i];
            onProgress?.(
                `Restoring workspace "${archive.workspaceTitle}"...`,
                i,
                archivesToRestore.length
            );

            try {
                const result = await restoreWorkspaceFromArchive(
                    archive.archiveUri,
                    (done, total) => {
                        onProgress?.(
                            `Restoring "${archive.workspaceTitle}" (${done}/${total} files)...`,
                            i,
                            archivesToRestore.length
                        );
                    }
                );

                // Add or replace the workspace in the store
                useStore.setState((store) => {
                    const existingIdx = store.workspaces.findIndex(
                        (ws) => ws.id === result.workspace.id
                    );

                    let updatedWorkspaces: Workspace[];
                    if (existingIdx >= 0) {
                        // Replace the empty/archived version with the full restored one
                        updatedWorkspaces = [...store.workspaces];
                        updatedWorkspaces[existingIdx] = result.workspace;
                    } else {
                        // Add as new workspace
                        updatedWorkspaces = [...store.workspaces, result.workspace];
                    }

                    return {
                        workspaces: updatedWorkspaces,
                        activeWorkspaceId: store.activeWorkspaceId ?? result.workspace.id,
                    };
                });

                archivedWorkspacesRestored++;
                warnings.push(...result.warnings);
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                warnings.push(`Failed to restore archive "${archive.workspaceTitle}": ${msg}`);
            }
        }
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        warnings.push(`Archive scan failed: ${msg}`);
    }

    // Phase 2: Recover orphaned audio files not covered by any workspace
    const freshState = useStore.getState();
    onProgress?.("Scanning for orphaned audio files...", 0, 1);
    const orphans = await findOrphanedAudioFiles(freshState.workspaces);

    if (orphans.length > 0) {
        const enrichedAll = await enrichOrphanedClips(orphans, (done, total) => {
            onProgress?.("Recovering orphaned audio...", done, total);
        });

        // A take whose placeholder idea survived goes back on that idea (the 0:00 card
        // the user already sees), not into a "Recovered —" copy.
        const { attachments, remaining: enriched } = matchOrphansToEmptyIdeas(
            enrichedAll,
            freshState.workspaces
        );
        if (attachments.length > 0) {
            useStore.setState((store) => ({
                workspaces: store.workspaces.map((ws) => {
                    const mine = attachments.filter((a) => a.workspaceId === ws.id);
                    if (mine.length === 0) return ws;
                    return {
                        ...ws,
                        ideas: ws.ideas.map((idea) => {
                            const attachment = mine.find((a) => a.ideaId === idea.id);
                            if (!attachment) return idea;
                            const clip: ClipVersion = {
                                id: attachment.clip.clipId,
                                title: idea.title,
                                isTitleAutoGenerated: true,
                                notes: "",
                                createdAt: attachment.clip.fileModifiedAt ?? idea.createdAt,
                                isPrimary: true,
                                audioUri: attachment.clip.audioUri,
                                durationMs: attachment.clip.durationMs,
                                waveformPeaks: attachment.clip.waveformPeaks,
                            };
                            return { ...idea, clips: [clip], lastActivityAt: Math.max(idea.lastActivityAt, clip.createdAt) };
                        }),
                    };
                }),
            }));
            orphanedClipsRecovered += attachments.length;
            warnings.push(`Re-attached ${attachments.length} take(s) to their ideas.`);
        }

        // Ensure we have a workspace and a "Recovered" collection
        const activeWs = freshState.workspaces.find((w) => w.id === freshState.activeWorkspaceId)
            ?? freshState.workspaces[0];

        if (activeWs && enriched.length > 0) {
            const recoveredTitle = i18n.t("defaults.recoveredCollection");
            // Match either language's name so recovery never splits across two collections.
            let recoveredCollection = activeWs.collections.find(
                (c) => c.title === recoveredTitle || c.title === "Recovered"
            );
            if (!recoveredCollection) {
                const collectionId = genId("collection");
                const now = Date.now();
                recoveredCollection = {
                    id: collectionId,
                    title: recoveredTitle,
                    workspaceId: activeWs.id,
                    parentCollectionId: null,
                    createdAt: now,
                    updatedAt: now,
                    ideasListState: { hiddenIdeaIds: [], hiddenDays: [] },
                    cover: nextCover(activeWs.collections.map((entry) => entry.cover), activeWs.id),
                };
                useStore.setState((store) => ({
                    workspaces: store.workspaces.map((ws) =>
                        ws.id === activeWs.id
                            ? { ...ws, collections: [...ws.collections, recoveredCollection!] }
                            : ws
                    ),
                }));
            }

            const recoveredIdeas = buildRecoveredIdeas(enriched, recoveredCollection.id);

            useStore.setState((store) => ({
                workspaces: store.workspaces.map((ws) =>
                    ws.id === activeWs.id
                        ? { ...ws, ideas: [...recoveredIdeas, ...ws.ideas] }
                        : ws
                ),
            }));

            orphanedClipsRecovered += recoveredIdeas.length;
        }
    }

    const recoveredCount = archivedWorkspacesRestored > 0
        ? useStore.getState().workspaces.reduce((sum, ws) => sum + ws.ideas.length, 0)
        : orphanedClipsRecovered;

    // Commit the recovered library durably. The raw restore write also re-arms the
    // write-authority gate when this session booted from a failed/damaged read.
    try {
        await persistRestoredAppStoreSnapshot(useStore.getState());
    } catch { /* the debounced persist still follows; the gate re-arms on its disk check */ }

    // Force manifest write after recovery to capture any newly restored data
    try {
        const freshState = useStore.getState();
        await forceManifestWrite(buildPersistedAppStoreSnapshot(freshState));
    } catch { /* non-critical */ }

    return { recoveredCount, restoredFromManifest: false, archivedWorkspacesRestored, orphanedClipsRecovered, warnings };
}

export const appActions = {
    addIdea: (collectionId: string) => {
        const state = useStore.getState();
        // The page's collection decides the workspace (08-R1), not the active one.
        const owner = locateCollection(state.workspaces, collectionId)?.workspace;
        const fallbackTitle = ensureUniqueIdeaTitle(
            buildDefaultIdeaTitle(),
            owner?.ideas.map((idea) => idea.title) ?? []
        );
        const createdId = state.addIdea(fallbackTitle, collectionId);

        if (!createdId) return;

        state.setSelectedIdeaId(createdId);
        state.setEditingIdeaId(createdId);
        state.setPendingPrimaryClipId(null);
        return createdId;
    },

    /** False when the collection can't take new work (gone, or read-only): the
     *  caller must not open the recorder. */
    quickRecordIdea: (collectionId: string): boolean => {
        // A take already holds the recorder: Record brings that take back (the caller
        // opens the recorder), it never makes a second shell or re-aims the take.
        if (takeHoldsRecorder()) return true;
        const state = useStore.getState();
        const owner = locateCollection(state.workspaces, collectionId)?.workspace;
        const fallbackTitle = ensureUniqueIdeaTitle(
            buildDefaultIdeaTitle(),
            owner?.ideas.map((idea) => idea.title) ?? []
        );
        const createdId = state.quickRecordIdea(fallbackTitle, collectionId);
        if (!createdId) return false;
        // A fresh quick take: no parent, and no layer set-up left from before.
        state.armRecording({ ideaId: createdId });
        return true;
    },

    /** The recorder was left without a take: drop the empty clip-kind idea that
     * quickRecordIdea created for it and forget the recording context. Safe to call
     * on every exit path (it is a no-op after a save or once a take exists), which
     * is what keeps the "00:00 idea" from ever reaching the collection. */
    discardEmptyRecordingIdea: () => {
        const state = useStore.getState();
        const recordingIdeaId = state.recordingIdeaId;
        if (!recordingIdeaId) return false;
        const owner = locateIdea(state.workspaces, recordingIdeaId)?.workspace;
        const before = owner?.ideas ?? [];
        const after = removeEmptyRecordingPlaceholder(before, recordingIdeaId);
        if (after === before) return false;
        state.updateIdeas((ideas) => removeEmptyRecordingPlaceholder(ideas, recordingIdeaId), {
            workspaceId: owner?.id,
        });
        state.clearRecordingContext();
        return true;
    },

    /** On the Shelf, and placed: the musician chose where it waits. */
    shelveIdeas: (ideaIds: string[]) => {
        if (ideaIds.length === 0) return;
        useShelfStore.getState().setAside(ideaIds.map((id) => ({ kind: "idea" as const, id })));
        useStore.getState().markIdeasPlaced(ideaIds);
    },

    /** Relocates a single idea to a different collection, possibly in a
     * different workspace. Used by the recording save flow's destination picker and Sort by
     * ear. It moves one idea, so unlike clipboard move/copy this never needs ID remapping
     * or descendant-collection handling. */
    relocateIdeaToCollection: (
        ideaId: string,
        sourceWorkspaceId: string,
        targetWorkspaceId: string,
        targetCollectionId: string
    ) => {
        // The save picker offers only writable places; this is the backstop.
        if (!isWritableWorkspaceId(useStore.getState().workspaces, targetWorkspaceId)) return;
        if (sourceWorkspaceId === targetWorkspaceId) {
            useStore.getState().updateIdeas((ideas) =>
                ideas.map((idea) =>
                    idea.id === ideaId ? { ...idea, collectionId: targetCollectionId, placedAt: Date.now() } : idea
                ),
                { workspaceId: ideaWorkspaceId(useStore.getState().workspaces, ideaId) }
            );
        } else {
            useStore.setState((store) => {
                const sourceWorkspace = store.workspaces.find((workspace) => workspace.id === sourceWorkspaceId);
                const movingIdea = sourceWorkspace?.ideas.find((idea) => idea.id === ideaId);
                if (!movingIdea) return store;

                const relocatedIdea = { ...movingIdea, collectionId: targetCollectionId, placedAt: Date.now() };
                const workspaces = store.workspaces.map((workspace) => {
                    if (workspace.id === sourceWorkspaceId) {
                        return { ...workspace, ideas: workspace.ideas.filter((idea) => idea.id !== ideaId) };
                    }
                    if (workspace.id === targetWorkspaceId) {
                        return { ...workspace, ideas: [relocatedIdea, ...workspace.ideas] };
                    }
                    return workspace;
                });
                return { workspaces, ...rehomeCompilations(workspaces, store.songbooks, store.setlists) };
            });
        }

        // Its history and its playlist places name the collection it lives in now.
        const moved = locateIdea(useStore.getState().workspaces, ideaId)?.idea;
        if (!moved || moved.collectionId !== targetCollectionId) return;
        const relocation = [buildIdeaRelocation(moved, targetWorkspaceId)];
        useStore.setState((store) => ({
            activityEvents: relocateActivityEvents(store.activityEvents, { ideas: relocation }),
            playlists: relocatePlaylists(store.playlists, { ideas: relocation }),
        }));
    },

    /** Move one loose clip into a sketch as its newest take: the paste-move, without
     *  touching what the person has on the clipboard. */
    moveClipIdeaIntoSketch: async (ideaId: string, sketchId: string): Promise<boolean> => {
        const state = useStore.getState();
        const found = locateIdea(state.workspaces, ideaId);
        if (found?.idea.kind !== "clip") return false;
        const { workspace: source, idea } = found;
        const held = state.clipClipboard;
        state.setClipClipboard({
            sourceWorkspaceId: source.id,
            sourceCollectionId: idea.collectionId,
            clipIds: [ideaId],
            mode: "move",
            itemType: "clip",
            from: "list",
        });
        try {
            return (await appActions.pasteClipboardToProject(sketchId)).length > 0;
        } finally {
            useStore.getState().setClipClipboard(held);
        }
    },

    importClipToCollection: (
        collectionId: string,
        payload: {
            title: string;
            audioUri: string;
            durationMs?: number;
            waveformPeaks?: number[];
            createdAt?: number;
            importedAt?: number;
            sourceCreatedAt?: number;
        },
        options?: { intoReceivedParcel?: boolean }
    ) => {
        const state = useStore.getState();
        const targetWorkspace = findImportTargetWorkspace(state.workspaces, collectionId, options);
        const ideaId = buildIdeaId();
        const clipId = buildClipId();
        const importedAt = payload.importedAt ?? Date.now();
        const createdAt = payload.createdAt ?? importedAt;

        const importedIdea: SongIdea = {
            id: ideaId,
            title: payload.title,
            notes: "",
            status: "clip",
            completionPct: 0,
            kind: "clip",
            collectionId,
            createdAt,
            importedAt,
            sourceCreatedAt: payload.sourceCreatedAt,
            // Importing is not editing — the clip's own date is its activity.
            lastActivityAt: createdAt,
            clips: [
                {
                    id: clipId,
                    title: payload.title,
                    notes: "",
                    createdAt,
                    importedAt,
                    sourceCreatedAt: payload.sourceCreatedAt,
                    isPrimary: true,
                    audioUri: payload.audioUri,
                    durationMs: payload.durationMs,
                    waveformPeaks: payload.waveformPeaks,
                },
            ],
        };

        useStore.setState((store) => ({
            workspaces: store.workspaces.map((workspace) =>
                workspace.id === targetWorkspace.id
                    ? { ...workspace, ideas: [importedIdea, ...workspace.ideas] }
                    : workspace
            ),
        }));
        state.logActivityEvents([
            {
                at: createdAt,
                workspaceId: targetWorkspace.id,
                collectionId,
                ideaId,
                ideaKind: "clip",
                ideaTitle: importedIdea.title,
                clipId,
                metric: "created",
                source: "import",
            },
        ]);
        state.markRecentlyAdded([ideaId]);
        return { ideaId, clipId };
    },

    /**
     * Batch import of individual clips into a collection in ONE store mutation.
     * Each imported clip used to be added via its own importClipToCollection call —
     * with a 200-clip import that was ~600 set()s (idea + activity + recently-added
     * per clip), each re-serializing the whole workspace shard and re-rendering the
     * list, which storms persist and freezes the UI. This collapses a chunk of imports
     * to a single idea mutation + one activity write + one recently-added mark.
     *
     * Returns {ideaId, clipId} in PAYLOAD order so callers can pair background
     * hydration by index. Prepends the batch reversed so on-screen order (newest
     * first) matches the old one-at-a-time behavior for same-timestamp ties.
     */
    importClipsToCollection: (
        collectionId: string,
        payloads: Array<{
            title: string;
            audioUri: string;
            durationMs?: number;
            waveformPeaks?: number[];
            createdAt?: number;
            importedAt?: number;
            sourceCreatedAt?: number;
        }>,
        options?: { intoReceivedParcel?: boolean }
    ): Array<{ ideaId: string; clipId: string }> => {
        if (payloads.length === 0) return [];
        const state = useStore.getState();
        const targetWorkspace = findImportTargetWorkspace(state.workspaces, collectionId, options);

        const created = payloads.map((payload) => {
            const ideaId = buildIdeaId();
            const clipId = buildClipId();
            const importedAt = payload.importedAt ?? Date.now();
            const createdAt = payload.createdAt ?? importedAt;
            const idea: SongIdea = {
                id: ideaId,
                title: payload.title,
                notes: "",
                status: "clip",
                completionPct: 0,
                kind: "clip",
                collectionId,
                createdAt,
                importedAt,
                sourceCreatedAt: payload.sourceCreatedAt,
                // Importing is not editing — the clip's own date is its activity.
                lastActivityAt: createdAt,
                clips: [
                    {
                        id: clipId,
                        title: payload.title,
                        notes: "",
                        createdAt,
                        importedAt,
                        sourceCreatedAt: payload.sourceCreatedAt,
                        isPrimary: true,
                        audioUri: payload.audioUri,
                        durationMs: payload.durationMs,
                        waveformPeaks: payload.waveformPeaks,
                    },
                ],
            };
            return { idea, ideaId, clipId };
        });

        // Reversed so the last-imported clip lands first (matches the old prepend loop).
        const newIdeasNewestFirst = created.map((entry) => entry.idea).reverse();
        useStore.setState((store) => ({
            workspaces: store.workspaces.map((workspace) =>
                workspace.id === targetWorkspace.id
                    ? { ...workspace, ideas: [...newIdeasNewestFirst, ...workspace.ideas] }
                    : workspace
            ),
        }));
        state.logActivityEvents(
            created.map((entry) => ({
                at: entry.idea.createdAt,
                workspaceId: targetWorkspace.id,
                collectionId,
                ideaId: entry.ideaId,
                ideaKind: "clip" as const,
                ideaTitle: entry.idea.title,
                clipId: entry.clipId,
                metric: "created" as const,
                source: "import" as const,
            }))
        );
        state.markRecentlyAdded(created.map((entry) => entry.ideaId));
        return created.map((entry) => ({ ideaId: entry.ideaId, clipId: entry.clipId }));
    },

    importProjectToCollection: (
        collectionId: string,
        payload: {
            title: string;
            createdAt?: number;
            importedAt?: number;
            sourceCreatedAt?: number;
            clips: Array<{
                title: string;
                audioUri: string;
                durationMs?: number;
                waveformPeaks?: number[];
                createdAt?: number;
                importedAt?: number;
                sourceCreatedAt?: number;
            }>;
        },
        options?: { intoReceivedParcel?: boolean }
    ) => {
        const state = useStore.getState();
        const targetWorkspace = findImportTargetWorkspace(state.workspaces, collectionId, options);
        if (payload.clips.length === 0) {
            throw new Error("No imported audio available for this song.");
        }

        const importedAt = payload.importedAt ?? Date.now();
        const createdAt = payload.createdAt ?? importedAt;
        const ideaId = buildIdeaId();
        const projectTitle = ensureUniqueIdeaTitle(
            payload.title,
            targetWorkspace.ideas.map((idea) => idea.title)
        );
        const clips = payload.clips.map((clip, index) => ({
            id: buildClipId(),
            title: clip.title,
            // A filename is not a chosen name — imports stay quiet until renamed.
            isTitleAutoGenerated: true,
            notes: "",
            createdAt: clip.createdAt ?? createdAt + index,
            importedAt: clip.importedAt ?? importedAt,
            sourceCreatedAt: clip.sourceCreatedAt,
            isPrimary: index === 0,
            audioUri: clip.audioUri,
            durationMs: clip.durationMs,
            waveformPeaks: clip.waveformPeaks,
        }));

        const importedIdea: SongIdea = {
            id: ideaId,
            title: projectTitle,
            // Arrived wearing a filename — not a chosen name.
            isTitleAutoGenerated: true,
            notes: "",
            status: "seed",
            completionPct: 0,
            kind: "project",
            collectionId,
            createdAt,
            importedAt,
            sourceCreatedAt: payload.sourceCreatedAt,
            // Importing is not editing — the clip's own date is its activity.
            lastActivityAt: createdAt,
            clips,
            lyrics: createEmptyProjectLyrics(),
        };

        useStore.setState((store) => ({
            workspaces: store.workspaces.map((workspace) =>
                workspace.id === targetWorkspace.id
                    ? { ...workspace, ideas: [importedIdea, ...workspace.ideas] }
                    : workspace
            ),
        }));
        state.logActivityEvents([
            {
                at: createdAt,
                workspaceId: targetWorkspace.id,
                collectionId,
                ideaId,
                ideaKind: "song",
                ideaTitle: importedIdea.title,
                clipId: clips[0]?.id ?? null,
                metric: "created",
                source: "import",
            },
        ]);
        state.markRecentlyAdded([ideaId]);
        return { ideaId, clipIds: clips.map((clip) => clip.id) };
    },

    importClipToProject: (
        projectId: string,
        payload: {
            title: string;
            audioUri: string;
            durationMs?: number;
            waveformPeaks?: number[];
            isPrimary?: boolean;
            createdAt?: number;
            importedAt?: number;
            sourceCreatedAt?: number;
        }
    ) => {
        const state = useStore.getState();
        const clipId = buildClipId();
        const importedAt = payload.importedAt ?? Date.now();
        const createdAt = payload.createdAt ?? importedAt;

        const written = state.updateIdeas((prev) =>
            prev.map((idea) => {
                if (idea.id !== projectId) return idea;

                const nextClips = payload.isPrimary
                    ? idea.clips.map((clip) => ({ ...clip, isPrimary: false }))
                    : idea.clips;

                const importedClip: ClipVersion = {
                    id: clipId,
                    title: payload.title,
                    notes: "",
                    createdAt,
                    importedAt,
                    sourceCreatedAt: payload.sourceCreatedAt,
                    isPrimary: payload.isPrimary ? true : nextClips.length === 0,
                    audioUri: payload.audioUri,
                    durationMs: payload.durationMs,
                    waveformPeaks: payload.waveformPeaks,
                };

                return {
                    ...idea,
                    clips: [importedClip, ...nextClips],
                };
            }),
            { workspaceId: ideaWorkspaceId(useStore.getState().workspaces, projectId) }
        );
        if (!written) throw new Error("This sketch can't take new takes.");
        state.logIdeaActivity(projectId, "updated", "import", clipId);
        state.markRecentlyAdded([clipId]);
        return clipId;
    },

    hydrateClipAudioMetadata: (
        workspaceId: string,
        ideaId: string,
        clipId: string,
        payload: { durationMs?: number; waveformPeaks?: number[]; detailedWaveformUnavailable?: boolean }
    ) => {
        if (
            !payload.durationMs &&
            !payload.waveformPeaks?.length &&
            payload.detailedWaveformUnavailable === undefined
        )
            return;

        useStore.setState((store) => {
            // No-op guard: re-marking a clip with what it already has must not
            // notify every library subscriber (a stuck give-up mark did, every
            // few seconds, at 130–370 ms a time — 2026-09-24).
            const existing = store.workspaces
                .find((workspace) => workspace.id === workspaceId)
                ?.ideas.find((idea) => idea.id === ideaId)
                ?.clips.find((clip) => clip.id === clipId);
            if (existing) {
                const nextDuration = payload.durationMs ?? existing.durationMs;
                const peaksLand = !!payload.waveformPeaks?.length;
                const nextUnavailable =
                    (payload.waveformPeaks?.length ?? 0) >= MANAGED_WAVEFORM_PEAK_COUNT
                        ? false
                        : payload.detailedWaveformUnavailable ?? existing.detailedWaveformUnavailable;
                if (
                    nextDuration === existing.durationMs &&
                    !peaksLand &&
                    nextUnavailable === existing.detailedWaveformUnavailable
                ) {
                    // The state object itself: zustand skips the notify only for that.
                    return store;
                }
            }
            return {
            workspaces: store.workspaces.map((workspace) => {
                if (workspace.id !== workspaceId) return workspace;

                return {
                    ...workspace,
                    ideas: workspace.ideas.map((idea) => {
                        if (idea.id !== ideaId) return idea;

                        return {
                            ...idea,
                            clips: idea.clips.map((clip) =>
                                clip.id !== clipId
                                    ? clip
                                    : {
                                          ...clip,
                                          durationMs: payload.durationMs ?? clip.durationMs,
                                          waveformPeaks: payload.waveformPeaks?.length ? payload.waveformPeaks : clip.waveformPeaks,
                                          // Only REAL (full-resolution) peaks landing means analysis succeeded —
                                          // clear any prior "gave up" mark. A sub-resolution placeholder write
                                          // (e.g. the exhaustion best-effort envelope) must NOT clear it; honor
                                          // the caller's explicit flag instead.
                                          detailedWaveformUnavailable:
                                              (payload.waveformPeaks?.length ?? 0) >= MANAGED_WAVEFORM_PEAK_COUNT
                                                  ? false
                                                  : payload.detailedWaveformUnavailable ?? clip.detailedWaveformUnavailable,
                                      }
                            ),
                        };
                    }),
                };
            }),
        };
        });
    },

    /**
     * Batched metadata hydration — apply many clips' duration/peaks in ONE store
     * mutation. Background hydration used to write per clip (200 full-workspace
     * re-serializations on a large import); this collapses a flush to one write.
     *
     * Reference-identity is load-bearing: planShardedWrite detects dirty shards by
     * object identity, so a workspace/idea/clip with no entry MUST be returned
     * unchanged, or every shard would re-serialize and a multi-workspace library
     * would regress. Entries are indexed into nested maps and only touched objects
     * are rebuilt.
     */
    hydrateClipsAudioMetadata: (entries: ClipMetadataEntry[]) => {
        useStore.setState((store) => {
            const next = applyClipMetadataBatch(store.workspaces, entries);
            // Reference-identity short-circuit: nothing relevant → don't touch the store
            // (avoids a needless notify + persist).
            // `{}` is NOT a no-op for zustand (it still assigns and notifies) —
            // returning the state itself is.
            return next === store.workspaces ? store : { workspaces: next };
        });
    },

    startClipOverdubRecording: async (
        ideaId: string,
        clipId: string,
        options?: {
            /** Punch-in point on the master's timeline. Snapped to the master's bar grid
             *  here (arm time) so the recording flow and the saved stem offset agree on
             *  one number. Omit/0 = classic full-length layer. */
            punchInMs?: number;
        }
    ) => {
        if (takeHoldsRecorder()) return null;
        await scheduleClipOverdubRerender(ideaId, clipId, { immediate: true });
        const state = useStore.getState();
        const match = findWorkspaceIdeaClip(state.workspaces, ideaId, clipId);
        if (!match) {
            throw new Error("Clip not found.");
        }

        const guideMixUri = getClipPlaybackUri(match.clip);
        if (!guideMixUri) {
            throw new Error("This clip does not have playable audio yet.");
        }

        const punchInMs = snapPunchInMsToGrid(
            options?.punchInMs ?? 0,
            match.clip.recordingGrid ?? null,
            getClipPlaybackDurationMs(match.clip) ?? match.clip.durationMs
        );

        // A take that already holds the recorder keeps its own destination; the caller
        // opens the recorder on it (audit 2026-11-02, 12d D-H2).
        if (
            !state.armRecording({
                ideaId,
                overdubClipId: clipId,
                guideMixUri,
                punchInMs: punchInMs > 0 ? punchInMs : null,
            })
        ) {
            return null;
        }

        return {
            ideaId,
            clipId,
            guideMixUri,
            punchInMs,
        };
    },

    rerenderClipOverdubMix: async (ideaId: string, clipId: string) => {
        return scheduleClipOverdubRerender(ideaId, clipId, { immediate: true, force: true });
    },

    attachRecordedOverdubStem: async (
        ideaId: string,
        clipId: string,
        payload: {
            audioUri: string;
            durationMs?: number;
            waveformPeaks?: number[];
            recordingGrid?: RecordingGrid;
            /** Where the stem sits on the master's timeline (punch-in point). Defaults
             *  to 0 — a classic from-the-top layer. */
            offsetMs?: number;
        },
        title?: string
    ) => {
        const state = useStore.getState();
        const match = findWorkspaceIdeaClip(state.workspaces, ideaId, clipId);
        if (!match) {
            throw new Error("Clip not found.");
        }

        const recordedOffsetMs = clampClipOverdubStemOffsetMs(
            payload.offsetMs ?? 0,
            match.clip.durationMs,
            payload.durationMs
        );
        const stem: ClipOverdubStem = {
            id: buildClipId(),
            title: title?.trim() || getDefaultOverdubStemTitle(match.clip),
            audioUri: payload.audioUri,
            gainDb: 0,
            offsetMs: recordedOffsetMs,
            recordedOffsetMs,
            tonePreset: "neutral",
            isMuted: false,
            durationMs: payload.durationMs,
            waveformPeaks: payload.waveformPeaks,
            recordingGrid: payload.recordingGrid,
            createdAt: Date.now(),
            color: assignNextOverdubStemColor(match.clip.overdub?.stems.length ?? 0),
        };

        // Attach the stem immediately and render the combined mix in the BACKGROUND.
        // Rendering a full-length mix takes seconds (it decodes and re-encodes the whole
        // master); awaiting it here made every layer save a silent multi-second wait.
        // Until the background render swaps in, playback keeps the previous rendered mix
        // (or the base take) — the render queue publishes the new mix and retires the old
        // file when it finishes, with the sheet's "updating…" indicator active throughout.
        state.addClipOverdubStem(ideaId, clipId, stem);
        state.logIdeaActivity(ideaId, "updated", "recording", clipId);
        // It waits for the recorder to measure where the layer belongs and then settles it
        // (settleClipOverdubMix): mixed first and moved after, it was made twice.
        state.setClipOverdubPreviewRenderActive(ideaId, clipId, true);
        void scheduleClipOverdubRerender(ideaId, clipId, { force: true, settleMs: LAYER_MEASURE_WITHIN_MS }).catch(
            (error) => {
                console.warn("Background overdub mix render failed after layer save", error);
                haptic.error(); // Vocabulary: failures fire error.
                toast(i18n.t("player.mixNotMade"), "alert-circle-outline");
            }
        );
        return stem.id;
    },

    adjustClipOverdubRootGain: async (ideaId: string, clipId: string, deltaDb: number) => {
        const state = useStore.getState();
        const match = findWorkspaceIdeaClip(state.workspaces, ideaId, clipId);
        if (!match) {
            throw new Error("Clip not found.");
        }

        const rootSettings = getClipOverdubRootSettings(match.clip);
        const nextGainDb = clampOverdubGainDb(rootSettings.gainDb + deltaDb);
        if (nextGainDb === rootSettings.gainDb) {
            return getClipPlaybackUri(match.clip) ?? null;
        }
        state.updateClipOverdubRoot(ideaId, clipId, {
            gainDb: nextGainDb,
        });
        await scheduleClipOverdubRerender(ideaId, clipId, { force: true });
    },

    toggleClipOverdubRootToneFlag: async (ideaId: string, clipId: string, flag: OverdubToneFlag) => {
        const state = useStore.getState();
        const match = findWorkspaceIdeaClip(state.workspaces, ideaId, clipId);
        if (!match) {
            throw new Error("Clip not found.");
        }

        const rootSettings = getClipOverdubRootSettings(match.clip);
        state.updateClipOverdubRoot(ideaId, clipId, {
            tonePreset: toggleToneFlag(rootSettings.tonePreset, flag),
        });
        await scheduleClipOverdubRerender(ideaId, clipId, { force: true });
    },

    adjustClipOverdubStemGain: async (ideaId: string, clipId: string, stemId: string, deltaDb: number) => {
        const { state, match, stem } = resolveOverdubStem(ideaId, clipId, stemId);

        const nextGainDb = clampOverdubGainDb(stem.gainDb + deltaDb);
        if (nextGainDb === stem.gainDb) {
            return getClipPlaybackUri(match.clip) ?? null;
        }
        state.updateClipOverdubStem(ideaId, clipId, stemId, {
            gainDb: nextGainDb,
        });
        await scheduleClipOverdubRerender(ideaId, clipId, { force: true });
    },

    nudgeClipOverdubStem: async (ideaId: string, clipId: string, stemId: string, deltaMs: number, settleMs?: number) => {
        const { state, match, stem } = resolveOverdubStem(ideaId, clipId, stemId);

        const nextOffsetMs = clampClipOverdubStemOffsetMs(
            stem.offsetMs + deltaMs,
            match.clip.durationMs,
            stem.durationMs
        );
        if (nextOffsetMs === stem.offsetMs) {
            return getClipPlaybackUri(match.clip) ?? null;
        }
        state.updateClipOverdubStem(ideaId, clipId, stemId, {
            offsetMs: nextOffsetMs,
        });
        await scheduleClipOverdubRerender(ideaId, clipId, { force: true, settleMs });
    },

    /** Leaving Line up: a mix still waiting for the layer to settle is made now. */
    settleClipOverdubMix: (ideaId: string, clipId: string) =>
        scheduleClipOverdubRerender(ideaId, clipId, { immediate: true }),

    /** Re-place a just-recorded layer where measurement says it was really played
     *  (services/layerSelfAlignment.ts). Moves its recorded place too, so Original
     *  returns here, not to the estimate. */
    placeRecordedOverdubStem: async (ideaId: string, clipId: string, stemId: string, offsetMs: number) => {
        const { state, match, stem } = resolveOverdubStem(ideaId, clipId, stemId);
        const nextOffsetMs = clampClipOverdubStemOffsetMs(offsetMs, match.clip.durationMs, stem.durationMs);
        if (nextOffsetMs === stem.offsetMs && nextOffsetMs === stem.recordedOffsetMs) {
            return;
        }
        // Moved by hand before the measurement was in: the hand wins.
        const untouched = stem.recordedOffsetMs == null || stem.offsetMs === stem.recordedOffsetMs;
        state.updateClipOverdubStem(ideaId, clipId, stemId, {
            ...(untouched ? { offsetMs: nextOffsetMs } : null),
            recordedOffsetMs: nextOffsetMs,
        });
        if (!untouched) return;
        await scheduleClipOverdubRerender(ideaId, clipId, { force: true });
    },

    renameClipOverdubStem: async (ideaId: string, clipId: string, stemId: string, title: string) => {
        const nextTitle = title.trim();
        if (!nextTitle) {
            return;
        }
        const { state, stem } = resolveOverdubStem(ideaId, clipId, stemId);
        if (nextTitle === stem.title) {
            return;
        }
        // Title only — the rendered mix is unaffected, so no re-render is scheduled.
        state.updateClipOverdubStem(ideaId, clipId, stemId, { title: nextTitle });
    },

    toggleClipOverdubStemMute: async (ideaId: string, clipId: string, stemId: string) => {
        const { state, stem } = resolveOverdubStem(ideaId, clipId, stemId);

        state.updateClipOverdubStem(ideaId, clipId, stemId, { isMuted: !stem.isMuted });
        await scheduleClipOverdubRerender(ideaId, clipId, { force: true });
    },

    toggleClipOverdubStemToneFlag: async (
        ideaId: string,
        clipId: string,
        stemId: string,
        flag: OverdubToneFlag
    ) => {
        const { state, stem } = resolveOverdubStem(ideaId, clipId, stemId);

        state.updateClipOverdubStem(ideaId, clipId, stemId, {
            tonePreset: toggleToneFlag(stem.tonePreset, flag),
        });
        await scheduleClipOverdubRerender(ideaId, clipId, { force: true });
    },

    removeClipOverdubStem: async (ideaId: string, clipId: string, stemId: string) => {
        const { state, stem } = resolveOverdubStem(ideaId, clipId, stemId);

        state.removeClipOverdubStem(ideaId, clipId, stemId);
        // Only a file nothing in the library still points at is trashed: if the write
        // didn't land, or a copied clip shares the layer, the file stays (overnight
        // check 2026-10-20: a layer removed from a clip outside the active workspace
        // used to lose its audio while the clip kept it).
        const unused = stem.audioUri
            ? filterUnreferencedManagedAudioUris([stem.audioUri], useStore.getState().workspaces)
            : [];
        if (unused.length > 0) {
            // Durably commit the removed stem reference before its file is trashed —
            // same flush-then-trash discipline as the clip/idea delete flows.
            try {
                await flushPersistedSnapshot();
                await deleteManagedAudioUris(unused);
            } catch (error) {
                console.warn("[DataSafety] Stem file kept — metadata was not durable.", error);
            }
        }
        await scheduleClipOverdubRerender(ideaId, clipId, { force: true });
    },

    /**
     * Merge several layers into ONE layer (founder, 2026-10-18): a harmony sung in
     * five spots becomes a single "Harmony" layer against the take. The merged
     * layer starts where the earliest picked layer starts and takes the first
     * picked layer's place in the order; each picked layer's level and tone are
     * baked in, so the take sounds the same. The picked layers' files go once the
     * merged layer is durable (flush, then trash).
     */
    mergeClipOverdubStems: async (ideaId: string, clipId: string, stemIds: string[], title: string) => {
        const state = useStore.getState();
        const match = findWorkspaceIdeaClip(state.workspaces, ideaId, clipId);
        if (!match) throw new Error("Clip not found.");
        const allStems = match.clip.overdub?.stems ?? [];
        const picked = allStems.filter((stem) => stemIds.includes(stem.id) && !!stem.audioUri);
        if (picked.length < 2) throw new Error("Pick at least two layers to merge.");

        const pickedIds = picked.map((stem) => stem.id);
        const { startMs, inputs } = buildMergeLayerInputs(picked);
        const rendered = await renderMixedFile({
            inputs,
            outputFileName: `${clipId}-merged-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        });
        let imported: Awaited<ReturnType<typeof importAudioAsset>>;
        try {
            imported = await importAudioAsset(
                {
                    uri: rendered.outputUri,
                    name: rendered.outputUri.split("/").pop() ?? `${clipId}-merged.m4a`,
                    mimeType: "audio/mp4",
                },
                `${clipId}-merged-${Date.now()}`,
                // User-blocking: the bench waits on it.
                { decodeMode: "interactive" }
            );
        } finally {
            await FileSystem.deleteAsync(rendered.outputUri, { idempotent: true }).catch(() => {});
        }

        const first = picked[0];
        const merged: ClipOverdubStem = {
            id: buildClipId(),
            title: title.trim() || first.title,
            audioUri: imported.audioUri,
            gainDb: 0,
            offsetMs: startMs,
            recordedOffsetMs: startMs,
            tonePreset: "neutral",
            isMuted: false,
            durationMs: imported.durationMs,
            waveformPeaks: imported.waveformPeaks,
            recordingGrid: first.recordingGrid,
            createdAt: Date.now(),
            color: first.color,
        };

        const latest = useStore.getState();
        latest.updateIdeas((ideas) =>
            ideas.map((idea) =>
                idea.id !== ideaId
                    ? idea
                    : {
                          ...idea,
                          clips: idea.clips.map((clip) => {
                              if (clip.id !== clipId || !clip.overdub) return clip;
                              const stems: ClipOverdubStem[] = [];
                              let placed = false;
                              for (const stem of clip.overdub.stems) {
                                  if (!pickedIds.includes(stem.id)) {
                                      stems.push(stem);
                                  } else if (!placed) {
                                      stems.push(merged);
                                      placed = true;
                                  }
                              }
                              if (!placed) stems.push(merged);
                              return { ...clip, overdub: { ...clip.overdub, stems } };
                          }),
                      }
            ),
            { workspaceId: ideaWorkspaceId(useStore.getState().workspaces, ideaId) }
        );
        latest.logIdeaActivity(ideaId, "updated", "recording", clipId);

        // Only files the library no longer points at (see removeClipOverdubStem).
        const oldUris = filterUnreferencedManagedAudioUris(
            picked.map((stem) => stem.audioUri!).filter(Boolean),
            useStore.getState().workspaces
        );
        try {
            await flushPersistedSnapshot();
            if (oldUris.length > 0) await deleteManagedAudioUris(oldUris);
        } catch (error) {
            console.warn("[DataSafety] Merged layers' files kept — metadata was not durable.", error);
        }
        await scheduleClipOverdubRerender(ideaId, clipId, { immediate: true, force: true });
        return merged.id;
    },

    /**
     * EQ › Save › Replace clip (founder, 2026-11-23: "overwriting would mean that the eq
     * changes would be saved over this clip, and from then on would be the 'flat'
     * setting, since its as if thats how the clip sounded when it was recorded").
     *
     * The take keeps everything that is the take's (its id, date, name, marks, sections,
     * grid, lyrics, its place in playlists); only its audio becomes the tuned render,
     * and its level and tone go back to flat. The recording it replaces goes to the
     * trash once the library is durable (the media law), unless another clip uses it.
     * A take with layers is not offered this: Combine bakes those.
     */
    bakeClipSoundIntoClip: async (ideaId: string, clipId: string) => {
        const state = useStore.getState();
        const match = findWorkspaceIdeaClip(state.workspaces, ideaId, clipId);
        if (!match) {
            throw new Error("Clip not found.");
        }
        if (match.clip.overdub?.stems?.length) {
            throw new Error("A take with layers is combined instead.");
        }
        const rootSettings = getClipOverdubRootSettings(match.clip);
        // Flat already: the take IS its recording, nothing to bake.
        if (rootSettings.gainDb === 0 && isTonePresetNeutral(rootSettings.tonePreset)) return;

        const imported = await importClipSoundRender(match.clip, clipId, "eq");

        const replacedFiles = Array.from(collectManagedClipAudioUris(match.clip));
        const now = Date.now();
        state.updateIdeas(
            (prev) =>
                prev.map((idea) =>
                    idea.id !== ideaId
                        ? idea
                        : {
                              ...idea,
                              lastActivityAt: now,
                              clips: idea.clips.map((clip) =>
                                  clip.id !== clipId
                                      ? clip
                                      : {
                                            ...clip,
                                            audioUri: imported.audioUri,
                                            sourceAudioUri: imported.audioUri,
                                            durationMs: imported.durationMs ?? clip.durationMs,
                                            waveformPeaks: imported.waveformPeaks ?? clip.waveformPeaks,
                                            // No layers, and the sound is in the file now: flat.
                                            overdub: undefined,
                                        }
                              ),
                          }
                ),
            { workspaceId: ideaWorkspaceId(useStore.getState().workspaces, ideaId) }
        );
        state.logIdeaActivity(ideaId, "updated", "audio-edit", clipId);
        trashFilesNoLongerUsed(replacedFiles, "EQ replace");
    },

    saveCombinedClipAsNewClip: async (
        ideaId: string,
        clipId: string,
        options?: {
            removeOriginalAfterExport?: boolean;
            /** The new clip's name; the combined title ("… Mix") when absent. */
            title?: string;
        }
    ) => {
        await scheduleClipOverdubRerender(ideaId, clipId, { immediate: true });
        const state = useStore.getState();
        const match = findWorkspaceIdeaClip(state.workspaces, ideaId, clipId);
        if (!match) {
            throw new Error("Clip not found.");
        }

        const playbackUri = getClipPlaybackUri(match.clip);
        if (!playbackUri) {
            throw new Error("This clip does not have a combined playback source yet.");
        }

        // With layers the rendered mix is the sound. Without, there is no mix (the take's
        // level and tone are live only), so it is rendered for this.
        const imported = match.clip.overdub?.stems?.length
            ? await importRenderAsClip(playbackUri, `${clipId}-flattened-${Date.now()}`)
            : await importClipSoundRender(match.clip, clipId, "flattened");

        const now = Date.now();
        const removeOriginalAfterExport = !!options?.removeOriginalAfterExport;
        const nextTitle = options?.title?.trim() || buildCombinedClipTitle(match.idea, match.clip);
        // "Replace" drops the source take from the library; its files (take, source,
        // rendered mix, every layer) used to stay on the phone with nothing pointing
        // at them. They go to the trash once the new library is durable.
        const trashReplacedTake = () => {
            if (removeOriginalAfterExport) trashFilesOfDroppedClips([match.clip], "Combine replace");
        };
        // A clip with older versions stacked under it keeps them: the mix takes the
        // replaced take's place in the stack (the in-place path below). Only a lone
        // clip becomes a fresh idea. Rebuilding the idea with just the mix used to
        // drop every older version from the library (2026-10-19).
        const hasOlderVersions = match.idea.clips.some((candidate) => candidate.id !== clipId);

        if (match.idea.kind === "clip" && !(removeOriginalAfterExport && hasOlderVersions)) {
            const nextIdeaId = removeOriginalAfterExport ? match.idea.id : buildIdeaId();
            const nextClipId = buildClipId();
            const flattenedIdea: SongIdea = {
                id: nextIdeaId,
                title: nextTitle,
                notes: match.idea.notes,
                status: "clip",
                completionPct: 0,
                kind: "clip",
                collectionId: match.idea.collectionId,
                createdAt: now,
                lastActivityAt: now,
                clips: [
                    {
                        id: nextClipId,
                        title: nextTitle,
                        notes: match.clip.notes,
                        createdAt: now,
                        isPrimary: true,
                        audioUri: imported.audioUri,
                        sourceAudioUri: imported.audioUri,
                        durationMs: imported.durationMs,
                        waveformPeaks: imported.waveformPeaks,
                        tags: cloneClipTags(match.clip.tags),
                        practiceMarkers: clonePracticeMarkers(match.clip.practiceMarkers),
                        sections: cloneClipSections(match.clip.sections),
                        analysis: cloneClipAnalysis(match.clip.analysis),
                        // The mix keeps the root take's timeline exactly: a layer schedules at a
                        // positive offset, and a negative one drops that much of the layer's head
                        // rather than extending the mix (native renderer, scheduleSegment path). The
                        // grid still describes this audio — dropping it cost every flattened clip its
                        // click, its bar ruler, and any later edit that wanted to preserve them.
                        recordingGrid: match.clip.recordingGrid
                            ? { ...match.clip.recordingGrid }
                            : undefined,
                    },
                ],
            };

            state.updateIdeas((prev) => {
                const remainingIdeas = removeOriginalAfterExport
                    ? prev.filter((idea) => idea.id !== ideaId)
                    : prev;
                return [flattenedIdea, ...remainingIdeas];
            }, { workspaceId: ideaWorkspaceId(useStore.getState().workspaces, ideaId) });
            state.markRecentlyAdded([nextIdeaId]);
            state.logActivityEvents([
                {
                    at: now,
                    workspaceId: match.workspace.id,
                    collectionId: flattenedIdea.collectionId,
                    ideaId: flattenedIdea.id,
                    ideaKind: "clip",
                    ideaTitle: flattenedIdea.title,
                    clipId: nextClipId,
                    metric: "created",
                    source: "audio-edit",
                },
            ]);

            trashReplacedTake();
            return { ideaId: flattenedIdea.id, clipId: nextClipId };
        }

        const flattenedClipId = buildClipId();
        state.updateIdeas((prev) =>
            prev.map((idea) => {
                if (idea.id !== ideaId) return idea;

                const remainingClips = removeOriginalAfterExport
                    ? idea.clips.filter((candidate) => candidate.id !== clipId)
                    : [...idea.clips];
                const sourceWasPrimary = !!idea.clips.find((candidate) => candidate.id === clipId)?.isPrimary;
                const noPrimaryRemaining = !remainingClips.some((candidate) => candidate.isPrimary);

                const flattenedClip: ClipVersion = {
                    id: flattenedClipId,
                    title: nextTitle,
                    notes: match.clip.notes,
                    createdAt: now,
                    isPrimary: removeOriginalAfterExport && (sourceWasPrimary || noPrimaryRemaining),
                    parentClipId: removeOriginalAfterExport ? match.clip.parentClipId : clipId,
                    audioUri: imported.audioUri,
                    sourceAudioUri: imported.audioUri,
                    durationMs: imported.durationMs,
                    waveformPeaks: imported.waveformPeaks,
                    tags: cloneClipTags(match.clip.tags),
                    practiceMarkers: clonePracticeMarkers(match.clip.practiceMarkers),
                    sections: cloneClipSections(match.clip.sections),
                    analysis: cloneClipAnalysis(match.clip.analysis),
                    // Same performance, same page: the flattened mix keeps the
                    // source take's lyrics stamp (it stays within this sketch).
                    lyricsVersionId: match.clip.lyricsVersionId,
                    // The mix keeps the root take's timeline exactly: a layer schedules at a
                    // positive offset, and a negative one drops that much of the layer's head
                    // rather than extending the mix (native renderer, scheduleSegment path). The
                    // grid still describes this audio — dropping it cost every flattened clip its
                    // click, its bar ruler, and any later edit that wanted to preserve them.
                    recordingGrid: match.clip.recordingGrid
                        ? { ...match.clip.recordingGrid }
                        : undefined,
                };

                const repairedRemainingClips =
                    removeOriginalAfterExport
                        ? remainingClips.map((candidate) =>
                              candidate.parentClipId === clipId
                                  ? { ...candidate, parentClipId: flattenedClipId }
                                  : candidate
                          )
                        : remainingClips;

                const nextIdea = {
                    ...idea,
                    // A clip idea is named by the take on top of its stack.
                    title: idea.kind === "clip" && sourceWasPrimary ? nextTitle : idea.title,
                    lastActivityAt: now,
                    clips: [flattenedClip, ...repairedRemainingClips],
                };

                if (!nextIdea.clips.some((candidate) => candidate.isPrimary) && nextIdea.clips[0]) {
                    nextIdea.clips[0] = { ...nextIdea.clips[0], isPrimary: true };
                }

                return nextIdea;
            }),
            { workspaceId: ideaWorkspaceId(useStore.getState().workspaces, ideaId) }
        );
        state.markRecentlyAdded([flattenedClipId]);
        state.logIdeaActivity(ideaId, "updated", "audio-edit", flattenedClipId);
        trashReplacedTake();

        return { ideaId, clipId: flattenedClipId };
    },

    saveEditIdea: (id: string, nextTitle: string) => {
        const state = useStore.getState();
        state.renameIdea(id, nextTitle);
        state.setEditingIdeaId(null);
    },

    reorderClipsInSelectedIdea: (clips: ClipVersion[]) => {
        const state = useStore.getState();
        if (!state.selectedIdeaId) return;
        state.updateIdeas((prev) => prev.map((i) => (i.id === state.selectedIdeaId ? { ...i, clips } : i)), { workspaceId: ideaWorkspaceId(useStore.getState().workspaces, state.selectedIdeaId) });
    },

    markBestClip: (clipId: string) => {
        const state = useStore.getState();
        if (!state.selectedIdeaId) return;
        state.updateIdeas((p) =>
            p.map((i) =>
                i.id !== state.selectedIdeaId
                    ? i
                    : { ...i, clips: i.clips.map((c) => ({ ...c, isPrimary: c.id === clipId })) }
            ),
            { workspaceId: ideaWorkspaceId(useStore.getState().workspaces, state.selectedIdeaId) }
        );
    },

    setIdeaStatus: (status: IdeaStatus) => {
        const state = useStore.getState();
        const selectedIdea = locateIdea(state.workspaces, state.selectedIdeaId)?.idea;
        if (!selectedIdea || selectedIdea.kind !== "project") return;

        let completionPct = 0;
        if (status === "song") completionPct = 75;
        if (status === "stem") completionPct = 50;
        if (status === "sprout") completionPct = 25;

        state.updateIdeas((prev) => prev.map((i) => (i.id === selectedIdea.id ? { ...i, status, completionPct, finishedAt: finishedAtFor(i, status) } : i)), { preserveActivity: true, workspaceId: ideaWorkspaceId(useStore.getState().workspaces, selectedIdea.id) });
    },

    setIdeaCompletion: (completionPct: number) => {
        const state = useStore.getState();
        const selectedIdea = locateIdea(state.workspaces, state.selectedIdeaId)?.idea;
        if (!selectedIdea || selectedIdea.kind !== "project") return;

        const stepped = Math.max(0, Math.min(100, Math.round(completionPct / 5) * 5));
        let status: IdeaStatus = "seed";
        if (stepped >= 75) status = "song";
        else if (stepped >= 50) status = "stem";
        else if (stepped >= 25) status = "sprout";

        state.updateIdeas((prev) => prev.map((i) => (i.id === selectedIdea.id ? { ...i, completionPct: stepped, status, finishedAt: finishedAtFor(i, status) } : i)), { preserveActivity: true, workspaceId: ideaWorkspaceId(useStore.getState().workspaces, selectedIdea.id) });
    },

    /** `ideaId`: the idea the notes editor opened on (it may no longer be selected). */
    setIdeaNotes: (notes: string, ideaId?: string) => {
        const state = useStore.getState();
        const targetId = ideaId ?? state.selectedIdeaId;
        if (!targetId) return;
        const selectedIdea = locateIdea(state.workspaces, targetId)?.idea;
        if (!selectedIdea || selectedIdea.notes === notes) return;

        state.updateIdeas((prev) => prev.map((i) => (i.id === targetId ? { ...i, notes } : i)), { workspaceId: ideaWorkspaceId(useStore.getState().workspaces, targetId) });

        if (selectedIdea.kind === "project") {
            state.logIdeaActivity(selectedIdea.id, "updated", "song-save");
        }
    },

    saveProjectLyrics: (projectId: string, text: string, textDirection: ContentDirection = "auto") => {
        const state = useStore.getState();
        state.updateIdeas((prev) =>
            prev.map((idea) => {
                if (idea.id !== projectId || idea.kind !== "project") return idea;

                const versions = idea.lyrics?.versions ?? [];
                const latestVersion = versions[versions.length - 1];
                const nextDocument = lyricsTextToDocument(text, latestVersion?.document);

                if (!latestVersion) {
                    return {
                        ...idea,
                        lyrics: { versions: [createLyricsVersion(nextDocument, textDirection)] },
                    };
                }

                // The latest version is always the living draft — edits land in
                // place, even after a take stamps it (softened 2026-08-10: no
                // auto-fork). The take keeps its honesty another way: readers
                // compare the version's updatedAt against the take's createdAt
                // and mark the words as edited-since-take.
                const nextVersion = {
                    ...latestVersion,
                    updatedAt: Date.now(),
                    textDirection,
                    document: nextDocument,
                };

                return {
                    ...idea,
                    lyrics: {
                        versions: [...versions.slice(0, -1), nextVersion],
                    },
                };
            }),
            { workspaceId: ideaWorkspaceId(useStore.getState().workspaces, projectId) }
        );
        state.logIdeaActivity(projectId, "updated", "lyrics-save");
    },

    saveProjectLyricsAsNewVersion: (projectId: string, text: string, baseDocument?: LyricsDocument, textDirection: ContentDirection = "auto") => {
        const state = useStore.getState();
        state.updateIdeas((prev) =>
            prev.map((idea) => {
                if (idea.id !== projectId || idea.kind !== "project") return idea;

                const versions = idea.lyrics?.versions ?? [];
                const latestVersion = versions[versions.length - 1];
                // Carry chords forward from the version the draft was based on (when
                // provided) so charting an older version and forking it keeps its chart.
                const nextDocument = lyricsTextToDocument(text, baseDocument ?? latestVersion?.document);

                return {
                    ...idea,
                    lyrics: {
                        versions: [...versions, createLyricsVersion(nextDocument, textDirection)],
                    },
                };
            }),
            { workspaceId: ideaWorkspaceId(useStore.getState().workspaces, projectId) }
        );
        state.logIdeaActivity(projectId, "updated", "lyrics-save");
    },

    /** Adds a new chord (no id) or updates an existing one (with id) on a lyric
     * line, and records it in the song's quick-insert palette. */
    upsertChordPlacement: (
        projectId: string,
        versionId: string,
        lineId: string,
        input: ChordParts & { at: number; id?: string }
    ) => {
        const display = buildChordDisplay(input);
        if (!display) return;
        const now = Date.now();
        const state = useStore.getState();
        state.updateIdeas((prev) =>
            prev.map((idea) => {
                if (idea.id !== projectId || idea.kind !== "project") return idea;

                let placement: ChordPlacement | null = null;
                const withChord = updateLyricsLineInVersion(idea, versionId, lineId, (line) => {
                    const graphemeAt = clampChordIndex(input.at, graphemeCount(line.text));
                    const at = graphemeIndexToStringIndex(line.text, graphemeAt);
                    const existing = input.id ? line.chords.find((chord) => chord.id === input.id) : undefined;
                    placement = {
                        id: input.id ?? buildChordPlacementId(),
                        chord: display,
                        at,
                        graphemeAt,
                        root: input.root,
                        accidental: input.accidental,
                        quality: input.quality,
                        extension: input.extension,
                        bassRoot: input.bassRoot,
                        bassAccidental: input.bassAccidental,
                        customSuffix: input.customSuffix,
                        createdAt: existing?.createdAt ?? now,
                        updatedAt: now,
                    };
                    const chords = existing
                        ? line.chords.map((chord) => (chord.id === input.id ? placement! : chord))
                        : [...line.chords, placement!];
                    return { ...line, chords };
                });

                if (!placement) return idea;
                return {
                    ...withChord,
                    chordPalette: recordChordInPalette(idea.chordPalette, placement, buildChordPaletteId(), now),
                };
            }),
            { workspaceId: ideaWorkspaceId(useStore.getState().workspaces, projectId) }
        );
        state.logIdeaActivity(projectId, "updated", "lyrics-save");
    },

    /** Repositions a chord's character anchor (used on drag-end). */
    moveChordPlacement: (
        projectId: string,
        versionId: string,
        lineId: string,
        chordId: string,
        at: number
    ) => {
        const now = Date.now();
        useStore.getState().updateIdeas((prev) =>
            prev.map((idea) => {
                if (idea.id !== projectId || idea.kind !== "project") return idea;
                return updateLyricsLineInVersion(idea, versionId, lineId, (line) => ({
                    ...line,
                    chords: line.chords.map((chord) =>
                        chord.id === chordId
                            ? {
                                ...chord,
                                graphemeAt: clampChordIndex(at, graphemeCount(line.text)),
                                at: graphemeIndexToStringIndex(line.text, at),
                                updatedAt: now,
                              }
                            : chord
                    ),
                }));
            }),
            { workspaceId: ideaWorkspaceId(useStore.getState().workspaces, projectId) }
        );
    },

    removeChordPlacement: (projectId: string, versionId: string, lineId: string, chordId: string) => {
        useStore.getState().updateIdeas((prev) =>
            prev.map((idea) => {
                if (idea.id !== projectId || idea.kind !== "project") return idea;
                return updateLyricsLineInVersion(idea, versionId, lineId, (line) => ({
                    ...line,
                    chords: line.chords.filter((chord) => chord.id !== chordId),
                }));
            }),
            { workspaceId: ideaWorkspaceId(useStore.getState().workspaces, projectId) }
        );
    },

    /** Replaces a song's standalone block chord chart. An empty sheet (no
     * sections) is stored as undefined to keep the idea clean. */
    setSongChordSheet: (projectId: string, sheet: ChordSheet) => {
        const state = useStore.getState();
        state.updateIdeas((prev) =>
            prev.map((idea) => {
                if (idea.id !== projectId || idea.kind !== "project") return idea;
                const next =
                    sheet.sections.length > 0 ? { ...sheet, updatedAt: Date.now() } : undefined;
                return { ...idea, chordSheet: next };
            }),
            { workspaceId: ideaWorkspaceId(useStore.getState().workspaces, projectId) }
        );
        state.logIdeaActivity(projectId, "updated", "lyrics-save");
    },

    /** Records a chord into the song's quick-insert palette (used when picking a
     * chord into a chord-sheet measure). */
    recordSongChord: (projectId: string, parts: ChordParts) => {
        const display = buildChordDisplay(parts);
        if (!display) return;
        const now = Date.now();
        const chord: ChordPlacement = { id: "", chord: display, at: 0, ...parts };
        useStore.getState().updateIdeas((prev) =>
            prev.map((idea) =>
                idea.id === projectId && idea.kind === "project"
                    ? {
                          ...idea,
                          chordPalette: recordChordInPalette(idea.chordPalette, chord, buildChordPaletteId(), now),
                      }
                    : idea
            ),
            { workspaceId: ideaWorkspaceId(useStore.getState().workspaces, projectId) }
        );
    },

    /** Finishes a Lyrics Pad "Add to Song" navigate-and-pick flow: adds each pending
     * page as its own new lyrics version on the chosen song, then clears the picker. */
    completeSongTargetPicking: (songId: string) => {
        const state = useStore.getState();
        const picker = state.songTargetPicker;
        if (!picker) return { count: 0, songTitle: "" };

        const notesToAdd = state.notes.filter((note) => picker.noteIds.includes(note.id));
        // A page's title is its name, not a lyric line (founder, 2026-11-30): the words
        // go in alone (a page that is only a title gives that).
        const texts = notesToAdd
            .map((note) => ({ note, text: note.body.trim() || note.title.trim() }))
            .filter((entry): entry is { note: Note; text: string } => !!entry.text);
        let addedCount = 0;
        // A loose clip given pages becomes a sketch (founder, 2026-11-30): the first page
        // is its lyrics v1, the clip its take. A machine-named clip takes the page's name.
        const target = state.workspaces.flatMap((workspace) => workspace.ideas).find((idea) => idea.id === songId);
        if (target?.kind === "clip" && texts.length > 0) {
            const first = texts[0]!;
            const named = !target.isTitleAutoGenerated && !looksMachineNamed(target.title);
            const pageName = first.note.title.trim();
            const takesPageName = !named && !!pageName;
            const grown = appActions.saveRecordedClipAsSketch(songId, {
                lyricsText: first.text,
                title: takesPageName ? pageName : target.title,
                titleIsName: named || !!pageName,
                stampTakes: false,
            });
            if (grown) {
                addedCount += 1;
                state.logIdeaActivity(songId, "updated", "lyrics-save");
                texts.shift();
            } else {
                texts.length = 0;
            }
        }
        texts.forEach(({ text }) => {
            appActions.saveProjectLyricsAsNewVersion(songId, text);
            addedCount += 1;
        });

        const songTitle =
            useStore.getState().workspaces.flatMap((workspace) => workspace.ideas).find((idea) => idea.id === songId)
                ?.title ?? "that song";
        state.cancelSongTargetPicking();
        return { count: addedCount, songTitle };
    },

    deleteProjectLyricsVersion: (projectId: string, versionId: string) => {
        appActions.deleteProjectLyricsVersions(projectId, [versionId]);
    },

    deleteProjectLyricsVersions: (projectId: string, versionIds: string[]) => {
        const state = useStore.getState();
        if (versionIds.length === 0) return;
        state.updateIdeas((prev) =>
            prev.map((idea) => {
                if (idea.id !== projectId || idea.kind !== "project") return idea;
                return {
                    ...idea,
                    lyrics: {
                        versions: (idea.lyrics?.versions ?? []).filter((version) => !versionIds.includes(version.id)),
                    },
                };
            }),
            { workspaceId: ideaWorkspaceId(useStore.getState().workspaces, projectId) }
        );
    },

    deleteSelectedIdea: (preserveSelection: boolean = false) => {
        const state = useStore.getState();
        if (!state.selectedIdeaId) return;
        // Wherever the idea lives: a draft grown from a clip in a visited collection,
        // the player's queue or a parcel is not in the active workspace, and the old
        // active-only lookup fell through to deleteIdea, deleting the clip and every
        // version (data-safety audit 12a A-H1, 12b B-H1).
        const owner = locateIdea(state.workspaces, state.selectedIdeaId);
        const selectedIdea = owner?.idea;
        if (owner && isReadOnlyWorkspace(owner.workspace)) {
            console.warn("[DataSafety] Refused delete in a read-only workspace.");
        } else if (selectedIdea?.isDraft && selectedIdea.draftFromClipIdea) {
            // "Make sketch" discarded: the idea goes back to being the clip it
            // was, in place — same id, same activity, nothing was saved.
            state.updateIdeas(
                (prev) => prev.map((idea) => (idea.id === selectedIdea.id ? revertDraftToClipIdea(idea) : idea)),
                { preserveActivity: true, workspaceId: ideaWorkspaceId(useStore.getState().workspaces, selectedIdea.id) }
            );
        } else if (selectedIdea?.isDraft && selectedIdea.clips.length > 0) {
            // Discarding a draft gathered from clips: the clips go back to the
            // collection as their own ideas so nothing is lost.
            appActions.dissolveSketch(selectedIdea.id);
        } else if (selectedIdea) {
            // An empty draft or a real idea. Never an id we couldn't find: that
            // would delete whatever happens to match it elsewhere.
            state.deleteIdea(selectedIdea.id);
        }

        if (!preserveSelection) {
            state.cancelClipSelection();
            state.setPendingPrimaryClipId(null);
        }
        state.setSelectedIdeaId(null);
    },

    /** Deletes the selected takes into Recently deleted; returns its record ids (for Undo). */
    deleteSelectedClips: (): string[] => {
        const state = useStore.getState();
        if (!state.selectedIdeaId || state.selectedClipIds.length === 0) return [];
        const selectedClipIds = new Set(state.selectedClipIds);
        let audioUrisToDelete: string[] = [];
        let kept: DeletedItem | null = null;

        const owner = locateIdea(state.workspaces, state.selectedIdeaId);
        if (!owner || isReadOnlyWorkspace(owner.workspace)) return [];
        const ownerWorkspaceId = owner.workspace.id;
        useStore.setState((store) => {
            let removedIdeaClips: ClipVersion[] = [];
            const sourceIdea = locateIdea(store.workspaces, store.selectedIdeaId ?? "")?.idea;
            const nextWorkspaces = store.workspaces.map((workspace) => {
                if (workspace.id !== ownerWorkspaceId) return workspace;
                return {
                    ...workspace,
                    ideas: workspace.ideas.map((idea) => {
                        if (idea.id !== store.selectedIdeaId) return idea;
                        removedIdeaClips = idea.clips.filter((clip) => selectedClipIds.has(clip.id));
                        const kept = repairDanglingClipParents(
                            idea.clips.filter((clip) => !selectedClipIds.has(clip.id)),
                            selectedClipIds
                        );
                        if (kept.length > 0 && !kept.some((clip) => clip.isPrimary)) {
                            kept[0] = { ...kept[0], isPrimary: true };
                        }
                        return { ...idea, clips: kept, lastActivityAt: Date.now() };
                    }),
                };
            });

            if (removedIdeaClips.length === 0) {
                return store;
            }

            audioUrisToDelete = filterUnreferencedManagedAudioUris(
                removedIdeaClips.flatMap((clip) =>
                    Array.from(
                        collectManagedIdeaAudioUris({
                            id: "deleted-clips",
                            title: "",
                            notes: "",
                            status: "clip",
                            completionPct: 0,
                            kind: "clip",
                            collectionId: "",
                            createdAt: 0,
                            lastActivityAt: 0,
                            clips: [clip],
                        })
                    )
                ),
                nextWorkspaces
            );

            kept = sourceIdea ? captureDeletedTakes(store, ownerWorkspaceId, sourceIdea, removedIdeaClips) : null;
            return {
                ...buildRuntimeCleanupPatch(store, {
                    nextWorkspaces,
                    removedClipIds: removedIdeaClips.map((clip) => clip.id),
                }),
                workspaces: nextWorkspaces,
                activityEvents: store.activityEvents.filter(
                    (event) => !event.clipId || !selectedClipIds.has(event.clipId)
                ),
                playlists: store.playlists.map((playlist) => ({
                    ...playlist,
                    items: playlist.items.filter(
                        (item) => !item.clipId || !selectedClipIds.has(item.clipId)
                    ),
                })),
                ...(kept ? { recentlyDeleted: [kept, ...store.recentlyDeleted] } : null),
            };
        });
        // Durably commit the metadata change before trashing files (see flushPersistedSnapshot).
        // The takes wait in Recently deleted; their files in the trash as long.
        void flushPersistedSnapshot()
            .then(() =>
                deleteManagedAudioUris(
                    filterUnreferencedManagedAudioUris(audioUrisToDelete, useStore.getState().workspaces)
                )
            )
            .catch((error) => {
                console.warn("[DataSafety] Media deletion skipped because metadata was not durable.", error);
            });
        const keptItem = kept as DeletedItem | null;
        return keptItem ? [keptItem.id] : [];
    },

    // Remove one clip from an idea by id, anywhere (not tied to the active
    // workspace or the selection). Mirrors deleteSelectedClips' safety: repairs
    // dangling overdub parents, reassigns primary, and trashes now-unreferenced
    // audio only after the metadata change is durable. Callers must ensure this
    // is NOT the idea's last clip — deleting the last clip empties the idea, so
    // route that through deleteIdea instead.
    deleteClipFromIdea: (ideaId: string, clipId: string): string[] => {
        // Never item by item inside a parcel or an archive (decision B).
        const owner = locateIdea(useStore.getState().workspaces, ideaId);
        if (owner && isReadOnlyWorkspace(owner.workspace)) return [];
        const removedClipIdSet = new Set([clipId]);
        let audioUrisToDelete: string[] = [];
        let kept: DeletedItem | null = null;

        useStore.setState((store) => {
            let removedClips: ClipVersion[] = [];
            const nextWorkspaces = store.workspaces.map((workspace) => {
                if (!workspace.ideas.some((idea) => idea.id === ideaId)) return workspace;
                return {
                    ...workspace,
                    ideas: workspace.ideas.map((idea) => {
                        if (idea.id !== ideaId) return idea;
                        removedClips = idea.clips.filter((clip) => clip.id === clipId);
                        const kept = repairDanglingClipParents(
                            idea.clips.filter((clip) => clip.id !== clipId),
                            removedClipIdSet
                        );
                        if (kept.length > 0 && !kept.some((clip) => clip.isPrimary)) {
                            kept[0] = { ...kept[0], isPrimary: true };
                        }
                        return { ...idea, clips: kept, lastActivityAt: Date.now() };
                    }),
                };
            });

            if (removedClips.length === 0) {
                return store;
            }

            audioUrisToDelete = filterUnreferencedManagedAudioUris(
                removedClips.flatMap((clip) =>
                    Array.from(
                        collectManagedIdeaAudioUris({
                            id: "deleted-clip",
                            title: "",
                            notes: "",
                            status: "clip",
                            completionPct: 0,
                            kind: "clip",
                            collectionId: "",
                            createdAt: 0,
                            lastActivityAt: 0,
                            clips: [clip],
                        })
                    )
                ),
                nextWorkspaces
            );

            const source = locateIdea(store.workspaces, ideaId);
            kept = source ? captureDeletedTakes(store, source.workspace.id, source.idea, removedClips) : null;
            return {
                ...buildRuntimeCleanupPatch(store, {
                    nextWorkspaces,
                    removedClipIds: [clipId],
                }),
                workspaces: nextWorkspaces,
                activityEvents: store.activityEvents.filter(
                    (event) => !event.clipId || event.clipId !== clipId
                ),
                playlists: store.playlists.map((playlist) => ({
                    ...playlist,
                    items: playlist.items.filter((item) => !item.clipId || item.clipId !== clipId),
                })),
                ...(kept ? { recentlyDeleted: [kept, ...store.recentlyDeleted] } : null),
            };
        });

        void flushPersistedSnapshot()
            .then(() =>
                deleteManagedAudioUris(
                    filterUnreferencedManagedAudioUris(audioUrisToDelete, useStore.getState().workspaces)
                )
            )
            .catch((error) => {
                console.warn("[DataSafety] Media deletion skipped because metadata was not durable.", error);
            });
        const keptItem = kept as DeletedItem | null;
        return keptItem ? [keptItem.id] : [];
    },

    /**
     * Grow a standalone clip idea into a sketch, wherever it lives: the clip
     * becomes the primary take and the idea gains an empty lyrics page. The
     * caller opens the naming step; nothing here navigates.
     */
    /**
     * Take the sketch frame off: every take becomes its own clip idea in the
     * sketch's collection, keeping its audio, marks, tags and the activity and
     * playlist entries that point at it; the sketch (with its lyrics and chart)
     * is removed. Nothing is deleted from disk. Founder, 2026-10-12: deleting
     * a sketch should offer this beside "delete everything".
     */
    /**
     * Give an idea its photo, change it, or (undefined) take it off. A photo is not work
     * on the music: the idea keeps its date. The files it leaves go to the trash once
     * the change is durable. False when the idea is gone or read-only; the caller then
     * throws the new files away.
     */
    setIdeaPhoto: (ideaId: string, photo: IdeaPhoto | undefined): boolean => {
        const state = useStore.getState();
        const found = locateIdea(state.workspaces, ideaId);
        if (!found) return false;
        const dropped = collectManagedIdeaPhotoUris(found.idea);
        const written = state.updateIdeas(
            (prev) => prev.map((idea) => (idea.id === ideaId ? { ...idea, photo } : idea)),
            { preserveActivity: true, workspaceId: found.workspace.id }
        );
        if (written) trashFilesNoLongerUsed(dropped, "photo changed");
        return written;
    },

    /** The same for a collection's cover: the files it leaves go to the trash once the
     *  change is durable. */
    setCollectionPhoto: (collectionId: string, photo: IdeaPhoto | undefined): boolean => {
        const state = useStore.getState();
        const found = locateCollection(state.workspaces, collectionId);
        if (!found) return false;
        const dropped = collectManagedIdeaPhotoUris(found.collection);
        const written = state.setCollectionPhoto(collectionId, photo);
        if (written) trashFilesNoLongerUsed(dropped, "cover changed");
        return written;
    },

    dissolveSketch: (ideaId: string): string[] => {
        const state = useStore.getState();
        const workspace = state.workspaces.find((w) => w.ideas.some((i) => i.id === ideaId));
        const sketch = workspace?.ideas.find((i) => i.id === ideaId);
        if (!workspace || !sketch || sketch.kind !== "project") return [];
        // A read-only sketch keeps its frame: nothing in a parcel or an archive
        // is reshaped item by item (decision B).
        if (isReadOnlyWorkspace(workspace)) return [];

        const released = sketch.clips.map((clip) =>
            createStandaloneClipIdeaFromMove({ clip, sourceIdea: sketch }, sketch.collectionId)
        );
        // A saved sketch's photo waits in Recently deleted with its frame; a draft leaves
        // no record, so its photo stays with the first clip.
        if (sketch.isDraft && sketch.photo && released[0]) released[0].photo = sketch.photo;
        const clipRelocations = released.map((idea) =>
            buildClipRelocation(idea.clips[0]!, idea, workspace.id)
        );

        useStore.setState((store) => {
            // The frame itself (lyrics, chart, notes, its place in sets and chart books)
            // waits in Recently deleted: "Keep takes" never drops words silently (04-M1).
            // A draft never saved has nothing to keep.
            const kept = sketch.isDraft ? [] : captureDeletedIdeas(store, workspace.id, [{ ...sketch, clips: [] }]);
            const nextWorkspaces = store.workspaces.map((ws) =>
                ws.id !== workspace.id
                    ? ws
                    : normalizeWorkspaceCollectionVisibility({
                          ...ws,
                          ideas: [...released, ...ws.ideas.filter((idea) => idea.id !== ideaId)],
                      })
            );
            const cleanup = buildRuntimeCleanupPatch(store, { nextWorkspaces, removedIdeaIds: [ideaId] });
            return {
                workspaces: nextWorkspaces,
                // No ghost rows: a set or chart book entry for the sketch leaves with it.
                songbooks: cleanup.songbooks,
                setlists: cleanup.setlists,
                // The sketch's own events (created / stage) go with it; take events follow the takes.
                activityEvents: relocateActivityEvents(
                    store.activityEvents.filter((event) => !(event.ideaId === ideaId && !event.clipId)),
                    { clips: clipRelocations }
                ),
                playlists: relocatePlaylists(store.playlists, { clips: clipRelocations }),
                ...(kept.length > 0 ? { recentlyDeleted: [...kept, ...store.recentlyDeleted] } : null),
            };
        });

        if (state.selectedIdeaId === ideaId) {
            state.cancelClipSelection();
            state.setPendingPrimaryClipId(null);
            state.setSelectedIdeaId(null);
        }
        return released.map((idea) => idea.id);
    },

    convertClipIdeaToProject: (ideaId: string): boolean => {
        const state = useStore.getState();
        const workspace = state.workspaces.find((w) => w.ideas.some((i) => i.id === ideaId));
        const clipIdea = workspace?.ideas.find((i) => i.id === ideaId);
        if (!workspace || !clipIdea || clipIdea.kind !== "clip") return false;

        // A draft, like every other new sketch (founder, 2026-10-12): the edit
        // sheet opens as "New sketch" with Discard, and Discard turns the clip
        // back into a clip. Save stamps the activity and logs "created".
        const converted: SongIdea = {
            ...clipIdea,
            kind: "project",
            status: "seed",
            completionPct: 0,
            clips: clipIdea.clips.map((c, idx) => ({ ...c, isPrimary: idx === 0 })),
            lyrics: createEmptyProjectLyrics(),
            isDraft: true,
            draftFromClipIdea: true,
            draftClipPrimaryId: clipIdea.clips.find((clip) => clip.isPrimary)?.id,
        };

        const swapIn = (prev: SongIdea[]) => prev.map((idea) => (idea.id === clipIdea.id ? converted : idea));
        // The player resolves clips across workspaces (queues, Search, visits), so
        // the door may grow an idea that isn't in the active one: write its home
        // workspace. A read-only one (a parcel, an archive) refuses.
        if (!state.updateIdeas(swapIn, { preserveActivity: true, workspaceId: workspace.id })) return false;
        state.setEditingIdeaId(clipIdea.id);
        state.setPendingPrimaryClipId(converted.clips[0]?.id ?? null);
        return true;
    },

    /**
     * A clip recorded with lyrics on screen is saved as a sketch (founder picked A,
     * 2026-11-30): this take, with the words as lyrics v1, named by `title` (the
     * page's own name unless the writer typed one). Not a draft: no edit sheet, it is
     * finished the moment the take is. The take is stamped with that lyrics version,
     * as any take recorded in a sketch is. Returns what Undo needs, or null.
     */
    saveRecordedClipAsSketch: (
        ideaId: string,
        input: {
            lyricsText: string;
            title: string;
            titleIsName: boolean;
            stampTakes?: boolean;
            /** The page as it was before it was edited here (founder, 2026-11-30): the
             *  sketch keeps it as v1, the edit as v2, and the take is stamped with v2. */
            originalText?: string;
        }
    ): { previousTitle: string; previousTitleAuto: boolean | undefined; versionCount: number } | null => {
        const state = useStore.getState();
        const workspace = state.workspaces.find((w) => w.ideas.some((i) => i.id === ideaId));
        const clipIdea = workspace?.ideas.find((i) => i.id === ideaId);
        if (!workspace || !clipIdea || clipIdea.kind !== "clip" || !input.lyricsText.trim()) return null;

        const original = input.originalText?.trim();
        const versions =
            original && original !== input.lyricsText.trim()
                ? [
                      createLyricsVersion(lyricsTextToDocument(original), "auto"),
                      createLyricsVersion(lyricsTextToDocument(input.lyricsText), "auto"),
                  ]
                : [createLyricsVersion(lyricsTextToDocument(input.lyricsText), "auto")];
        const version = versions[versions.length - 1]!;
        const title = ensureUniqueIdeaTitle(
            input.title,
            workspace.ideas.filter((idea) => idea.id !== ideaId).map((idea) => idea.title)
        );
        const sketch: SongIdea = {
            ...clipIdea,
            kind: "project",
            status: "seed",
            completionPct: 0,
            title,
            isTitleAutoGenerated: !input.titleIsName,
            // Stamped only when the take was sung from these words (the recorder); a clip
            // given words afterwards never claims it was recorded over them.
            clips: clipIdea.clips.map((clip, index) => ({
                ...clip,
                isPrimary: clip.isPrimary ?? index === 0,
                ...(input.stampTakes === false ? {} : { lyricsVersionId: version.id }),
            })),
            lyrics: { versions },
        };
        const written = state.updateIdeas(
            (prev) => prev.map((idea) => (idea.id === ideaId ? sketch : idea)),
            { workspaceId: workspace.id }
        );
        if (!written) return null;
        return {
            previousTitle: clipIdea.title,
            previousTitleAuto: clipIdea.isTitleAutoGenerated,
            versionCount: versions.length,
        };
    },

    /**
     * Words from the recorder that the pad doesn't hold yet (domain/recorderLyrics.ts):
     * a page written there becomes a new pad page; an edited pad page takes the edit,
     * or, if that page was deleted meanwhile, the words become a new page.
     */
    keepRecorderLyricsInPad: (
        lyrics: { title: string; text: string },
        target: { kind: "keep" } | { kind: "update"; noteId: string }
    ) => {
        const store = useStore.getState();
        if (!lyrics.text.trim()) return;
        if (target.kind === "update" && store.notes.some((note) => note.id === target.noteId)) {
            store.updateNote(target.noteId, { body: lyrics.text });
            return;
        }
        const noteId = store.addNote();
        store.updateNote(noteId, { title: lyrics.title, body: lyrics.text });
    },

    /**
     * Where new work from outside a collection lands (a Lyric Pad page's "New sketch"
     * or "Record with it"): the active workspace when it takes writes, else the first
     * one that does; its primary collection, else its first.
     */
    resolveNewWorkCollection: (): { workspaceId: string; collectionId: string } | null => {
        const state = useStore.getState();
        const writable = writableWorkspaces(state.workspaces);
        const workspace = writable.find((ws) => ws.id === state.activeWorkspaceId) ?? writable[0];
        if (!workspace) return null;
        const primary = state.primaryCollectionIdByWorkspace[workspace.id];
        const collectionId =
            (primary && workspace.collections.some((c) => c.id === primary) ? primary : null) ??
            workspace.collections[0]?.id;
        return collectionId ? { workspaceId: workspace.id, collectionId } : null;
    },

    /** "New sketch" from a Lyric Pad page (founder, 2026-11-30: "lyrics now, takes
     *  later"): a sketch with the page as lyrics v1 and no takes yet, named after the
     *  page. The page stays in the pad; the sketch holds a copy. */
    createSketchFromPage: (
        noteId: string,
        options?: { title?: string; workspaceId: string; collectionId: string }
    ): string | null => {
        const state = useStore.getState();
        const note = state.notes.find((candidate) => candidate.id === noteId);
        // The page's title names the sketch, so the lyrics are its body alone.
        const text = note?.body.trim() ?? "";
        // Where the name sheet's Save to points, else the default home.
        const home = options ?? appActions.resolveNewWorkCollection();
        if (!note || !text || !home) return null;
        const workspace = state.workspaces.find((ws) => ws.id === home.workspaceId);
        if (!workspace || !workspace.collections.some((c) => c.id === home.collectionId)) return null;
        const now = Date.now();
        const firstLine = text.split("\n").map((line) => line.trim()).find(Boolean) ?? "";
        const name = options?.title?.trim() || note.title.trim() || firstLine.slice(0, 48).trim();
        const ideaId = buildIdeaId();
        const sketch: SongIdea = {
            id: ideaId,
            title: ensureUniqueIdeaTitle(name || buildDefaultIdeaTitle(), workspace.ideas.map((idea) => idea.title)),
            isTitleAutoGenerated: !name,
            notes: "",
            status: "seed",
            completionPct: 0,
            kind: "project",
            collectionId: home.collectionId,
            createdAt: now,
            lastActivityAt: now,
            clips: [],
            lyrics: { versions: [createLyricsVersion(lyricsTextToDocument(text), note.textDirection ?? "auto")] },
        };
        if (!state.updateIdeas((prev) => [sketch, ...prev], { workspaceId: home.workspaceId })) return null;
        state.logIdeaActivity(ideaId, "created", "lyrics-save");
        state.markRecentlyAdded([ideaId]);
        return ideaId;
    },

    /**
     * "Keep together" (founder, 2026-11-30, 4C): a clip just recorded after listening to
     * another becomes a take of it. The one listened to becomes a sketch and the new
     * clip's takes join it; the new clip's card goes, its files stay with the take that
     * now holds them. The NEW take is the primary (founder, 2026-12-26: Play all was
     * playing the older version of a sketch; until then the one listened to stayed primary).
     */
    joinClipAsTakeOf: (listenedIdeaId: string, newIdeaId: string): boolean => {
        const state = useStore.getState();
        const workspace = state.workspaces.find((w) => w.ideas.some((i) => i.id === listenedIdeaId));
        const base = workspace?.ideas.find((i) => i.id === listenedIdeaId);
        const added = workspace?.ideas.find((i) => i.id === newIdeaId);
        if (!workspace || !base || !added || base.kind !== "clip" || added.kind !== "clip" || base.id === added.id) {
            return false;
        }
        const joined: SongIdea = {
            ...base,
            kind: "project",
            status: "seed",
            completionPct: 0,
            clips: [
                ...added.clips.map((clip, index) => ({
                    ...clip,
                    isPrimary: added.clips.some((c) => c.isPrimary) ? !!clip.isPrimary : index === 0,
                })),
                ...base.clips.map((clip) => ({ ...clip, isPrimary: false })),
            ],
            lyrics: createEmptyProjectLyrics(),
            photo: photoAfterGathering(base.photo, [added]),
        };
        const written = state.updateIdeas(
            (prev) => prev.filter((idea) => idea.id !== newIdeaId).map((idea) => (idea.id === listenedIdeaId ? joined : idea)),
            { workspaceId: workspace.id }
        );
        if (written) trashFilesNoLongerUsed(collectManagedIdeaPhotoUris(added), "take joined");
        return written;
    },

    /** Undo of saveRecordedClipAsSketch: the sketch goes back to the loose clip it was.
     *  Only while nothing else was added to it (a second take, lyrics written since):
     *  then it is a sketch someone is using, and Undo answers false. */
    revertRecordedSketchToClip: (
        ideaId: string,
        previous: { previousTitle: string; previousTitleAuto: boolean | undefined; versionCount: number }
    ): boolean => {
        const state = useStore.getState();
        const workspace = state.workspaces.find((w) => w.ideas.some((i) => i.id === ideaId));
        const sketch = workspace?.ideas.find((i) => i.id === ideaId);
        if (!workspace || !sketch || sketch.kind !== "project") return false;
        if (sketch.clips.length !== 1 || (sketch.lyrics?.versions.length ?? 0) > previous.versionCount) return false;
        const clip: SongIdea = {
            ...sketch,
            kind: "clip",
            status: "clip",
            title: previous.previousTitle,
            isTitleAutoGenerated: previous.previousTitleAuto,
            clips: sketch.clips.map(({ lyricsVersionId: _dropped, ...rest }) => ({ ...rest, isPrimary: true })),
            lyrics: undefined,
        };
        return state.updateIdeas(
            (prev) => prev.map((idea) => (idea.id === ideaId ? clip : idea)),
            { workspaceId: workspace.id }
        );
    },

    /**
     * A draft sketch is hidden from the collection until its edit sheet is saved
     * or discarded. Killed mid-edit, it stayed a draft forever — and the clips
     * gathered into it were "gone" (2026-10-04). On launch nothing is being
     * edited, so a leftover draft with clips becomes a real sketch under its
     * placeholder name, and an empty one is removed.
     */
    recoverStrandedDrafts: () => {
        const { workspaces, recovered, removed } = recoverStrandedDraftIdeas(useStore.getState().workspaces);
        if (recovered === 0 && removed === 0) return { recovered, removed };
        useStore.setState({ workspaces });
        console.warn(`[drafts] recovered ${recovered} stranded draft sketch(es), removed ${removed} empty`);
        return { recovered, removed };
    },

    convertSelectedClipIdeaToProject: () => {
        const { selectedIdeaId } = useStore.getState();
        if (!selectedIdeaId) return;
        appActions.convertClipIdeaToProject(selectedIdeaId);
    },

    backToIdeas: () => {
        const state = useStore.getState();
        if (!state.selectedIdeaId) return;

        state.cancelClipSelection();
        state.setPendingPrimaryClipId(null);
        state.setMovingClipId(null);
        state.setSelectedIdeaId(null);
    },



    moveClipToProject: (targetProjectId: string) => {
        const state = useStore.getState();
        // The sketch's own workspace; the target sketch must live there too.
        const owner = locateIdea(state.workspaces, state.selectedIdeaId);
        const activeWorkspace = owner?.workspace ?? null;
        const selectedIdea = owner?.idea;
        const movingClipId = state.movingClipId;
        if (!selectedIdea || !movingClipId || isReadOnlyWorkspace(activeWorkspace)) return;

        const clipToMove = selectedIdea.clips.find((c) => c.id === movingClipId);
        if (!clipToMove) return;
        const targetIdea = activeWorkspace?.ideas.find((idea) => idea.id === targetProjectId) ?? null;
        if (!targetIdea) return;
        const movedClipRelocation = buildClipRelocation(
            {
                ...clipToMove,
                parentClipId: undefined,
            },
            targetIdea,
            activeWorkspace!.id,
            targetIdea.collectionId
        );

        useStore.setState((store) => ({
            workspaces: store.workspaces.map((workspace) => {
                if (workspace.id !== activeWorkspace!.id) return workspace;

                const nextIdeas = workspace.ideas.map((idea) => {
                    if (idea.id === selectedIdea.id) {
                        const kept = ensurePrimaryClip(
                            repairDanglingClipParents(
                                idea.clips.filter((clip) => clip.id !== movingClipId),
                                [movingClipId]
                            )
                        );
                        return { ...idea, clips: kept, lastActivityAt: Date.now() };
                    }

                    if (idea.id === targetProjectId) {
                        const nextClip = {
                            ...clipToMove,
                            isPrimary: idea.clips.length === 0,
                            parentClipId: undefined,
                        };
                        return { ...idea, clips: [nextClip, ...idea.clips] };
                    }

                    return idea;
                });

                return normalizeWorkspaceCollectionVisibility({
                    ...workspace,
                    ideas: nextIdeas,
                });
            }),
            activityEvents: relocateActivityEvents(store.activityEvents, {
                clips: [movedClipRelocation],
            }),
            playlists: relocatePlaylists(store.playlists, {
                clips: [movedClipRelocation],
            }),
        }));
        state.setMovingClipId(null);
    },

    pasteClipboardToWorkspace: async (workspaceId: string): Promise<string[]> => {
        const state = useStore.getState();
        const targetWorkspace = state.workspaces.find((workspace) => workspace.id === workspaceId);
        const fallbackCollectionId = targetWorkspace?.collections[0]?.id;
        if (!fallbackCollectionId) return [];
        return appActions.pasteClipboardToCollection(fallbackCollectionId);
    },

    copyCollection: (
        collectionId: string,
        targetWorkspaceId: string,
        targetParentCollectionId: string | null = null
    ): { ok: boolean; error?: string; collectionId?: string } => {
        const state = useStore.getState();
        const sourceWorkspace = state.workspaces.find((workspace) =>
            workspace.collections.some((collection) => collection.id === collectionId)
        ) ?? null;
        const targetWorkspace = state.workspaces.find((workspace) => workspace.id === targetWorkspaceId) ?? null;

        if (!sourceWorkspace || !targetWorkspace) {
            return { ok: false, error: i18n.t("collectionErrors.notFound") };
        }
        // Never into a parcel or an archive; never out of an archive stub (no audio).
        if (isReadOnlyWorkspace(targetWorkspace) || sourceWorkspace.isArchived) {
            return { ok: false, error: i18n.t("collectionErrors.readOnly") };
        }

        const sourceCollection =
            sourceWorkspace.collections.find((collection) => collection.id === collectionId) ?? null;
        if (!sourceCollection) {
            return { ok: false, error: i18n.t("collectionErrors.notFound") };
        }

        const descendantIds = getCollectionDescendantIds(sourceWorkspace.collections, collectionId);
        const hasChildCollections = descendantIds.size > 0;

        if (targetParentCollectionId) {
            const targetParent =
                targetWorkspace.collections.find((collection) => collection.id === targetParentCollectionId) ?? null;

            if (!targetParent) {
                return { ok: false, error: i18n.t("collectionErrors.destinationNotFound") };
            }

            if (targetParent.parentCollectionId) {
                return { ok: false, error: i18n.t("collectionErrors.tooDeep") };
            }

            if (hasChildCollections) {
                return {
                    ok: false,
                    error: i18n.t("collectionErrors.topLevelCopy"),
                };
            }
        }

        const copyScopeIds = new Set<string>([collectionId, ...descendantIds]);
        const sourceCollections = sourceWorkspace.collections.filter((collection) =>
            copyScopeIds.has(collection.id)
        );
        const collectionIdMap = new Map(
            sourceCollections.map((collection) => [collection.id, buildCollectionId()] as const)
        );
        const sameLevelTitles = targetWorkspace.collections
            .filter(
                (collection) =>
                    (collection.parentCollectionId ?? null) === (targetParentCollectionId ?? null)
            )
            .map((collection) => collection.title);
        const copiedRootTitle = ensureUniqueCountedTitle(
            `${sourceCollection.title} Copy`,
            sameLevelTitles
        );
        const createdAt = Date.now();
        const copiedCollections = sourceCollections.map((collection) => ({
            ...collection,
            id: collectionIdMap.get(collection.id)!,
            title: collection.id === collectionId ? copiedRootTitle : collection.title,
            workspaceId: targetWorkspaceId,
            parentCollectionId:
                collection.id === collectionId
                    ? targetParentCollectionId ?? null
                    : collection.parentCollectionId
                        ? collectionIdMap.get(collection.parentCollectionId) ?? null
                        : null,
            createdAt,
            updatedAt: createdAt,
            ideasListState: createEmptyWorkspaceIdeasListState(),
        }));

        const copiedIdeas = sourceWorkspace.ideas
            .filter((idea) => copyScopeIds.has(idea.collectionId))
            .map((idea) => cloneIdeaForCopy(idea, collectionIdMap.get(idea.collectionId)!));

        useStore.setState((currentState) => ({
            workspaces: currentState.workspaces.map((workspace) =>
                workspace.id !== targetWorkspaceId
                    ? workspace
                    : {
                        ...workspace,
                        collections: [...copiedCollections, ...workspace.collections],
                        ideas: [...copiedIdeas, ...workspace.ideas],
                    }
            ),
        }));

        useStore.getState().markRecentlyAdded([
            collectionIdMap.get(collectionId)!,
            ...copiedIdeas.map((idea) => idea.id),
        ]);

        return { ok: true, collectionId: collectionIdMap.get(collectionId)! };
    },

    pasteClipboardToCollection: async (collectionId: string): Promise<string[]> => {
        const state = useStore.getState();
        const clipboard = state.clipClipboard;
        if (!clipboard) return [];

        const sourceWs = state.workspaces.find((w) => w.id === clipboard.sourceWorkspaceId);
        if (!sourceWs) return [];
        const targetWorkspace = state.workspaces.find((workspace) =>
            workspace.collections.some((collection) => collection.id === collectionId)
        );
        if (!targetWorkspace) return [];
        if (!pasteAllowed(sourceWs, targetWorkspace, clipboard.mode)) return [];

        if (clipboard.from === "list") {
            const sourceIdeas = sourceWs.ideas.filter((idea) => clipboard.clipIds.includes(idea.id));
            if (sourceIdeas.length === 0) return [];

            if (clipboard.mode === "copy") {
                const placedAt = Date.now();
                const copiedIdeas = sourceIdeas.map((idea) => ({ ...cloneIdeaForCopy(idea, collectionId), placedAt }));
                useStore.setState((store) => ({
                    workspaces: store.workspaces.map((workspace) => {
                        if (workspace.id !== targetWorkspace.id) return workspace;
                        return normalizeWorkspaceCollectionVisibility({
                            ...workspace,
                            ideas: [...copiedIdeas, ...workspace.ideas],
                        });
                    }),
                }));

                state.setClipClipboard(null);
                return copiedIdeas.map((idea) => idea.id);
            }

            const placedAt = Date.now();
            const movedIdeas = sourceIdeas.map((idea) => ({
                ...idea,
                collectionId,
                placedAt,
            }));
            const movingIds = new Set(sourceIdeas.map((idea) => idea.id));
            const ideaRelocations = movedIdeas.map((idea) =>
                buildIdeaRelocation(idea, targetWorkspace.id, collectionId)
            );

            useStore.setState((store) => ({
                workspaces: store.workspaces.map((workspace) => {
                    if (
                        workspace.id !== clipboard.sourceWorkspaceId &&
                        workspace.id !== targetWorkspace.id
                    ) {
                        return workspace;
                    }

                    if (
                        workspace.id === clipboard.sourceWorkspaceId &&
                        workspace.id === targetWorkspace.id
                    ) {
                        const remainingIdeas = workspace.ideas.filter((idea) => !movingIds.has(idea.id));
                        return normalizeWorkspaceCollectionVisibility({
                            ...workspace,
                            ideas: [...movedIdeas, ...remainingIdeas],
                        });
                    }

                    if (workspace.id === clipboard.sourceWorkspaceId) {
                        return normalizeWorkspaceCollectionVisibility({
                            ...workspace,
                            ideas: workspace.ideas.filter((idea) => !movingIds.has(idea.id)),
                        });
                    }

                    return normalizeWorkspaceCollectionVisibility({
                        ...workspace,
                        ideas: [...movedIdeas, ...workspace.ideas],
                    });
                }),
                activityEvents: relocateActivityEvents(store.activityEvents, {
                    ideas: ideaRelocations,
                }),
                playlists: relocatePlaylists(store.playlists, {
                    ideas: ideaRelocations,
                }),
            }));
            // Sets and chart books follow the moved songs (04-H1).
            useStore.setState((store) => rehomeCompilations(store.workspaces, store.songbooks, store.setlists));

            state.setClipClipboard(null);
            return movedIdeas.map((idea) => idea.id);
        }

        if (clipboard.from !== "project" || !clipboard.sourceIdeaId) return [];
        const sourceProject = sourceWs.ideas.find((i) => i.id === clipboard.sourceIdeaId);
        if (!sourceProject) return [];
        const clipsToPaste = sourceProject.clips
            .filter((clip) => clipboard.clipIds.includes(clip.id))
            .map((clip) => ({ clip, sourceIdea: sourceProject } as ClipTransferSource));

        if (clipsToPaste.length === 0) return [];

        if (clipboard.mode === "copy") {
            const copiedIdeas = clipsToPaste.map((source) =>
                ({ ...createStandaloneClipIdeaFromCopy(source, collectionId), placedAt: Date.now() })
            );
            useStore.setState((store) => ({
                workspaces: store.workspaces.map((workspace) => {
                    if (workspace.id !== targetWorkspace.id) return workspace;
                    return normalizeWorkspaceCollectionVisibility({
                        ...workspace,
                        ideas: [...copiedIdeas, ...workspace.ideas],
                    });
                }),
            }));

            state.setClipClipboard(null);
            return copiedIdeas.map((idea) => idea.id);
        }

        const movedIdeas = clipsToPaste.map((source) =>
            ({ ...createStandaloneClipIdeaFromMove(source, collectionId), placedAt: Date.now() })
        );
        const removedClipIds = clipsToPaste.map((source) => source.clip.id);
        const clipRelocations = movedIdeas.map((idea, index) =>
            buildClipRelocation(idea.clips[0]!, idea, targetWorkspace.id, collectionId)
        );

        useStore.setState((store) => ({
            workspaces: store.workspaces.map((workspace) => {
                if (
                    workspace.id !== clipboard.sourceWorkspaceId &&
                    workspace.id !== targetWorkspace.id
                ) {
                    return workspace;
                }

                if (
                    workspace.id === clipboard.sourceWorkspaceId &&
                    workspace.id === targetWorkspace.id
                ) {
                    const nextIdeas = workspace.ideas.flatMap((idea) => {
                        if (idea.id === clipboard.sourceIdeaId) {
                            const kept = ensurePrimaryClip(
                                repairDanglingClipParents(
                                    idea.clips.filter((clip) => !clipboard.clipIds.includes(clip.id)),
                                    removedClipIds
                                )
                            );
                            return [{ ...idea, clips: kept, lastActivityAt: Date.now() }];
                        }
                        return [idea];
                    });

                    return normalizeWorkspaceCollectionVisibility({
                        ...workspace,
                        ideas: [...movedIdeas, ...nextIdeas],
                    });
                }

                if (workspace.id === clipboard.sourceWorkspaceId) {
                    const nextIdeas = workspace.ideas.map((idea) => {
                        if (idea.id !== clipboard.sourceIdeaId) return idea;
                        const kept = ensurePrimaryClip(
                            repairDanglingClipParents(
                                idea.clips.filter((clip) => !clipboard.clipIds.includes(clip.id)),
                                removedClipIds
                            )
                        );
                        return { ...idea, clips: kept, lastActivityAt: Date.now() };
                    });

                    return normalizeWorkspaceCollectionVisibility({
                        ...workspace,
                        ideas: nextIdeas,
                    });
                }

                return normalizeWorkspaceCollectionVisibility({
                    ...workspace,
                    ideas: [...movedIdeas, ...workspace.ideas],
                });
            }),
            activityEvents: relocateActivityEvents(store.activityEvents, {
                clips: clipRelocations,
            }),
            playlists: relocatePlaylists(store.playlists, {
                clips: clipRelocations,
            }),
        }));

        state.setClipClipboard(null);
        return movedIdeas.map((idea) => idea.id);
    },

    pasteClipboardToProject: async (projectId: string): Promise<string[]> => {
        const state = useStore.getState();
        const clipboard = state.clipClipboard;
        if (!clipboard) return [];

        const sourceWs = state.workspaces.find((w) => w.id === clipboard.sourceWorkspaceId);
        if (!sourceWs) return [];
        const targetWorkspace = state.workspaces.find((workspace) =>
            workspace.ideas.some((idea) => idea.id === projectId)
        );
        const targetIdeaSnapshot = targetWorkspace?.ideas.find((idea) => idea.id === projectId) ?? null;
        if (!targetWorkspace || !targetIdeaSnapshot || targetIdeaSnapshot.kind !== "project") {
            return [];
        }
        if (!pasteAllowed(sourceWs, targetWorkspace, clipboard.mode)) return [];

        let clipSources: ClipTransferSource[] = [];
        const movedProjectPrimaryClipIds = new Map<string, string>();
        const movedClipIdeaIds: string[] = [];
        if (clipboard.from === "project" && clipboard.sourceIdeaId) {
            const sourceProject = sourceWs.ideas.find((i) => i.id === clipboard.sourceIdeaId);
            if (!sourceProject) return [];
            clipSources = sourceProject.clips
                .filter((clip) => clipboard.clipIds.includes(clip.id))
                .map((clip) => ({ clip, sourceIdea: sourceProject }));
        } else if (clipboard.from === "list") {
            const sourceIdeas = sourceWs.ideas.filter((idea) => clipboard.clipIds.includes(idea.id));
            clipSources = sourceIdeas.flatMap((idea) => {
                if (idea.kind === "clip") {
                    const clip = idea.clips[0];
                    if (!clip) return [];
                    movedClipIdeaIds.push(idea.id);
                    return [{ clip, sourceIdea: idea }];
                }

                const primaryClip = idea.clips.find((clip) => clip.isPrimary) ?? idea.clips[0];
                if (!primaryClip) return [];
                movedProjectPrimaryClipIds.set(idea.id, primaryClip.id);
                return [{ clip: primaryClip, sourceIdea: idea }];
            });
        }

        if (clipSources.length === 0) return [];

        // Loose clips joining the sketch bring their photo if it has none of its own.
        const arrivingClipIdeas = clipSources.flatMap(({ sourceIdea }) =>
            sourceIdea?.kind === "clip" ? [sourceIdea] : []
        );
        const sourceClipIds = clipSources.map((source) => source.clip.id);
        const targetExistingClipIds = new Set(targetIdeaSnapshot.clips.map((clip) => clip.id));

        if (clipboard.mode === "copy") {
            const copyBaseTime = Date.now();
            const copiedClipIds = clipSources.map(() => buildClipId());
            const copiedClipIdMap = new Map(
                clipSources.map((source, index) => [source.clip.id, copiedClipIds[index]!] as const)
            );
            const copiedClips = remapClipParentsForTarget(
                clipSources.map((source, index) =>
                    cloneClipForCopy(source, copyBaseTime + index, false, {
                        nextId: copiedClipIds[index],
                        parentIdMap: copiedClipIdMap,
                        keepExternalParentIds: clipboard.from === "project" && clipboard.sourceIdeaId === projectId,
                    })
                ),
                new Set([...targetExistingClipIds, ...copiedClipIds]),
                copiedClipIdMap
            );

            useStore.setState((store) => ({
                workspaces: store.workspaces.map((workspace) => {
                    if (workspace.id !== targetWorkspace.id) return workspace;

                    return normalizeWorkspaceCollectionVisibility({
                        ...workspace,
                        ideas: workspace.ideas.map((idea) => {
                            if (idea.id !== projectId) return idea;

                            let nextProjectInsertedPrimary = idea.clips.length === 0;
                            const nextCopiedClips = copiedClips.map((clip) => {
                                if (nextProjectInsertedPrimary) {
                                    nextProjectInsertedPrimary = false;
                                    return { ...clip, isPrimary: true };
                                }
                                return clip;
                            });

                            // Takes arriving is work on the sketch.
                            return {
                                ...idea,
                                clips: [...nextCopiedClips, ...idea.clips],
                                photo: photoAfterGathering(idea.photo, arrivingClipIdeas),
                                lastActivityAt: Date.now(),
                            };
                        }),
                    });
                }),
            }));

            state.setClipClipboard(null);
            return copiedClipIds;
        }

        const movedClips = remapClipParentsForTarget(
            clipSources.map((source) => ({
                ...buildTransferredClip(source),
                isPrimary: false,
            })),
            new Set([...targetExistingClipIds, ...sourceClipIds])
        );
        const clipRelocations = movedClips.map((clip) =>
            buildClipRelocation(clip, targetIdeaSnapshot, targetWorkspace.id, targetIdeaSnapshot.collectionId)
        );
        const ideaRelocations = movedClipIdeaIds.map((ideaId) => ({
            ideaId,
            workspaceId: targetWorkspace.id,
            collectionId: targetIdeaSnapshot.collectionId,
            ideaKind: "song" as const,
            ideaTitle: targetIdeaSnapshot.title,
        }));

        useStore.setState((store) => ({
            workspaces: store.workspaces.map((workspace) => {
                if (
                    workspace.id !== clipboard.sourceWorkspaceId &&
                    workspace.id !== targetWorkspace.id
                ) {
                    return workspace;
                }

                let nextIdeas = workspace.ideas;

                if (workspace.id === clipboard.sourceWorkspaceId) {
                    nextIdeas = nextIdeas
                        .filter((idea) =>
                            clipboard.from === "list" ? !movedClipIdeaIds.includes(idea.id) : true
                        )
                        .map((idea) => {
                            if (clipboard.from === "project" && idea.id === clipboard.sourceIdeaId) {
                                const kept = ensurePrimaryClip(
                                    repairDanglingClipParents(
                                        idea.clips.filter((clip) => !sourceClipIds.includes(clip.id)),
                                        sourceClipIds
                                    )
                                );
                                return { ...idea, clips: kept, lastActivityAt: Date.now() };
                            }

                            const movedPrimaryClipId = movedProjectPrimaryClipIds.get(idea.id);
                            if (clipboard.from === "list" && movedPrimaryClipId) {
                                const kept = ensurePrimaryClip(
                                    repairDanglingClipParents(
                                        idea.clips.filter((clip) => clip.id !== movedPrimaryClipId),
                                        [movedPrimaryClipId]
                                    )
                                );
                                return { ...idea, clips: kept, lastActivityAt: Date.now() };
                            }

                            return idea;
                        });
                }

                if (workspace.id === targetWorkspace.id) {
                    nextIdeas = nextIdeas.map((idea) => {
                        if (idea.id !== projectId) return idea;

                        let nextProjectInsertedPrimary = idea.clips.length === 0;
                        const nextMovedClips = movedClips.map((clip) => {
                            if (nextProjectInsertedPrimary) {
                                nextProjectInsertedPrimary = false;
                                return { ...clip, isPrimary: true };
                            }
                            return clip;
                        });

                        return {
                            ...idea,
                            clips: [...nextMovedClips, ...idea.clips],
                            photo: photoAfterGathering(idea.photo, arrivingClipIdeas),
                            lastActivityAt: Date.now(),
                        };
                    });
                }

                return normalizeWorkspaceCollectionVisibility({
                    ...workspace,
                    ideas: nextIdeas,
                });
            }),
            activityEvents: relocateActivityEvents(store.activityEvents, {
                ideas: ideaRelocations,
                clips: clipRelocations,
            }),
            playlists: relocatePlaylists(store.playlists, {
                ideas: ideaRelocations,
                clips: clipRelocations,
            }),
        }));

        // A sketch holds one photo: what it didn't take on goes with the cards that left.
        trashFilesNoLongerUsed(arrivingClipIdeas.flatMap(collectManagedIdeaPhotoUris), "clips joined a sketch");

        state.setClipClipboard(null);
        return movedClips.map((clip) => clip.id);
    },

    // `workspaceId` is the page the selection was made on; a visited received
    // package is never the active workspace, so the caller names it.
    startClipboardFromList: (mode: "copy" | "move", pageWorkspaceId?: string) => {
        const state = useStore.getState();
        const workspaceId = pageWorkspaceId ?? state.activeWorkspaceId;
        if (!workspaceId || state.selectedListIdeaIds.length === 0) return;
        const activeWorkspace = state.workspaces.find((workspace) => workspace.id === workspaceId);
        if (!activeWorkspace) return;

        const selectedIdeas = activeWorkspace.ideas.filter((idea) => state.selectedListIdeaIds.includes(idea.id));
        const hasClip = selectedIdeas.some((idea) => idea.kind === "clip");
        const hasProject = selectedIdeas.some((idea) => idea.kind === "project");
        const itemType = hasClip && hasProject ? "mixed" : hasProject ? "project" : "clip";

        state.setClipClipboard({
            sourceWorkspaceId: workspaceId,
            sourceCollectionId: selectedIdeas[0]?.collectionId,
            sourceIdeaId: undefined,
            clipIds: [...state.selectedListIdeaIds],
            mode,
            itemType,
            from: "list",
        });
        state.cancelListSelection();
    },

    startClipboardFromProject: (mode: "copy" | "move") => {
        const state = useStore.getState();
        if (!state.selectedIdeaId || state.selectedClipIds.length === 0) return;
        // The sketch's own workspace is the source, wherever it was opened from.
        const owner = locateIdea(state.workspaces, state.selectedIdeaId);
        if (!owner) return;
        const selectedIdea = owner.idea;
        state.setClipClipboard({
            sourceWorkspaceId: owner.workspace.id,
            sourceCollectionId: selectedIdea?.collectionId,
            sourceIdeaId: state.selectedIdeaId,
            clipIds: [...state.selectedClipIds],
            mode,
            itemType: "clip",
            from: "project",
        });
        state.cancelClipSelection();
    },

    archiveWorkspace: async (workspaceId: string) => {
        const release = claimLibraryOperation("archive");
        try {
            const state = useStore.getState();
            const workspace = state.workspaces.find((item) => item.id === workspaceId) ?? null;
            if (!workspace) {
                throw new Error("Workspace not found.");
            }
            if (workspace.isArchived) {
                throw new Error("This workspace is already archived.");
            }
            if (state.workspaces.filter((item) => !item.isArchived).length <= 1) {
                throw new Error("You must keep at least one active workspace.");
            }

            // Packing takes a while. If the workspace changed meanwhile (an import landed, an
            // idea moved in), the package would miss it and the stub would erase it: pack again.
            let packed = workspace;
            let result = await archiveWorkspaceToDevice(packed);
            for (let attempt = 1; ; attempt += 1) {
                const live = useStore.getState().workspaces.find((item) => item.id === workspaceId) ?? null;
                if (live && archiveContentKey(live) === archiveContentKey(packed)) break;
                await deleteManagedArchiveUri(result.archiveState.archiveUri).catch(() => {});
                if (!live || live.isArchived || attempt >= ARCHIVE_PACK_ATTEMPTS) {
                    throw new Error("The workspace changed while it was being archived.");
                }
                packed = live;
                result = await archiveWorkspaceToDevice(packed);
            }
            useStore.setState((store) => buildWorkspaceArchivalState(store, result.archivedWorkspace));
            await persistBeforeFileMoves();
            await upsertPendingWorkspaceArchiveOperation({
                kind: "archive-cleanup",
                workspaceId,
                archiveUri: result.archiveState.archiveUri,
                originalAudioUris: result.originalAudioUris,
                createdAt: Date.now(),
            });
            // Only what nothing else uses: a copied idea elsewhere shares its audio files.
            await deleteManagedAudioUris(
                filterUnreferencedManagedAudioUris(result.originalAudioUris, useStore.getState().workspaces)
            );
            await clearPendingWorkspaceArchiveOperation(workspaceId);
            return result;
        } finally {
            release();
        }
    },

    unarchiveWorkspace: async (workspaceId: string, pickedArchiveUri?: string) => {
        const release = claimLibraryOperation("unarchive");
        try {
            const state = useStore.getState();
            const workspace = state.workspaces.find((item) => item.id === workspaceId) ?? null;
            if (!workspace) {
                throw new Error("Workspace not found.");
            }
            if (!workspace.isArchived) {
                throw new Error("This workspace is already active.");
            }

            if (!workspace.archiveState) {
                useStore.setState((store) => ({
                    workspaces: store.workspaces.map((item) =>
                        item.id === workspaceId
                            ? { ...item, isArchived: false, archiveState: undefined }
                            : item
                    ),
                    activeWorkspaceId: store.activeWorkspaceId ?? workspaceId,
                }));
                return {
                    restoredWorkspace: { ...workspace, isArchived: false, archiveState: undefined },
                    warnings: [
                        "This workspace used the older hidden-only archive flag, so there was no compressed package to restore.",
                    ],
                };
            }

            const offloaded = Boolean(workspace.archiveState.offloadedAt);
            if (offloaded && !pickedArchiveUri) {
                throw new Error(
                    `The package for this workspace was moved to your storage${
                        workspace.archiveState.offloadedFileName
                            ? ` as "${workspace.archiveState.offloadedFileName}"`
                            : ""
                    }. Pick that file to restore it.`
                );
            }

            if (!offloaded) {
                // Journal only for the local-package path: resume re-restores from the local
                // file. An offloaded restore reads a user-picked cache file that won't exist
                // on relaunch — the user simply retries; audio writes are idempotent.
                await upsertPendingWorkspaceArchiveOperation({
                    kind: "unarchive-restore",
                    workspaceId,
                    archiveUri: workspace.archiveState.archiveUri,
                    createdAt: Date.now(),
                });
            }
            const result = await restoreWorkspaceFromDevice(
                workspace,
                offloaded ? pickedArchiveUri : undefined
            );
            // Against the stub as it is NOW: whatever reached it while the audio was being
            // extracted stays (root cause 3: an operation applies its change at the end).
            useStore.setState((store) => ({
                workspaces: store.workspaces.map((item) =>
                    item.id === workspaceId ? mergeRestoredWorkspace(item, result.restoredWorkspace) : item
                ),
                activeWorkspaceId: store.activeWorkspaceId ?? workspaceId,
            }));
            await persistBeforeFileMoves();
            if (!offloaded) {
                await upsertPendingWorkspaceArchiveOperation({
                    kind: "unarchive-cleanup",
                    workspaceId,
                    archiveUri: workspace.archiveState.archiveUri,
                    createdAt: Date.now(),
                });
                await deleteManagedArchiveUri(workspace.archiveState.archiveUri);
            }
            await clearPendingWorkspaceArchiveOperation(workspaceId);
            return result;
        } finally {
            release();
        }
    },

    /**
     * Move an archived workspace's package to a user-chosen location (Files / Drive).
     * Saves only — the caller confirms the save landed (the iOS share sheet can't
     * report it) and then calls finalizeWorkspaceOffload to record it and free the
     * local copy. Throws BACKUP_SAVE_CANCELLED_MESSAGE if the user backs out.
     */
    offloadArchivedWorkspace: async (workspaceId: string) => {
        const state = useStore.getState();
        const workspace = state.workspaces.find((item) => item.id === workspaceId) ?? null;
        if (!workspace?.isArchived || !workspace.archiveState) {
            throw new Error("Only an archived workspace's package can be moved.");
        }
        if (workspace.archiveState.offloadedAt) {
            throw new Error("This workspace's package is already stored outside the app.");
        }
        const archiveUri = workspace.archiveState.archiveUri;
        const fileName = archiveUri.split("/").pop() ?? `${workspace.title}.songnook-workspace.zip`;
        const saved = await saveArchiveToUserLocation(archiveUri, fileName);
        return { saveConfirmed: saved.saveConfirmed, fileName };
    },

    /** Record a confirmed offload in the store, persist it, then delete the local package. */
    finalizeWorkspaceOffload: async (workspaceId: string, fileName: string) => {
        const state = useStore.getState();
        const workspace = state.workspaces.find((item) => item.id === workspaceId) ?? null;
        if (!workspace?.isArchived || !workspace.archiveState) {
            throw new Error("Only an archived workspace's package can be moved.");
        }
        const archiveUri = workspace.archiveState.archiveUri;

        useStore.setState((store) => ({
            workspaces: store.workspaces.map((item) =>
                item.id === workspaceId && item.archiveState
                    ? {
                          ...item,
                          archiveState: {
                              ...item.archiveState,
                              offloadedAt: Date.now(),
                              offloadedFileName: fileName,
                          },
                      }
                    : item
            ),
        }));
        // Persist the offload marker BEFORE deleting: if we die in between, the journal
        // finishes the delete on next launch (and only because the marker is persisted).
        await persistBeforeFileMoves();
        await upsertPendingWorkspaceArchiveOperation({
            kind: "offload-cleanup",
            workspaceId,
            archiveUri,
            createdAt: Date.now(),
        });
        await deleteManagedArchiveUri(archiveUri);
        await clearPendingWorkspaceArchiveOperation(workspaceId);
        return { freedBytes: workspace.archiveState.packageSizeBytes };
    },

    /**
     * Adopt the shadow manifest wholesale when boot found it newer than the store (see
     * services/manifestFreshness.ts). Same commit path as the empty-library restore.
     */
    restoreLibraryFromNewerManifest: async (): Promise<number> => {
        const manifestResult = await restoreFromManifest();
        if (!manifestResult) return 0;
        const restoredState = manifestResult.restoredState;
        useStore.setState(restoredState);
        await persistRestoredAppStoreSnapshot(useStore.getState());
        await persistCurrentStoreSnapshot();
        return restoredState.workspaces.reduce((sum, ws) => sum + ws.ideas.length, 0);
    },

    /**
     * Bring back the library from the copy on this phone (the held copy, or the best
     * manifest generation): MERGED into the library as it is when the copy has been read,
     * so nothing made since is replaced (audit 2026-11-02, 12e E-M1, root cause 7). A
     * library that holds no idea at all drops its empty starter workspaces for the copy's.
     * The held copy goes only once the restored library is durable. Returns the ideas the
     * copy held, 0 when there was nothing to restore.
     */
    restoreLibraryFromSafetyCopy: async (): Promise<number> => {
        const release = claimLibraryOperation("recover");
        try {
            const copy = await readSafetyCopy();
            if (!copy) return 0;
            const result = await restoreFromManifest(copy.manifest);
            if (!result) return 0;
            const restored = result.restoredState;
            useStore.setState((live) => {
                const current = buildPersistedAppStoreSnapshot(live);
                const liveIsEmpty = current.workspaces.every((ws) => ws.ideas.length === 0);
                const merged = mergeRestoredLibrary(
                    restored,
                    liveIsEmpty ? { ...current, workspaces: [] } : current
                );
                return liveIsEmpty
                    ? {
                          ...merged,
                          activeWorkspaceId: restored.activeWorkspaceId,
                          primaryWorkspaceId: restored.primaryWorkspaceId,
                      }
                    : merged;
            });
            // The raw commit lands the library and re-arms the write-authority gate (a
            // damaged boot never read the disk).
            await persistRestoredAppStoreSnapshot(useStore.getState());
            // Saving works again; the "Saving is paused" bar a damaged read raised goes.
            clearPersistBlockedSignalFor("authority");
            await persistCurrentStoreSnapshot();
            await releaseHeldSafetyCopy().catch(() => {});
            persistLog("manifest.restored", `${copy.ideaCount} ideas`);
            return copy.ideaCount;
        } finally {
            release();
        }
    },

    recoverOrphanedAudio: async (
        onProgress?: (phase: string, done: number, total: number) => void
    ): Promise<{ recoveredCount: number; restoredFromManifest: boolean; archivedWorkspacesRestored: number; orphanedClipsRecovered: number; warnings: string[] }> => {
        const release = claimLibraryOperation("recover");
        try {
            return await recoverOrphanedAudioHoldingSlot(onProgress);
        } finally {
            release();
        }
    },

    importLibraryArchiveIntoLibrary: async (
        parsedArchive: ParsedSongNookArchive,
        opts?: {
            /** "received" = the archive came FROM someone (share intent / link):
             *  imported workspaces become Received packages instead of joining
             *  the user's own workspace list. Settings imports omit this. */
            origin?: "received";
            /** Outer-transfer provenance (Songnook Send link receive). Fills in
             *  whatever the archive's own manifest didn't carry — e.g. an
             *  archive uploaded by a web sender was never stamped with the
             *  transferId, but the link's id must still dedupe. */
            receivedOverrides?: { transferId?: string | null; senderName?: string | null; message?: string | null };
        }
    ) => {
        // One heavy operation at a time, and never under a take (root cause 3).
        const release = claimLibraryOperation("import");
        try {
            const startedWith = useStore.getState();
            const merge = await materializeSongNookArchiveMerge(
                parsedArchive,
                startedWith.workspaces,
                startedWith.primaryWorkspaceId
            );

            const share = parsedArchive.manifest.share;
            const receivedAt = Date.now();
            const provenance = (title: string): ReceivedMeta => ({
                senderName: opts?.receivedOverrides?.senderName ?? share?.sender?.name ?? null,
                senderUserId: share?.sender?.userId ?? null,
                transferId: opts?.receivedOverrides?.transferId ?? share?.transferId ?? null,
                receivedAt,
                shareKind: share?.kind ?? "library",
                shareTitle: share?.title ?? title,
                ...(opts?.receivedOverrides?.message ? { message: opts.receivedOverrides.message } : null),
            });
            const importedWorkspaces =
                opts?.origin === "received"
                    ? merge.importedWorkspaces.map((workspace) => {
                          const fromWorkspaceTitle = merge.archiveWorkspaceTitles[workspace.id];
                          return {
                              ...workspace,
                              origin: "received" as const,
                              received: {
                                  ...provenance(workspace.title),
                                  ...(fromWorkspaceTitle ? { fromWorkspaceTitle } : null),
                              },
                          };
                      })
                    : merge.importedWorkspaces;
            // Compilations carry the same provenance so Compilations can tag them
            // "from <sender>" and fold them away; a personal import stays untagged.
            const importedSongbooks =
                opts?.origin === "received"
                    ? merge.importedSongbooks.map((songbook) => ({ ...songbook, received: provenance(songbook.title) }))
                    : merge.importedSongbooks;
            const importedSetlists =
                opts?.origin === "received"
                    ? merge.importedSetlists.map((setlist) => ({
                          ...setlist,
                          // A set already has a place for a note: the sender's lands there.
                          description: setlist.description || opts?.receivedOverrides?.message || undefined,
                          received: provenance(setlist.title),
                      }))
                    : merge.importedSetlists;
            const importedPlaylists =
                opts?.origin === "received"
                    ? merge.importedPlaylists.map((playlist) => ({ ...playlist, received: provenance(playlist.title) }))
                    : merge.importedPlaylists;

            // Something received never writes into the person's own spaces: no pages
            // added to their Lyric Pad, no calibrations for their headphones (audit 06 #6).
            const received = opts?.origin === "received";
            // The parcel is ADDED to the library as it is now, not to the copy read before
            // the files were extracted: a take recorded, a page written or an idea deleted
            // while the import ran stays exactly as the person left it (audit 2026-11-02,
            // 12e E-H1 / 12f F-H2).
            useStore.setState((live) => ({
                workspaces: normalizeWorkspaces([...live.workspaces, ...importedWorkspaces]),
                notes: received ? live.notes : [...merge.importedNotes, ...live.notes],
                songbooks: [...importedSongbooks, ...live.songbooks],
                setlists: [...importedSetlists, ...live.setlists],
                playlists: [...importedPlaylists, ...live.playlists],
                // A received package must never become the user's primary workspace
                // (a first-run user receiving a link would otherwise "live" in it).
                primaryWorkspaceId:
                    live.primaryWorkspaceId ?? (received ? null : merge.suggestedPrimaryWorkspaceId),
                primaryCollectionIdByWorkspace: {
                    ...live.primaryCollectionIdByWorkspace,
                    ...merge.suggestedPrimaryCollectionIdByWorkspace,
                },
                bluetoothMonitoringCalibrations: normalizeBluetoothMonitoringCalibrations([
                    ...live.bluetoothMonitoringCalibrations,
                    ...(received ? [] : merge.bluetoothMonitoringCalibrations).filter(
                        (incoming) =>
                            !live.bluetoothMonitoringCalibrations.some(
                                (existing) => existing.routeKey === incoming.routeKey
                            )
                    ),
                ]),
            }));

            useStore.getState().markRecentlyAdded(merge.importedWorkspaceIds);

            // Durably commit the imported library to the authoritative store BEFORE reporting
            // success, so a crash in the window between the in-memory merge and zustand's async
            // persist can't silently drop the import. The shadow manifest is best-effort after.
            await flushPersistedSnapshot();
            try {
                await forceManifestWrite(buildPersistedAppStoreSnapshot(useStore.getState()));
            } catch {
                // Import should not fail because the shadow manifest write failed.
            }

            return {
                importedWorkspaces: merge.importedWorkspaces.length,
                importedIdeas: merge.importedIdeaIds.length,
                importedNotes: merge.importedNotes.length,
                warnings: merge.warnings,
                importedWorkspaceTitles: merge.importedWorkspaces.map((workspace) => workspace.title),
                // Deep-link targets for "Open" after an import that carried library
                // collections (a shared songbook/setlist archive).
                importedSongbookIds: merge.importedSongbooks.map((songbook) => songbook.id),
                importedSetlistIds: merge.importedSetlists.map((setlist) => setlist.id),
                importedPlaylistIds: merge.importedPlaylists.map((playlist) => playlist.id),
                importedWorkspaceIds: merge.importedWorkspaceIds,
            };
        } finally {
            release();
        }
    },
};
