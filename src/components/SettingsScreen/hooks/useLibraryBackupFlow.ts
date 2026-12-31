import { META_DOT } from "../../../i18n/direction";
import { useMemo } from "react";
import * as Clipboard from "expo-clipboard";
import * as DocumentPicker from "expo-document-picker";
import { useSharedAudioRecorder } from "@siteed/audio-studio";
import { AppAlert } from "../../common/AppAlert";
import { afterOverlayCloses } from "../../common/afterOverlayCloses";
import {
    formatBackupTimestamp,
    getBackupReminderDescription,
    getBackupReminderLabel,
    getBackupReminderShortLabel,
} from "../../../domain/backupPreferences";
import {
    BACKUP_SAVE_CANCELLED_MESSAGE,
    buildExactLibraryBackup,
    discardBuiltLibraryBackup,
    saveBuiltLibraryBackup,
    type BuiltExactBackup,
} from "../../../services/libraryBackup";
import {
    DrRestoreIncompleteError,
    restoreFromDisasterRecoveryBackup,
    restoreFromSource,
    type DisasterRecoveryRestoreOptions,
} from "../../../services/disasterRecoveryRestore";
import { openFolderRestoreSource } from "../../../services/automaticBackup";
import { pickBackupFolder } from "../../../services/backupFolderPicker";
import { noteBackupFinished } from "../../../services/returnNote";
import { isBlankLibrary } from "../../../domain/returnNote";
import {
    cancelAutomaticBackup,
    runAutomaticBackupNow,
    useAutomaticBackupRunStore,
} from "../../../services/automaticBackupRunner";
import { isBackupFolderAvailable } from "../../../../modules/songnook-file-io";
import type { AutomaticBackupFrequency, AutomaticBackupPrefs } from "../../../domain/automaticBackupPrefs";
import { Platform } from "react-native";
import { detectPickedArchiveKind } from "../../../services/archiveKind";
import { describeDrRestoreError } from "../../../services/disasterRecoveryErrors";
import {
    isBackupOperationCancelled,
    type BackupOperationProgress,
} from "../../../services/backupOperation";
import {
    estimateDisasterRecoveryBackup,
    SET_ASIDE_WORKSPACE_REF_PREFIX,
    type DrBackupMissingRecord,
} from "../../../services/disasterRecoveryBackup";
import {
    estimateLibraryOperationSeconds,
    formatDurationEstimate,
} from "../../../services/operationPacing";
import { formatBytes } from "../../../utils";
import { buildPersistedAppStoreSnapshot, useStore } from "../../../state/useStore";
import { claimLibraryOperation, tellIfLibraryBusy } from "../../../services/libraryOperationGate";
import { currentFormatLocale } from "../../../i18n/formatLocale";
import { formatProcessProgress, useProcessStore } from "../../../state/useProcessStore";
import type { BackupReminderFrequency, Workspace } from "../../../types";
import { haptic } from "../../../design/haptics";
import { toast } from "../../common/toastStore";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { userFacingMessage } from "../../../i18n/userFacingError";

const REMINDER_OPTIONS: BackupReminderFrequency[] = ["off", "weekly", "monthly", "quarterly"];

const MISSING_LIST_MAX = 6;

const AUTO_BACKUP_OPTIONS: AutomaticBackupFrequency[] = ["off", "daily", "weekly"];

/** What a restore reads: a saved .zip, or the automatic-backup folder. */
type RestoreTarget = { kind: "zip"; uri: string } | { kind: "folder"; handle: string };

/** The status line under the automatic-backup rows (decision C). */
function automaticBackupStatus(prefs: AutomaticBackupPrefs, running: boolean, t: TFunction): string | null {
    if (prefs.frequency === "off") return null;
    if (running) return t("settingsLibrary.autoRunning");
    switch (prefs.lastError) {
        case "folderUnavailable":
            return t("settingsLibrary.autoFolderGone");
        case "lowSpace":
            return t("settingsLibrary.autoLowSpace");
        case "failed":
            return t("settingsLibrary.autoFailed");
        case "incomplete":
            return t("settingsLibrary.autoIncomplete");
    }
    if (prefs.lastCompletedAt != null) {
        return t("settingsLibrary.autoDone", { when: formatBackupTimestamp(prefs.lastCompletedAt) });
    }
    return t("settingsLibrary.autoNever");
}

