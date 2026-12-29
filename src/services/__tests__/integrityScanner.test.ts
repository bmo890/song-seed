const mockFiles = new Set<string>();
const mockDirectories = new Set<string>();

function mockImmediateChildren(uri: string) {
    const prefix = uri.endsWith("/") ? uri : `${uri}/`;
    return Array.from(new Set([...mockFiles, ...mockDirectories]))
        .filter((path) => path.startsWith(prefix) && path !== uri)
        .map((path) => path.slice(prefix.length))
        .filter((path) => path.length > 0 && !path.includes("/"));
}

jest.mock("expo-file-system/legacy", () => ({
    documentDirectory: "file:///doc/",
    getInfoAsync: jest.fn(async (uri: string) =>
        mockFiles.has(uri)
            ? { exists: true, size: 1, isDirectory: false }
            : { exists: mockDirectories.has(uri), isDirectory: mockDirectories.has(uri) }
    ),
    readDirectoryAsync: jest.fn(async (uri: string) => mockImmediateChildren(uri)),
}));

import { scanLibraryIntegrity, summarizeIntegrityReport, type IntegrityIssue } from "../integrityScanner";
import type { ClipVersion, Collection, Playlist, SongIdea, Workspace } from "../../types";

function clip(id: string, over: Partial<ClipVersion> = {}): ClipVersion {
    return { id, title: id, notes: "", createdAt: 0, isPrimary: false, ...over };
}

function idea(id: string, clips: ClipVersion[], over: Partial<SongIdea> = {}): SongIdea {
    return {
        id,
        title: id,
        notes: "",
        status: "seedling" as SongIdea["status"],
        completionPct: 0,
        kind: "project",
        collectionId: "col-1",
        clips,
        createdAt: 0,
        lastActivityAt: 0,
        ...over,
    };
}

function workspace(ideas: SongIdea[], collections: Collection[] = []): Workspace {
    return {
        id: "ws-1",
        title: "ws",
        collections: collections.length
            ? collections
            : [
                  {
                      id: "col-1",
                      title: "Inbox",
                      workspaceId: "ws-1",
                      createdAt: 0,
                      updatedAt: 0,
                      ideasListState: { hiddenIdeaIds: [], hiddenDays: [] },
                  },
              ],
        ideas,
    };
}

const types = (issues: IntegrityIssue[]) => issues.map((i) => i.type).sort();

