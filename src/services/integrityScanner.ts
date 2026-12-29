import * as FileSystem from "expo-file-system/legacy";
import { i18n } from "../i18n/instance";
import type { Playlist, SongIdea, Workspace } from "../types";
import { SONG_NOOK_AUDIO_DIR } from "./storagePaths";
import {
    collectManagedAudioUrisFromWorkspaces,
    collectManagedIdeaPhotoUris,
    isLibraryAudioFile,
    listFilesRecursively,
} from "./managedMedia";

/**
 * Read-only structural + referential integrity scan of the library. Surfaces the problems
 * that silently corrupt a recording archive: duplicate IDs, broken lineage, dangling
 * references, missing audio files, and true orphans.
 *
 * Orphan detection is overdub-aware — it treats clip audio, source audio, overdub stems,
 * AND rendered mixes as "referenced", so stems/mixes are never mistaken for standalone
 * orphans (the gap in the older recovery scan).
 */

export type IntegrityIssue =
    | { type: "duplicate-id"; scope: "workspace" | "collection" | "idea" | "clip" | "overdub-stem"; id: string }
    | { type: "lineage-cycle"; ideaId: string; clipId: string }
    | { type: "dangling-parent"; ideaId: string; clipId: string; parentClipId: string }
    | { type: "dangling-group-assignment"; ideaId: string; clipId: string; groupId: string }
    | { type: "missing-primary"; ideaId: string }
    | { type: "multiple-primary"; ideaId: string; count: number }
    | { type: "dangling-playlist-item"; playlistId: string; itemId: string; reason: string }
    | { type: "missing-file"; ref: string; path: string }
    | { type: "missing-photo"; path: string }
    | { type: "orphan-file"; path: string };

export type IntegrityReport = {
    scannedAt: string;
    counts: { workspaces: number; collections: number; ideas: number; clips: number };
    issues: IntegrityIssue[];
    ok: boolean;
};

function checkUniqueIds(workspaces: Workspace[], issues: IntegrityIssue[]) {
    const seen = {
        workspace: new Set<string>(),
        collection: new Set<string>(),
        idea: new Set<string>(),
        clip: new Set<string>(),
        "overdub-stem": new Set<string>(),
    } as const;

    const note = (scope: keyof typeof seen, id: string) => {
        if (seen[scope].has(id)) issues.push({ type: "duplicate-id", scope, id });
        else seen[scope].add(id);
    };

    for (const workspace of workspaces) {
        note("workspace", workspace.id);
        for (const collection of workspace.collections) note("collection", collection.id);
        for (const idea of workspace.ideas) {
            note("idea", idea.id);
            for (const clip of idea.clips) {
                note("clip", clip.id);
                for (const stem of clip.overdub?.stems ?? []) note("overdub-stem", stem.id);
            }
        }
    }
}

function checkIdeaLineageAndGroups(idea: SongIdea, issues: IntegrityIssue[]) {
    const clipIds = new Set(idea.clips.map((clip) => clip.id));
    const byId = new Map(idea.clips.map((clip) => [clip.id, clip]));

    // Dangling parent references.
    for (const clip of idea.clips) {
        if (clip.parentClipId && !clipIds.has(clip.parentClipId)) {
            issues.push({
                type: "dangling-parent",
                ideaId: idea.id,
                clipId: clip.id,
                parentClipId: clip.parentClipId,
            });
        }
    }

    // Lineage cycles: walk each clip's parent chain, flag if it returns to a visited node.
    for (const start of idea.clips) {
        const visited = new Set<string>();
        let cursor = start.parentClipId ? byId.get(start.parentClipId) : undefined;
        while (cursor) {
            if (cursor.id === start.id || visited.has(cursor.id)) {
                issues.push({ type: "lineage-cycle", ideaId: idea.id, clipId: start.id });
                break;
            }
            visited.add(cursor.id);
            cursor = cursor.parentClipId ? byId.get(cursor.parentClipId) : undefined;
        }
    }

    // Group assignments must point at an existing clip AND an existing group.
    const groupIds = new Set((idea.clipGroups ?? []).map((group) => group.id));
    for (const [clipId, groupId] of Object.entries(idea.clipGroupAssignments ?? {})) {
        if (!clipIds.has(clipId) || !groupIds.has(groupId)) {
            issues.push({ type: "dangling-group-assignment", ideaId: idea.id, clipId, groupId });
        }
    }

    // Project ideas with clips should have exactly one primary.
    if (idea.kind === "project" && idea.clips.length > 0) {
        const primaries = idea.clips.filter((clip) => clip.isPrimary).length;
        if (primaries === 0) issues.push({ type: "missing-primary", ideaId: idea.id });
        else if (primaries > 1) issues.push({ type: "multiple-primary", ideaId: idea.id, count: primaries });
    }
}