/**
 * Resolve the manifest's critical missing-file refs (`idea:<id>/clip:<id>[/stem:<id>]`,
 * `workspace:<id>`) to song/clip names so the incomplete-backup alert can say WHICH
 * recordings are gone, not just how many.
 */
function describeMissingRecordings(
    missing: DrBackupMissingRecord[],
    workspaces: Workspace[],
    t: TFunction
): string[] {
    const lines: string[] = [];
    for (const entry of missing) {
        if (!entry.critical) continue;

        if (entry.ref.startsWith(SET_ASIDE_WORKSPACE_REF_PREFIX)) {
            lines.push(t("settingsBackup.setAsideWorkspace"));
            continue;
        }

        const workspaceMatch = entry.ref.match(/^workspace:(.+)$/);
        if (workspaceMatch) {
            const workspace = workspaces.find((item) => item.id === workspaceMatch[1]);
            lines.push(t("settingsBackup.archivedWorkspace", { title: workspace?.title ?? workspaceMatch[1] }));
            continue;
        }

        const clipMatch = entry.ref.match(/^idea:([^/]+)\/clip:([^/]+?)(?:\/stem:.+)?$/);
        if (clipMatch) {
            let resolved: string | null = null;
            for (const workspace of workspaces) {
                const idea = workspace.ideas.find((item) => item.id === clipMatch[1]);
                if (!idea) continue;
                const clip = idea.clips.find((item) => item.id === clipMatch[2]);
                const clipLabel = clip?.title?.trim() ? `${META_DOT}${clip.title.trim()}` : "";
                const stemLabel = entry.ref.includes("/stem:") ? t("settingsBackup.overdubLayer") : "";
                resolved = `"${idea.title}"${clipLabel}${stemLabel}`;
                break;
            }
            lines.push(resolved ?? entry.path.split("/").pop() ?? entry.path);
            continue;
        }

        lines.push(entry.path.split("/").pop() ?? entry.path);
    }
    return lines;
}

