import type { SongIdea, Workspace } from "../../types";

/**
 * Round-trips a library through the human-readable SongNook Archive: export → zip → read →
 * import → normalize. "full" fidelity must preserve every creative field; "standard" stays
 * lossy. Exercises the real exporter, reader and importer with an in-memory filesystem.
 */

jest.mock("@react-native-async-storage/async-storage", () =>
    require("@react-native-async-storage/async-storage/jest/async-storage-mock")
);

const mockFiles = new Map<string, Uint8Array>();
const mockDirectories = new Set<string>(["file:///doc/", "file:///doc/songnook"]);

function utf8(value: string) {
    return Uint8Array.from(Buffer.from(value, "utf8"));
}

jest.mock("expo-file-system/legacy", () => ({
    documentDirectory: "file:///doc/",
    EncodingType: { Base64: "base64" },
    getInfoAsync: jest.fn(async (uri: string) => {
        if (mockFiles.has(uri)) return { exists: true, size: mockFiles.get(uri)!.length };
        return { exists: mockDirectories.has(uri), isDirectory: mockDirectories.has(uri) };
    }),
    // Ample free space so the export's ensureBackupDiskSpace pre-check passes.
    getFreeDiskStorageAsync: jest.fn(async () => 8 * 1024 * 1024 * 1024),
    readAsStringAsync: jest.fn(async (uri: string) => {
        const value = mockFiles.get(uri);
        if (!value) throw new Error(`Missing mock file: ${uri}`);
        return Buffer.from(value).toString("base64");
    }),
    writeAsStringAsync: jest.fn(async (uri: string, value: string) => {
        mockFiles.set(uri, Uint8Array.from(Buffer.from(value, "base64")));
    }),
    makeDirectoryAsync: jest.fn(async (uri: string) => {
        mockDirectories.add(uri);
    }),
    deleteAsync: jest.fn(async (uri: string) => {
        mockFiles.delete(uri);
    }),
}));

// Modern expo-file-system File API used by the streaming archive reader/writer.
jest.mock("expo-file-system", () => {
    class MockFile {
        uri: string;

        constructor(uri: string) {
            this.uri = uri;
        }

        get exists() {
            return mockFiles.has(this.uri);
        }

        get size() {
            return mockFiles.get(this.uri)?.length ?? 0;
        }

        create(options?: { overwrite?: boolean }) {
            if (mockFiles.has(this.uri) && !options?.overwrite) {
                throw new Error(`File already exists: ${this.uri}`);
            }
            mockFiles.set(this.uri, new Uint8Array(0));
        }

        open() {
            if (!mockFiles.has(this.uri)) {
                throw new Error(`Missing mock file: ${this.uri}`);
            }
            const uri = this.uri;
            let currentOffset: number | null = 0;
            return {
                readBytes: (length: number) => {
                    if (currentOffset == null) throw new Error("Handle closed");
                    const source = mockFiles.get(uri)!;
                    const chunk = source.slice(currentOffset, currentOffset + length);
                    currentOffset += chunk.length;
                    return chunk;
                },
                writeBytes: (bytes: Uint8Array) => {
                    if (currentOffset == null) throw new Error("Handle closed");
                    const previous = mockFiles.get(uri)!;
                    const nextLength = Math.max(previous.length, currentOffset + bytes.length);
                    const next = new Uint8Array(nextLength);
                    next.set(previous);
                    next.set(bytes, currentOffset);
                    currentOffset += bytes.length;
                    mockFiles.set(uri, next);
                },
                close: () => {
                    currentOffset = null;
                },
                get offset() {
                    return currentOffset;
                },
                set offset(value: number | null) {
                    currentOffset = value;
                },
                get size() {
                    return currentOffset == null ? null : mockFiles.get(uri)!.length;
                },
            };
        }
    }

    return { File: MockFile };
});

jest.mock("../audioStorage", () => ({
    MANAGED_WAVEFORM_PEAK_COUNT: 256,
    buildTimestampSlug: () => "20260101-0000",
    sanitizeArchiveSegment: (segment: string) => segment.replace(/[^a-zA-Z0-9 _.-]/g, "_"),
    getArchiveFileExtension: (uri: string) => uri.split(".").pop() || "m4a",
    ensureShareDirectory: async () => {},
}));

// Real zip build/read so the round-trip exercises actual serialization; the other helpers are
// deterministic stand-ins. Factory is self-contained (jest hoists it above imports).
jest.mock("../zipArchive", () => ({
    createZipArchive: async (
        archiveUri: string,
        entries: Array<{ archiveName: string; data?: string; fileUri?: string; directory?: boolean }>
    ) => {
        const { zipSync: zip } = require("fflate");
        const zipInput: Record<string, Uint8Array> = {};
        for (const entry of entries) {
            if (entry.directory) continue;
            if (typeof entry.data === "string") {
                zipInput[entry.archiveName] = Uint8Array.from(Buffer.from(entry.data, "utf8"));
            } else if (entry.fileUri) {
                const bytes = mockFiles.get(entry.fileUri);
                if (!bytes) throw new Error(`Missing file for zip entry: ${entry.fileUri}`);
                zipInput[entry.archiveName] = bytes;
            }
        }
        // Stored (uncompressed), matching the real createZipArchive — the streaming
        // import reader only accepts stored entries.
        mockFiles.set(archiveUri, zip(zipInput, { level: 0 }));
    },
}));

