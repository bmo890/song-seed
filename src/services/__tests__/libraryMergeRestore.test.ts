import { mergeRestoredLibrary } from "../libraryMergeRestore";
import type { PersistedAppStore } from "../../state/storeTypes";

function clip(id: string, overrides: Record<string, unknown> = {}) {
    return {
        id,
        title: `Clip ${id}`,
        notes: "",
        createdAt: 0,
        isPrimary: false,
        audioUri: `songnook/audio/${id}.m4a`,
        ...overrides,
    };
}

function idea(id: string, clips: unknown[], overrides: Record<string, unknown> = {}) {
    return {
        id,
        title: `Idea ${id}`,
        notes: "",
        status: "seed",
        completionPct: 0,
        kind: "project",
        collectionId: "col-1",
        createdAt: 0,
        lastActivityAt: 0,
        clips,
        ...overrides,
    };
}

function workspace(id: string, ideas: unknown[], overrides: Record<string, unknown> = {}) {
    return {
        id,
        title: `Workspace ${id}`,
        collections: [
            {
                id: "col-1",
                title: "Ideas",
                workspaceId: id,
                createdAt: 0,
                updatedAt: 0,
            },
        ],
        ideas,
        ...overrides,
    };
}

function snapshot(overrides: Partial<Record<keyof PersistedAppStore, unknown>>): PersistedAppStore {
    return {
        workspaces: [],
        activityEvents: [],
        activeWorkspaceId: null,
        primaryWorkspaceId: null,
        primaryCollectionIdByWorkspace: {},
        lastUsedWorkspaceId: null,
        workspaceStartupPreference: "last-used",
        workspaceListOrder: "last-worked",
        workspaceLastOpenedAt: {},
        collectionLastOpenedAt: {},
        playlists: [],
        songbooks: [],
        setlists: [],
        preferredRecordingInputId: null,
        bluetoothMonitoringCalibrations: {},
        metronomeBpm: 120,
        metronomeMeterId: "4-4",
        metronomeOutputs: {},
        metronomeBeepLevel: 0.5,
        metronomeHapticLevel: 0.5,
        metronomeCountInBars: 0,
        globalCustomClipTags: [],
        backupReminderFrequency: "off",
        hapticsEnabled: true,
        lastSuccessfulBackupAt: null,
        lastSuccessfulBackupFileName: null,
        backupReminderLastPromptedAt: null,
        notes: [],
        wordLadders: [],
        cutUpSparks: [],
        ideasFilter: "all",
        ideasSort: "recent",
        primaryFilter: "all",
        primarySort: "recent",
        ...overrides,
    } as unknown as PersistedAppStore;
}