export function useLibraryBackupFlow() {
    const { t } = useTranslation();
    const recorder = useSharedAudioRecorder();
    const backupReminderFrequency = useStore((state) => state.backupReminderFrequency);
    const setBackupReminderFrequency = useStore((state) => state.setBackupReminderFrequency);
    const lastSuccessfulBackupAt = useStore((state) => state.lastSuccessfulBackupAt);
    const lastSuccessfulBackupFileName = useStore((state) => state.lastSuccessfulBackupFileName);
    const setLastSuccessfulBackupAt = useStore((state) => state.setLastSuccessfulBackupAt);
    const setLastSuccessfulBackupFileName = useStore((state) => state.setLastSuccessfulBackupFileName);
    // The running operation lives in the global process store so it survives leaving
    // Settings and shows in the minimizable process host; this screen just reflects it.
    const activeProcess = useProcessStore((s) => s.process);

    const automaticBackup = useStore((state) => state.automaticBackup);
    const updateAutomaticBackup = useStore((state) => state.updateAutomaticBackup);
    const automaticBackupRunning = useAutomaticBackupRunStore((state) => state.running);
    const isBackingUp = activeProcess?.kind === "backup" && activeProcess.status === "running";
    const isRestoring = activeProcess?.kind === "restore" && activeProcess.status === "running";

    // Deliberately NO abort-on-unmount: the operation lives in the global process store
    // and must survive this screen unmounting; cancellation is owned by the process host.

    const reminderOptions = useMemo(
        () =>
            REMINDER_OPTIONS.map((value) => ({
                value,
                title: getBackupReminderLabel(value),
                short: getBackupReminderShortLabel(value),
                subtitle: getBackupReminderDescription(value),
            })),
        []
    );

    const handleBackupNow = async () => {
        if (useProcessStore.getState().process?.status === "running") {
            return false;
        }

        // Cheap size scan (no reads) so the user can decide with a real number in hand.
        let estimateLine: string | null = null;
        try {
            const estimate = await estimateDisasterRecoveryBackup(useStore.getState());
            if (estimate.fileCount > 0) {
                const duration = formatDurationEstimate(
                    estimateLibraryOperationSeconds("backup", estimate.totalBytes)
                );
                estimateLine = t("settingsBackup.estimate", { count: estimate.fileCount, size: formatBytes(estimate.totalBytes), duration });
            }
        } catch {
            // Estimation is best-effort; the backup itself re-checks everything.
        }

        return await new Promise<boolean>((resolve) => {
            AppAlert.custom(
                t("settingsBackup.confirmTitle"),
                t("settingsBackup.confirmBody", { estimate: estimateLine ? `${estimateLine}.\n\n` : "" }),
                [
                    { label: t("settingsBackup.notNow"), style: "cancel", onPress: () => resolve(false) },
                    {
                        label: t("settingsBackup.backUp"),
                        style: "default",
                        icon: "cloud-upload-outline",
                        onPress: () => {
                            void runBackup().then(resolve);
                        },
                    },
                ]
            );
        });
    };

    const runBackup = async () => {
        if (useProcessStore.getState().process?.status === "running") {
            return false;
        }
        // One heavy library operation at a time, never under a take (root cause 3).
        let release: () => void;
        try {
            release = claimLibraryOperation("backup");
        } catch (error) {
            tellIfLibraryBusy(error);
            return false;
        }
        try {
            return await runBackupHoldingSlot();
        } finally {
            release();
        }
    };

    const runBackupHoldingSlot = async () => {
        const controller = new AbortController();
        const processId = `backup-${Date.now()}`;
        const store = useProcessStore.getState();
        store.start({
            id: processId,
            kind: "backup",
            title: t("settingsBackup.yourLibrary"),
            onCancel: () => controller.abort(),
        });
        const operationOptions = {
            signal: controller.signal,
            onProgress: (progress: BackupOperationProgress) =>
                useProcessStore.getState().update(progress),
        };

        // Save the already-built archive, retrying if the user backs out of the location
        // picker — the expensive build is never repeated, and backing out prompts to save
        // again or explicitly discard instead of silently losing the backup.
        const attemptSave = async (
            built: BuiltExactBackup
        ): Promise<{ saved: true; saveConfirmed: boolean } | { saved: false }> => {
            try {
                const saved = await saveBuiltLibraryBackup(built, operationOptions);
                return { saved: true, saveConfirmed: saved.saveConfirmed };
            } catch (error) {
                if (isBackupOperationCancelled(error)) {
                    // Explicit Cancel — the built archive was already cleaned up by the save step.
                    await discardBuiltLibraryBackup(built.archiveUri).catch(() => {});
                    throw error;
                }
                if (error instanceof Error && error.message === BACKUP_SAVE_CANCELLED_MESSAGE) {
                    // Every way out settles (overnight check 2026-10-20: a second save that
                    // failed or was cancelled left the backup hanging forever). A scrim tap
                    // asks again: the built backup is either saved or discarded on purpose.
                    return await new Promise((resolve, reject) => {
                        const ask = () =>
                            AppAlert.custom(
                                t("settingsBackup.saveTitle"),
                                t("settingsBackup.saveBody", { title: built.archiveTitle }),
                                [
                                    {
                                        label: t("settingsBackup.discard"),
                                        style: "destructive",
                                        onPress: () => {
                                            void discardBuiltLibraryBackup(built.archiveUri)
                                                .catch(() => {})
                                                .finally(() => resolve({ saved: false }));
                                        },
                                    },
                                    {
                                        label: t("settingsBackup.chooseLocation"),
                                        style: "default",
                                        icon: "folder-outline",
                                        onPress: () => {
                                            // The picker waits for the dialog to leave, or iOS
                                            // refuses to present it.
                                            void afterOverlayCloses()
                                                .then(() => attemptSave(built))
                                                .then(resolve, reject);
                                        },
                                    },
                                ],
                                { onDismiss: ask }
                            );
                        ask();
                    });
                }
                throw error;
            }
        };

        try {
            const built = await buildExactLibraryBackup(useStore.getState(), operationOptions);
            const backupFileName = built.archiveTitle;

            const outcome = await attemptSave(built);
            if (!outcome.saved) {
                useProcessStore.getState().dismiss(processId);
                return false;
            }

            if (built.status === "incomplete") {
                useProcessStore.getState().dismiss(processId);
                const missingCritical = built.manifest.missing.filter((entry) => entry.critical);
                const named = describeMissingRecordings(
                    built.manifest.missing,
                    useStore.getState().workspaces,
                    t
                );
                const shown = named.slice(0, MISSING_LIST_MAX);
                const overflow = named.length - shown.length;
                const listBlock = shown.length
                    ? `\n\n${shown.map((line) => `• ${line}`).join("\n")}${overflow > 0 ? `\n• ${t("settingsBackup.moreMissing", { count: overflow })}` : ""}\n\n`
                    : " ";
                AppAlert.info(
                    t("settingsBackup.incompleteTitle"),
                    t("settingsBackup.incompleteBody", { name: backupFileName, count: missingCritical.length, list: listBlock })
                );
                return false;
            }

            const recordSuccessfulBackup = () => {
                haptic.success();
                const finishedAt = Date.now();
                setLastSuccessfulBackupAt(finishedAt);
                setLastSuccessfulBackupFileName(backupFileName);
                // A fresh install after an uninstall offers this backup back.
                void noteBackupFinished({
                    at: finishedAt,
                    kind: "file",
                    where: backupFileName,
                    ideaCount: useStore.getState().workspaces.reduce((sum, ws) => sum + ws.ideas.length, 0),
                });
                // The alert is the single success surface — clear the process instead of
                // stacking a terminal takeover behind the dialog.
                useProcessStore.getState().dismiss(processId);
                AppAlert.custom(
                    t("settingsBackup.ready"),
                    t("settingsBackup.readyBody", { name: backupFileName }),
                    [
                        {
                            label: t("settingsBackup.copyName"),
                            style: "default",
                            icon: "copy-outline",
                            onPress: () => {
                                void Clipboard.setStringAsync(backupFileName);
                            },
                        },
                        { label: t("common.done"), style: "default" },
                    ]
                );
            };

            if (!outcome.saveConfirmed) {
                // We can't confirm the share-sheet save, so don't flash "done" — clear the
                // process and let the confirm dialog record success if the user did save.
                useProcessStore.getState().dismiss(processId);
                AppAlert.custom(
                    t("settingsBackup.confirmSaved"),
                    t("settingsBackup.confirmSavedBody"),
                    [
                        { label: t("settingsBackup.notSaved"), style: "cancel" },
                        {
                            label: t("settingsBackup.savedIt"),
                            style: "default",
                            onPress: recordSuccessfulBackup,
                        },
                    ]
                );
                return false;
            }

            recordSuccessfulBackup();
            return true;
        } catch (error) {
            if (isBackupOperationCancelled(error)) {
                useProcessStore.getState().dismiss(processId);
                return false;
            }

            // Our own guards (ensureBackupDiskSpace, the 4 GB limit) throw sentences
            // written for people, with the exact figures; the low-level out-of-space
            // string becomes friendly copy; anything else is logged, not shown.
            const raw = error instanceof Error ? error.message : "";
            const message = /enospc|no space left on device/i.test(raw)
                ? t("settingsBackup.lowStorage")
                : userFacingMessage(error, t("settingsBackup.failedBody"));
            useProcessStore.getState().setStatus("error", message);
            AppAlert.error(t("settingsBackup.failed"), message);
            return false;
        }
    };

    const runRestore = async (
        target: RestoreTarget,
        mode: "replace" | "merge",
        allowIncomplete = false
    ) => {
        if (recorder.isRecording || recorder.isPaused) {
            AppAlert.info(
                t("settingsBackup.finishRecording"),
                t("settingsBackup.finishRecordingBody")
            );
            return;
        }
        if (useProcessStore.getState().process?.status === "running") {
            return;
        }
        // A restore owns the library: an automatic run in flight stops first (it steps
        // aside in the gate), and nothing else heavy may run beside it (root cause 3).
        cancelAutomaticBackup();
        let release: () => void;
        try {
            release = claimLibraryOperation("restore");
        } catch (error) {
            tellIfLibraryBusy(error);
            return;
        }
        try {
            await runRestoreHoldingSlot(target, mode, allowIncomplete);
        } finally {
            release();
        }
    };

    const runRestoreHoldingSlot = async (
        target: RestoreTarget,
        mode: "replace" | "merge",
        allowIncomplete: boolean
    ) => {
        const controller = new AbortController();
        const processId = `restore-${Date.now()}`;
        useProcessStore.getState().start({
            id: processId,
            kind: "restore",
            title: mode === "merge" ? t("settingsBackup.merging") : t("settingsBackup.fromBackup"),
            onCancel: () => controller.abort(),
            replacesLibrary: mode === "replace",
        });
        try {
            const restoreOptions: DisasterRecoveryRestoreOptions = {
                signal: controller.signal,
                onProgress: (progress) => {
                    // The committing phase can't be cancelled — reflect that in the process.
                    if (progress.phase === "committing") useProcessStore.getState().setCanCancel(false);
                    useProcessStore.getState().update(progress);
                },
                displacedWorkspaces: useStore.getState().workspaces,
                mode,
                currentSnapshot:
                    mode === "merge"
                        ? () => buildPersistedAppStoreSnapshot(useStore.getState())
                        : undefined,
                allowIncomplete,
                confirmReplace: mode === "replace" ? confirmReplaceWithBackup : undefined,
            };
            const result =
                target.kind === "zip"
                    ? await restoreFromDisasterRecoveryBackup(target.uri, restoreOptions)
                    : await restoreFromSource(await openFolderRestoreSource(target.handle), restoreOptions);
            useProcessStore.getState().setStatus(
                "success",
                result.skipped.length > 0
                    ? t("settingsBackup.restoredMissing", { count: result.skipped.length })
                    : t("settingsBackup.restored")
            );
        } catch (error) {
            if (isBackupOperationCancelled(error)) {
                useProcessStore.getState().dismiss(processId);
                return;
            }
            if (error instanceof DrRestoreIncompleteError && !allowIncomplete) {
                // The backup itself recorded missing recordings. In a disaster this file may
                // be all the user has — offer to salvage everything else instead of a dead end.
                useProcessStore.getState().dismiss(processId);
                const count = error.missingCriticalCount;
                AppAlert.custom(
                    t("settingsBackup.incompleteRestore"),
                    t("settingsBackup.incompleteRestoreBody", { count }),
                    [
                        { label: t("common.cancel"), style: "cancel" },
                        {
                            label: t("settingsBackup.restoreAnyway"),
                            style: "default",
                            icon: "medkit-outline",
                            description: t("settingsBackup.restoreAnywayDesc", { count }),
                            onPress: () => {
                                void runRestore(target, mode, true);
                            },
                        },
                    ]
                );
                return;
            }
            // The precise (English) reason stays in the log for support; the alert shows
            // the translated, code-mapped copy.
            console.warn("[restore] failed", error);
            const message = describeDrRestoreError(error);
            useProcessStore.getState().setStatus("error", message);
            AppAlert.error(t("settingsBackup.restoreFailed"), message);
        }
    };

    /**
     * Replace, once the backup has been read: which backup this is (its date and size)
     * against what the library holds now, before anything is written (audit 02 G3).
     */
    const confirmReplaceWithBackup = (backup: { createdAt: number; ideaCount: number }) =>
        new Promise<boolean>((resolve) => {
            // Nothing here to lose (a fresh install): no warning about what is removed.
            if (isBlankLibrary(useStore.getState())) {
                resolve(true);
                return;
            }
            const date = Number.isFinite(backup.createdAt)
                ? new Date(backup.createdAt).toLocaleDateString(currentFormatLocale(), {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                  })
                : "—";
            const current = useStore.getState().workspaces.reduce((sum, ws) => sum + ws.ideas.length, 0);
            AppAlert.custom(
                t("replaceRestore.title"),
                t("replaceRestore.body", { date, count: backup.ideaCount, current }),
                [
                    { label: t("common.cancel"), style: "cancel", onPress: () => resolve(false) },
                    {
                        label: t("settingsBackup.replaceEverything"),
                        style: "destructive",
                        icon: "swap-horizontal-outline",
                        onPress: () => resolve(true),
                    },
                ],
                { onDismiss: () => resolve(false) }
            );
        });

    /** Merge or replace: the same question for a file and for the folder. */
    const askRestoreMode = (target: RestoreTarget, sizeLine: string) => {
        // A blank library (a fresh install, a returning person) has nothing to keep:
        // the question would only be noise, and a merge would leave the empty starter
        // "My Songs" beside the restored one. The backup becomes the library.
        if (isBlankLibrary(useStore.getState())) {
            void runRestore(target, "replace");
            return;
        }
        AppAlert.custom(
            t("settingsBackup.restoreTitle"),
            t("settingsBackup.restoreBody", { size: sizeLine }),
            [
                { label: t("common.cancel"), style: "cancel" },
                {
                    label: t("settingsBackup.keepNewer"),
                    style: "default",
                    icon: "git-merge-outline",
                    description: t("settingsBackup.keepNewerDesc"),
                    onPress: () => {
                        void runRestore(target, "merge");
                    },
                },
                {
                    label: t("settingsBackup.replaceEverything"),
                    style: "destructive",
                    icon: "swap-horizontal-outline",
                    description: t("settingsBackup.replaceDesc"),
                    onPress: () => {
                        void runRestore(target, "replace");
                    },
                },
            ]
        );
    };

    const restoreFromFolder = async () => {
        let handle = useStore.getState().automaticBackup.folder?.handle ?? null;
        if (!handle) {
            try {
                handle = (await pickBackupFolder())?.handle ?? null;
            } catch {
                haptic.error();
                AppAlert.error(t("settingsBackup.folderFailedTitle"), t("settingsBackup.folderFailed"));
                return;
            }
        }
        if (!handle) return;
        askRestoreMode({ kind: "folder", handle }, "");
    };

    /**
     * "Restore": from a saved .zip, or (builds with automatic backup) from the backup
     * folder. Also the welcome screen's door on a fresh install.
     */
    const handleRestore = async () => {
        if (useProcessStore.getState().process?.status === "running") {
            return;
        }
        if (!isBackupFolderAvailable()) {
            await restoreFromFile();
            return;
        }
        const folderName = useStore.getState().automaticBackup.folder?.name;
        AppAlert.custom(t("settingsBackup.restoreFromTitle"), "", [
            { label: t("common.cancel"), style: "cancel" },
            {
                label: t("settingsBackup.backupFolder"),
                style: "default",
                icon: "folder-outline",
                description: folderName ?? t("settingsBackup.backupFolderDesc"),
                onPress: () => {
                    void afterOverlayCloses().then(restoreFromFolder);
                },
            },
            {
                label: t("settingsBackup.backupFile"),
                style: "default",
                icon: "document-outline",
                description: t("settingsBackup.backupFileDesc"),
                onPress: () => {
                    void afterOverlayCloses().then(restoreFromFile);
                },
            },
        ]);
    };

    /** Straight to where the last backup went (the return note knows): no chooser. */
    const handleRestoreFrom = async (kind: "file" | "folder") => {
        if (useProcessStore.getState().process?.status === "running") return;
        if (kind === "folder" && isBackupFolderAvailable()) await restoreFromFolder();
        else await restoreFromFile();
    };

    const restoreFromFile = async () => {
        // Generic single-slot guard (like backup/export): a running EXPORT must also block
        // a restore, or start() would clobber its process slot mid-operation.
        if (useProcessStore.getState().process?.status === "running") {
            return;
        }
        if (recorder.isRecording || recorder.isPaused) {
            AppAlert.info(
                t("settingsBackup.finishRecording"),
                t("settingsBackup.finishRecordingBody")
            );
            return;
        }

        let picked: DocumentPicker.DocumentPickerResult;
        try {
            picked = await DocumentPicker.getDocumentAsync({
                type: ["application/zip", "application/x-zip-compressed", "*/*"],
                multiple: false,
                copyToCacheDirectory: true,
            });
        } catch {
            AppAlert.error(t("settingsBackup.restoreFailed"), t("settingsBackup.pickerFailed"));
            return;
        }

        if (picked.canceled || picked.assets.length === 0) {
            return;
        }

        const asset = picked.assets[0]!;

        // A shareable SongNook Archive is a different format and belongs in the Import flow.
        // Catch it before the destructive confirm so the user isn't told their backup is corrupt.
        if ((await detectPickedArchiveKind(asset.uri)) === "songnook-archive") {
            AppAlert.info(
                t("settingsBackup.shareArchiveTitle"),
                t("settingsBackup.shareArchiveBody")
            );
            return;
        }

        const sizeLine =
            typeof asset.size === "number" && asset.size > 0
                ? t("settingsBackup.restoreSize", { size: formatBytes(asset.size), duration: formatDurationEstimate(estimateLibraryOperationSeconds("restore", asset.size)) })
                : "";
        askRestoreMode({ kind: "zip", uri: asset.uri }, sizeLine);
    };

    // ── Automatic backup (decision C) ──

    const chooseBackupFolder = async (): Promise<AutomaticBackupPrefs["folder"]> => {
        try {
            const picked = await pickBackupFolder();
            if (picked) updateAutomaticBackup({ folder: picked, lastError: null });
            return picked;
        } catch (error) {
            console.warn("[AutoBackup] folder pick failed", error);
            haptic.error();
            AppAlert.error(t("settingsBackup.folderFailedTitle"), t("settingsBackup.folderFailed"));
            return null;
        }
    };

    const setAutomaticBackupFrequency = async (frequency: AutomaticBackupFrequency) => {
        if (frequency === "off") {
            cancelAutomaticBackup();
            updateAutomaticBackup({ frequency });
            return;
        }
        // Turning it on asks for the folder once; backing out leaves it off.
        const folder = useStore.getState().automaticBackup.folder ?? (await chooseBackupFolder());
        if (!folder) return;
        updateAutomaticBackup({ frequency });
        void runAutomaticBackupNow({ userStarted: true });
    };

    const changeBackupFolder = async () => {
        const picked = await chooseBackupFolder();
        if (picked && useStore.getState().automaticBackup.frequency !== "off") {
            // A new folder starts empty: fill it now.
            updateAutomaticBackup({ lastCompletedAt: null });
            void runAutomaticBackupNow({ userStarted: true });
        }
    };

    const automaticBackupOptions = AUTO_BACKUP_OPTIONS.map((value) => ({
        value,
        label: t(value === "off" ? "settingsLibrary.autoOff" : value === "daily" ? "settingsLibrary.autoDaily" : "settingsLibrary.autoWeekly"),
    }));

    return {
        automaticBackupAvailable: isBackupFolderAvailable(),
        automaticBackup,
        automaticBackupOptions,
        automaticBackupStatus: automaticBackupStatus(automaticBackup, automaticBackupRunning, t),
        automaticBackupHint:
            automaticBackup.frequency !== "off" && automaticBackup.lastCompletedAt == null && !automaticBackup.lastError
                ? t(Platform.OS === "ios" ? "settingsLibrary.autoHintIos" : "settingsLibrary.autoHintAndroid")
                : null,
        setAutomaticBackupFrequency,
        changeBackupFolder,
        backupReminderFrequency,
        setBackupReminderFrequency,
        lastSuccessfulBackupAt,
        lastSuccessfulBackupFileName,
        lastSuccessfulBackupLabel: formatBackupTimestamp(lastSuccessfulBackupAt),
        reminderOptions,
        isBackingUp,
        backupProgressLabel: isBackingUp && activeProcess ? formatProcessProgress(activeProcess.progress) : null,
        handleBackupNow,
        isRestoring,
        restoreProgressLabel: isRestoring && activeProcess ? formatProcessProgress(activeProcess.progress) : null,
        handleRestore,
        handleRestoreFrom,
        copyLastBackupFileName: async () => {
            if (!lastSuccessfulBackupFileName) {
                return false;
            }

            await Clipboard.setStringAsync(lastSuccessfulBackupFileName);
            toast(t("settingsBackup.copied"), "copy-outline");
            return true;
        },
    };
}