// Skia can't run here: the photo's two files are the packed bytes, and "broken" is a
// picture that won't decode.
jest.mock("../ideaPhotos", () => ({
    makeIdeaPhoto: async (source: string, ideaId: string) => {
        const bytes = mockFiles.get(source);
        if (!bytes || Buffer.from(bytes).toString("utf8") === "broken") throw new Error("not a photo");
        const uri = `file:///doc/songnook/audio/photos/${ideaId}.jpg`;
        const thumbUri = `file:///doc/songnook/audio/photos/${ideaId}-small.jpg`;
        mockFiles.set(uri, bytes);
        mockFiles.set(thumbUri, bytes);
        return { uri, thumbUri, addedAt: 1 };
    },
    discardPhotoFiles: async (uris: string[]) => uris.forEach((uri) => mockFiles.delete(uri)),
}));

jest.mock("../../../modules/songnook-file-io", () => ({
    isSongNookFileIOAvailable: () => false,
    isNativeZipAvailable: () => false,
    copyLocalFileToContentUri: jest.fn(),
    deleteContentUri: jest.fn(),
}));

jest.mock("expo-document-picker", () => ({ getDocumentAsync: jest.fn() }));

import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import * as FileSystem from "expo-file-system/legacy";
import { prepareLibraryExportArchive } from "../libraryExport";
import { buildLibraryImportPreview, materializeSongNookArchiveMerge, readSongNookArchive } from "../libraryImport";
import { normalizeWorkspaces } from "../../state/dataSlice";
import { UserFacingError } from "../../i18n/userFacingError";

const REAL_PEAKS = [0.11, 0.22, 0.33, 0.44, 0.55];
const ROOT_CLIP_AUDIO = "file:///doc/songnook/audio/root.m4a";
const CHILD_CLIP_AUDIO = "file:///doc/songnook/audio/child.m4a";
const STANDALONE_AUDIO = "file:///doc/songnook/audio/standalone.m4a";
const STANDALONE_TAKE2_AUDIO = "file:///doc/songnook/audio/standalone-2.m4a";
const CHILD2_CLIP_AUDIO = "file:///doc/songnook/audio/child-2.m4a";
const STEM_AUDIO = "file:///doc/songnook/audio/stem.m4a";

function buildLibrary(): { workspaces: Workspace[]; idea: SongIdea } {
    const idea: SongIdea = {
        id: "idea-1",
        title: "My Song",
        notes: "song notes",
        status: "stem",
        completionPct: 42,
        kind: "project",
        collectionId: "col-1",
        isDraft: true,
        isBookmarked: true,
        isTitleAutoGenerated: true,
        customTags: [{ key: "mood", label: "Mood", color: "#abc" }],
        clipGroups: [
            { id: "group-1", name: "Takes", collapsed: false, createdAt: 1, updatedAt: 2 },
        ],
        clipGroupAssignments: { "clip-root": "group-1" },
        clips: [
            {
                id: "clip-root",
                title: "Root take",
                notes: "",
                createdAt: 100,
                isPrimary: true,
                isTitleAutoGenerated: true,
                isBookmarked: true,
                manualSortOrder: 3,
                lyricsVersionId: "lv-2",
                audioUri: ROOT_CLIP_AUDIO,
                durationMs: 12345,
                waveformPeaks: REAL_PEAKS,
                overdub: {
                    stems: [
                        {
                            id: "stem-1",
                            title: "Harmony",
                            audioUri: STEM_AUDIO,
                            gainDb: -3,
                            offsetMs: 120,
                            tonePreset: "neutral",
                            isMuted: false,
                            createdAt: 777,
                            color: "#123456",
                        },
                    ],
                },
                tags: ["verse", "keeper"],
                sections: [
                    { id: "sec-1", startMs: 0, endMs: 4000, label: "Intro", kind: "intro" },
                ],
                practiceMarkers: [{ id: "mk-1", label: "Solo", atMs: 8000, note: "try minor IV" }],
                editRegions: [{ id: "er-1", startMs: 1000, endMs: 2000, type: "remove" }],
                analysis: {
                    schemaVersion: 1,
                    analyzedAt: 5,
                    key: "E♭",
                    mode: "minor",
                    keyConfidence: 0.8,
                    bpm: 120,
                    bpmSteadiness: 0.9,
                    confirmed: true,
                },
                recordingGrid: {
                    bpm: 92,
                    meterId: "4/4",
                    countInBars: 1,
                    clickThroughTake: true,
                    firstDownbeatMs: null,
                    source: "metronome",
                    tempoMap: {
                        schemaVersion: 1,
                        segments: [
                            { atBar: 1, bpm: 92, meterId: "4/4" },
                            { atBar: 9, bpm: 120, meterId: "3/4" },
                        ],
                    },
                    grouping: [4],
                },
            },
            {
                id: "clip-child",
                title: "Edit",
                notes: "",
                createdAt: 200,
                isPrimary: false,
                parentClipId: "clip-root",
                audioUri: CHILD_CLIP_AUDIO,
                // Editor "save as new clip": the pre-edit original is the root's file.
                sourceAudioUri: ROOT_CLIP_AUDIO,
                durationMs: 11000,
                waveformPeaks: [0.9, 0.8, 0.7],
            },
            {
                id: "clip-child-2",
                title: "Edit 2",
                notes: "",
                createdAt: 210,
                isPrimary: false,
                parentClipId: "clip-root",
                audioUri: CHILD2_CLIP_AUDIO,
                sourceAudioUri: ROOT_CLIP_AUDIO,
                durationMs: 9000,
                waveformPeaks: [0.3],
            },
        ],
        lyrics: {
            versions: [
                {
                    id: "lv-1",
                    createdAt: 1,
                    updatedAt: 1,
                    document: { lines: [{ id: "l1", text: "first verse", chords: [] }] },
                },
                {
                    id: "lv-2",
                    createdAt: 2,
                    updatedAt: 2,
                    document: { lines: [{ id: "l2", text: "second verse", chords: [] }] },
                },
            ],
        },
        songGrid: {
            schemaVersion: 1,
            segments: [
                { atBar: 1, bpm: 92, meterId: "4/4" },
                { atBar: 17, bpm: 70, meterId: "6/8" },
            ],
        },
        songGridUpdatedAt: 250,
        createdAt: 100,
        lastActivityAt: 300,
    };

    const standalone: SongIdea = {
        id: "idea-2",
        title: "Loose clip",
        notes: "idea notes",
        status: "clip",
        completionPct: 0,
        kind: "clip",
        collectionId: "col-1",
        isTitleAutoGenerated: true,
        isDraft: true,
        clips: [
            {
                id: "clip-standalone",
                title: "Loose clip",
                notes: "",
                createdAt: 400,
                isPrimary: true,
                audioUri: STANDALONE_AUDIO,
                durationMs: 5000,
                waveformPeaks: [0.5, 0.6],
                tags: ["idea"],
                sections: [{ id: "sec-2", startMs: 0, endMs: 2000, label: "Hook", kind: "chorus" }],
            },
            // A re-record on the clip idea: the recorder appends takes to clip ideas too.
            {
                id: "clip-standalone-2",
                title: "Second go",
                notes: "second take notes",
                createdAt: 450,
                isPrimary: false,
                isBookmarked: true,
                parentClipId: "clip-standalone",
                audioUri: STANDALONE_TAKE2_AUDIO,
                durationMs: 5200,
                waveformPeaks: [0.7],
            },
        ],
        createdAt: 400,
        lastActivityAt: 450,
    };

    const workspaces: Workspace[] = [
        {
            id: "ws-1",
            title: "Main",
            description: "primary workspace",
            color: "#824f3f",
            avatarKey: 7,
            collections: [
                {
                    id: "col-1",
                    title: "Songs",
                    description: "collection desc",
                    workspaceId: "ws-1",
                    parentCollectionId: null,
                    createdAt: 10,
                    updatedAt: 20,
                    ideasListState: {
                        hiddenIdeaIds: ["idea-2"],
                        hiddenDays: [{ metric: "created", fromDay: "2026-10-01", toDay: "2026-10-31" }],
                    },
                },
            ],
            ideas: [idea, standalone],
            ideasListState: { hiddenIdeaIds: ["idea-1"], hiddenDays: [] },
        },
    ];

    return { workspaces, idea };
}