describe("mergeRestoredLibrary", () => {
    it("keeps current-only items and brings back backup-only items at every level", () => {
        const restored = snapshot({
            workspaces: [
                workspace("ws-1", [
                    idea("idea-1", [clip("clip-a"), clip("clip-lost")]),
                    idea("idea-lost", [clip("clip-x")]),
                ]),
                workspace("ws-lost", [idea("idea-z", [clip("clip-z")])]),
            ],
        });
        const current = snapshot({
            workspaces: [
                workspace("ws-1", [
                    idea("idea-1", [clip("clip-a", { title: "Edited after backup" }), clip("clip-new")]),
                    idea("idea-new", [clip("clip-n")]),
                ]),
                workspace("ws-new", [idea("idea-w", [clip("clip-w")])]),
            ],
        });

        const merged = mergeRestoredLibrary(restored, current);

        const ws1 = merged.workspaces.find((ws) => ws.id === "ws-1")!;
        const idea1 = ws1.ideas.find((item) => item.id === "idea-1")!;
        // Collision → current (newer) wins.
        expect(idea1.clips.find((c) => c.id === "clip-a")!.title).toBe("Edited after backup");
        // Current-only survives; backup-only comes back.
        expect(idea1.clips.map((c) => c.id).sort()).toEqual(["clip-a", "clip-lost", "clip-new"]);
        expect(ws1.ideas.map((item) => item.id).sort()).toEqual([
            "idea-1",
            "idea-lost",
            "idea-new",
        ]);
        expect(merged.workspaces.map((ws) => ws.id).sort()).toEqual(["ws-1", "ws-lost", "ws-new"]);
    });

    it("brings a photo back to an idea that lost it, and never over a newer one", () => {
        const photo = (name: string) => ({ uri: `songnook/audio/photos/${name}.jpg`, thumbUri: `songnook/audio/photos/${name}-small.jpg`, addedAt: 1 });
        const merged = mergeRestoredLibrary(
            snapshot({ workspaces: [workspace("ws-1", [idea("lost", [], { photo: photo("old") }), idea("kept", [], { photo: photo("old") })])] }),
            snapshot({ workspaces: [workspace("ws-1", [idea("lost", []), idea("kept", [], { photo: photo("new") })])] })
        );
        const find = (id: string) => merged.workspaces[0]!.ideas.find((item) => item.id === id)!;
        expect(find("lost").photo).toEqual(photo("old"));
        expect(find("kept").photo).toEqual(photo("new"));
    });

    it("brings a cover back to a collection that lost it, and never over a newer one", () => {
        const photo = (name: string) => ({ uri: `songnook/audio/photos/${name}.jpg`, thumbUri: `songnook/audio/photos/${name}-small.jpg`, addedAt: 1 });
        const withCover = (id: string, cover?: ReturnType<typeof photo>) =>
            workspace(id, [], {
                collections: [
                    { id: "lost", title: "A", workspaceId: id, createdAt: 0, updatedAt: 0, ...(cover ? { photo: cover } : null) },
                    { id: "kept", title: "B", workspaceId: id, createdAt: 0, updatedAt: 0, photo: cover ?? photo("new") },
                ],
            });
        const merged = mergeRestoredLibrary(
            snapshot({ workspaces: [withCover("ws-1", photo("old"))] }),
            snapshot({ workspaces: [withCover("ws-1")] })
        );
        const find = (id: string) => merged.workspaces[0]!.collections.find((item) => item.id === id)!;
        expect(find("lost").photo).toEqual(photo("old"));
        expect(find("kept").photo).toEqual(photo("new"));
    });

    it("never lets a returning backup clip steal the primary flag", () => {
        const restored = snapshot({
            workspaces: [
                workspace("ws-1", [
                    idea("idea-1", [clip("clip-old-primary", { isPrimary: true })]),
                ]),
            ],
        });
        const current = snapshot({
            workspaces: [
                workspace("ws-1", [idea("idea-1", [clip("clip-current", { isPrimary: true })])]),
            ],
        });

        const merged = mergeRestoredLibrary(restored, current);
        const clips = merged.workspaces[0].ideas[0].clips;
        expect(clips.filter((c) => c.isPrimary).map((c) => c.id)).toEqual(["clip-current"]);
        expect(clips.map((c) => c.id).sort()).toEqual(["clip-current", "clip-old-primary"]);
    });

    it("unions top-level collections by id with current winning collisions", () => {
        const restored = snapshot({
            notes: [
                { id: "note-1", title: "Old title", body: "", createdAt: 0, updatedAt: 0 },
                { id: "note-lost", title: "Lost", body: "", createdAt: 0, updatedAt: 0 },
            ],
            playlists: [{ id: "pl-lost", title: "Lost playlist", items: [] }],
        });
        const current = snapshot({
            notes: [{ id: "note-1", title: "New title", body: "", createdAt: 0, updatedAt: 5 }],
            playlists: [{ id: "pl-new", title: "New playlist", items: [] }],
        });

        const merged = mergeRestoredLibrary(restored, current);
        expect(merged.notes.map((n) => n.id).sort()).toEqual(["note-1", "note-lost"]);
        expect(merged.notes.find((n) => n.id === "note-1")!.title).toBe("New title");
        expect(merged.playlists.map((p) => p.id).sort()).toEqual(["pl-lost", "pl-new"]);
    });

    it("brings back backup-only Lyrics Sparks of every kind (regression: magpie sparks were dropped)", () => {
        const spark = (id: string, type: "cut-up" | "magpie") => ({ id, type, title: id, createdAt: 0, updatedAt: 0 });
        const restored = snapshot({
            wordLadders: [{ id: "wl-lost", title: "Lost ladder" }],
            cutUpSparks: [spark("cu-lost", "cut-up")],
            magpieSparks: [spark("mg-lost", "magpie"), spark("mg-1", "magpie")],
        });
        const current = snapshot({
            wordLadders: [],
            cutUpSparks: [],
            magpieSparks: [{ ...spark("mg-1", "magpie"), title: "Kept edits" }],
        });

        const merged = mergeRestoredLibrary(restored, current);
        expect(merged.wordLadders.map((w) => w.id)).toEqual(["wl-lost"]);
        expect(merged.cutUpSparks.map((c) => c.id)).toEqual(["cu-lost"]);
        expect(merged.magpieSparks.map((m) => m.id).sort()).toEqual(["mg-1", "mg-lost"]);
        expect(merged.magpieSparks.find((m) => m.id === "mg-1")!.title).toBe("Kept edits");
    });

    it("keeps current scalar settings and merges keyed records per key", () => {
        const restored = snapshot({
            metronomeBpm: 90,
            backupReminderFrequency: "weekly",
            workspaceLastOpenedAt: { "ws-1": 100, "ws-lost": 50 },
        });
        const current = snapshot({
            metronomeBpm: 128,
            backupReminderFrequency: "monthly",
            workspaceLastOpenedAt: { "ws-1": 900 },
        });

        const merged = mergeRestoredLibrary(restored, current);
        expect(merged.metronomeBpm).toBe(128);
        expect(merged.backupReminderFrequency).toBe("monthly");
        expect(merged.workspaceLastOpenedAt).toEqual({ "ws-1": 900, "ws-lost": 50 });
    });

    it("never brings back a moved idea or take as a second copy (overnight check 2026-10-20)", () => {
        // Since the backup: idea-2 moved from ws-1 to ws-2, and clip-b moved into idea-3.
        const restored = snapshot({
            workspaces: [
                workspace("ws-1", [idea("idea-1", [clip("clip-a"), clip("clip-b")]), idea("idea-2", [clip("clip-c")])]),
                workspace("ws-2", [], { collections: [{ id: "col-2", title: "Other", workspaceId: "ws-2", createdAt: 0, updatedAt: 0 }] }),
            ],
        });
        const current = snapshot({
            workspaces: [
                workspace("ws-1", [idea("idea-1", [clip("clip-a")])]),
                workspace("ws-2", [idea("idea-2", [clip("clip-c")], { collectionId: "col-2" }), idea("idea-3", [clip("clip-b")], { collectionId: "col-2" })], {
                    collections: [{ id: "col-2", title: "Other", workspaceId: "ws-2", createdAt: 0, updatedAt: 0 }],
                }),
            ],
        });

        const merged = mergeRestoredLibrary(restored, current);
        const ideaIds = merged.workspaces.flatMap((w) => w.ideas.map((i) => i.id));
        const clipIds = merged.workspaces.flatMap((w) => w.ideas.flatMap((i) => i.clips.map((c) => c.id)));
        expect(ideaIds.sort()).toEqual(["idea-1", "idea-2", "idea-3"]);
        expect(clipIds.sort()).toEqual(["clip-a", "clip-b", "clip-c"]);
    });

    it("still brings back a deleted take whose sketch remains", () => {
        const restored = snapshot({ workspaces: [workspace("ws-1", [idea("idea-1", [clip("clip-a"), clip("clip-gone")])])] });
        const current = snapshot({ workspaces: [workspace("ws-1", [idea("idea-1", [clip("clip-a", { isPrimary: true })])])] });
        const merged = mergeRestoredLibrary(restored, current);
        expect(merged.workspaces[0].ideas[0].clips.map((c) => c.id)).toEqual(["clip-a", "clip-gone"]);
    });

    it("brings a deleted layer back to its take, muted, and leaves the mix alone", () => {
        const stem = (id: string, extra: Record<string, unknown> = {}) => ({
            id,
            title: id,
            audioUri: `songnook/audio/${id}.m4a`,
            gainDb: 0,
            offsetMs: 0,
            tonePreset: "neutral",
            isMuted: false,
            createdAt: 0,
            ...extra,
        });
        const restored = snapshot({
            workspaces: [workspace("ws-1", [idea("idea-1", [clip("clip-a", { overdub: { stems: [stem("keep"), stem("gone")] } })])])],
        });
        const current = snapshot({
            workspaces: [
                workspace("ws-1", [
                    idea("idea-1", [clip("clip-a", { overdub: { stems: [stem("keep")], renderedMixUri: "mix.m4a" } })]),
                ]),
            ],
        });
        const merged = mergeRestoredLibrary(restored, current);
        const overdub = merged.workspaces[0].ideas[0].clips[0].overdub!;
        expect(overdub.stems.map((s) => [s.id, s.isMuted])).toEqual([
            ["keep", false],
            ["gone", true],
        ]);
        expect(overdub.renderedMixUri).toBe("mix.m4a");
    });

    it("brings deleted lyric versions back in date order, never as the latest page", () => {
        const version = (id: string, createdAt: number) => ({
            id,
            createdAt,
            updatedAt: createdAt,
            document: { lines: [] },
        });
        const restored = snapshot({
            workspaces: [
                workspace("ws-1", [
                    idea("idea-1", [clip("clip-a")], { lyrics: { versions: [version("v1", 1), version("v2", 2), version("v9", 9)] } }),
                ]),
            ],
        });
        const current = snapshot({
            workspaces: [
                workspace("ws-1", [idea("idea-1", [clip("clip-a")], { lyrics: { versions: [version("v1", 1), version("v3", 3)] } })]),
            ],
        });
        const merged = mergeRestoredLibrary(restored, current);
        expect(merged.workspaces[0].ideas[0].lyrics!.versions.map((v) => v.id)).toEqual(["v1", "v2", "v9", "v3"]);
    });

    it("is a no-op when the backup contains nothing the library lacks", () => {
        const shared = [workspace("ws-1", [idea("idea-1", [clip("clip-a")])])];
        const merged = mergeRestoredLibrary(
            snapshot({ workspaces: shared }),
            snapshot({ workspaces: shared })
        );
        expect(merged.workspaces).toEqual(shared);
    });
});