describe("scanLibraryIntegrity", () => {
    beforeEach(() => {
        mockFiles.clear();
        mockDirectories.clear();
        mockDirectories.add("file:///doc/songnook/audio");
    });

    it("reports no issues for a clean library", async () => {
        const ws = workspace([idea("idea-1", [clip("c1", { isPrimary: true }), clip("c2", { parentClipId: "c1" })])]);
        const report = await scanLibraryIntegrity([ws], []);
        expect(report.ok).toBe(true);
        expect(report.issues).toHaveLength(0);
        expect(report.counts).toEqual({ workspaces: 1, collections: 1, ideas: 1, clips: 2 });
    });

    it("detects duplicate clip ids", async () => {
        const ws = workspace([idea("idea-1", [clip("dup", { isPrimary: true }), clip("dup")])]);
        const report = await scanLibraryIntegrity([ws], []);
        expect(types(report.issues)).toContain("duplicate-id");
    });

    it("detects a dangling parent reference", async () => {
        const ws = workspace([idea("idea-1", [clip("c1", { isPrimary: true, parentClipId: "ghost" })])]);
        const report = await scanLibraryIntegrity([ws], []);
        expect(types(report.issues)).toContain("dangling-parent");
    });

    it("detects a lineage cycle", async () => {
        const ws = workspace([
            idea("idea-1", [
                clip("a", { isPrimary: true, parentClipId: "b" }),
                clip("b", { parentClipId: "a" }),
            ]),
        ]);
        const report = await scanLibraryIntegrity([ws], []);
        expect(types(report.issues)).toContain("lineage-cycle");
    });

    it("detects dangling group assignments", async () => {
        const ws = workspace([
            idea("idea-1", [clip("c1", { isPrimary: true })], {
                clipGroups: [{ id: "g1", name: "G", collapsed: false, createdAt: 0, updatedAt: 0 }],
                clipGroupAssignments: { c1: "ghost-group", ghost: "g1" },
            }),
        ]);
        const report = await scanLibraryIntegrity([ws], []);
        const danglers = report.issues.filter((i) => i.type === "dangling-group-assignment");
        expect(danglers).toHaveLength(2);
    });

    it("detects missing and multiple primary takes", async () => {
        const noPrimary = workspace([idea("idea-1", [clip("c1"), clip("c2")])]);
        expect(types((await scanLibraryIntegrity([noPrimary], [])).issues)).toContain("missing-primary");

        const twoPrimary = workspace([idea("idea-2", [clip("c1", { isPrimary: true }), clip("c2", { isPrimary: true })])]);
        expect(types((await scanLibraryIntegrity([twoPrimary], [])).issues)).toContain("multiple-primary");
    });

    it("detects dangling playlist references", async () => {
        const ws = workspace([idea("idea-1", [clip("c1", { isPrimary: true })])]);
        const playlist: Playlist = {
            id: "pl-1",
            title: "P",
            createdAt: 0,
            updatedAt: 0,
            items: [
                { id: "it-1", kind: "clip", workspaceId: "ws-1", collectionId: "col-1", ideaId: "ghost-idea", addedAt: 0 },
            ],
        };
        const report = await scanLibraryIntegrity([ws], [playlist]);
        expect(types(report.issues)).toContain("dangling-playlist-item");
    });

    it("handles nested restored media by full URI instead of basename", async () => {
        const restoredDirectory = "file:///doc/songnook/audio/restored-token";
        const restoredUri = `${restoredDirectory}/clip.m4a`;
        const orphanWithSameName = "file:///doc/songnook/audio/clip.m4a";
        mockDirectories.add(restoredDirectory);
        mockFiles.add(restoredUri);
        mockFiles.add(orphanWithSameName);
        const ws = workspace([
            idea("idea-1", [clip("c1", { isPrimary: true, audioUri: restoredUri })]),
        ]);

        const report = await scanLibraryIntegrity([ws], []);

        expect(report.issues).toContainEqual({
            type: "orphan-file",
            path: orphanWithSameName,
        });
        expect(report.issues).not.toContainEqual({ type: "orphan-file", path: restoredUri });
    });

    it("never counts a clip's waveform sidecar as an orphaned recording", async () => {
        // Founder, 2026-11-18: a healthy library reported ~300 orphans, one per
        // clip's `.waveform` file, while Recover (audio only) found nothing.
        const audio = "file:///doc/songnook/audio/clip-1.m4a";
        const lost = "file:///doc/songnook/audio/lost.wav";
        mockFiles.add(audio);
        mockFiles.add(`${audio}.waveform`);
        mockFiles.add(lost);
        mockFiles.add(`${lost}.waveform`);
        const ws = workspace([idea("idea-1", [clip("c1", { isPrimary: true, audioUri: audio })])]);

        const report = await scanLibraryIntegrity([ws], []);

        expect(report.issues.filter((issue) => issue.type === "orphan-file")).toEqual([
            { type: "orphan-file", path: lost },
        ]);
    });

    it("reports a lost photo as a photo, never as a lost recording", async () => {
        const audio = "file:///doc/songnook/audio/clip-1.m4a";
        const uri = "file:///doc/songnook/audio/photos/idea-1-a.jpg";
        const thumbUri = "file:///doc/songnook/audio/photos/idea-1-a-small.jpg";
        mockFiles.add(audio);
        mockFiles.add(thumbUri);
        const ws = workspace([
            { ...idea("idea-1", [clip("c1", { isPrimary: true, audioUri: audio })]), photo: { uri, thumbUri, addedAt: 1 } },
        ]);

        const report = await scanLibraryIntegrity([ws], []);

        expect(report.issues).toEqual([{ type: "missing-photo", path: uri }]);
    });
});

describe("a collection's cover", () => {
    it("is the library's own file, and a lost one reads as a photo", async () => {
        const audio = "file:///doc/songnook/audio/clip-1.m4a";
        const uri = "file:///doc/songnook/audio/photos/col-1-a.jpg";
        const thumbUri = "file:///doc/songnook/audio/photos/col-1-a-small.jpg";
        mockFiles.add(audio);
        mockFiles.add(thumbUri);
        const ws = workspace(
            [idea("idea-1", [clip("c1", { isPrimary: true, audioUri: audio })])],
            [{ id: "col-1", title: "Album", workspaceId: "ws-1", createdAt: 0, updatedAt: 0, ideasListState: { hiddenIdeaIds: [], hiddenDays: [] }, photo: { uri, thumbUri, addedAt: 1 } }]
        );

        const report = await scanLibraryIntegrity([ws], []);

        expect(report.issues).toEqual([{ type: "missing-photo", path: uri }]);
    });
});

describe("summarizeIntegrityReport", () => {
    beforeEach(() => {
        mockFiles.clear();
        mockDirectories.clear();
        mockDirectories.add("file:///doc/songnook/audio");
    });

    it("reads as counts per issue type, never the list, and as one line when clean", async () => {
        const ok = await scanLibraryIntegrity([workspace([idea("idea-1", [clip("c1", { isPrimary: true })])])], []);
        expect(summarizeIntegrityReport(ok)).toBe("No problems across 1 items and 1 clips.");

        const report = await scanLibraryIntegrity(
            [
                workspace([
                    idea("idea-1", [clip("c1", { isPrimary: true }), clip("c1", { parentClipId: "c1" })]),
                    idea("idea-2", [clip("c2", { isPrimary: true, parentClipId: "nope" })]),
                ]),
            ],
            []
        );
        const summary = summarizeIntegrityReport(report);
        expect(summary).toContain("× duplicate ID");
        expect(summary).toContain("× broken parent link");
        expect(summary).not.toContain("c1");
    });
});