beforeEach(() => {
    mockFiles.clear();
    mockDirectories.clear();
    mockDirectories.add("file:///doc/");
    mockDirectories.add("file:///doc/songnook");
    mockFiles.set(ROOT_CLIP_AUDIO, utf8("root-audio-bytes"));
    mockFiles.set(CHILD_CLIP_AUDIO, utf8("child-audio-bytes"));
    mockFiles.set(STANDALONE_AUDIO, utf8("standalone-audio-bytes"));
    mockFiles.set(STANDALONE_TAKE2_AUDIO, utf8("standalone-take-2-bytes"));
    mockFiles.set(CHILD2_CLIP_AUDIO, utf8("child-2-audio-bytes"));
    mockFiles.set(STEM_AUDIO, utf8("stem-audio-bytes"));
});

async function exportThenImport(preserveAllMetadata: boolean, overrides?: { includeLyrics?: boolean }) {
    const { workspaces } = buildLibrary();
    const prepared = await prepareLibraryExportArchive({
        workspaces,
        notes: [
            { id: "note-1", title: "שיר", body: "מילים", createdAt: 1, updatedAt: 2, isPinned: true, textDirection: "rtl" },
        ],
        format: "songnook-archive",
        scope: { workspaceIds: ["ws-1"], collectionIds: [] },
        options: {
            includeFullSongHistory: true,
            includeNotes: true,
            includeLyrics: overrides?.includeLyrics ?? true,
            includeHiddenItems: true,
            preserveAllMetadata,
        },
        libraryPreferences: {
            primaryWorkspaceId: "ws-1",
            primaryCollectionIdByWorkspace: { "ws-1": "col-1" },
        },
    });
    const parsed = await readSongNookArchive(prepared.archiveUri, "archive.zip");
    const merge = await materializeSongNookArchiveMerge(parsed, [], null);
    const [workspace] = normalizeWorkspaces(merge.importedWorkspaces);
    return { parsed, workspace, merge };
}

describe("where a take was recorded", () => {
    it("never travels in an archive, even one that keeps everything", async () => {
        const { workspaces } = buildLibrary();
        const placed = workspaces.map((workspace) => ({
            ...workspace,
            ideas: workspace.ideas.map((idea) => ({
                ...idea,
                clips: idea.clips.map((clip) => ({ ...clip, place: { area: "Florentin", city: "Tel Aviv" } })),
            })),
        }));
        const prepared = await prepareLibraryExportArchive({
            workspaces: placed,
            notes: [],
            format: "songnook-archive",
            scope: { workspaceIds: ["ws-1"], collectionIds: [] },
            options: {
                includeFullSongHistory: true,
                includeNotes: true,
                includeLyrics: true,
                includeHiddenItems: true,
                preserveAllMetadata: true,
            },
            libraryPreferences: { primaryWorkspaceId: "ws-1", primaryCollectionIdByWorkspace: { "ws-1": "col-1" } },
        });
        const parsed = await readSongNookArchive(prepared.archiveUri, "archive.zip");
        expect(JSON.stringify(parsed.manifest)).toContain("clips");
        expect(JSON.stringify(parsed.manifest)).not.toContain("Florentin");
    });
});