function checkPlaylists(workspaces: Workspace[], playlists: Playlist[], issues: IntegrityIssue[]) {
    const workspaceIds = new Set(workspaces.map((w) => w.id));
    const collectionIds = new Set(workspaces.flatMap((w) => w.collections.map((c) => c.id)));
    const ideaIds = new Set(workspaces.flatMap((w) => w.ideas.map((i) => i.id)));
    const clipIds = new Set(workspaces.flatMap((w) => w.ideas.flatMap((i) => i.clips.map((c) => c.id))));

    for (const playlist of playlists) {
        for (const item of playlist.items) {
            let reason: string | null = null;
            if (!workspaceIds.has(item.workspaceId)) reason = "missing workspace";
            else if (!collectionIds.has(item.collectionId)) reason = "missing collection";
            else if (!ideaIds.has(item.ideaId)) reason = "missing idea";
            else if (item.clipId && !clipIds.has(item.clipId)) reason = "missing clip";
            if (reason) {
                issues.push({ type: "dangling-playlist-item", playlistId: playlist.id, itemId: item.id, reason });
            }
        }
    }
}

async function checkFiles(workspaces: Workspace[], issues: IntegrityIssue[]) {
    const referenced = collectManagedAudioUrisFromWorkspaces(workspaces);

    // Missing files: every referenced managed audio file must exist on disk.
    const missingChecks = await Promise.all(
        Array.from(referenced).map(async (uri) => {
            try {
                const info = await FileSystem.getInfoAsync(uri);
                return info.exists ? null : uri;
            } catch {
                return uri;
            }
        })
    );
    // A lost photo is not a lost recording, and must not read as one.
    const photos = new Set(
        workspaces.flatMap((workspace) => [
            ...workspace.ideas.flatMap(collectManagedIdeaPhotoUris),
            ...(workspace.collections ?? []).flatMap(collectManagedIdeaPhotoUris),
        ])
    );
    for (const uri of missingChecks) {
        if (!uri) continue;
        issues.push(photos.has(uri) ? { type: "missing-photo", path: uri } : { type: "missing-file", ref: "clip-audio", path: uri });
    }

    // Orphan files: compare canonical full URIs recursively. Restores intentionally place
    // media in token-scoped subdirectories, and basenames are not globally unique. Only
    // recordings count, by the same rule Recover uses: every clip's `.waveform` sidecar
    // lives in this folder too, and counting those reported a healthy library of 300
    // clips as ~300 orphans while Recover found nothing (founder, 2026-11-18).
    try {
        const files = await listFilesRecursively(SONG_NOOK_AUDIO_DIR);
        for (const fileUri of files) {
            if (isLibraryAudioFile(fileUri) && !referenced.has(fileUri)) {
                issues.push({ type: "orphan-file", path: fileUri });
            }
        }
    } catch {
        // Directory unreadable — nothing to report here.
    }
}

export async function scanLibraryIntegrity(
    workspaces: Workspace[],
    playlists: Playlist[]
): Promise<IntegrityReport> {
    const issues: IntegrityIssue[] = [];

    checkUniqueIds(workspaces, issues);
    for (const workspace of workspaces) {
        for (const idea of workspace.ideas) checkIdeaLineageAndGroups(idea, issues);
    }
    checkPlaylists(workspaces, playlists, issues);
    await checkFiles(workspaces, issues);

    let collections = 0;
    let ideas = 0;
    let clips = 0;
    for (const workspace of workspaces) {
        collections += workspace.collections.length;
        ideas += workspace.ideas.length;
        for (const idea of workspace.ideas) clips += idea.clips.length;
    }

    return {
        scannedAt: new Date().toISOString(),
        counts: { workspaces: workspaces.length, collections, ideas, clips },
        issues,
        ok: issues.length === 0,
    };
}

/** Translation key suffix per issue type (`settingsStorage.issueKind.*`). */
const ISSUE_KIND_KEYS: Record<IntegrityIssue["type"], string> = {
    "duplicate-id": "duplicateId",
    "lineage-cycle": "lineageCycle",
    "dangling-parent": "danglingParent",
    "dangling-group-assignment": "danglingGroup",
    "missing-primary": "missingPrimary",
    "multiple-primary": "multiplePrimary",
    "dangling-playlist-item": "danglingPlaylistItem",
    "missing-file": "missingFile",
    "missing-photo": "missingPhoto",
    "orphan-file": "orphanFile",
};

/** A short translated summary of a report: counts per issue type, never the list. */
export function summarizeIntegrityReport(report: IntegrityReport): string {
    if (report.ok) {
        return i18n.t("settingsStorage.integrityOk", {
            ideas: report.counts.ideas,
            clips: report.counts.clips,
        });
    }
    const byType = new Map<IntegrityIssue["type"], number>();
    for (const issue of report.issues) byType.set(issue.type, (byType.get(issue.type) ?? 0) + 1);
    return Array.from(byType.entries())
        .map(([type, count]) =>
            i18n.t("settingsStorage.issueCount", {
                count,
                issue: i18n.t(`settingsStorage.issueKind.${ISSUE_KIND_KEYS[type]}`),
            })
        )
        .join(", ");
}