describe("a collection's cover in an archive", () => {
    const cover = {
        uri: "file:///doc/songnook/audio/photos/album.jpg",
        thumbUri: "file:///doc/songnook/audio/photos/album-small.jpg",
        addedAt: 1,
    };
    async function sendWithCover(preserveAllMetadata: boolean) {
        const { workspaces } = buildLibrary();
        workspaces[0]!.collections[0]!.photo = cover;
        const prepared = await prepareLibraryExportArchive({
            workspaces,
            notes: [],
            format: "songnook-archive",
            scope: { workspaceIds: ["ws-1"], collectionIds: [] },
            options: {
                includeFullSongHistory: true,
                includeNotes: true,
                includeLyrics: true,
                includeHiddenItems: true,
                preserveAllMetadata,
            },
        });
        const parsed = await readSongNookArchive(prepared.archiveUri, "archive.zip");
        const merge = await materializeSongNookArchiveMerge(parsed, [], null);
        const [workspace] = normalizeWorkspaces(merge.importedWorkspaces);
        return { merge, collection: workspace!.collections[0]! };
    }

    it("travels with its collection in a full copy, as files of its own", async () => {
        mockFiles.set(cover.uri, utf8("album art"));
        const { merge, collection } = await sendWithCover(true);
        expect(Buffer.from(mockFiles.get(collection.photo!.uri)!).toString("utf8")).toBe("album art");
        expect(collection.photo!.uri).not.toBe(cover.uri);
        expect(merge.warnings).toEqual([]);
    });

    it("stays home in a standard copy", async () => {
        mockFiles.set(cover.uri, utf8("album art"));
        const { collection } = await sendWithCover(false);
        expect(collection.photo).toBeUndefined();
    });
});

describe("an idea's photo in an archive", () => {
    const photoOf = (name: string) => ({
        uri: `file:///doc/songnook/audio/photos/${name}.jpg`,
        thumbUri: `file:///doc/songnook/audio/photos/${name}-small.jpg`,
        addedAt: 1,
    });
    async function sendWithPhotos(preserveAllMetadata: boolean) {
        const { workspaces } = buildLibrary();
        workspaces[0]!.ideas[0]!.photo = photoOf("sketch");
        workspaces[0]!.ideas[1]!.photo = photoOf("loose");
        const prepared = await prepareLibraryExportArchive({
            workspaces,
            notes: [],
            format: "songnook-archive",
            scope: { workspaceIds: ["ws-1"], collectionIds: [] },
            options: {
                includeFullSongHistory: true,
                includeNotes: true,
                includeLyrics: true,
                includeHiddenItems: true,
                preserveAllMetadata,
            },
        });
        const parsed = await readSongNookArchive(prepared.archiveUri, "archive.zip");
        const merge = await materializeSongNookArchiveMerge(parsed, [], null);
        const [workspace] = normalizeWorkspaces(merge.importedWorkspaces);
        const byKind = (kind: string) => workspace!.ideas.find((idea) => idea.kind === kind)!;
        return { merge, sketch: byKind("project"), loose: byKind("clip") };
    }
    const text = (uri: string) => Buffer.from(mockFiles.get(uri)!).toString("utf8");

    it("travels with a sketch and with a loose clip, as files of its own", async () => {
        mockFiles.set(photoOf("sketch").uri, utf8("napkin"));
        mockFiles.set(photoOf("loose").uri, utf8("rehearsal room"));
        const { merge, sketch, loose } = await sendWithPhotos(true);
        expect(text(sketch.photo!.uri)).toBe("napkin");
        expect(text(loose.photo!.uri)).toBe("rehearsal room");
        expect(sketch.photo!.uri).not.toBe(photoOf("sketch").uri);
        expect(merge.warnings).toEqual([]);
        expect([...mockFiles.keys()].filter((uri) => uri.includes("incoming-photo"))).toEqual([]);
    });

    it("that can't be read is left out with a word, and the idea still arrives", async () => {
        mockFiles.set(photoOf("sketch").uri, utf8("broken"));
        mockFiles.set(photoOf("loose").uri, utf8("rehearsal room"));
        const { merge, sketch, loose } = await sendWithPhotos(true);
        expect(sketch.photo).toBeUndefined();
        expect(sketch.clips).toHaveLength(3);
        expect(loose.photo).toBeDefined();
        expect(merge.warnings).toContainEqual({ code: "missingPhoto", params: { name: "My Song" } });
    });

    it("stays home from an archive that carries only the basics", async () => {
        mockFiles.set(photoOf("sketch").uri, utf8("napkin"));
        mockFiles.set(photoOf("loose").uri, utf8("rehearsal room"));
        const { sketch, loose } = await sendWithPhotos(false);
        expect(sketch.photo).toBeUndefined();
        expect(loose.photo).toBeUndefined();
    });
});

describe("pre-rename (SongNook era) archive acceptance", () => {
    it("imports an archive whose manifest carries the legacy song-nook-archive format id", async () => {
        const { workspaces } = buildLibrary();
        const prepared = await prepareLibraryExportArchive({
            workspaces,
            notes: [],
            format: "songnook-archive",
            scope: { workspaceIds: ["ws-1"], collectionIds: [] },
            options: {
                includeFullSongHistory: true,
                includeNotes: true,
                includeLyrics: true,
                includeHiddenItems: true,
                preserveAllMetadata: true,
            },
            libraryPreferences: {
                primaryWorkspaceId: "ws-1",
                primaryCollectionIdByWorkspace: { "ws-1": "col-1" },
            },
        });

        // Rewrite the manifest to the pre-rename format id — byte-identical to what a
        // build before the SongNook rename exported. It must import forever.
        const zipBytes = mockFiles.get(prepared.archiveUri)!;
        const entries = unzipSync(zipBytes);
        const manifest = JSON.parse(strFromU8(entries["manifest.json"]));
        manifest.format = "song-nook-archive";
        entries["manifest.json"] = strToU8(JSON.stringify(manifest));
        const legacyUri = "file:///doc/legacy-era-archive.zip";
        mockFiles.set(legacyUri, zipSync(entries, { level: 0 }));

        const parsed = await readSongNookArchive(legacyUri, "legacy-era-archive.zip");
        const merge = await materializeSongNookArchiveMerge(parsed, [], null);
        expect(merge.importedWorkspaces).toHaveLength(1);
        expect(merge.importedWorkspaces[0]?.title).toBe(workspaces[0]?.title);
    });
});

describe("SongNook Archive round-trip — full fidelity", () => {
    it("declares full fidelity in the manifest", async () => {
        const { parsed } = await exportThenImport(true);
        expect(parsed.manifest.fidelity).toBe("full");
        expect(parsed.manifest.schemaVersion).toBe(7);
    });

    it("preserves workspace, collection and project metadata", async () => {
        const { workspace } = await exportThenImport(true);
        expect(workspace.color).toBe("#824f3f");
        expect(workspace.avatarKey).toBe(7);
        expect(workspace.collections[0].description).toBe("collection desc");

        const song = workspace.ideas.find((idea) => idea.kind === "project")!;
        expect(song.status).toBe("stem");
        expect(song.isDraft).toBe(true);
        expect(song.isTitleAutoGenerated).toBe(true);
        expect(song.customTags).toEqual([{ key: "mood", label: "Mood", color: "#abc" }]);
        expect(song.lyrics?.versions).toHaveLength(2);
        expect(song.lyrics?.versions[1].document.lines[0].text).toBe("second verse");
    });

    it("keeps hidden-idea state on the collection and workspace, remapped to the new ids", async () => {
        const { workspace } = await exportThenImport(true);
        const song = workspace.ideas.find((idea) => idea.kind === "project")!;
        const standalone = workspace.ideas.find((idea) => idea.kind === "clip")!;
        expect(workspace.collections[0].ideasListState).toEqual({
            hiddenIdeaIds: [standalone.id],
            hiddenDays: [{ metric: "created", fromDay: "2026-10-01", toDay: "2026-10-31" }],
        });
        expect(workspace.ideasListState?.hiddenIdeaIds).toEqual([song.id]);
    });

    it("keeps a note's text direction", async () => {
        const { merge } = await exportThenImport(true);
        expect(merge.importedNotes).toHaveLength(1);
        expect(merge.importedNotes[0]).toMatchObject({ title: "שיר", textDirection: "rtl", isPinned: true });
    });

    it("keeps overdub layer colour and creation time", async () => {
        const { workspace } = await exportThenImport(true);
        const song = workspace.ideas.find((idea) => idea.kind === "project")!;
        const root = song.clips.find((clip) => clip.isPrimary)!;
        expect(root.overdub?.stems).toHaveLength(1);
        expect(root.overdub?.stems[0]).toMatchObject({ title: "Harmony", color: "#123456", createdAt: 777, gainDb: -3 });
        expect(root.overdub?.stems[0].audioUri).toMatch(/^file:\/\/\/doc\/songnook\/audio\//);
    });

    it("packs the pre-edit source once and shares it between derived clips", async () => {
        const { parsed, workspace } = await exportThenImport(true);
        const sourceEntries = Array.from(parsed.archiveIndex.entries.keys()).filter((name) => / Source\.m4a$/.test(name));
        expect(sourceEntries).toHaveLength(1);

        const song = workspace.ideas.find((idea) => idea.kind === "project")!;
        const edits = song.clips.filter((clip) => clip.title.startsWith("Edit"));
        expect(edits).toHaveLength(2);
        expect(edits[0].sourceAudioUri).toBeDefined();
        expect(edits[0].sourceAudioUri).not.toBe(edits[0].audioUri);
        expect(edits[1].sourceAudioUri).toBe(edits[0].sourceAudioUri);
        expect(mockFiles.get(edits[0].sourceAudioUri!)).toEqual(utf8("root-audio-bytes"));
        // The root itself has no separate source, so none is invented.
        expect(song.clips.find((clip) => clip.isPrimary)!.sourceAudioUri).toBeUndefined();
    });

    it("keeps the take's lyric version only when lyrics travel", async () => {
        const withLyrics = await exportThenImport(true);
        const rootWith = withLyrics.workspace.ideas.find((i) => i.kind === "project")!.clips.find((c) => c.isPrimary)!;
        expect(rootWith.lyricsVersionId).toBe("lv-2");

        const without = await exportThenImport(true, { includeLyrics: false });
        const rootWithout = without.workspace.ideas.find((i) => i.kind === "project")!.clips.find((c) => c.isPrimary)!;
        expect(rootWithout.lyricsVersionId).toBeUndefined();
    });

    it("preserves clip creative metadata and the real waveform", async () => {
        const { workspace } = await exportThenImport(true);
        const song = workspace.ideas.find((idea) => idea.kind === "project")!;
        const root = song.clips.find((clip) => clip.isPrimary)!;

        expect(root.waveformPeaks).toEqual(REAL_PEAKS);
        expect(root.tags).toEqual(["verse", "keeper"]);
        expect(root.sections?.[0]).toMatchObject({ label: "Intro", kind: "intro", endMs: 4000 });
        expect(root.practiceMarkers?.[0]).toMatchObject({ label: "Solo", atMs: 8000 });
        expect(root.editRegions?.[0]).toMatchObject({ type: "remove", startMs: 1000 });
        expect(root.analysis?.key).toBe("E♭");
        expect(root.isTitleAutoGenerated).toBe(true);
        expect(root.manualSortOrder).toBe(3);
        expect(root.recordingGrid).toEqual({
            bpm: 92,
            meterId: "4/4",
            countInBars: 1,
            clickThroughTake: true,
            firstDownbeatMs: null,
            source: "metronome",
            tempoMap: {
                schemaVersion: 1,
                segments: [
                    { atBar: 1, bpm: 92, meterId: "4/4" },
                    { atBar: 9, bpm: 120, meterId: "3/4" },
                ],
            },
            grouping: [4],
        });
    });

    it("round-trips the sketch's planned song grid", async () => {
        const { workspace } = await exportThenImport(true);
        const song = workspace.ideas.find((idea) => idea.kind === "project")!;
        expect(song.songGrid).toEqual({
            schemaVersion: 1,
            segments: [
                { atBar: 1, bpm: 92, meterId: "4/4" },
                { atBar: 17, bpm: 70, meterId: "6/8" },
            ],
        });
        expect(song.songGridUpdatedAt).toBe(250);
    });

    it("re-ids clip groups and keeps their assignments through normalization", async () => {
        const { workspace } = await exportThenImport(true);
        const song = workspace.ideas.find((idea) => idea.kind === "project")!;
        const root = song.clips.find((clip) => clip.isPrimary)!;

        expect(song.clipGroups).toHaveLength(1);
        expect(song.clipGroups?.[0].name).toBe("Takes");
        // Source ids were remapped; the assignment must point the new root clip at the new group.
        const groupId = song.clipGroups?.[0].id;
        expect(song.clipGroupAssignments?.[root.id]).toBe(groupId);
        expect(groupId).not.toBe("group-1");
    });

    it("preserves standalone clip metadata", async () => {
        const { workspace } = await exportThenImport(true);
        const standalone = workspace.ideas.find((idea) => idea.kind === "clip")!;
        const clip = standalone.clips.find((candidate) => candidate.isPrimary)!;
        expect(clip.waveformPeaks).toEqual([0.5, 0.6]);
        expect(clip.tags).toEqual(["idea"]);
        expect(clip.sections?.[0]).toMatchObject({ label: "Hook", kind: "chorus" });
    });

    it("keeps every take of a clip idea, with lineage, plus the idea's own fields", async () => {
        const { parsed, workspace } = await exportThenImport(true);
        const standalone = workspace.ideas.find((idea) => idea.kind === "clip")!;
        expect(standalone.clips).toHaveLength(2);
        const primary = standalone.clips.find((clip) => clip.isPrimary)!;
        const second = standalone.clips.find((clip) => !clip.isPrimary)!;
        expect(primary.title).toBe("Loose clip");
        expect(second).toMatchObject({ title: "Second go", notes: "second take notes", isBookmarked: true, durationMs: 5200 });
        expect(second.parentClipId).toBe(primary.id);
        expect(mockFiles.get(second.audioUri!)).toEqual(utf8("standalone-take-2-bytes"));
        expect(mockFiles.get(primary.audioUri!)).toEqual(utf8("standalone-audio-bytes"));

        expect(standalone.notes).toBe("idea notes");
        expect(standalone.isTitleAutoGenerated).toBe(true);
        expect(standalone.isDraft).toBe(true);
        expect(standalone.lastActivityAt).toBe(450);

        // The primary take's audio is packed once, not once per representation.
        const standaloneEntries = Array.from(parsed.archiveIndex.entries.keys()).filter((name) => name.includes("Loose clip"));
        expect(standaloneEntries.filter((name) => name.endsWith("Loose clip.m4a"))).toHaveLength(1);
        expect(standaloneEntries.some((name) => name.includes("Loose clip Takes/Second go.m4a"))).toBe(true);
    });

    it("round-trips songbooks and setlists, remapping refs and dropping unresolved ones", async () => {
        const { workspaces } = buildLibrary();
        const prepared = await prepareLibraryExportArchive({
            workspaces,
            notes: [],
            songbooks: [
                {
                    id: "sb-1",
                    title: "My Book",
                    createdAt: 1,
                    updatedAt: 1,
                    items: [
                        { id: "sbi-1", kind: "lyricChart", workspaceId: "ws-1", ideaId: "idea-1", versionId: "lv-1", addedAt: 1 },
                        { id: "sbi-bad", kind: "chordChart", workspaceId: "ws-1", ideaId: "missing", addedAt: 2 },
                    ],
                },
            ],
            setlists: [
                {
                    id: "sl-1",
                    title: "Gig",
                    createdAt: 1,
                    updatedAt: 1,
                    entries: [
                        {
                            id: "se-1",
                            workspaceId: "ws-1",
                            ideaId: "idea-1",
                            clipIds: ["clip-root", "missing-clip"],
                            lyricVersionIds: ["lv-1"],
                            includeChordSheet: false,
                            addedAt: 1,
                        },
                    ],
                },
            ],
            format: "songnook-archive",
            scope: { workspaceIds: ["ws-1"], collectionIds: [] },
            options: {
                includeFullSongHistory: true,
                includeNotes: true,
                includeLyrics: true,
                includeHiddenItems: true,
                preserveAllMetadata: true,
            },
            libraryPreferences: { primaryWorkspaceId: "ws-1", primaryCollectionIdByWorkspace: { "ws-1": "col-1" } },
        });
        const parsed = await readSongNookArchive(prepared.archiveUri, "archive.zip");
        const merge = await materializeSongNookArchiveMerge(parsed, [], null);

        const project = merge.importedWorkspaces.flatMap((w) => w.ideas).find((i) => i.kind === "project")!;
        const rootClipId = project.clips.find((c) => c.title === "Root take")!.id;

        // Songbook: the lyric chart remaps to the new idea id; the bad ref is dropped.
        expect(merge.importedSongbooks).toHaveLength(1);
        expect(merge.importedSongbooks[0].items).toHaveLength(1);
        expect(merge.importedSongbooks[0].items[0].ideaId).toBe(project.id);
        expect(merge.importedSongbooks[0].items[0].versionId).toBe("lv-1");
        expect(merge.importedSongbooks[0].id).not.toBe("sb-1");

        // Setlist: idea + clip ids remap, missing clip dropped, version id preserved.
        expect(merge.importedSetlists).toHaveLength(1);
        const entry = merge.importedSetlists[0].entries[0];
        expect(entry.ideaId).toBe(project.id);
        expect(entry.clipIds).toEqual([rootClipId]);
        expect(entry.lyricVersionIds).toEqual(["lv-1"]);
    });
});

describe("SongNook Archive round-trip — standard (lossy)", () => {
    it("drops creative metadata and regenerates the waveform", async () => {
        const { parsed, workspace } = await exportThenImport(false);
        expect(parsed.manifest.fidelity).toBe("standard");

        const song = workspace.ideas.find((idea) => idea.kind === "project")!;
        const root = song.clips.find((clip) => clip.isPrimary)!;

        expect(root.sections).toBeUndefined();
        expect(root.practiceMarkers).toBeUndefined();
        expect(root.tags).toBeUndefined();
        expect(root.analysis).toBeUndefined();
        // Edit regions travel in ALL fidelities: the packed audio is the untouched master,
        // so without them a recipient would hear the raw, untrimmed take.
        expect(root.editRegions).toEqual([{ id: "er-1", startMs: 1000, endMs: 2000, type: "remove" }]);
        // Standard archives keep only the primary take of a clip idea.
        const standalone = workspace.ideas.find((idea) => idea.kind === "clip")!;
        expect(standalone.clips).toHaveLength(1);
        // The recording grid is written in ALL fidelities — it's what lets a recipient
        // overdub in time with the shared take.
        expect(root.recordingGrid).toEqual({
            bpm: 92,
            meterId: "4/4",
            countInBars: 1,
            clickThroughTake: true,
            firstDownbeatMs: null,
            source: "metronome",
            tempoMap: {
                schemaVersion: 1,
                segments: [
                    { atBar: 1, bpm: 92, meterId: "4/4" },
                    { atBar: 9, bpm: 120, meterId: "3/4" },
                ],
            },
            grouping: [4],
        });
        // The song grid is musically essential and tiny — carried in standard mode too.
        expect(song.songGrid?.segments).toHaveLength(2);
        // Real peaks are not carried; a deterministic 256-point placeholder is regenerated.
        expect(root.waveformPeaks).toHaveLength(256);
        expect(root.waveformPeaks).not.toEqual(REAL_PEAKS);

        expect(song.clipGroups).toBeUndefined();
        expect(song.customTags).toBeUndefined();
        expect(song.status).toBe("song");
        // The latest lyric text still round-trips as a single rebuilt version.
        expect(song.lyrics?.versions.length).toBeGreaterThanOrEqual(1);
    });
});

const FULL_EXPORT_OPTIONS = {
    includeFullSongHistory: true,
    includeNotes: true,
    includeLyrics: true,
    includeHiddenItems: true,
    preserveAllMetadata: true,
};

async function exportFixture(preserveAllMetadata = true, mutate?: (workspaces: Workspace[]) => void) {
    const { workspaces } = buildLibrary();
    mutate?.(workspaces);
    return prepareLibraryExportArchive({
        workspaces,
        notes: [],
        format: "songnook-archive",
        scope: { workspaceIds: ["ws-1"], collectionIds: [] },
        options: { ...FULL_EXPORT_OPTIONS, preserveAllMetadata },
        libraryPreferences: { primaryWorkspaceId: "ws-1", primaryCollectionIdByWorkspace: {} },
    });
}

describe("SongNook Archive import — guard and rollback (sweep 2026-10-22 #3)", () => {
    const AUDIO_DIR = "file:///doc/songnook/audio/";
    const managedAudio = () =>
        new Set(Array.from(mockFiles.keys()).filter((uri) => uri.startsWith(AUDIO_DIR)));

    it("refuses the import before the first write when the phone has no room", async () => {
        const before = managedAudio();
        const prepared = await exportFixture();
        const parsed = await readSongNookArchive(prepared.archiveUri, "archive.zip");
        (FileSystem.getFreeDiskStorageAsync as jest.Mock).mockResolvedValueOnce(0);

        await expect(materializeSongNookArchiveMerge(parsed, [], null)).rejects.toBeInstanceOf(UserFacingError);
        expect(managedAudio()).toEqual(before);
    });

    it("deletes every extracted file when the import fails midway", async () => {
        const before = managedAudio();
        const prepared = await exportFixture();
        // Corrupt one stored entry's bytes: the index still reads, but that entry fails
        // its CRC on extract — after earlier entries were already written.
        const archive = mockFiles.get(prepared.archiveUri)!;
        const at = Buffer.from(archive).indexOf(Buffer.from(utf8("standalone-audio-bytes")));
        expect(at).toBeGreaterThan(0);
        archive[at] = archive[at]! ^ 0xff;
        const parsed = await readSongNookArchive(prepared.archiveUri, "archive.zip");

        await expect(materializeSongNookArchiveMerge(parsed, [], null)).rejects.toThrow(/checksum/);
        expect(FileSystem.deleteAsync).toHaveBeenCalled();
        expect(managedAudio()).toEqual(before);
    });

    it("writes the referenced audio once the guard passes", async () => {
        const before = managedAudio();
        const prepared = await exportFixture();
        const parsed = await readSongNookArchive(prepared.archiveUri, "archive.zip");
        await materializeSongNookArchiveMerge(parsed, [], null);
        // Six takes/stems in the fixture plus one shared pre-edit source.
        expect(managedAudio().size).toBe(before.size + 7);
    });
});

describe("SongNook Archive warnings carry codes (sweep 2026-10-22 #8)", () => {
    it("names a file missing at pack time by code, in the archive and in the result", async () => {
        mockFiles.delete(CHILD2_CLIP_AUDIO);
        const prepared = await exportFixture();
        expect(prepared.warnings).toContainEqual({ code: "missingClipAudio", params: { name: "My Song / Edit 2" } });

        // The archive keeps the English sentence for older apps and a structured twin.
        const report = JSON.parse(strFromU8(unzipSync(mockFiles.get(prepared.archiveUri)!)["export-report.json"]!));
        expect(report.warnings).toEqual(["Missing clip audio for My Song / Edit 2."]);
        expect(report.warningEntries).toEqual(prepared.warnings);

        // On import the manifest still points at the entry, so the importer warns by code too.
        const parsed = await readSongNookArchive(prepared.archiveUri, "archive.zip");
        const merge = await materializeSongNookArchiveMerge(parsed, [], null);
        expect(merge.warnings).toContainEqual({ code: "missingArchivedAudio", params: { name: "My Song / Edit 2" } });
    });

    it("writes a take without audio into the manifest as a coded warning the preview can read", async () => {
        const prepared = await exportFixture(false, (workspaces) => {
            // A derived take falls back to its pre-edit source; the root has none.
            workspaces[0]!.ideas[0]!.clips[0]!.audioUri = undefined;
        });
        const parsed = await readSongNookArchive(prepared.archiveUri, "archive.zip");
        expect(parsed.manifest.warnings).toEqual(["Missing clip audio for My Song / Root take."]);
        expect(parsed.manifest.warningEntries).toEqual([{ code: "missingClipAudio", params: { name: "My Song / Root take" } }]);
        expect(buildLibraryImportPreview(parsed).warningMessages).toEqual(["Missing clip audio for My Song / Root take."]);
    });

    it("shows an older archive's baked sentences as they were written", async () => {
        const prepared = await exportFixture(false);
        const parsed = await readSongNookArchive(prepared.archiveUri, "archive.zip");
        delete parsed.manifest.warningEntries;
        parsed.manifest.warnings = ["Something an older app wrote."];
        expect(buildLibraryImportPreview(parsed).warningMessages).toEqual(["Something an older app wrote."]);
        const merge = await materializeSongNookArchiveMerge(parsed, [], null);
        expect(merge.warnings[0]).toEqual({ code: "text", params: { message: "Something an older app wrote." } });
    });
});

describe("a hostile incoming archive is checked before anything is saved (audit 2026-11-02, root cause 5)", () => {
    async function tamperedArchive(tamper: (manifest: any) => void) {
        const { workspaces } = buildLibrary();
        const prepared = await prepareLibraryExportArchive({
            workspaces,
            notes: [],
            format: "songnook-archive",
            scope: { workspaceIds: ["ws-1"], collectionIds: [] },
            options: {
                includeFullSongHistory: true,
                includeNotes: true,
                includeLyrics: true,
                includeHiddenItems: true,
                preserveAllMetadata: true,
            },
            libraryPreferences: { primaryWorkspaceId: "ws-1", primaryCollectionIdByWorkspace: { "ws-1": "col-1" } },
        });
        const entries = unzipSync(mockFiles.get(prepared.archiveUri)!);
        const manifest = JSON.parse(strFromU8(entries["manifest.json"]));
        tamper(manifest);
        entries["manifest.json"] = strToU8(JSON.stringify(manifest));
        const uri = "file:///doc/hostile.songnook";
        mockFiles.set(uri, zipSync(entries, { level: 0 }));
        return readSongNookArchive(uri, "hostile.songnook");
    }

    it("a null title, a missing date and a collection loop arrive repaired", async () => {
        const parsed = await tamperedArchive((manifest) => {
            const collections = manifest.workspaces[0].collections;
            const song = collections[0].songs[0];
            song.title = null;
            delete song.createdAt;
            delete song.lastActivityAt;
            for (const clip of song.clips) delete clip.createdAt;
            collections.push({ id: "loop-a", title: "A", parentCollectionId: "loop-b", folderPath: "A", songs: [], standaloneClips: [] });
            collections.push({ id: "loop-b", title: "B", parentCollectionId: "loop-a", folderPath: "B", songs: [], standaloneClips: [] });
        });
        const merge = await materializeSongNookArchiveMerge(parsed, [], null);
        const [workspace] = normalizeWorkspaces(merge.importedWorkspaces);
        const song = workspace!.ideas.find((idea) => idea.kind === "project")!;
        expect(typeof song.title).toBe("string");
        expect(Number.isFinite(song.createdAt)).toBe(true);
        expect(Number.isFinite(song.lastActivityAt)).toBe(true);
        const parentOf = new Map(workspace!.collections.map((c) => [c.id, c.parentCollectionId]));
        const loops = workspace!.collections.filter((c) => {
            const seen = new Set<string>();
            let current: string | null | undefined = c.id;
            while (current) {
                if (seen.has(current)) return true;
                seen.add(current);
                current = parentOf.get(current);
            }
            return false;
        });
        expect(loops).toEqual([]);
    });

    it("a file that isn't an archive is refused before a preview", async () => {
        await expect(
            tamperedArchive((manifest) => {
                manifest.workspaces = "nope";
            })
        ).rejects.toThrow("This file is not a valid SongNook Archive.");
    });
});
