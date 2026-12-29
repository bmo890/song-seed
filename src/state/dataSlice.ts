import { nextCover, withCovers, type CollectionCoverName } from "../domain/collectionCovers";
import { DEFAULT_AUTOMATIC_BACKUP, type AutomaticBackupPrefs } from "../domain/automaticBackupPrefs";
import { isPracticeMode, isRandomSilence, sanitizePractice, type MetronomePractice, type PracticeMode, type RandomSilence } from "../domain/metronomePractice";
import { StateCreator } from "zustand";
import { stringIndexToGraphemeIndex } from "../domain/chords";
import { WORKSPACE_COLORS } from "../domain/workspaceTheme";
import { ideaWorkChanged } from "../domain/ideaActivity";
import { addHiddenDays, normalizeHiddenDays, removeHiddenDays } from "../domain/hiddenDayGroups";
import {
    Workspace,
    Collection,
    SongIdea,
    ClipVersion,
    ClipGroup,
    ClipSectionKind,
    RecordedPlace,
    EditRegion,
    CustomTagDefinition,
    ActivityEvent,
    ActivityMetric,
    ActivitySource,
    IdeasFilter,
    IdeaSort,
    IdeaStatus,
    ProjectLyrics,
    LyricsVersion,
    LyricsLine,
    ChordPlacement,
    SongChordPaletteItem,
    IdeasListState,
    IdeasHiddenDay,
    WorkspaceArchiveState,
    Playlist,
    PlaylistItem,
    Songbook,
    SongbookItem,
    Setlist,
    SetlistEntry,
    WorkspaceListOrder,
    WorkspaceStartupPreference,
    BackupReminderFrequency,
    PracticeMarker,
    ClipKeptPractice,
    ClipSection,
    ClipAnalysis,
    Note,
    ContentDirection,
    WordLadderExercise,
    CutUpSpark,
    MagpieSpark,
    BluetoothMonitoringCalibration,
    ClipOverdubState,
    ClipOverdubRootSettings,
    ClipOverdubStem,
    ReceivedMeta,
    RecordingGrid,
    IdeaPhoto,
} from "../types";
import { createWordLadderExercise } from "../domain/wordLadder";
import { sanitizeIdeaPhoto } from "../domain/ideaPhoto";
import { createCutUpSpark } from "../domain/cutUp";
import { createMagpieSpark } from "../domain/magpie";
import { sanitizeChordSheet } from "../domain/chordSheet";
import { isTonePresetNeutral, sanitizeTonePreset } from "../domain/overdub";
import { normalizeKeptPractice } from "../domain/keptPractice";
import { withClipHeard } from "../domain/unheard";
import { normalizeRecordedPlace, withoutPlaces } from "../domain/places";
import type { IdeasGroup } from "../domain/ideaGrouping";
import { normalizeTempoMap, sanitizeTempoMap, tempoMapEquals, type TempoMap } from "../domain/tempoMap";
import { genChildClipTitle, genId, genRootClipTitle, NAME_IDEA_LANGUAGES, type NameIdeaLanguage } from "../utils";
import { buildClipGraph } from "../domain/clipGraph";
import { breakParentCycles } from "../domain/parentLinks";
import type { SelectionSlice } from "./selectionSlice";
import type { RecordingSlice } from "./recordingSlice";
import type { PlayerSlice } from "./playerSlice";
import { buildRuntimeCleanupPatch } from "./runtimeCleanup";
import {
    collectManagedIdeaAudioUris,
    collectManagedIdeaPhotoUris,
    collectManagedWorkspaceAudioUris,
    deleteManagedArchiveUri,
    deleteManagedAudioUris,
    filterUnreferencedManagedAudioUris,
} from "../services/managedMedia";
import { authorizeIntentionalEmptyStateWrite } from "../services/stateIntegrity";
import { DEFAULT_LANGUAGE, deviceLanguage, i18n, isAppLanguage } from "../i18n";
import { resolveWordLanguage, sanitizeWordLanguagePref, type WordLanguagePref } from "../domain/wordLanguage";
import { MAGPIE_HE_ENABLED } from "../config/magpieService";
import { persistAppStoreSnapshot } from "./persistedSnapshot";
import { rehomeCompilations, relocateActivityEvents, relocatePlaylists } from "./relocationMetadata";
import { collectionOwnerWorkspaceId, ideaOwnerWorkspaceId, locateIdea } from "../domain/itemLocator";
import { firstWritableWorkspaceId, isReadOnlyWorkspace, isWritableWorkspaceId } from "../domain/workspaceVisibility";
import { withSenderNote } from "../domain/receivedParcel";
import {
    DEFAULT_METRONOME_BEEP_LEVEL,
    DEFAULT_METRONOME_BPM,
    DEFAULT_METRONOME_CLICK_VOICE,
    DEFAULT_METRONOME_COUNT_IN_BARS,
    DEFAULT_METRONOME_HAPTIC_LEVEL,
    DEFAULT_METRONOME_METER_ID,
    DEFAULT_METRONOME_OUTPUTS,
    DEFAULT_METRONOME_SUBDIVISION,
    METRONOME_FEEL_CUSTOM,
    clampMetronomeBpm,
    clampMetronomeCountInBars,
    clampMetronomeLevel,
    clampMetronomeSubdivision,
    getMetronomeFeel,
    getMetronomeFeelParams,
    getMetronomeMeterPreset,
    isMetronomeClickVoice,
    isMetronomeMeterId,
    isSameGrouping,
    isValidAccentPattern,
    isValidGrouping,
    resolveMetronomeFeelId,
    type MetronomeClickVoice,
    type MetronomeMeterId,
    type MetronomeOutputs,
    type MetronomeSubdivision,
} from "../domain/metronome";
import {
    normalizeBluetoothMonitoringCalibration,
    normalizeBluetoothMonitoringCalibrations,
} from "../domain/bluetoothMonitoring";
import type { DeletedItem, MagpieLanguage } from "../types";
import {
    captureDeletedCollection,
    captureDeletedIdeas,
    captureDeletedNote,
    captureDeletedPlaylist,
    captureDeletedSetlist,
    captureDeletedSongbook,
    captureDeletedSpark,
    captureDeletedWorkspace,
} from "./recentlyDeleted";

/** A delete keeps what it removes in Recently deleted (decision A, 2026-11-02);
 *  only internal clean-ups (a failed import, a kept parcel's empty shell) pass
 *  `recentlyDeleted: false`. Deletes return the records they made, for Undo. */
export type DeleteOptions = { recentlyDeleted?: boolean };

export type DataSlice = {
    workspaces: Workspace[];
    activityEvents: ActivityEvent[];
    /** Deleted things kept 30 days with their audio (state/recentlyDeleted.ts). */
    recentlyDeleted: DeletedItem[];
    activeWorkspaceId: string | null;
    primaryWorkspaceId: string | null;
    primaryCollectionIdByWorkspace: Record<string, string | null>;
    lastUsedWorkspaceId: string | null;
    workspaceStartupPreference: WorkspaceStartupPreference;
    workspaceListOrder: WorkspaceListOrder;
    workspaceLastOpenedAt: Record<string, number>;
    collectionLastOpenedAt: Record<string, number>;
    playlists: Playlist[];
    songbooks: Songbook[];
    setlists: Setlist[];
    preferredRecordingInputId: string | null;
    bluetoothMonitoringCalibrations: BluetoothMonitoringCalibration[];
    overdubPreviewRenderActiveByClipKey: Record<string, boolean>;
    globalCustomClipTags: CustomTagDefinition[];
    backupReminderFrequency: BackupReminderFrequency;
    /** Master switch for UI haptic feedback (src/design/haptics.ts). */
    hapticsEnabled: boolean;
    /** Draw the reel the way it was before the 2026-10-13 lanes redesign. A
     *  comparison switch while the new reel settles; remove it with the old drawing. */
    classicReel: boolean;
    /** When true, saving a recording asks for a name; when false it auto-names from the suggestion. */
    promptForClipName: boolean;
    /** Record takes in stereo from the phone's own mics (a Pro setting, 2026-11-22).
     *  Honoured only with Pro access and where the mics allow it (services/stereoSupport.ts). */
    recordInStereo: boolean;
    /** Language the sparkle "surprise me" name generator draws from. "auto" (the
     *  default) follows the UI language; a language code pins it once the user
     *  picks in Settings — so a Hebrew UI can still keep English working titles. */
    nameLanguage: "auto" | NameIdeaLanguage;
    /** Language of the word tools (Word Finder, Word Ladder, Borrowed Words).
     *  "auto" follows the app language (domain/wordLanguage.ts). */
    wordLanguage: WordLanguagePref;
    /** First-run: false until the welcome intro has been shown once. Defaults true for
     *  existing users (data present at hydration) so an upgrade never re-shows it. */
    hasSeenWelcome: boolean;
    /** One-shot teaching hints already acknowledged (stable string ids; presence =
     *  seen). Drives the first-visit emphasis on help affordances — e.g. the Takes
     *  "?" glows until opened once ("takesHelp"), and re-lights once when a sketch
     *  gains its second take ("takesHelpSecondTake"). */
    seenHints: string[];
    /** Epoch of the very first launch — anchors the store-review timing rule. */
    firstLaunchAt: number | null;
    /** Epoch the store-review prompt was last requested (never re-ask too soon). */
    reviewPromptShownAt: number | null;
    lastSuccessfulBackupAt: number | null;
    lastSuccessfulBackupFileName: string | null;
    /** Epoch the backup reminder was last shown — it asks at most once per interval,
     *  whichever button was tapped ("Later" included). */
    backupReminderLastPromptedAt: number | null;
    /** Automatic backup to a folder the person picked (domain/automaticBackupPrefs.ts). */
    automaticBackup: AutomaticBackupPrefs;
    metronomeBpm: number;
    metronomeMeterId: MetronomeMeterId;
    /** Per-meter pulse grouping override — 5/4 felt as 3+2 instead of 2+3.
     *  Absent means the meter's default grouping. */
    metronomeGroupingByMeterId: Partial<Record<MetronomeMeterId, number[]>>;
    metronomeOutputs: MetronomeOutputs;
    metronomeBeepLevel: number;
    metronomeHapticLevel: number;
    metronomeCountInBars: number;
    /** Audio-only ornament for the standalone/recording click: sub-clicks per beat.
     *  Never part of a take's grid — the grid stays on the beat. */
    metronomeSubdivision: MetronomeSubdivision;
    /** "Click on" per meter — the feel that folds subdivision + grouping into one
     *  choice (see domain/metronome getMetronomeFeels). Absent = read back from the
     *  legacy subdivision/grouping fields, so an update never changes the click. */
    metronomeFeelByMeterId: Partial<Record<MetronomeMeterId, string>>;
    /** The Custom feel's per-pulse weights, per meter (accent 1 · click 0.44 · rest 0). */
    metronomeCustomPatternByMeterId: Partial<Record<MetronomeMeterId, number[]>>;
    metronomeClickVoice: MetronomeClickVoice;
    /** The standalone metronome page's practice pattern (domain/metronomePractice): up to
     *  four bars of beats and sub-beats. null = the page opens on the current feel. Never
     *  heard outside that page. */
    metronomePractice: MetronomePractice | null;
    /** Practice pattern switched on (2026-11-16: a mode you turn on, hidden until then).
     *  Off, the page plays the plain feel; the pattern stays for next time. */
    metronomePracticeOn: boolean;
    /** Which practice the page plays (2026-11-17): your pattern, or Random. */
    metronomePracticeMode: PracticeMode;
    /** How much Random silences: few, some or many beats. */
    metronomeRandomSilence: RandomSilence;
    /** The metronome page's visual cue also flashes its display area (opt-in, 2026-11-16). */
    metronomeScreenFlash: boolean;
    /** The visual cue's beat dots (on by default); dots and flash are independent. */
    metronomeVisualDots: boolean;
    /** Volume of the PLAYBACK click (a take's own grid, in the player) — its own
     *  dial, deliberately not the standalone metronome's beep level: a muted
     *  metronome must never silently mute the playback click. */
    playbackClickLevel: number;
    /** The playback click's own haptic switch — deliberately not the metronome's
     *  `outputs.haptic`, for the same reason the volume dial is separate. */
    playbackClickHaptic: boolean;
    setActiveWorkspaceId: (id: string) => void;
    setPrimaryWorkspaceId: (id: string | null) => void;
    setPrimaryCollectionId: (workspaceId: string, collectionId: string | null) => void;
    setWorkspaceStartupPreference: (value: WorkspaceStartupPreference) => void;
    setWorkspaceListOrder: (value: WorkspaceListOrder) => void;
    markCollectionOpened: (collectionId: string) => void;
    setPreferredRecordingInputId: (id: string | null) => void;
    setBluetoothMonitoringCalibration: (
        routeKey: string,
        routeLabel: string,
        offsetMs: number,
        clickOffsetMs?: number,
        osOutputAtCalibrationMs?: number,
        /** A fresh run replaces every number; a fine-tune keeps what it didn't touch. */
        mode?: "fresh" | "fineTune"
    ) => void;
    removeBluetoothMonitoringCalibration: (routeKey: string) => void;
    setClipOverdubPreviewRenderActive: (ideaId: string, clipId: string, active: boolean) => void;
    setMetronomeBpm: (value: number) => void;
    setMetronomeMeterId: (value: MetronomeMeterId) => void;
    /** Pass null to fall back to the meter's default grouping. */
    setMetronomeGrouping: (meterId: MetronomeMeterId, grouping: number[] | null) => void;
    setMetronomeOutputEnabled: (key: keyof MetronomeOutputs, enabled: boolean) => void;
    setMetronomeBeepLevel: (value: number) => void;
    setPlaybackClickLevel: (value: number) => void;
    setMetronomeHapticLevel: (value: number) => void;
    setMetronomeCountInBars: (value: number) => void;
    setMetronomeSubdivision: (value: MetronomeSubdivision) => void;
    /** Pick a feel for a meter. Also writes the legacy subdivision/grouping fields
     *  so every older reader (take grids, playback click) sees the same click. */
    setMetronomeFeel: (meterId: MetronomeMeterId, feelId: string) => void;
    setMetronomeCustomPattern: (meterId: MetronomeMeterId, pattern: number[]) => void;
    setMetronomeClickVoice: (value: MetronomeClickVoice) => void;
    setMetronomePractice: (value: MetronomePractice | null) => void;
    setMetronomePracticeOn: (value: boolean) => void;
    setMetronomePracticeMode: (value: PracticeMode) => void;
    setMetronomeRandomSilence: (value: RandomSilence) => void;
    setMetronomeScreenFlash: (value: boolean) => void;
    setMetronomeVisualDots: (value: boolean) => void;
    setPlaybackClickHaptic: (value: boolean) => void;
    notes: Note[];
    addNote: () => string;
    updateNote: (id: string, updates: { title?: string; body?: string; isPinned?: boolean; textDirection?: ContentDirection }) => void;
    deleteNote: (id: string, opts?: DeleteOptions) => string[];
    wordLadders: WordLadderExercise[];
    addWordLadder: (roleSeed?: string, placeSeed?: string) => string;
    updateWordLadder: (id: string, updates: Partial<Omit<WordLadderExercise, "id" | "createdAt">>) => void;
    deleteWordLadder: (id: string, opts?: DeleteOptions) => string[];
    cutUpSparks: CutUpSpark[];
    addCutUpSpark: (sourceText?: string) => string;
    updateCutUpSpark: (id: string, updates: Partial<Omit<CutUpSpark, "id" | "type" | "createdAt">>) => void;
    deleteCutUpSpark: (id: string, opts?: DeleteOptions) => string[];
    magpieSparks: MagpieSpark[];
    addMagpieSpark: (bookLanguage?: MagpieLanguage | null) => string;
    updateMagpieSpark: (id: string, updates: Partial<Omit<MagpieSpark, "id" | "type" | "createdAt">>) => void;
    deleteMagpieSpark: (id: string, opts?: DeleteOptions) => string[];
    setBackupReminderFrequency: (value: BackupReminderFrequency) => void;
    setHapticsEnabled: (value: boolean) => void;
    setClassicReel: (value: boolean) => void;
    setPromptForClipName: (value: boolean) => void;
    setRecordInStereo: (value: boolean) => void;
    setNameLanguage: (value: "auto" | NameIdeaLanguage) => void;
    setWordLanguage: (value: WordLanguagePref) => void;
    setHasSeenWelcome: (value: boolean) => void;
    markHintSeen: (hintId: string) => void;
    markFirstLaunch: () => void;
    setReviewPromptShownAt: (timestamp: number) => void;
    setLastSuccessfulBackupAt: (timestamp: number | null) => void;
    setLastSuccessfulBackupFileName: (fileName: string | null) => void;
    setBackupReminderLastPromptedAt: (timestamp: number | null) => void;
    updateAutomaticBackup: (patch: Partial<AutomaticBackupPrefs>) => void;
    addWorkspace: (title: string, description?: string, avatarKey?: number, color?: string) => void;
    updateWorkspace: (id: string, updates: { title?: string; description?: string; color?: string; avatarKey?: number }) => void;
    deleteWorkspace: (id: string, opts?: DeleteOptions) => string[];
    /** Flip a received package into a personal workspace ("Move to my workspaces"). */
    adoptReceivedWorkspace: (id: string) => void;
    /** Move a received package's collections into a workspace (top level or under a
     *  collection) and drop the emptied package. Returns the moved collection ids. */
    adoptReceivedPackageInto: (
        packageId: string,
        targetWorkspaceId: string,
        targetParentCollectionId?: string | null
    ) => { ok: boolean; error?: string; collectionIds: string[] };
    /** Stamp a received package as opened (clears it from the drawer's "new" count). */
    markReceivedPackageOpened: (id: string) => void;
    /** Create an empty received package (one "Files" collection) for a loose-files
     *  parcel; the caller imports the downloaded audio into it. */
    addReceivedFilesPackage: (
        title: string,
        received: ReceivedMeta
    ) => { workspaceId: string; collectionId: string };
    archiveWorkspace: (id: string, isArchived: boolean) => void;
    /** Null when the workspace is gone or read-only (a parcel, an archive). */
    addCollection: (workspaceId: string, title: string, parentCollectionId?: string | null, description?: string, cover?: string) => string | null;
    updateCollection: (
        workspaceId: string,
        collectionId: string,
        updates: { title?: string; description?: string | null }
    ) => void;
    moveCollection: (
        collectionId: string,
        targetWorkspaceId: string,
        targetParentCollectionId?: string | null
    ) => { ok: boolean; error?: string };
    deleteCollection: (collectionId: string, opts?: DeleteOptions) => string[];
    /** Give a collection its cover, change it, or (undefined) take it off. False when the
     *  collection is gone or read-only. The caller trashes the files it left. */
    setCollectionPhoto: (collectionId: string, photo: IdeaPhoto | undefined) => boolean;
    /** The built-in cover a collection wears under its photo. */
    setCollectionCover: (collectionId: string, cover: CollectionCoverName) => boolean;
    /** Title-only rename; naming counts as work, so it stamps the idea. */
    /** Renames the idea wherever it lives. False when refused (missing or read-only). */
    renameIdea: (ideaId: string, nextTitle: string) => boolean;
    toggleIdeaBookmark: (ideaId: string) => void;
    /** The take has been listened to: it leaves Revisit's Unheard. */
    markClipHeard: (ideaId: string, clipId: string) => void;
    /** The clip's place has a name now; the clip may have moved since it was saved. */
    setClipPlace: (clipId: string, place: RecordedPlace) => void;
    /** These ideas no longer say where they were recorded. */
    dropIdeaPlaces: (ideaIds: string[]) => void;
    /** The musician put these where they belong (filed, kept, shelved). */
    markIdeasPlaced: (ideaIds: string[], at?: number) => void;
    toggleClipBookmark: (ideaId: string, clipId: string) => void;
    setClipTags: (ideaId: string, clipId: string, tags: string[]) => void;
    createClipGroup: (ideaId: string, name?: string) => string | null;
    renameClipGroup: (ideaId: string, groupId: string, name: string) => void;
    deleteClipGroup: (ideaId: string, groupId: string) => void;
    setClipGroupCollapsed: (ideaId: string, groupId: string, collapsed: boolean) => void;
    assignLineageToClipGroup: (ideaId: string, lineageRootClipId: string, groupId: string | null) => void;
    /** Set or clear a sketch's planned beat grid. Never touches existing takes'
     *  frozen `recordingGrid` snapshots. */
    setSongGrid: (ideaId: string, songGrid: TempoMap | undefined) => void;
    addProjectCustomTag: (ideaId: string, tag: CustomTagDefinition) => void;
    removeProjectCustomTag: (ideaId: string, tagKey: string) => void;
    addGlobalCustomClipTag: (tag: CustomTagDefinition) => void;
    removeGlobalCustomClipTag: (tagKey: string) => void;
    addClipPracticeMarker: (ideaId: string, clipId: string, marker: PracticeMarker) => void;
    removeClipPracticeMarker: (ideaId: string, clipId: string, markerId: string) => void;
    setClipPracticeMarkers: (ideaId: string, clipId: string, markers: PracticeMarker[]) => void;
    /** The player's Keep switch: undefined forgets. Not creative work, so the
     *  idea's activity time is left alone. */
    setClipKeptPractice: (ideaId: string, clipId: string, kept: ClipKeptPractice | undefined) => void;
    setClipSections: (ideaId: string, clipId: string, sections: ClipSection[]) => void;
    setClipAnalysis: (ideaId: string, clipId: string, analysis: ClipAnalysis) => void;
    addClipOverdubStem: (ideaId: string, clipId: string, stem: ClipOverdubStem) => void;
    updateClipOverdubRoot: (
        ideaId: string,
        clipId: string,
        updates: Partial<ClipOverdubRootSettings>
    ) => void;
    updateClipOverdubStem: (
        ideaId: string,
        clipId: string,
        stemId: string,
        updates: Partial<Omit<ClipOverdubStem, "id" | "createdAt">>
    ) => void;
    removeClipOverdubStem: (ideaId: string, clipId: string, stemId: string) => void;
    setClipOverdubRenderedMix: (
        ideaId: string,
        clipId: string,
        mix: Pick<
            ClipOverdubState,
            "renderedMixUri" | "renderedMixDurationMs" | "renderedMixWaveformPeaks" | "lastRenderedAt"
        >
    ) => void;
    clearClipOverdubRenderedMix: (ideaId: string, clipId: string) => void;
    logIdeaActivity: (
        ideaId: string,
        metric: ActivityMetric,
        source: ActivitySource,
        clipId?: string | null
    ) => void;
    logActivityEvents: (events: Array<Omit<ActivityEvent, "id">>) => void;

    ideasFilter: IdeasFilter;
    setIdeasFilter: (v: IdeasFilter) => void;
    /** Clip tags the collection is narrowed to (empty = all). "untagged" is a
     *  member for clips that carry no tag. Persisted, like the type filter
     *  (2026-10-03). */
    ideasTagFilter: string[];
    setIdeasTagFilter: (v: string[]) => void;
    ideasSort: IdeaSort;
    /** What a list of ideas is gathered under: dates, collections, time of day. */
    ideasGroup: IdeasGroup;
    setIdeasGroup: (v: IdeasGroup) => void;
    setIdeasSort: (v: IdeaSort) => void;

    primaryFilter: "all" | IdeaStatus;
    setPrimaryFilter: (v: "all" | IdeaStatus) => void;
    primarySort: IdeaSort;
    setPrimarySort: (v: IdeaSort) => void;
    setIdeasHidden: (collectionId: string, ideaIds: string[], hidden: boolean) => void;
    setTimelineDaysHidden: (collectionId: string, days: IdeasHiddenDay[], hidden: boolean) => void;
    /** Reset a collection's hidden state entirely: un-hide all one-off items and
     *  expand all collapsed days. Backs the "Show all" affordance. */
    showAllHidden: (collectionId: string) => void;

    /** A new draft sketch in the collection's OWN workspace (wherever the page that
     *  asked lives). Null when the collection is gone or read-only. */
    addIdea: (title: string, collectionId: string) => string | null;
    quickRecordIdea: (title: string, collectionId: string) => string | null;
    /**
     * Rewrite one workspace's ideas: the ACTIVE workspace unless `workspaceId` names
     * another. An edit to an idea that may live outside the active workspace (the player
     * opens clips from anywhere) must name its workspace — `ideaWorkspaceId(...)` — or
     * the write lands nowhere (overnight check 2026-10-20; data-safety audit 2026-11-02).
     *
     * Returns false when the write was REFUSED: the workspace is missing, or read-only
     * (a received parcel before Keep, an archived workspace — decision B). Callers that
     * told the person something was saved check it. `allowReadOnly` is for derived
     * caches only (waveforms, durations, rendered mixes), never for content.
     */
    updateIdeas: (
        updater: (prev: SongIdea[]) => SongIdea[],
        options?: { preserveActivity?: boolean; workspaceId?: string | null; allowReadOnly?: boolean }
    ) => boolean;
    setClipManualSortOrder: (ideaId: string, orderedClipIds: string[]) => void;
    addClipVersion: (
        targetIdeaId: string,
        override?: { audioUri?: string; durationMs?: number; waveformPeaks?: number[]; parentClipId?: string }
    ) => void;
    addPlaylist: (title: string) => string;
    addItemsToPlaylist: (
        playlistId: string,
        items: Array<Omit<PlaylistItem, "id" | "addedAt">>
    ) => void;
    reorderPlaylistItems: (playlistId: string, orderedItemIds: string[]) => void;
    removePlaylistItem: (playlistId: string, playlistItemId: string) => void;
    renamePlaylist: (playlistId: string, title: string) => void;
    deletePlaylist: (playlistId: string, opts?: DeleteOptions) => string[];
    addSongbook: (title: string) => string;
    addItemsToSongbook: (songbookId: string, items: Array<Omit<SongbookItem, "id" | "addedAt">>) => void;
    reorderSongbookItems: (songbookId: string, orderedItemIds: string[]) => void;
    removeSongbookItem: (songbookId: string, songbookItemId: string) => void;
    renameSongbook: (songbookId: string, title: string) => void;
    deleteSongbook: (songbookId: string, opts?: DeleteOptions) => string[];
    addSetlist: (title: string) => string;
    addSetlistEntry: (setlistId: string, entry: Omit<SetlistEntry, "id" | "addedAt">) => void;
    updateSetlistEntry: (
        setlistId: string,
        entryId: string,
        patch: Partial<
            Pick<SetlistEntry, "clipIds" | "lyricVersionIds" | "includeChordSheet" | "includeSongNotes">
        >
    ) => void;
    removeSetlistEntry: (setlistId: string, entryId: string) => void;
    reorderSetlistEntries: (setlistId: string, orderedEntryIds: string[]) => void;
    renameSetlist: (setlistId: string, title: string, description?: string) => void;
    deleteSetlist: (setlistId: string, opts?: DeleteOptions) => string[];
    deleteIdea: (ideaId: string, opts?: DeleteOptions) => string[];
};

const DEFAULT_COLLECTION_TITLE = "Inbox";

// Upper bound on the persisted activity history. Deep enough for a year-plus of
// real use in the Activity views; without it the array grows with every
// recording/import/edit and is re-serialized on every library persist.
const MAX_ACTIVITY_EVENTS = 2000;

const buildCollectionId = () => genId("col");

function normalizeClipOverdubRootSettings(root?: ClipOverdubRootSettings | null): ClipOverdubRootSettings {
    return {
        gainDb: Number.isFinite(root?.gainDb) ? Number(root?.gainDb) : 0,
        tonePreset: sanitizeTonePreset(root?.tonePreset),
    };
}

const buildActivityEventId = () => genId("activity");
const buildPlaylistId = () => genId("playlist");
const buildPlaylistItemId = () => genId("playlist-item");
const buildSongbookId = () => genId("songbook");
const buildSongbookItemId = () => genId("songbook-item");
const buildSetlistId = () => genId("setlist");
const buildSetlistEntryId = () => genId("setlist-entry");

/** Apply `update` to the entity with `id`, leaving every other element untouched.
 *  Shared by the playlist/songbook/setlist CRUD below. */
function updateEntityList<T extends { id: string }>(
    entities: T[],
    id: string,
    update: (entity: T) => T
): T[] {
    return entities.map((entity) => (entity.id === id ? update(entity) : entity));
}

/** Reorder `current` to match `orderedIds`: unknown ids are dropped, and any items
 *  the caller omitted are appended in their original order — a partial or stale
 *  reorder can never lose an item. */
function reorderByIds<T extends { id: string }>(current: T[], orderedIds: string[]): T[] {
    const byId = new Map(current.map((item) => [item.id, item]));
    const next = orderedIds
        .map((id) => byId.get(id) ?? null)
        .filter((item): item is T => !!item);
    const seen = new Set(next.map((item) => item.id));
    current.forEach((item) => {
        if (!seen.has(item.id)) next.push(item);
    });
    return next;
}

function countTotalIdeas(workspaces: Workspace[]) {
    return workspaces.reduce((sum, workspace) => sum + workspace.ideas.length, 0);
}

function ensureAtLeastOneActiveWorkspace(workspaces: Workspace[]) {
    // A received parcel doesn't count: it is never where you work (12c C-M1). The
    // delete confirm promises "a fresh empty workspace takes their place".
    if (workspaces.some((workspace) => !isReadOnlyWorkspace(workspace))) {
        return workspaces;
    }

    // Deleting the final active workspace should not strand the app without a
    // valid browse context. Seed a fresh empty workspace instead of blocking.
    return [createInitialWorkspace(), ...workspaces];
}

export function resolvePrimaryWorkspaceId(
    workspaces: Workspace[],
    preferredWorkspaceId: string | null | undefined
) {
    // Your own live workspaces only: a parcel as "primary" opened the app inside
    // someone else's package (12c C-M1).
    const activeWorkspaces = workspaces.filter((workspace) => !isReadOnlyWorkspace(workspace));
    if (activeWorkspaces.length === 0) {
        return null;
    }

    if (
        typeof preferredWorkspaceId === "string" &&
        activeWorkspaces.some((workspace) => workspace.id === preferredWorkspaceId)
    ) {
        return preferredWorkspaceId;
    }

    return activeWorkspaces[0]?.id ?? null;
}

export function resolvePrimaryCollectionIdForWorkspace(
    workspace: Workspace,
    preferredCollectionId: string | null | undefined
) {
    if (workspace.isArchived) {
        return null;
    }

    const topLevelCollections = workspace.collections.filter((collection) => !collection.parentCollectionId);
    if (topLevelCollections.length === 0) {
        return null;
    }

    if (
        typeof preferredCollectionId === "string" &&
        topLevelCollections.some((collection) => collection.id === preferredCollectionId)
    ) {
        return preferredCollectionId;
    }

    return topLevelCollections[0]?.id ?? null;
}

export function resolvePrimaryCollectionIdByWorkspace(
    workspaces: Workspace[],
    preferredMap: Record<string, string | null | undefined> = {}
) {
    const next: Record<string, string | null> = {};

    for (const workspace of workspaces) {
        const collectionId = resolvePrimaryCollectionIdForWorkspace(
            workspace,
            preferredMap[workspace.id] ?? null
        );
        if (collectionId) {
            next[workspace.id] = collectionId;
        }
    }

    return next;
}

/**
 * The starter/fallback workspace. This is the SINGLE source of the first-run library:
 * it's both the store's initial slice state AND the substitution sanitizePersistedState
 * makes when no workspaces are present (fresh install, or corrupt/empty hydration). A
 * fresh user therefore always lands on "My Songs" with an "Ideas" collection, so the
 * record button has a destination on the first tap. Safe to reference createCollection:
 * every call site runs after module consts initialize (runtime helpers or the create()
 * initializer), never during the const's own definition.
 */
export const createInitialWorkspace = (): Workspace => {
    const id = `ws-${Date.now()}`;
    // Starter names are PERSISTED data, so resolve the language at creation time.
    // This can run at store-module init, before the i18n bootstrap switches off the
    // default "en" — fall back to the device language so a Hebrew first run gets a
    // Hebrew library instead of the pre-bootstrap default.
    const lng = isAppLanguage(i18n.language) && i18n.language !== DEFAULT_LANGUAGE ? i18n.language : deviceLanguage();
    return {
        id,
        title: i18n.t("defaults.workspaceTitle", { lng }),
        collections: [createCollection(id, i18n.t("defaults.ideasCollection", { lng }), null)],
        ideas: [],
    };
};

export const createEmptyProjectLyrics = (): ProjectLyrics => ({
    versions: [],
});

export const createEmptyWorkspaceIdeasListState = (): IdeasListState => ({
    hiddenIdeaIds: [],
    hiddenDays: [],
});

export const createCollection = (
    workspaceId: string,
    title: string,
    parentCollectionId: string | null = null,
    description?: string,
    cover: string = nextCover([], workspaceId),
): Collection => {
    const now = Date.now();
    return {
        id: buildCollectionId(),
        title,
        description,
        workspaceId,
        parentCollectionId,
        createdAt: now,
        updatedAt: now,
        ideasListState: createEmptyWorkspaceIdeasListState(),
        cover,
    };
};

function getIdeaCreatedTimestamp(idea: SongIdea) {
    if (idea.clips.length === 0) {
        return idea.createdAt;
    }
    return idea.clips.reduce((minTs, clip) => Math.min(minTs, clip.createdAt), Number.POSITIVE_INFINITY);
}

function deriveIdeaLastActivityTimestamp(idea: SongIdea) {
    let lastTs = getIdeaCreatedTimestamp(idea);

    for (const clip of idea.clips) {
        lastTs = Math.max(lastTs, clip.createdAt);
    }

    if (idea.kind === "project") {
        for (const version of idea.lyrics?.versions ?? []) {
            lastTs = Math.max(lastTs, version.updatedAt || version.createdAt);
        }
    }

    // An import stamps lastActivityAt with the import time. Importing is not
    // editing: a library brought in on one day must not sort as "updated" that
    // day (founder, 2026-10-03). Every real edit stamps Date.now() with ms
    // precision, so "still equal to importedAt" means untouched since import —
    // which also repairs ideas imported before this rule.
    if (typeof idea.lastActivityAt === "number" && idea.lastActivityAt !== idea.importedAt) {
        lastTs = Math.max(lastTs, idea.lastActivityAt);
    }

    return lastTs;
}

function normalizeChordPlacement(chord: ChordPlacement | undefined, lineIndex: number, chordIndex: number): ChordPlacement {
    // Preserve the optional structured fields (root/quality/bass/etc.) so chord
    // metadata survives normalization and round-trips through backup/import.
    return {
        ...chord,
        id: chord?.id || `chord-${lineIndex + 1}-${chordIndex + 1}`,
        chord: chord?.chord ?? "",
        at: Number.isFinite(chord?.at) ? chord!.at : 0,
    };
}

function normalizeLyricsLine(line: LyricsLine | undefined, lineIndex: number): LyricsLine {
    const text = line?.text ?? "";
    return {
        id: line?.id || `line-${lineIndex + 1}`,
        text,
        chords: Array.isArray(line?.chords)
            ? line!.chords.map((chord, chordIndex) => {
                const normalized = normalizeChordPlacement(chord, lineIndex, chordIndex);
                return {
                    ...normalized,
                    graphemeAt: Number.isFinite(chord?.graphemeAt)
                        ? chord!.graphemeAt
                        : stringIndexToGraphemeIndex(text, normalized.at),
                };
            })
            : [],
    };
}

function normalizeLyricsVersion(version: LyricsVersion | undefined, versionIndex: number): LyricsVersion {
    const createdAt =
        typeof version?.createdAt === "number" ? version.createdAt : Date.now() + versionIndex;
    return {
        id: version?.id || `lyrics-version-${versionIndex + 1}`,
        createdAt,
        updatedAt: typeof version?.updatedAt === "number" ? version.updatedAt : createdAt,
        textDirection:
            version?.textDirection === "ltr" || version?.textDirection === "rtl"
                ? version.textDirection
                : "auto",
        document: {
            lines: Array.isArray(version?.document?.lines)
                ? version!.document.lines.map((line, lineIndex) => normalizeLyricsLine(line, lineIndex))
                : [],
        },
    };
}

function isNormalizedProjectLyrics(lyrics: ProjectLyrics) {
    return lyrics.versions.every((version) =>
        typeof version?.id === "string" &&
        typeof version?.createdAt === "number" &&
        typeof version?.updatedAt === "number" &&
        Array.isArray(version?.document?.lines) &&
        version.document.lines.every((line) =>
            typeof line?.id === "string" &&
            typeof line?.text === "string" &&
            Array.isArray(line?.chords) &&
            line.chords.every((chord) =>
                typeof chord?.id === "string" &&
                typeof chord?.chord === "string" &&
                typeof chord?.at === "number"
            )
        )
    );
}

function normalizeChordPalette(palette: SongChordPaletteItem[] | undefined): SongChordPaletteItem[] | undefined {
    if (!Array.isArray(palette)) return undefined;
    const cleaned = palette.filter(
        (item): item is SongChordPaletteItem =>
            !!item && typeof item.id === "string" && typeof item.displayText === "string" && item.displayText.length > 0
    );
    return cleaned.length > 0 ? cleaned : undefined;
}

function normalizeProjectLyrics(lyrics?: ProjectLyrics): ProjectLyrics {
    if (!lyrics || !Array.isArray(lyrics.versions)) {
        return createEmptyProjectLyrics();
    }

    if (isNormalizedProjectLyrics(lyrics)) {
        return lyrics;
    }

    return {
        versions: lyrics.versions.map((version, index) => normalizeLyricsVersion(version, index)),
    };
}

function normalizeOptionalTimestamp(value: unknown) {
    return Number.isFinite(value) ? Number(value) : undefined;
}

function normalizeWaveformPeaks(value: unknown) {
    if (!Array.isArray(value)) {
        return undefined;
    }
    const peaks = value
        .map((entry) => Number(entry))
        .filter((entry) => Number.isFinite(entry));
    return peaks.length > 0 ? peaks : undefined;
}

function normalizeRecordingGrid(grid: RecordingGrid | undefined | null): RecordingGrid | undefined {
    if (!grid || typeof grid !== "object") {
        return undefined;
    }
    if (!Number.isFinite(grid.bpm) || !isMetronomeMeterId(grid.meterId)) {
        return undefined;
    }

    // Invariant: bpm/meterId always mirror the map's first segment, so readers built
    // before tempo maps stay correct. A valid map is the richer record — it wins.
    const tempoMap = sanitizeTempoMap(grid.tempoMap);
    const firstSegment = tempoMap?.segments[0];
    const meterId = firstSegment ? firstSegment.meterId : grid.meterId;
    // The grouping must fit the meter it rides on; a mismatched one is dropped, never
    // guessed (readers fall back to the meter's default feel).
    const grouping = isValidGrouping(meterId, grid.grouping) ? [...grid.grouping!] : undefined;
    const accentPattern = isValidAccentPattern(meterId, grid.accentPattern) ? [...grid.accentPattern!] : undefined;

    return {
        bpm: firstSegment ? firstSegment.bpm : clampMetronomeBpm(grid.bpm),
        meterId,
        ...(tempoMap ? { tempoMap } : {}),
        ...(grouping ? { grouping } : {}),
        ...(accentPattern ? { accentPattern } : {}),
        countInBars: Number.isFinite(grid.countInBars) ? Math.max(0, Math.round(grid.countInBars)) : 0,
        clickThroughTake: Boolean(grid.clickThroughTake),
        firstDownbeatMs:
            typeof grid.firstDownbeatMs === "number" && Number.isFinite(grid.firstDownbeatMs)
                ? Math.max(0, grid.firstDownbeatMs)
                : null,
        gridValidToMs:
            typeof grid.gridValidToMs === "number" && Number.isFinite(grid.gridValidToMs)
                ? Math.max(0, Math.round(grid.gridValidToMs))
                : undefined,
        source: grid.source === "detected" || grid.source === "manual" ? grid.source : "metronome",
    };
}

function normalizeClipOverdubStem(stem: ClipOverdubStem | undefined, index: number): ClipOverdubStem | null {
    if (!stem) {
        return null;
    }

    const tonePreset = sanitizeTonePreset(stem.tonePreset);
    const audioUri = typeof stem.audioUri === "string" && stem.audioUri.length > 0 ? stem.audioUri : undefined;

    return {
        ...stem,
        id: typeof stem.id === "string" && stem.id.length > 0 ? stem.id : `stem-${Date.now()}-${index + 1}`,
        title:
            typeof stem.title === "string" && stem.title.trim().length > 0
                ? stem.title.trim()
                : `Layer ${index + 1}`,
        audioUri,
        gainDb: Number.isFinite(stem.gainDb) ? Number(stem.gainDb) : 0,
        offsetMs: Number.isFinite(stem.offsetMs) ? Number(stem.offsetMs) : 0,
        tonePreset,
        isMuted: Boolean(stem.isMuted),
        durationMs: normalizeOptionalTimestamp(stem.durationMs),
        waveformPeaks: normalizeWaveformPeaks(stem.waveformPeaks),
        recordingGrid: normalizeRecordingGrid(stem.recordingGrid),
        createdAt: typeof stem.createdAt === "number" ? stem.createdAt : Date.now() + index,
    };
}

function cleanupClipOverdubState(overdub?: ClipOverdubState | null): ClipOverdubState | undefined {
    if (!overdub) {
        return undefined;
    }

    const root = normalizeClipOverdubRootSettings(overdub.root);
    const stems = Array.isArray(overdub.stems)
        ? overdub.stems
              .map((stem, index) => normalizeClipOverdubStem(stem, index))
              .filter((stem): stem is ClipOverdubStem => !!stem)
        : [];
    const renderedMixUri =
        typeof overdub.renderedMixUri === "string" && overdub.renderedMixUri.length > 0
            ? overdub.renderedMixUri
            : undefined;
    const renderedMixDurationMs = normalizeOptionalTimestamp(overdub.renderedMixDurationMs);
    const renderedMixWaveformPeaks = normalizeWaveformPeaks(overdub.renderedMixWaveformPeaks);
    const lastRenderedAt = normalizeOptionalTimestamp(overdub.lastRenderedAt);

    // Nothing to keep: no layers, no mix, and the root at neutral. The root's level
    // and tone are the take's own sound (Sound room, 2026-10-14) and stand without
    // layers; dropping them here was why a tuned plain take snapped back at once.
    const rootIsNeutral = root.gainDb === 0 && isTonePresetNeutral(root.tonePreset);
    if (
        !stems.length &&
        !renderedMixUri &&
        !renderedMixDurationMs &&
        !renderedMixWaveformPeaks &&
        !lastRenderedAt &&
        rootIsNeutral
    ) {
        return undefined;
    }

    return {
        root,
        stems,
        renderedMixUri,
        renderedMixDurationMs,
        renderedMixWaveformPeaks,
        lastRenderedAt,
    };
}

function mergeClipOverdubState(
    clip: ClipVersion,
    updates: Partial<ClipOverdubState> & { stems?: ClipOverdubStem[]; root?: ClipOverdubRootSettings }
): ClipOverdubState | undefined {
    const current = clip.overdub ?? { stems: [] };
    return cleanupClipOverdubState({
        ...current,
        ...updates,
        root: updates.root ?? current.root,
        stems: updates.stems ?? current.stems,
    });
}

const CLIP_SECTION_KINDS = new Set<ClipSectionKind>([
    "intro", "verse", "prechorus", "chorus", "bridge", "solo", "outro", "custom",
]);

function isNonEmptyString(value: unknown): value is string {
    return typeof value === "string" && value.length > 0;
}

function finiteNumber(value: unknown): number | undefined {
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/**
 * Structural guards for the per-clip creative fields. These arrive from OUTSIDE the app
 * too — a received `.songnook` archive is authored by someone else's device — and used to
 * be spread into the store untouched. Each guard keeps well-formed entries, drops the rest,
 * and returns `undefined` for an empty or absent list so the field stays absent.
 *   Sections: a legacy section may lack `endMs` (backfilled by the player's normalizeSections),
 *   so only `id`/`startMs` are required; an unknown kind becomes "custom".
 */
function normalizeClipSections(value: unknown): ClipSection[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const sections = value.flatMap((section): ClipSection[] => {
        if (!section || typeof section !== "object") return [];
        const candidate = section as Partial<ClipSection>;
        const startMs = finiteNumber(candidate.startMs);
        if (!isNonEmptyString(candidate.id) || startMs === undefined) return [];
        const endMs = finiteNumber(candidate.endMs);
        const kind = CLIP_SECTION_KINDS.has(candidate.kind as ClipSectionKind)
            ? (candidate.kind as ClipSectionKind)
            : "custom";
        return [{
            ...candidate,
            id: candidate.id,
            startMs: Math.max(0, startMs),
            // Preserve "absent" for legacy sections so the player can backfill it.
            endMs: endMs === undefined ? (candidate.endMs as number) : Math.max(0, endMs),
            label: typeof candidate.label === "string" ? candidate.label : "",
            kind,
            ...(typeof candidate.color === "string" ? { color: candidate.color } : { color: undefined }),
        }];
    });
    return sections.length > 0 ? sections : undefined;
}

function normalizePracticeMarkers(value: unknown): PracticeMarker[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const markers = value.flatMap((marker): PracticeMarker[] => {
        if (!marker || typeof marker !== "object") return [];
        const candidate = marker as Partial<PracticeMarker>;
        const atMs = finiteNumber(candidate.atMs);
        if (!isNonEmptyString(candidate.id) || atMs === undefined) return [];
        return [{
            id: candidate.id,
            label: typeof candidate.label === "string" ? candidate.label : "",
            atMs: Math.max(0, atMs),
            ...(typeof candidate.note === "string" ? { note: candidate.note } : null),
        }];
    });
    return markers.length > 0 ? markers : undefined;
}

function normalizeEditRegions(value: unknown): EditRegion[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const regions = value.flatMap((region): EditRegion[] => {
        if (!region || typeof region !== "object") return [];
        const candidate = region as Partial<EditRegion>;
        const startMs = finiteNumber(candidate.startMs);
        const endMs = finiteNumber(candidate.endMs);
        if (!isNonEmptyString(candidate.id) || startMs === undefined || endMs === undefined) return [];
        if (candidate.type !== "keep" && candidate.type !== "remove") return [];
        return [{ id: candidate.id, startMs: Math.max(0, startMs), endMs: Math.max(0, endMs), type: candidate.type }];
    });
    return regions.length > 0 ? regions : undefined;
}

function normalizeClipAnalysis(value: unknown): ClipAnalysis | undefined {
    if (!value || typeof value !== "object") return undefined;
    const candidate = value as Partial<ClipAnalysis>;
    const schemaVersion = finiteNumber(candidate.schemaVersion);
    const analyzedAt = finiteNumber(candidate.analyzedAt);
    if (schemaVersion === undefined || analyzedAt === undefined) return undefined;
    const bpm = finiteNumber(candidate.bpm);
    return {
        ...candidate,
        schemaVersion,
        analyzedAt,
        key: typeof candidate.key === "string" ? candidate.key : null,
        mode: candidate.mode === "major" || candidate.mode === "minor" ? candidate.mode : null,
        keyConfidence: finiteNumber(candidate.keyConfidence) ?? 0,
        bpm: bpm === undefined ? null : bpm,
        bpmSteadiness: finiteNumber(candidate.bpmSteadiness) ?? 0,
        bpmConfidence: finiteNumber(candidate.bpmConfidence),
        bpmAlternative: finiteNumber(candidate.bpmAlternative) ?? (candidate.bpmAlternative === null ? null : undefined),
        confirmed: typeof candidate.confirmed === "boolean" ? candidate.confirmed : undefined,
    };
}

function normalizeClipTags(value: unknown): string[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const tags = Array.from(new Set(value.filter(isNonEmptyString)));
    return tags.length > 0 ? tags : undefined;
}

function normalizeClip(clip: ClipVersion): ClipVersion {
    return {
        ...clip,
        importedAt: normalizeOptionalTimestamp(clip.importedAt),
        sourceCreatedAt: normalizeOptionalTimestamp(clip.sourceCreatedAt),
        isBookmarked: Boolean(clip.isBookmarked),
        recordingGrid: normalizeRecordingGrid(clip.recordingGrid),
        sections: normalizeClipSections(clip.sections),
        practiceMarkers: normalizePracticeMarkers(clip.practiceMarkers),
        editRegions: normalizeEditRegions(clip.editRegions),
        analysis: normalizeClipAnalysis(clip.analysis),
        tags: normalizeClipTags(clip.tags),
        lyricsVersionId: isNonEmptyString(clip.lyricsVersionId) ? clip.lyricsVersionId : undefined,
        overdub: cleanupClipOverdubState(clip.overdub),
        keptPractice: normalizeKeptPractice(clip.keptPractice),
        unheard: clip.unheard === true ? true : undefined,
        place: normalizeRecordedPlace(clip.place),
    };
}

function normalizeClipGroups(groups?: ClipGroup[]): ClipGroup[] {
    if (!Array.isArray(groups)) return [];
    const seenIds = new Set<string>();
    return groups
        .filter((group): group is ClipGroup => {
            if (!group || typeof group !== "object") return false;
            if (typeof group.id !== "string" || group.id.trim().length === 0) return false;
            if (seenIds.has(group.id)) return false;
            seenIds.add(group.id);
            return true;
        })
        .map((group, index) => {
            const nowFallback = Date.now() + index;
            const createdAt = Number.isFinite(group.createdAt) ? group.createdAt : nowFallback;
            const updatedAt = Number.isFinite(group.updatedAt) ? group.updatedAt : createdAt;
            return {
                id: group.id,
                name: typeof group.name === "string" && group.name.trim().length > 0
                    ? group.name.trim()
                    : "Group",
                collapsed: Boolean(group.collapsed),
                createdAt,
                updatedAt,
            };
        });
}

function normalizeClipGroupAssignments(
    assignments: Record<string, string> | undefined,
    clips: ClipVersion[],
    groups: ClipGroup[]
): Record<string, string> | undefined {
    if (!assignments || typeof assignments !== "object") return undefined;
    const groupIds = new Set(groups.map((group) => group.id));
    if (groupIds.size === 0) return undefined;
    const rootIds = new Set(buildClipGraph(clips).roots.map((clip) => clip.id));
    const nextAssignments: Record<string, string> = {};

    Object.entries(assignments).forEach(([rootClipId, groupId]) => {
        if (!rootIds.has(rootClipId)) return;
        if (!groupIds.has(groupId)) return;
        nextAssignments[rootClipId] = groupId;
    });

    return Object.keys(nextAssignments).length > 0 ? nextAssignments : undefined;
}

function isRealDate(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function textOr(value: unknown, fallback: string): string {
    if (typeof value === "string") return value;
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    return fallback;
}

/**
 * The fields every screen reads without a guard: a title and notes that are text,
 * a creation date that is a date, a list of takes. Stored data that broke these
 * (an older import, a hand-edited backup) threw in render on every launch, or put
 * an idea on every Activity day and in 1970 (audit 2026-11-02: 09 H1, 07 M2). A
 * missing date takes the idea's other dates, else its import date, else now.
 * Returns the same object when nothing needed healing.
 */
export function healIdeaBasics(idea: SongIdea, now = Date.now()): SongIdea {
    const rawClips: unknown[] = Array.isArray(idea.clips) ? idea.clips : [];
    const clipDates = rawClips
        .map((clip) => (clip as ClipVersion | null)?.createdAt)
        .filter(isRealDate);
    const createdAt = isRealDate(idea.createdAt)
        ? idea.createdAt
        : clipDates.length > 0
            ? Math.min(...clipDates)
            : isRealDate(idea.importedAt)
                ? idea.importedAt
                : isRealDate(idea.lastActivityAt)
                    ? idea.lastActivityAt
                    : now;
    let clipsChanged = rawClips !== idea.clips;
    const clips = rawClips
        .filter((clip): clip is ClipVersion => !!clip && typeof clip === "object")
        .map((clip) => {
            // A take with no id can't be opened or deleted; it gets one rather than vanish.
            if (typeof clip.id !== "string" || clip.id.length === 0) {
                clip = { ...clip, id: genId("clip") };
                clipsChanged = true;
            }
            const title = textOr(clip.title, "");
            const notes = clip.notes == null ? clip.notes : textOr(clip.notes, "");
            const clipCreatedAt = isRealDate(clip.createdAt) ? clip.createdAt : createdAt;
            if (title === clip.title && notes === clip.notes && clipCreatedAt === clip.createdAt) return clip;
            clipsChanged = true;
            return { ...clip, title, notes, createdAt: clipCreatedAt };
        });
    if (clips.length !== rawClips.length) clipsChanged = true;
    const title = textOr(idea.title, i18n.t("common.untitled"));
    const notes = idea.notes == null ? idea.notes : textOr(idea.notes, "");
    if (!clipsChanged && title === idea.title && notes === idea.notes && createdAt === idea.createdAt) return idea;
    return { ...idea, title, notes, createdAt, clips };
}

function normalizeIdea(rawIdea: SongIdea): SongIdea {
    const idea = healIdeaBasics(rawIdea);
    const legacyFavorite = (idea as SongIdea & { isFavorite?: boolean }).isFavorite;
    if (idea.kind !== "project") {
        const normalizedClips = idea.clips.map(normalizeClip);
        const derivedLastActivityAt = deriveIdeaLastActivityTimestamp(idea);
        const normalizedIdea: SongIdea = {
            ...idea,
            clips: normalizedClips,
            importedAt: normalizeOptionalTimestamp(idea.importedAt),
            sourceCreatedAt: normalizeOptionalTimestamp(idea.sourceCreatedAt),
            isBookmarked: Boolean(idea.isBookmarked ?? legacyFavorite),
            placedAt: normalizeOptionalTimestamp(idea.placedAt),
            photo: sanitizeIdeaPhoto(idea.photo),
        };
        return normalizedIdea.lastActivityAt === derivedLastActivityAt
            ? normalizedIdea
            : { ...normalizedIdea, lastActivityAt: derivedLastActivityAt };
    }

    const normalizedLyrics = normalizeProjectLyrics(idea.lyrics);
    const normalizedChordPalette = normalizeChordPalette(idea.chordPalette);
    let normalizedIdea: SongIdea = {
        ...idea,
        // Migration: the third stage was renamed "semi" → "stem".
        status: ((idea.status as string) === "semi" ? "stem" : idea.status) as SongIdea["status"],
        clips: idea.clips.map(normalizeClip),
        chordPalette: normalizedChordPalette,
        chordSheet: sanitizeChordSheet(idea.chordSheet),
        songGrid: idea.songGrid ? sanitizeTempoMap(idea.songGrid) : undefined,
        importedAt: normalizeOptionalTimestamp(idea.importedAt),
        sourceCreatedAt: normalizeOptionalTimestamp(idea.sourceCreatedAt),
        isBookmarked: Boolean(idea.isBookmarked ?? legacyFavorite),
        placedAt: normalizeOptionalTimestamp(idea.placedAt),
        finishedAt: normalizeOptionalTimestamp(idea.finishedAt),
        photo: sanitizeIdeaPhoto(idea.photo),
    };
    const normalizedGroups = normalizeClipGroups(idea.clipGroups);
    const normalizedAssignments = normalizeClipGroupAssignments(
        idea.clipGroupAssignments,
        normalizedIdea.clips,
        normalizedGroups
    );
    normalizedIdea = {
        ...normalizedIdea,
        clipGroups: normalizedGroups.length > 0 ? normalizedGroups : undefined,
        clipGroupAssignments: normalizedAssignments,
    };

    if (idea.lyrics !== normalizedLyrics) {
        normalizedIdea = { ...normalizedIdea, lyrics: normalizedLyrics };
    }

    if (normalizedIdea.clips.length === 1) {
        const onlyClip = normalizedIdea.clips[0];
        if (onlyClip && !onlyClip.isPrimary) {
            normalizedIdea = {
                ...normalizedIdea,
                clips: [{ ...onlyClip, isPrimary: true }],
            };
        }
    }

    const derivedLastActivityAt = deriveIdeaLastActivityTimestamp(normalizedIdea);
    if (normalizedIdea.lastActivityAt !== derivedLastActivityAt) {
        normalizedIdea = { ...normalizedIdea, lastActivityAt: derivedLastActivityAt };
    }

    return normalizedIdea;
}

/**
 * Rewrite ONE idea in place. The containing workspace and the idea get new identity;
 * every other workspace, idea and clip keeps its own. The sixteen small edit actions
 * (bookmark, tags, groups, markers, sections, analysis, song grid) used to rebuild
 * every workspace and every ideas array on each call — which marked every shard dirty
 * (the whole library re-serialized 0.8 s after a bookmark tap) and re-rendered every
 * library subscriber (2026-09-24). An updater that returns the same idea is a no-op:
 * the state object itself is returned, so nobody is notified and nothing persists.
 */
/** The workspace that holds an idea, or null. Edits keyed by idea id pass it to
 *  updateIdeas so they land wherever the idea lives, not just in the active workspace. */
export function ideaWorkspaceId(workspaces: Workspace[], ideaId: string | null | undefined): string | null {
    return ideaOwnerWorkspaceId(workspaces, ideaId);
}

/** A refused write is a bug in the caller (the screen should not have offered it),
 *  so it is loud in development and quiet in production. */
function warnReadOnlyWrite(what: string, workspaceId: string) {
    console.warn(`[DataSafety] Refused ${what} in read-only workspace ${workspaceId}.`);
}

/** The id of the workspace that owns the collection, when it may be written; null
 *  (and a warning when it is read-only) otherwise. */
function writableCollectionOwner(workspaces: Workspace[], collectionId: string, what: string): string | null {
    const ownerId = collectionOwnerWorkspaceId(workspaces, collectionId);
    if (!ownerId) return null;
    if (!isWritableWorkspaceId(workspaces, ownerId)) {
        warnReadOnlyWrite(what, ownerId);
        return null;
    }
    return ownerId;
}

function updateIdeaInState<S extends { workspaces: Workspace[] }>(
    state: S,
    ideaId: string,
    update: (idea: SongIdea) => SongIdea,
    /** true: any read-only workspace (view state, derived caches). "received": a
     *  received parcel only — practice marks and sections, which the Pro split lets a
     *  parcel use (pending founder confirmation, data-safety track 2026-11-02). */
    options?: { allowReadOnly?: boolean | "received" }
): S | { workspaces: Workspace[] } {
    let changed = false;
    const workspaces = state.workspaces.map((workspace) => {
        const index = workspace.ideas.findIndex((idea) => idea.id === ideaId);
        if (index === -1) return workspace;
        // Read-only (a received parcel before Keep, an archive): content never
        // changes there. View state and derived caches opt in.
        const allowed =
            options?.allowReadOnly === true ||
            (options?.allowReadOnly === "received" && workspace.origin === "received" && !workspace.isArchived);
        if (!allowed && isReadOnlyWorkspace(workspace)) {
            warnReadOnlyWrite("idea edit", workspace.id);
            return workspace;
        }
        const idea = workspace.ideas[index]!;
        const next = update(idea);
        if (next === idea) return workspace;
        changed = true;
        const ideas = workspace.ideas.slice();
        ideas[index] = next;
        return { ...workspace, ideas };
    });
    return changed ? { workspaces } : state;
}

function normalizeWorkspaceIdeasListState(
    ideasListState: IdeasListState | undefined,
    ideas: SongIdea[]
): IdeasListState {
    const ideaIdSet = new Set(ideas.map((idea) => idea.id));
    const hiddenIdeaIds = Array.isArray(ideasListState?.hiddenIdeaIds)
        ? Array.from(new Set(ideasListState.hiddenIdeaIds.filter((id) => ideaIdSet.has(id))))
        : [];

    return {
        hiddenIdeaIds,
        // Calendar-day folds; the old moving-start shape migrates here (07-H1).
        hiddenDays: normalizeHiddenDays(ideasListState?.hiddenDays),
    };
}

function normalizeWorkspaceCollectionVisibility<T extends Workspace>(workspace: T): T {
    return {
        ...workspace,
        collections: workspace.collections.map((collection) => {
            const collectionIdeas = workspace.ideas.filter(
                (idea) => idea.collectionId === collection.id
            );
            return {
                ...collection,
                ideasListState: normalizeWorkspaceIdeasListState(
                    collection.ideasListState,
                    collectionIdeas
                ),
            };
        }),
    };
}

function normalizeIdeas(ideas: SongIdea[]) {
    return ideas.map(normalizeIdea);
}

function normalizeWorkspaceArchiveState(archiveState: WorkspaceArchiveState | undefined): WorkspaceArchiveState | undefined {
    if (!archiveState || typeof archiveState !== "object") {
        return undefined;
    }

    if (
        !Number.isFinite(archiveState.schemaVersion) ||
        !Number.isFinite(archiveState.archivedAt) ||
        typeof archiveState.archiveUri !== "string" ||
        !Number.isFinite(archiveState.packageSizeBytes) ||
        !Number.isFinite(archiveState.originalAudioBytes) ||
        !Number.isFinite(archiveState.originalMetadataBytes) ||
        !Number.isFinite(archiveState.archivedMetadataBytes) ||
        !Number.isFinite(archiveState.savingsBytes) ||
        !Number.isFinite(archiveState.audioFileCount) ||
        !Number.isFinite(archiveState.missingFileCount)
    ) {
        return undefined;
    }

    return {
        schemaVersion: archiveState.schemaVersion,
        archivedAt: archiveState.archivedAt,
        archiveUri: archiveState.archiveUri,
        packageSizeBytes: archiveState.packageSizeBytes,
        originalAudioBytes: archiveState.originalAudioBytes,
        originalMetadataBytes: archiveState.originalMetadataBytes,
        archivedMetadataBytes: archiveState.archivedMetadataBytes,
        savingsBytes: archiveState.savingsBytes,
        audioFileCount: archiveState.audioFileCount,
        missingFileCount: archiveState.missingFileCount,
        ...(Number.isFinite(archiveState.offloadedAt)
            ? { offloadedAt: archiveState.offloadedAt }
            : null),
        ...(typeof archiveState.offloadedFileName === "string" && archiveState.offloadedFileName
            ? { offloadedFileName: archiveState.offloadedFileName }
            : null),
    };
}

function findWorkspaceWithCollection(workspaces: Workspace[], collectionId: string) {
    return workspaces.find((workspace) =>
        workspace.collections.some((collection) => collection.id === collectionId)
    ) ?? null;
}

function getCollectionChildren(collections: Collection[], collectionId: string) {
    return collections.filter((collection) => collection.parentCollectionId === collectionId);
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

function normalizeActivityEvents(events: ActivityEvent[] | undefined) {
    if (!Array.isArray(events)) return [];

    return events
        .filter((event): event is ActivityEvent => {
            if (!event || typeof event !== "object") return false;
            return (
                typeof event.id === "string" &&
                Number.isFinite(event.at) &&
                typeof event.workspaceId === "string" &&
                typeof event.collectionId === "string" &&
                typeof event.ideaId === "string" &&
                (event.ideaKind === "song" || event.ideaKind === "clip") &&
                typeof event.ideaTitle === "string" &&
                (event.metric === "created" || event.metric === "updated") &&
                [
                    "recording",
                    "import",
                    "song-save",
                    "lyrics-save",
                    "audio-edit",
                    "history-seed",
                ].includes(event.source)
            );
        })
        .sort((a, b) => b.at - a.at);
}

function normalizePlaylistItems(items: PlaylistItem[] | undefined) {
    if (!Array.isArray(items)) return [];

    return items.filter((item): item is PlaylistItem => {
        if (!item || typeof item !== "object") return false;
        return (
            typeof item.id === "string" &&
            (item.kind === "song" || item.kind === "clip") &&
            typeof item.workspaceId === "string" &&
            typeof item.collectionId === "string" &&
            typeof item.ideaId === "string" &&
            (item.clipId == null || typeof item.clipId === "string") &&
            Number.isFinite(item.addedAt)
        );
    });
}

export function normalizePlaylists(playlists: Playlist[] | undefined) {
    if (!Array.isArray(playlists)) return [];

    return playlists
        .filter((playlist): playlist is Playlist => {
            if (!playlist || typeof playlist !== "object") return false;
            return (
                typeof playlist.id === "string" &&
                typeof playlist.title === "string" &&
                Number.isFinite(playlist.createdAt) &&
                Number.isFinite(playlist.updatedAt)
            );
        })
        .map((playlist) => ({
            ...playlist,
            title: playlist.title.trim() || i18n.t("defaults.untitledPlaylist"),
            items: normalizePlaylistItems(playlist.items),
        }));
}

function normalizeSongbookItems(items: SongbookItem[] | undefined) {
    if (!Array.isArray(items)) return [];
    return items.filter((item): item is SongbookItem => {
        if (!item || typeof item !== "object") return false;
        return (
            typeof item.id === "string" &&
            (item.kind === "lyricChart" || item.kind === "chordChart") &&
            typeof item.workspaceId === "string" &&
            typeof item.ideaId === "string" &&
            (item.versionId == null || typeof item.versionId === "string") &&
            Number.isFinite(item.addedAt)
        );
    });
}

export function normalizeSongbooks(songbooks: Songbook[] | undefined) {
    if (!Array.isArray(songbooks)) return [];
    return songbooks
        .filter((songbook): songbook is Songbook => {
            if (!songbook || typeof songbook !== "object") return false;
            return (
                typeof songbook.id === "string" &&
                typeof songbook.title === "string" &&
                Number.isFinite(songbook.createdAt) &&
                Number.isFinite(songbook.updatedAt)
            );
        })
        .map((songbook) => ({
            ...songbook,
            title: songbook.title.trim() || i18n.t("defaults.untitledChartBook"),
            items: normalizeSongbookItems(songbook.items),
            received: normalizeCompilationProvenance(songbook.received),
        }));
}

/** Provenance survives only as a well-formed object; anything else means "mine". */
function normalizeCompilationProvenance(received: ReceivedMeta | undefined): ReceivedMeta | undefined {
    if (!received || typeof received !== "object" || !Number.isFinite(received.receivedAt)) return undefined;
    return received;
}

function normalizeSetlistEntries(entries: SetlistEntry[] | undefined) {
    if (!Array.isArray(entries)) return [];
    return entries
        .filter((entry): entry is SetlistEntry => {
            if (!entry || typeof entry !== "object") return false;
            return (
                typeof entry.id === "string" &&
                typeof entry.workspaceId === "string" &&
                typeof entry.ideaId === "string" &&
                Number.isFinite(entry.addedAt)
            );
        })
        .map((entry) => ({
            id: entry.id,
            workspaceId: entry.workspaceId,
            ideaId: entry.ideaId,
            clipIds: Array.isArray(entry.clipIds) ? entry.clipIds.filter((c) => typeof c === "string") : [],
            lyricVersionIds: Array.isArray(entry.lyricVersionIds)
                ? entry.lyricVersionIds.filter((v) => typeof v === "string")
                : [],
            includeChordSheet: entry.includeChordSheet === true,
            includeSongNotes: entry.includeSongNotes === true,
            addedAt: entry.addedAt,
        }));
}

export function normalizeSetlists(setlists: Setlist[] | undefined) {
    if (!Array.isArray(setlists)) return [];
    return setlists
        .filter((setlist): setlist is Setlist => {
            if (!setlist || typeof setlist !== "object") return false;
            return (
                typeof setlist.id === "string" &&
                typeof setlist.title === "string" &&
                Number.isFinite(setlist.createdAt) &&
                Number.isFinite(setlist.updatedAt)
            );
        })
        .map((setlist) => ({
            ...setlist,
            title: setlist.title.trim() || i18n.t("defaults.untitledSetlist"),
            entries: normalizeSetlistEntries(setlist.entries),
            received: normalizeCompilationProvenance(setlist.received),
        }));
}

export function normalizeWorkspaces(workspaces: Workspace[]) {
    // An idea id is one idea, library-wide: deleting one must never delete another
    // that shares its id (audit 2026-11-02, 08 R2). A later duplicate gets a new id.
    const seenIdeaIds = new Set<string>();
    return workspaces.map((rawWorkspace, index) => {
        const workspace = { ...rawWorkspace, ideas: Array.isArray(rawWorkspace.ideas) ? rawWorkspace.ideas : [] };
        const normalizedArchiveState = normalizeWorkspaceArchiveState(workspace.archiveState);
        const existingCollections = Array.isArray(workspace.collections) ? workspace.collections : [];
        const migratedDefaultCollection =
            existingCollections.length === 0 && workspace.ideas.length > 0
                ? createCollection(workspace.id, DEFAULT_COLLECTION_TITLE, null)
                : null;
        const sourceCollections = migratedDefaultCollection ? [migratedDefaultCollection] : existingCollections;
        // A parent this workspace doesn't hold, or a loop, makes the collection top
        // level: nothing in it is lost, and every walk over parents ends (08 R3).
        const parentOf = new Map<string, string | null | undefined>(
            sourceCollections.map((collection) => [
                collection.id,
                typeof collection.parentCollectionId === "string" ? collection.parentCollectionId : null,
            ])
        );
        breakParentCycles(parentOf);
        const collections = sourceCollections.map(
            (collection) => ({
                ...collection,
                title: textOr(collection.title, i18n.t("common.untitled")),
                workspaceId: workspace.id,
                parentCollectionId: parentOf.get(collection.id) ?? null,
                ideasListState: collection.ideasListState,
            })
        );
        const fallbackCollectionId = collections[0]?.id ?? "";
        const normalizedIdeas = normalizeIdeas(
            workspace.ideas.map((idea) => {
                const duplicate = typeof idea.id !== "string" || seenIdeaIds.has(idea.id);
                const id = duplicate ? genId("idea") : idea.id;
                seenIdeaIds.add(id);
                return duplicate ? { ...idea, id } : idea;
            }).map((idea) => ({
                ...idea,
                collectionId:
                    typeof idea.collectionId === "string" && idea.collectionId.length > 0
                        ? idea.collectionId
                        : fallbackCollectionId,
            }))
        );
        const archivedIdeas =
            normalizedArchiveState
                ? normalizedIdeas.map((idea) => ({
                    ...idea,
                    photo: undefined,
                    clips: idea.clips.map((clip) => ({
                        ...clip,
                        audioUri: undefined,
                        sourceAudioUri: undefined,
                        waveformPeaks: undefined,
                        overdub: clip.overdub
                            ? cleanupClipOverdubState({
                                  ...clip.overdub,
                                  renderedMixUri: undefined,
                                  stems: clip.overdub.stems.map((stem) => ({
                                      ...stem,
                                      audioUri: undefined,
                                      waveformPeaks: undefined,
                                  })),
                              })
                            : undefined,
                    })),
                }))
                : normalizedIdeas;
        const ideaIdsByCollection = new Map<string, SongIdea[]>();
        for (const idea of archivedIdeas) {
            const bucket = ideaIdsByCollection.get(idea.collectionId) ?? [];
            bucket.push(idea);
            ideaIdsByCollection.set(idea.collectionId, bucket);
        }
        const legacyWorkspaceListState = normalizeWorkspaceIdeasListState(workspace.ideasListState, archivedIdeas);
        const normalizedCollections = collections.map((collection, index) => {
            const collectionIdeas = ideaIdsByCollection.get(collection.id) ?? [];
            const sourceListState =
                index === 0 && migratedDefaultCollection ? legacyWorkspaceListState : collection.ideasListState;
            // An archived workspace's covers live in its package, like its ideas' photos.
            return {
                ...collection,
                photo: normalizedArchiveState ? undefined : sanitizeIdeaPhoto(collection.photo),
                ideasListState: normalizeWorkspaceIdeasListState(sourceListState, collectionIdeas),
            };
        });
        // Retroactively assign a color to workspaces created before this feature existed
        const color = typeof workspace.color === "string" && workspace.color.length > 0
            ? workspace.color
            : WORKSPACE_COLORS[index % WORKSPACE_COLORS.length];
        // Origin sanitation: unknown values fall back to personal (absent);
        // received metadata only survives alongside a received origin.
        const origin =
            workspace.origin === "received" || workspace.origin === "shared"
                ? workspace.origin
                : undefined;
        return {
            ...workspace,
            color,
            isArchived: Boolean(workspace.isArchived || normalizedArchiveState),
            archiveState: normalizedArchiveState,
            collections: withCovers(normalizedCollections, workspace.id),
            ideas: archivedIdeas,
            origin,
            received:
                origin === "received" && workspace.received && typeof workspace.received === "object"
                    ? workspace.received
                    : undefined,
        };
    });
}

export const createDataSlice: StateCreator<
    DataSlice & SelectionSlice & RecordingSlice & PlayerSlice,
    [],
    [],
    DataSlice
> = (set, get) => {
    const initialWorkspace = createInitialWorkspace();

    return {
    workspaces: [initialWorkspace],
    activityEvents: [],
    recentlyDeleted: [],
    activeWorkspaceId: null,
    primaryWorkspaceId: initialWorkspace.id,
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
    bluetoothMonitoringCalibrations: [],
    overdubPreviewRenderActiveByClipKey: {},
    metronomeBpm: DEFAULT_METRONOME_BPM,
    metronomeMeterId: DEFAULT_METRONOME_METER_ID,
    metronomeGroupingByMeterId: {},
    metronomeOutputs: DEFAULT_METRONOME_OUTPUTS,
    metronomeBeepLevel: DEFAULT_METRONOME_BEEP_LEVEL,
    playbackClickLevel: DEFAULT_METRONOME_BEEP_LEVEL,
    metronomeHapticLevel: DEFAULT_METRONOME_HAPTIC_LEVEL,
    metronomeCountInBars: DEFAULT_METRONOME_COUNT_IN_BARS,
    metronomeSubdivision: DEFAULT_METRONOME_SUBDIVISION,
    metronomeFeelByMeterId: {},
    metronomeCustomPatternByMeterId: {},
    metronomeClickVoice: DEFAULT_METRONOME_CLICK_VOICE,
    metronomePractice: null,
    metronomePracticeOn: false,
    metronomePracticeMode: "pattern",
    metronomeRandomSilence: "some",
    metronomeScreenFlash: false,
    metronomeVisualDots: true,
    playbackClickHaptic: false,
    globalCustomClipTags: [],
    notes: [],
    wordLadders: [],
    cutUpSparks: [],
    magpieSparks: [],
    backupReminderFrequency: "monthly",
    hapticsEnabled: true,
    classicReel: false,
    promptForClipName: true,
    recordInStereo: false,
    nameLanguage: "auto",
    wordLanguage: "auto",
    hasSeenWelcome: false,
    seenHints: [],
    firstLaunchAt: null,
    reviewPromptShownAt: null,
    lastSuccessfulBackupAt: null,
    backupReminderLastPromptedAt: null,
    lastSuccessfulBackupFileName: null,
    automaticBackup: DEFAULT_AUTOMATIC_BACKUP,

    setActiveWorkspaceId: (id) =>
        set((state) => {
            // Read-only workspaces are visited, never made active: everything that
            // writes "to the active workspace" would land in a parcel or an archive
            // stub (12c C-M2, 12e E-M3).
            if (!isWritableWorkspaceId(state.workspaces, id)) return state;
            const now = Date.now();
            return {
                activeWorkspaceId: id,
                lastUsedWorkspaceId: id,
                workspaceLastOpenedAt: {
                    ...state.workspaceLastOpenedAt,
                    [id]: now,
                },
            };
        }),
    setPrimaryWorkspaceId: (id) =>
        set((state) => {
            const nextPrimaryWorkspaceId = resolvePrimaryWorkspaceId(state.workspaces, id);
            if (nextPrimaryWorkspaceId === state.primaryWorkspaceId) return state;
            return { primaryWorkspaceId: nextPrimaryWorkspaceId };
        }),
    setPrimaryCollectionId: (workspaceId, collectionId) =>
        set((state) => {
            const workspace = state.workspaces.find(
                (item) => item.id === workspaceId && !item.isArchived
            );
            if (!workspace) return state;

            if (collectionId !== null) {
                const isValidCollection = workspace.collections.some(
                    (collection) => collection.id === collectionId && !collection.parentCollectionId
                );
                if (!isValidCollection) return state;
            }

            const nextPreferredMap = { ...state.primaryCollectionIdByWorkspace };
            if (collectionId === null) {
                delete nextPreferredMap[workspaceId];
            } else {
                nextPreferredMap[workspaceId] = collectionId;
            }

            const nextPrimaryCollectionIdByWorkspace = resolvePrimaryCollectionIdByWorkspace(
                state.workspaces,
                nextPreferredMap
            );

            return {
                primaryCollectionIdByWorkspace: nextPrimaryCollectionIdByWorkspace,
            };
        }),
    setWorkspaceStartupPreference: (value) => set({ workspaceStartupPreference: value }),
    setWorkspaceListOrder: (value) => set({ workspaceListOrder: value }),
    markCollectionOpened: (collectionId) =>
        set((state) => {
            const workspace = findWorkspaceWithCollection(state.workspaces, collectionId);
            if (!workspace) return state;
            const now = Date.now();
            return {
                lastUsedWorkspaceId: workspace.id,
                workspaceLastOpenedAt: {
                    ...state.workspaceLastOpenedAt,
                    [workspace.id]: now,
                },
                collectionLastOpenedAt: {
                    ...state.collectionLastOpenedAt,
                    [collectionId]: now,
                },
            };
        }),
    setPreferredRecordingInputId: (id) => set({ preferredRecordingInputId: id }),
    setBluetoothMonitoringCalibration: (routeKey, routeLabel, offsetMs, clickOffsetMs, osOutputAtCalibrationMs, mode = "fineTune") =>
        set((state) => {
            const previous = state.bluetoothMonitoringCalibrations.find(
                (calibration) => calibration.routeKey === routeKey
            );
            const nextCalibration = normalizeBluetoothMonitoringCalibration({
                routeKey,
                routeLabel,
                offsetMs,
                // A fine-tune keeps the companion numbers it didn't touch. A FRESH run
                // replaces them all: an old click number beside a new music number, or
                // an old connection's OS report, would silently mis-time every take
                // (audit 2026-10-18).
                clickOffsetMs: mode === "fresh" ? clickOffsetMs : clickOffsetMs ?? previous?.clickOffsetMs,
                osOutputAtCalibrationMs:
                    mode === "fresh"
                        ? osOutputAtCalibrationMs
                        : osOutputAtCalibrationMs ?? previous?.osOutputAtCalibrationMs,
                // A fresh run is timed at touch-down; a fine-tune keeps how its taps were timed.
                tapTiming: mode === "fresh" ? "touchDown" : previous?.tapTiming,
                updatedAt: Date.now(),
            });
            return {
                bluetoothMonitoringCalibrations: normalizeBluetoothMonitoringCalibrations([
                    ...state.bluetoothMonitoringCalibrations.filter(
                        (calibration) => calibration.routeKey !== routeKey
                    ),
                    nextCalibration,
                ]),
            };
        }),
    removeBluetoothMonitoringCalibration: (routeKey) =>
        set((state) => ({
            bluetoothMonitoringCalibrations: state.bluetoothMonitoringCalibrations.filter(
                (calibration) => calibration.routeKey !== routeKey
            ),
        })),
    setClipOverdubPreviewRenderActive: (ideaId, clipId, active) =>
        set((state) => {
            const queueKey = `${ideaId}:${clipId}`;
            if (active) {
                if (state.overdubPreviewRenderActiveByClipKey[queueKey]) {
                    return state;
                }
                return {
                    overdubPreviewRenderActiveByClipKey: {
                        ...state.overdubPreviewRenderActiveByClipKey,
                        [queueKey]: true,
                    },
                };
            }

            if (!state.overdubPreviewRenderActiveByClipKey[queueKey]) {
                return state;
            }

            const nextActiveByClipKey = { ...state.overdubPreviewRenderActiveByClipKey };
            delete nextActiveByClipKey[queueKey];
            return {
                overdubPreviewRenderActiveByClipKey: nextActiveByClipKey,
            };
        }),
    setMetronomeBpm: (value) => set({ metronomeBpm: clampMetronomeBpm(value) }),
    setMetronomeMeterId: (value) =>
        set((state) => (state.metronomeMeterId === value ? state : { metronomeMeterId: value })),
    setMetronomeGrouping: (meterId, grouping) =>
        set((state) => {
            const next = { ...state.metronomeGroupingByMeterId };
            // Storing the default would freeze the preset's hand-tuned click
            // weights in place; dropping the key keeps them.
            if (grouping == null || !isValidGrouping(meterId, grouping)) delete next[meterId];
            else next[meterId] = [...grouping];
            return { metronomeGroupingByMeterId: next };
        }),
    setMetronomeOutputEnabled: (key, enabled) =>
        set((state) => {
            if (state.metronomeOutputs[key] === enabled) {
                return state;
            }
            return {
                metronomeOutputs: {
                    ...state.metronomeOutputs,
                    [key]: enabled,
                },
            };
        }),
    setMetronomeBeepLevel: (value) => set({ metronomeBeepLevel: clampMetronomeLevel(value) }),
    setPlaybackClickLevel: (value) => set({ playbackClickLevel: clampMetronomeLevel(value) }),
    setMetronomeHapticLevel: (value) => set({ metronomeHapticLevel: clampMetronomeLevel(value) }),
    setMetronomeCountInBars: (value) => set({ metronomeCountInBars: clampMetronomeCountInBars(value) }),
    setMetronomeSubdivision: (value) => set({ metronomeSubdivision: clampMetronomeSubdivision(value) }),
    setMetronomeFeel: (meterId, feelId) =>
        set((state) => {
            if (!getMetronomeFeel(meterId, feelId)) return state;
            const params = getMetronomeFeelParams(meterId, feelId, {
                customPattern: state.metronomeCustomPatternByMeterId[meterId],
                currentGrouping: state.metronomeGroupingByMeterId[meterId],
            });
            const preset = getMetronomeMeterPreset(meterId);
            const nextGrouping = { ...state.metronomeGroupingByMeterId };
            if (isSameGrouping(params.grouping, preset.defaultGrouping)) delete nextGrouping[meterId];
            else nextGrouping[meterId] = [...params.grouping];
            const nextCustom = { ...state.metronomeCustomPatternByMeterId };
            // Entering Custom starts from what you hear now — the feel you're leaving —
            // so the first tap edits a bar you recognise instead of a blank one.
            if (feelId === METRONOME_FEEL_CUSTOM && !isValidAccentPattern(meterId, nextCustom[meterId])) {
                const leavingFeelId = resolveMetronomeFeelId(meterId, state.metronomeFeelByMeterId[meterId], {
                    subdivision: state.metronomeSubdivision,
                    grouping: state.metronomeGroupingByMeterId[meterId],
                });
                nextCustom[meterId] = [
                    ...getMetronomeFeelParams(meterId, leavingFeelId, {
                        currentGrouping: state.metronomeGroupingByMeterId[meterId],
                    }).accentPattern,
                ];
            }
            return {
                metronomeFeelByMeterId: { ...state.metronomeFeelByMeterId, [meterId]: feelId },
                metronomeGroupingByMeterId: nextGrouping,
                metronomeCustomPatternByMeterId: nextCustom,
                metronomeSubdivision: params.subdivision,
            };
        }),
    setMetronomeCustomPattern: (meterId, pattern) =>
        set((state) => {
            if (!isValidAccentPattern(meterId, pattern)) return state;
            return {
                metronomeCustomPatternByMeterId: { ...state.metronomeCustomPatternByMeterId, [meterId]: [...pattern] },
                metronomeFeelByMeterId: { ...state.metronomeFeelByMeterId, [meterId]: METRONOME_FEEL_CUSTOM },
                metronomeSubdivision: 1,
            };
        }),
    setMetronomeClickVoice: (value) =>
        set({ metronomeClickVoice: isMetronomeClickVoice(value) ? value : DEFAULT_METRONOME_CLICK_VOICE }),
    setMetronomePractice: (value) => set({ metronomePractice: value === null ? null : sanitizePractice(value) }),
    setMetronomePracticeOn: (value) => set({ metronomePracticeOn: value === true }),
    setMetronomePracticeMode: (value) => set({ metronomePracticeMode: isPracticeMode(value) ? value : "pattern" }),
    setMetronomeRandomSilence: (value) => set({ metronomeRandomSilence: isRandomSilence(value) ? value : "some" }),
    setMetronomeScreenFlash: (value) => set({ metronomeScreenFlash: value === true }),
    setMetronomeVisualDots: (value) => set({ metronomeVisualDots: value !== false }),
    setPlaybackClickHaptic: (value) => set({ playbackClickHaptic: Boolean(value) }),
    addNote: () => {
        const id = `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const now = Date.now();
        set((state) => ({
            notes: [{ id, title: "", body: "", createdAt: now, updatedAt: now, isPinned: false }, ...state.notes],
        }));
        return id;
    },
    updateNote: (id, updates) =>
        set((state) => ({
            notes: state.notes.map((note) => {
                if (note.id !== id) return note;
                const contentChanged = updates.title !== undefined || updates.body !== undefined;
                return {
                    ...note,
                    ...updates,
                    updatedAt: contentChanged ? Date.now() : note.updatedAt,
                };
            }),
        })),
    deleteNote: (id, opts) => {
        const note = get().notes.find((candidate) => candidate.id === id);
        if (!note) return [];
        const kept = opts?.recentlyDeleted === false ? null : captureDeletedNote(note);
        set((state) => ({
            notes: state.notes.filter((candidate) => candidate.id !== id),
            ...(kept ? { recentlyDeleted: [kept, ...state.recentlyDeleted] } : null),
        }));
        return kept ? [kept.id] : [];
    },
    addWordLadder: (roleSeed = "", placeSeed = "") => {
        const exercise = createWordLadderExercise(roleSeed, placeSeed);
        set((state) => ({ wordLadders: [exercise, ...state.wordLadders] }));
        return exercise.id;
    },
    updateWordLadder: (id, updates) =>
        set((state) => ({
            wordLadders: state.wordLadders.map((exercise) =>
                exercise.id === id ? { ...exercise, ...updates, updatedAt: Date.now() } : exercise
            ),
        })),
    deleteWordLadder: (id, opts) => {
        const record = get().wordLadders.find((candidate) => candidate.id === id);
        if (!record) return [];
        const kept =
            opts?.recentlyDeleted === false ? null : captureDeletedSpark({ tool: "wordLadder", record }, record.title);
        set((state) => ({
            wordLadders: state.wordLadders.filter((exercise) => exercise.id !== id),
            ...(kept ? { recentlyDeleted: [kept, ...state.recentlyDeleted] } : null),
        }));
        return kept ? [kept.id] : [];
    },
    addCutUpSpark: (sourceText = "") => {
        const spark = createCutUpSpark(sourceText);
        set((state) => ({ cutUpSparks: [spark, ...state.cutUpSparks] }));
        return spark.id;
    },
    updateCutUpSpark: (id, updates) =>
        set((state) => ({
            cutUpSparks: state.cutUpSparks.map((spark) =>
                spark.id === id ? { ...spark, ...updates, updatedAt: Date.now() } : spark
            ),
        })),
    deleteCutUpSpark: (id, opts) => {
        const record = get().cutUpSparks.find((candidate) => candidate.id === id);
        if (!record) return [];
        const kept = opts?.recentlyDeleted === false ? null : captureDeletedSpark({ tool: "cutUp", record }, record.title);
        set((state) => ({
            cutUpSparks: state.cutUpSparks.filter((spark) => spark.id !== id),
            ...(kept ? { recentlyDeleted: [kept, ...state.recentlyDeleted] } : null),
        }));
        return kept ? [kept.id] : [];
    },
    addMagpieSpark: (bookLanguage) => {
        // A new spark draws from the book language chosen in Borrowed Words, else
        // the word-tools language's shelf (Hebrew only while its source is live).
        const wanted = bookLanguage ?? resolveWordLanguage(get().wordLanguage, i18n.language);
        const spark = createMagpieSpark(
            wanted === "es" || wanted === "de" || wanted === "pt"
                ? wanted
                : wanted === "he" && MAGPIE_HE_ENABLED
                    ? "he"
                    : "en"
        );
        set((state) => ({ magpieSparks: [spark, ...state.magpieSparks] }));
        return spark.id;
    },
    updateMagpieSpark: (id, updates) =>
        set((state) => ({
            magpieSparks: state.magpieSparks.map((spark) =>
                spark.id === id ? { ...spark, ...updates, updatedAt: Date.now() } : spark
            ),
        })),
    deleteMagpieSpark: (id, opts) => {
        const record = get().magpieSparks.find((candidate) => candidate.id === id);
        if (!record) return [];
        const kept = opts?.recentlyDeleted === false ? null : captureDeletedSpark({ tool: "magpie", record }, record.title);
        set((state) => ({
            magpieSparks: state.magpieSparks.filter((spark) => spark.id !== id),
            ...(kept ? { recentlyDeleted: [kept, ...state.recentlyDeleted] } : null),
        }));
        return kept ? [kept.id] : [];
    },
    setBackupReminderFrequency: (value) => set({ backupReminderFrequency: value }),
    setHapticsEnabled: (value) => set({ hapticsEnabled: value }),
    setClassicReel: (value) => set({ classicReel: value }),
    setPromptForClipName: (value) => set({ promptForClipName: value }),
    setRecordInStereo: (value) => set({ recordInStereo: value }),
    setNameLanguage: (value) =>
        set({ nameLanguage: NAME_IDEA_LANGUAGES.includes(value as NameIdeaLanguage) ? value : "auto" }),
    setWordLanguage: (value) => set({ wordLanguage: sanitizeWordLanguagePref(value) }),
    setHasSeenWelcome: (value) => set({ hasSeenWelcome: value }),
    markHintSeen: (hintId) => {
        if (get().seenHints.includes(hintId)) return;
        set((state) => ({ seenHints: [...state.seenHints, hintId] }));
    },
    markFirstLaunch: () => {
        if (get().firstLaunchAt != null) return;
        set({ firstLaunchAt: Date.now() });
    },
    setReviewPromptShownAt: (timestamp) => set({ reviewPromptShownAt: timestamp }),
    setLastSuccessfulBackupAt: (timestamp) => set({ lastSuccessfulBackupAt: timestamp }),
    setLastSuccessfulBackupFileName: (fileName) => set({ lastSuccessfulBackupFileName: fileName }),
    setBackupReminderLastPromptedAt: (timestamp) => set({ backupReminderLastPromptedAt: timestamp }),
    updateAutomaticBackup: (patch) => set((state) => ({ automaticBackup: { ...state.automaticBackup, ...patch } })),

    addWorkspace: (title, description, avatarKey, chosenColor) => {
        const workspaceId = `ws-${Date.now()}`;
        const now = Date.now();
        // The colour picked in the sheet (2026-10-18: it was dropped here, so a new
        // workspace came out a different colour than its preview). Without one, vary
        // by creation time.
        const color = chosenColor ?? WORKSPACE_COLORS[now % WORKSPACE_COLORS.length];
        const newWorkspace = {
            id: workspaceId,
            title,
            description,
            color,
            avatarKey: avatarKey ?? now,
            collections: [],
            ideas: [],
        };
        set((state) => ({
            workspaces: [newWorkspace, ...state.workspaces],
            primaryWorkspaceId: resolvePrimaryWorkspaceId(
                [newWorkspace, ...state.workspaces],
                state.primaryWorkspaceId
            ),
        }));
        get().markRecentlyAdded([workspaceId]);
    },

    addCollection: (workspaceId, title, parentCollectionId = null, description, cover) => {
        if (!isWritableWorkspaceId(get().workspaces, workspaceId)) {
            warnReadOnlyWrite("new collection", workspaceId);
            return null;
        }
        const siblings = get().workspaces.find((workspace) => workspace.id === workspaceId)?.collections ?? [];
        const collection = createCollection(
            workspaceId,
            title,
            parentCollectionId,
            description,
            cover ?? nextCover(siblings.map((entry) => entry.cover), workspaceId)
        );
        set((state) => {
            const nextWorkspaces = state.workspaces.map((workspace) =>
                workspace.id === workspaceId
                    ? { ...workspace, collections: [collection, ...workspace.collections] }
                    : workspace
            );
            return {
                workspaces: nextWorkspaces,
                primaryCollectionIdByWorkspace: resolvePrimaryCollectionIdByWorkspace(
                    nextWorkspaces,
                    state.primaryCollectionIdByWorkspace
                ),
            };
        });
        get().markRecentlyAdded([collection.id]);
        return collection.id;
    },

    setCollectionCover: (collectionId, cover) => {
        const ownerId = collectionOwnerWorkspaceId(get().workspaces, collectionId);
        if (!ownerId || !isWritableWorkspaceId(get().workspaces, ownerId)) return false;
        set((state) => ({
            workspaces: state.workspaces.map((workspace) =>
                workspace.id !== ownerId
                    ? workspace
                    : {
                        ...workspace,
                        collections: workspace.collections.map((collection) =>
                            collection.id === collectionId ? { ...collection, cover } : collection
                        ),
                    }
            ),
        }));
        return true;
    },
    setCollectionPhoto: (collectionId, photo) => {
        const ownerId = collectionOwnerWorkspaceId(get().workspaces, collectionId);
        if (!ownerId || !isWritableWorkspaceId(get().workspaces, ownerId)) return false;
        // A cover is not work on the music: the collection keeps its date.
        set((state) => ({
            workspaces: state.workspaces.map((workspace) =>
                workspace.id !== ownerId
                    ? workspace
                    : {
                        ...workspace,
                        collections: workspace.collections.map((collection) =>
                            collection.id === collectionId ? { ...collection, photo } : collection
                        ),
                    }
            ),
        }));
        return true;
    },
    updateCollection: (workspaceId, collectionId, updates) => {
        const nextTitle = updates.title?.trim();
        if (!nextTitle) return;
        // The description travels with the title ("Edit collection" dropped it, 12c
        // C-H2); a key passed as undefined or blank clears it, an absent key keeps it.
        const touchesDescription = Object.prototype.hasOwnProperty.call(updates, "description");
        const nextDescription = updates.description?.trim() || undefined;
        // Where the collection lives, whatever the screen thought was active.
        const ownerId = collectionOwnerWorkspaceId(get().workspaces, collectionId) ?? workspaceId;

        set((state) => ({
            workspaces: state.workspaces.map((workspace) =>
                workspace.id !== ownerId
                    ? workspace
                    : {
                        ...workspace,
                        collections: workspace.collections.map((collection) =>
                            collection.id === collectionId
                                ? {
                                    ...collection,
                                    title: nextTitle,
                                    ...(touchesDescription ? { description: nextDescription } : null),
                                    updatedAt: Date.now(),
                                }
                                : collection
                        ),
                    }
            ),
        }));
    },

    moveCollection: (collectionId, targetWorkspaceId, targetParentCollectionId = null) => {
        const state = get();
        const sourceWorkspace = findWorkspaceWithCollection(state.workspaces, collectionId);
        const targetWorkspace = state.workspaces.find((workspace) => workspace.id === targetWorkspaceId) ?? null;

        if (!sourceWorkspace || !targetWorkspace) {
            return { ok: false, error: i18n.t("collectionErrors.notFound") };
        }
        // Never INTO a parcel or an archive; never OUT of an archive (its stub has no
        // audio). Out of a parcel is how Keep works.
        if (isReadOnlyWorkspace(targetWorkspace) || sourceWorkspace.isArchived) {
            return { ok: false, error: i18n.t("collectionErrors.readOnly") };
        }

        const movingCollection = sourceWorkspace.collections.find((collection) => collection.id === collectionId) ?? null;
        if (!movingCollection) {
            return { ok: false, error: i18n.t("collectionErrors.notFound") };
        }

        const descendantIds = getCollectionDescendantIds(sourceWorkspace.collections, collectionId);
        const hasChildCollections = descendantIds.size > 0;

        if (targetParentCollectionId) {
            if (targetParentCollectionId === collectionId || descendantIds.has(targetParentCollectionId)) {
                return { ok: false, error: i18n.t("collectionErrors.intoItself") };
            }

            const targetParent = targetWorkspace.collections.find(
                (collection) => collection.id === targetParentCollectionId
            ) ?? null;

            if (!targetParent) {
                return { ok: false, error: i18n.t("collectionErrors.destinationNotFound") };
            }

            if (targetParent.parentCollectionId) {
                return { ok: false, error: i18n.t("collectionErrors.tooDeep") };
            }

            if (hasChildCollections) {
                return {
                    ok: false,
                    error: i18n.t("collectionErrors.topLevelMove"),
                };
            }
        }

        if (
            sourceWorkspace.id === targetWorkspace.id &&
            (movingCollection.parentCollectionId ?? null) === (targetParentCollectionId ?? null)
        ) {
            return { ok: true };
        }

        const moveScopeIds = new Set<string>([collectionId, ...descendantIds]);
        const movedCollections = sourceWorkspace.collections
            .filter((collection) => moveScopeIds.has(collection.id))
            .map((collection) => ({
                ...collection,
                workspaceId: targetWorkspace.id,
                parentCollectionId:
                    collection.id === collectionId ? targetParentCollectionId ?? null : collection.parentCollectionId ?? null,
            }));
        const movedIdeas = sourceWorkspace.ideas
            .filter((idea) => moveScopeIds.has(idea.collectionId))
            .map((idea) => idea);
        const movedIdeaRelocations = movedIdeas.map((idea) => ({
            ideaId: idea.id,
            workspaceId: targetWorkspace.id,
            collectionId: idea.collectionId,
            ideaKind: idea.kind === "project" ? "song" as const : "clip" as const,
            ideaTitle: idea.title,
        }));

        set((currentState) => {
            const nextWorkspaces = currentState.workspaces.map((workspace) => {
                if (workspace.id === sourceWorkspace.id && workspace.id === targetWorkspace.id) {
                    const remainingCollections = workspace.collections.filter((collection) => !moveScopeIds.has(collection.id));
                    const remainingIdeas = workspace.ideas.filter((idea) => !moveScopeIds.has(idea.collectionId));
                    return {
                        ...workspace,
                        collections: [...movedCollections, ...remainingCollections],
                        ideas: [...movedIdeas, ...remainingIdeas],
                    };
                }

                if (workspace.id === sourceWorkspace.id) {
                    return {
                        ...workspace,
                        collections: workspace.collections.filter((collection) => !moveScopeIds.has(collection.id)),
                        ideas: workspace.ideas.filter((idea) => !moveScopeIds.has(idea.collectionId)),
                    };
                }

                if (workspace.id === targetWorkspace.id) {
                    return {
                        ...workspace,
                        collections: [...movedCollections, ...workspace.collections],
                        ideas: [...movedIdeas, ...workspace.ideas],
                    };
                }

                return workspace;
            });

            return {
                workspaces: nextWorkspaces,
                activityEvents: relocateActivityEvents(currentState.activityEvents, {
                    ideas: movedIdeaRelocations,
                }),
                playlists: relocatePlaylists(currentState.playlists, {
                    ideas: movedIdeaRelocations,
                }),
                // Sets and chart books follow the songs too (04-H1).
                ...rehomeCompilations(nextWorkspaces, currentState.songbooks, currentState.setlists),
                primaryCollectionIdByWorkspace: resolvePrimaryCollectionIdByWorkspace(
                    nextWorkspaces,
                    currentState.primaryCollectionIdByWorkspace
                ),
            };
        });

        return { ok: true };
    },

    deleteCollection: (collectionId, opts) => {
        let audioUrisToDelete: string[] = [];
        let kept: DeletedItem | null = null;
        set((state) => {
            const sourceWorkspace = findWorkspaceWithCollection(state.workspaces, collectionId);
            if (!sourceWorkspace) return state;
            kept =
                opts?.recentlyDeleted === false
                    ? null
                    : captureDeletedCollection(state, sourceWorkspace.id, collectionId);

            const descendantIds = getCollectionDescendantIds(sourceWorkspace.collections, collectionId);
            const deleteScopeIds = new Set<string>([collectionId, ...descendantIds]);
            const deletedIdeas = sourceWorkspace.ideas.filter((idea) => deleteScopeIds.has(idea.collectionId));
            const deletedIdeaIds = new Set(deletedIdeas.map((idea) => idea.id));
            const deletedClipIds = new Set(
                deletedIdeas.flatMap((idea) => idea.clips.map((clip) => clip.id))
            );
            const nextCollectionLastOpenedAt = { ...state.collectionLastOpenedAt };
            deleteScopeIds.forEach((id) => {
                delete nextCollectionLastOpenedAt[id];
            });
            const nextWorkspaces = state.workspaces.map((workspace) =>
                workspace.id !== sourceWorkspace.id
                    ? workspace
                    : {
                          ...workspace,
                          collections: workspace.collections.filter(
                              (collection) => !deleteScopeIds.has(collection.id)
                          ),
                          ideas: workspace.ideas.filter(
                              (idea) => !deleteScopeIds.has(idea.collectionId)
                          ),
                      }
            );

            audioUrisToDelete = filterUnreferencedManagedAudioUris(
                [
                    ...deletedIdeas.flatMap((idea) => Array.from(collectManagedIdeaAudioUris(idea))),
                    ...sourceWorkspace.collections
                        .filter((collection) => deleteScopeIds.has(collection.id))
                        .flatMap(collectManagedIdeaPhotoUris),
                ],
                nextWorkspaces
            );

            // Deleting a whole collection (and its descendants) is an explicit bulk action —
            // it can legitimately drop the library to zero, or just take a large bite out of
            // it, so authorize the persist/manifest guards either way.
            authorizeIntentionalEmptyStateWrite(6);

            return {
                ...buildRuntimeCleanupPatch(state, {
                    nextWorkspaces,
                    removedCollectionIds: deleteScopeIds,
                    removedIdeaIds: deletedIdeaIds,
                    removedClipIds: deletedClipIds,
                }),
                workspaces: nextWorkspaces,
                primaryCollectionIdByWorkspace: resolvePrimaryCollectionIdByWorkspace(
                    nextWorkspaces,
                    state.primaryCollectionIdByWorkspace
                ),
                collectionLastOpenedAt: nextCollectionLastOpenedAt,
                activityEvents: state.activityEvents.filter(
                    (event) =>
                        event.workspaceId !== sourceWorkspace.id ||
                        (!deleteScopeIds.has(event.collectionId) && !deletedIdeaIds.has(event.ideaId))
                ),
                playlists: state.playlists.map((playlist) => ({
                    ...playlist,
                    items: playlist.items.filter((item) => !deleteScopeIds.has(item.collectionId)),
                })),
                ...(kept ? { recentlyDeleted: [kept, ...state.recentlyDeleted] } : null),
            };
        });
        // Durably commit the metadata change (audio refs removed) before trashing files, so a
        // crash can never leave persisted metadata pointing at moved/removed audio. The files
        // wait in the trash as long as the record (Recently deleted); a Restore that landed
        // meanwhile keeps them (re-checked at trash time).
        void persistAppStoreSnapshot(get())
            .then(() => deleteManagedAudioUris(filterUnreferencedManagedAudioUris(audioUrisToDelete, get().workspaces)))
            .catch((error) => {
                console.warn("[DataSafety] Media deletion skipped because metadata was not durable.", error);
            });
        const keptItem = kept as DeletedItem | null;
        return keptItem ? [keptItem.id] : [];
    },

    markClipHeard: (ideaId, clipId) => {
        set((state) => updateIdeaInState(state, ideaId, (idea) => withClipHeard(idea, clipId), { allowReadOnly: true }));
    },

    setClipPlace: (clipId, place) => {
        set((state) => {
            const holder = state.workspaces.flatMap((workspace) => workspace.ideas)
                .find((idea) => idea.clips.some((clip) => clip.id === clipId));
            if (!holder) return state;
            return updateIdeaInState(state, holder.id, (idea) => ({
                ...idea,
                clips: idea.clips.map((clip) => (clip.id === clipId ? { ...clip, place } : clip)),
            }));
        });
    },

    dropIdeaPlaces: (ideaIds) => {
        const ids = new Set(ideaIds);
        set((state) => {
            const workspaces = state.workspaces.map((workspace) => {
                if (isReadOnlyWorkspace(workspace)) return workspace;
                const ideas = workspace.ideas.map((idea) => (ids.has(idea.id) ? withoutPlaces(idea) : idea));
                return ideas.every((idea, index) => idea === workspace.ideas[index]) ? workspace : { ...workspace, ideas };
            });
            return workspaces.every((workspace, index) => workspace === state.workspaces[index]) ? state : { workspaces };
        });
    },

    markIdeasPlaced: (ideaIds, at = Date.now()) => {
        const ids = new Set(ideaIds);
        set((state) => {
            const workspaces = state.workspaces.map((workspace) =>
                isReadOnlyWorkspace(workspace) || !workspace.ideas.some((idea) => ids.has(idea.id))
                    ? workspace
                    : {
                          ...workspace,
                          ideas: workspace.ideas.map((idea) => (ids.has(idea.id) ? { ...idea, placedAt: at } : idea)),
                      }
            );
            return workspaces.every((workspace, index) => workspace === state.workspaces[index]) ? state : { workspaces };
        });
    },

    toggleIdeaBookmark: (ideaId) => {
        set((state) =>
            updateIdeaInState(state, ideaId, (idea) =>
                    idea.id === ideaId ? { ...idea, isBookmarked: !idea.isBookmarked } : idea
            )
        );
    },

    setSongGrid: (ideaId, songGrid) => {
        const nextGrid = songGrid ? normalizeTempoMap(songGrid) : undefined;
        set((state) =>
            updateIdeaInState(state, ideaId, (idea) => {
                    if (idea.id !== ideaId || tempoMapEquals(idea.songGrid, nextGrid)) {
                        return idea;
                    }
                    return { ...idea, songGrid: nextGrid, songGridUpdatedAt: Date.now() };
            })
        );
    },

    toggleClipBookmark: (ideaId, clipId) => {
        set((state) =>
            updateIdeaInState(state, ideaId, (idea) =>
                    idea.id === ideaId
                        ? {
                              ...idea,
                              clips: idea.clips.map((clip) =>
                                  clip.id === clipId
                                      ? { ...clip, isBookmarked: !clip.isBookmarked }
                                      : clip
                              ),
                          }
                        : idea
            )
        );
    },

    setClipTags: (ideaId, clipId, tags) => {
        set((state) =>
            updateIdeaInState(state, ideaId, (idea) =>
                    idea.id === ideaId
                        ? {
                              ...idea,
                              clips: idea.clips.map((clip) =>
                                  clip.id === clipId ? { ...clip, tags } : clip
                              ),
                              // Tagging is editing (founder, 2026-10-03).
                              lastActivityAt: Date.now(),
                          }
                        : idea
            )
        );
    },

    createClipGroup: (ideaId, name) => {
        const now = Date.now();
        const groupId = `clip-group-${now}`;
        let didCreate = false;
        set((state) =>
            updateIdeaInState(state, ideaId, (idea) => {
                    if (idea.id !== ideaId || idea.kind !== "project") return idea;
                    const groupCount = idea.clipGroups?.length ?? 0;
                    const groupName = name?.trim() || `Group ${groupCount + 1}`;
                    didCreate = true;
                    return {
                        ...idea,
                        clipGroups: [
                            ...(idea.clipGroups ?? []),
                            {
                                id: groupId,
                                name: groupName,
                                collapsed: false,
                                createdAt: now,
                                updatedAt: now,
                            },
                        ],
                    };
            })
        );
        return didCreate ? groupId : null;
    },

    renameClipGroup: (ideaId, groupId, name) => {
        const nextName = name.trim();
        if (!nextName) return;
        set((state) =>
            updateIdeaInState(state, ideaId, (idea) =>
                    idea.id === ideaId
                        ? {
                              ...idea,
                              clipGroups: (idea.clipGroups ?? []).map((group) =>
                                  group.id === groupId
                                      ? { ...group, name: nextName, updatedAt: Date.now() }
                                      : group
                              ),
                          }
                        : idea
            )
        );
    },

    deleteClipGroup: (ideaId, groupId) => {
        set((state) =>
            updateIdeaInState(state, ideaId, (idea) => {
                    if (idea.id !== ideaId) return idea;
                    const nextAssignments = { ...(idea.clipGroupAssignments ?? {}) };
                    Object.entries(nextAssignments).forEach(([rootClipId, assignedGroupId]) => {
                        if (assignedGroupId === groupId) delete nextAssignments[rootClipId];
                    });
                    return {
                        ...idea,
                        clipGroups: (idea.clipGroups ?? []).filter((group) => group.id !== groupId),
                        clipGroupAssignments:
                            Object.keys(nextAssignments).length > 0 ? nextAssignments : undefined,
                    };
            })
        );
    },

    setClipGroupCollapsed: (ideaId, groupId, collapsed) => {
        set((state) =>
            updateIdeaInState(state, ideaId, (idea) =>
                    idea.id === ideaId
                        ? {
                              ...idea,
                              clipGroups: (idea.clipGroups ?? []).map((group) =>
                                  group.id === groupId
                                      ? { ...group, collapsed, updatedAt: Date.now() }
                                      : group
                              ),
                          }
                        : idea,
                // A fold is view state, not content: it may change in a parcel.
                { allowReadOnly: true }
            )
        );
    },

    assignLineageToClipGroup: (ideaId, lineageRootClipId, groupId) => {
        set((state) =>
            updateIdeaInState(state, ideaId, (idea) => {
                    if (idea.id !== ideaId) return idea;
                    const rootIds = new Set(buildClipGraph(idea.clips).roots.map((clip) => clip.id));
                    if (!rootIds.has(lineageRootClipId)) return idea;
                    const groupIds = new Set((idea.clipGroups ?? []).map((group) => group.id));
                    if (groupId && !groupIds.has(groupId)) return idea;
                    const nextAssignments = { ...(idea.clipGroupAssignments ?? {}) };
                    if (groupId) {
                        nextAssignments[lineageRootClipId] = groupId;
                    } else {
                        delete nextAssignments[lineageRootClipId];
                    }
                    // A group lives as long as it holds a take (2026-10-15): the
                    // one that just lost its last take goes, instead of lingering
                    // as "0 takes" with no way to delete it.
                    const inUse = new Set(Object.values(nextAssignments));
                    const nextGroups = (idea.clipGroups ?? []).filter(
                        (group) => inUse.has(group.id) || group.id === groupId
                    );
                    return {
                        ...idea,
                        clipGroups: nextGroups.length > 0 ? nextGroups : undefined,
                        clipGroupAssignments:
                            Object.keys(nextAssignments).length > 0 ? nextAssignments : undefined,
                    };
            })
        );
    },

    addProjectCustomTag: (ideaId, tag) => {
        set((state) =>
            updateIdeaInState(state, ideaId, (idea) =>
                    idea.id === ideaId
                        ? {
                              ...idea,
                              customTags: [...(idea.customTags ?? []), tag],
                          }
                        : idea
            )
        );
    },

    removeProjectCustomTag: (ideaId, tagKey) => {
        set((state) =>
            updateIdeaInState(state, ideaId, (idea) =>
                    idea.id === ideaId
                        ? {
                              ...idea,
                              customTags: (idea.customTags ?? []).filter((t) => t.key !== tagKey),
                          }
                        : idea
            )
        );
    },

    addGlobalCustomClipTag: (tag) => {
        set((state) => ({
            globalCustomClipTags: [...state.globalCustomClipTags, tag],
        }));
    },

    removeGlobalCustomClipTag: (tagKey) => {
        set((state) => ({
            globalCustomClipTags: state.globalCustomClipTags.filter((t) => t.key !== tagKey),
        }));
    },

    addClipPracticeMarker: (ideaId, clipId, marker) => {
        set((state) =>
            updateIdeaInState(state, ideaId, (idea) =>
                    idea.id === ideaId
                        ? {
                              ...idea,
                              // Pins are work on the idea (founder, 2026-10-12).
                              lastActivityAt: Date.now(),
                              clips: idea.clips.map((clip) =>
                                  clip.id === clipId
                                      ? {
                                            ...clip,
                                            practiceMarkers: [...(clip.practiceMarkers ?? []), marker],
                                        }
                                      : clip
                              ),
                          }
                        : idea,
                // Practice marks on a parcel's take (Pro tools are free there).
                { allowReadOnly: "received" }
            )
        );
    },

    removeClipPracticeMarker: (ideaId, clipId, markerId) => {
        set((state) =>
            updateIdeaInState(state, ideaId, (idea) =>
                    idea.id === ideaId
                        ? {
                              ...idea,
                              lastActivityAt: Date.now(),
                              clips: idea.clips.map((clip) =>
                                  clip.id === clipId
                                      ? {
                                            ...clip,
                                            practiceMarkers: (clip.practiceMarkers ?? []).filter((m) => m.id !== markerId),
                                        }
                                      : clip
                              ),
                          }
                        : idea,
                // Practice marks on a parcel's take (Pro tools are free there).
                { allowReadOnly: "received" }
            )
        );
    },

    setClipPracticeMarkers: (ideaId, clipId, markers) => {
        set((state) =>
            updateIdeaInState(state, ideaId, (idea) =>
                    idea.id === ideaId
                        ? {
                              ...idea,
                              lastActivityAt: Date.now(),
                              clips: idea.clips.map((clip) =>
                                  clip.id === clipId ? { ...clip, practiceMarkers: markers } : clip
                              ),
                          }
                        : idea,
                // Practice marks on a parcel's take (Pro tools are free there).
                { allowReadOnly: "received" }
            )
        );
    },

    setClipKeptPractice: (ideaId, clipId, kept) => {
        set((state) =>
            updateIdeaInState(state, ideaId, (idea) =>
                idea.id === ideaId
                    ? {
                          ...idea,
                          clips: idea.clips.map((clip) =>
                              clip.id === clipId ? { ...clip, keptPractice: kept } : clip
                          ),
                      }
                    : idea,
                // How this listener keeps the speed and pitch: a playback preference.
                { allowReadOnly: true }
            )
        );
    },

    setClipSections: (ideaId, clipId, sections) => {
        set((state) =>
            updateIdeaInState(state, ideaId, (idea) =>
                    idea.id === ideaId
                        ? {
                              ...idea,
                              // Sections are work on the idea (founder, 2026-10-12).
                              lastActivityAt: Date.now(),
                              clips: idea.clips.map((clip) =>
                                  clip.id === clipId ? { ...clip, sections } : clip
                              ),
                          }
                        : idea,
                // Practice marks on a parcel's take (Pro tools are free there).
                { allowReadOnly: "received" }
            )
        );
    },

    setClipAnalysis: (ideaId, clipId, analysis) => {
        set((state) =>
            updateIdeaInState(state, ideaId, (idea) =>
                    idea.id === ideaId
                        ? {
                              ...idea,
                              clips: idea.clips.map((clip) =>
                                  clip.id === clipId ? { ...clip, analysis } : clip
                              ),
                          }
                        : idea,
                // Derived from the audio, not authored.
                { allowReadOnly: true }
            )
        );
    },

    addClipOverdubStem: (ideaId, clipId, stem) => {
        get().updateIdeas((ideas) =>
            ideas.map((idea) =>
                idea.id !== ideaId
                    ? idea
                    : {
                          ...idea,
                          clips: idea.clips.map((clip) =>
                              clip.id !== clipId
                                  ? clip
                                  : {
                                        ...clip,
                                        overdub: mergeClipOverdubState(clip, {
                                            stems: [...(clip.overdub?.stems ?? []), stem],
                                        }),
                                    }
                          ),
                      }
            ),
            { workspaceId: ideaWorkspaceId(get().workspaces, ideaId) }
        );
    },

    updateClipOverdubRoot: (ideaId, clipId, updates) => {
        get().updateIdeas((ideas) =>
            ideas.map((idea) =>
                idea.id !== ideaId
                    ? idea
                    : {
                          ...idea,
                          clips: idea.clips.map((clip) =>
                              clip.id !== clipId
                                  ? clip
                                  : {
                                        ...clip,
                                        overdub: mergeClipOverdubState(clip, {
                                            root: {
                                                gainDb: clip.overdub?.root?.gainDb ?? 0,
                                                tonePreset: clip.overdub?.root?.tonePreset ?? "neutral",
                                                ...updates,
                                            },
                                        }),
                                    }
                          ),
                      }
            ),
            { workspaceId: ideaWorkspaceId(get().workspaces, ideaId) }
        );
    },

    updateClipOverdubStem: (ideaId, clipId, stemId, updates) => {
        get().updateIdeas((ideas) =>
            ideas.map((idea) =>
                idea.id !== ideaId
                    ? idea
                    : {
                          ...idea,
                          clips: idea.clips.map((clip) =>
                              clip.id !== clipId
                                  ? clip
                                  : {
                                        ...clip,
                                        overdub: mergeClipOverdubState(clip, {
                                            stems: (clip.overdub?.stems ?? []).map((stem) =>
                                                stem.id === stemId ? { ...stem, ...updates } : stem
                                            ),
                                        }),
                                    }
                          ),
                      }
            ),
            { workspaceId: ideaWorkspaceId(get().workspaces, ideaId) }
        );
    },

    removeClipOverdubStem: (ideaId, clipId, stemId) => {
        get().updateIdeas((ideas) =>
            ideas.map((idea) =>
                idea.id !== ideaId
                    ? idea
                    : {
                          ...idea,
                          clips: idea.clips.map((clip) =>
                              clip.id !== clipId
                                  ? clip
                                  : {
                                        ...clip,
                                        overdub: mergeClipOverdubState(clip, {
                                            stems: (clip.overdub?.stems ?? []).filter((stem) => stem.id !== stemId),
                                        }),
                                    }
                          ),
                      }
            ),
            { workspaceId: ideaWorkspaceId(get().workspaces, ideaId) }
        );
    },

    setClipOverdubRenderedMix: (ideaId, clipId, mix) => {
        get().updateIdeas((ideas) =>
            ideas.map((idea) =>
                idea.id !== ideaId
                    ? idea
                    : {
                          ...idea,
                          clips: idea.clips.map((clip) =>
                              clip.id !== clipId
                                  ? clip
                                  : {
                                        ...clip,
                                        overdub: mergeClipOverdubState(clip, {
                                            renderedMixUri: mix.renderedMixUri,
                                            renderedMixDurationMs: mix.renderedMixDurationMs,
                                            renderedMixWaveformPeaks: mix.renderedMixWaveformPeaks,
                                            lastRenderedAt: mix.lastRenderedAt ?? Date.now(),
                                        }),
                                    }
                          ),
                      }
            ),
            // A rendered mix is a cache of the layers, not content.
            { workspaceId: ideaWorkspaceId(get().workspaces, ideaId), allowReadOnly: true }
        );
    },

    clearClipOverdubRenderedMix: (ideaId, clipId) => {
        get().updateIdeas((ideas) =>
            ideas.map((idea) =>
                idea.id !== ideaId
                    ? idea
                    : {
                          ...idea,
                          clips: idea.clips.map((clip) =>
                              clip.id !== clipId
                                  ? clip
                                  : {
                                        ...clip,
                                        overdub: mergeClipOverdubState(clip, {
                                            renderedMixUri: undefined,
                                            renderedMixDurationMs: undefined,
                                            renderedMixWaveformPeaks: undefined,
                                            lastRenderedAt: undefined,
                                        }),
                                    }
                          ),
                      }
            ),
            { workspaceId: ideaWorkspaceId(get().workspaces, ideaId), allowReadOnly: true }
        );
    },

    renameIdea: (ideaId, nextTitle) => {
        const trimmedTitle = nextTitle.trim();
        if (!trimmedTitle) return false;
        const now = Date.now();

        // The idea's OWN workspace: a sketch opened from a visited collection, the
        // player or Search used to keep its old name (data-safety audit 04-H2).
        const owner = locateIdea(get().workspaces, ideaId);
        if (!owner) return false;
        if (isReadOnlyWorkspace(owner.workspace)) {
            warnReadOnlyWrite("rename", owner.workspace.id);
            return false;
        }

        set((state) => {
            return {
                workspaces: state.workspaces.map((workspace) => {
                    if (workspace.id !== owner.workspace.id) return workspace;
                    return {
                        ...workspace,
                        ideas: workspace.ideas.map((idea) => {
                            if (idea.id !== ideaId) return idea;
                            // A rename is the moment a title becomes chosen — it
                            // earns the serif from here on.
                            if (idea.kind === "project") {
                                return { ...idea, title: trimmedTitle, isTitleAutoGenerated: false, lastActivityAt: now };
                            }

                            const primaryClipId = idea.clips[0]?.id ?? null;
                            return {
                                ...idea,
                                title: trimmedTitle,
                                isTitleAutoGenerated: false,
                                lastActivityAt: now,
                                clips: idea.clips.map((clip) =>
                                    clip.id === primaryClipId
                                        ? { ...clip, title: trimmedTitle, isTitleAutoGenerated: false }
                                        : clip
                                ),
                            };
                        }),
                    };
                }),
            };
        });
        return true;
    },

    logIdeaActivity: (ideaId, metric, source, clipId = null) => {
        const owner = locateIdea(get().workspaces, ideaId);
        if (!owner) return;
        const { workspace, idea } = owner;

        get().logActivityEvents([
            {
                at: Date.now(),
                workspaceId: workspace.id,
                collectionId: idea.collectionId,
                ideaId: idea.id,
                ideaKind: idea.kind === "project" ? "song" : "clip",
                ideaTitle: idea.title,
                clipId,
                metric,
                source,
            },
        ]);
    },

    logActivityEvents: (events) => {
        const normalizedEvents = normalizeActivityEvents(
            events.map((event) => ({
                ...event,
                id: buildActivityEventId(),
            }))
        );
        if (normalizedEvents.length === 0) return;

        set((state) => ({
            // Newest-first, CAPPED. This array is persisted (serialized on every
            // library write) and held in memory forever — unbounded it grows with
            // every recording/import/edit until it dominates both. The cap keeps a
            // deep history for the Activity views while bounding the cost.
            activityEvents: [...normalizedEvents, ...state.activityEvents]
                .sort((a, b) => b.at - a.at)
                .slice(0, MAX_ACTIVITY_EVENTS),
        }));
    },

    updateWorkspace: (id, updates) => {
        set((state) => ({
            workspaces: state.workspaces.map((ws) => (ws.id === id ? { ...ws, ...updates } : ws)),
        }));
    },

    addReceivedFilesPackage: (title, received) => {
        // A loose-files parcel from Songnook Send: a received package holding
        // one "Files" collection that the caller then imports audio into. Never
        // touches the primary workspace (received packages can't become home).
        const workspaceId = genId("ws");
        const now = Date.now();
        // The one collection wears the parcel's name: it opens as the real
        // collection page, and "Files" told the receiver nothing.
        const collection = createCollection(workspaceId, title, null);
        set((state) => ({
            workspaces: [
                {
                    id: workspaceId,
                    title,
                    color: WORKSPACE_COLORS[now % WORKSPACE_COLORS.length],
                    collections: [collection],
                    ideas: [],
                    origin: "received" as const,
                    received,
                },
                ...state.workspaces,
            ],
        }));
        return { workspaceId, collectionId: collection.id };
    },

    adoptReceivedPackageInto: (packageId, targetWorkspaceId, targetParentCollectionId = null) => {
        // "Move to…" a destination: the package's collection(s) move into the
        // chosen workspace (top level, or under a collection) exactly as a
        // collection move does, then the emptied package is removed. The moved
        // ideas keep their audio — it is referenced from the destination now.
        const state = get();
        const pkg = state.workspaces.find((ws) => ws.id === packageId);
        if (!pkg || pkg.origin !== "received") return { ok: false, error: i18n.t("collectionErrors.packageNotFound"), collectionIds: [] };
        const topLevel = pkg.collections.filter((c) => !c.parentCollectionId);
        // Decide before touching anything: a collection that carries nested
        // collections can only move to the top level (sub-collections never
        // nest twice). Failing on the second of three collections would leave
        // a package half moved.
        if (
            targetParentCollectionId &&
            topLevel.some((collection) => pkg.collections.some((c) => c.parentCollectionId === collection.id))
        ) {
            return {
                ok: false,
                error: i18n.t("collectionErrors.topLevelMove"),
                collectionIds: [],
            };
        }
        // The sender's note goes where notes live on what is kept, before it moves.
        set((current) => ({
            workspaces: current.workspaces.map((ws) => (ws.id === packageId ? withSenderNote(ws) : ws)),
        }));
        const collectionIds: string[] = [];
        for (const collection of topLevel) {
            const result = get().moveCollection(collection.id, targetWorkspaceId, targetParentCollectionId);
            if (!result.ok) return { ok: false, error: result.error, collectionIds };
            collectionIds.push(collection.id);
        }
        // The emptied shell is no one's deletion; anything still inside it is kept.
        const shell = get().workspaces.find((workspace) => workspace.id === packageId);
        get().deleteWorkspace(packageId, { recentlyDeleted: (shell?.ideas.length ?? 0) > 0 });
        return { ok: true, collectionIds };
    },

    adoptReceivedWorkspace: (id) => {
        // "Move to my workspaces": the package becomes a plain personal
        // workspace — origin and provenance drop away, nothing else changes.
        set((state) => ({
            workspaces: state.workspaces.map((ws) =>
                ws.id === id && ws.origin === "received"
                    ? { ...withSenderNote(ws), origin: undefined, received: undefined }
                    : ws
            ),
        }));
    },

    markReceivedPackageOpened: (id) => {
        set((state) => {
            const target = state.workspaces.find((ws) => ws.id === id);
            // Idempotent: only the first open writes, so re-opening never persists.
            if (!target || target.origin !== "received" || !target.received || target.received.openedAt != null) {
                return state;
            }
            return {
                workspaces: state.workspaces.map((ws) =>
                    ws.id === id && ws.received
                        ? { ...ws, received: { ...ws.received, openedAt: Date.now() } }
                        : ws
                ),
            };
        });
    },

    deleteWorkspace: (id, opts) => {
        let audioUrisToDelete: string[] = [];
        let archiveUriToDelete: string | undefined;
        let kept: DeletedItem | null = null;
        set((state) => {
            const removedWorkspace = state.workspaces.find((ws) => ws.id === id);
            if (!removedWorkspace) return state;
            kept = opts?.recentlyDeleted === false ? null : captureDeletedWorkspace(state, id);
            const nextWorkspaces = ensureAtLeastOneActiveWorkspace(
                state.workspaces.filter((ws) => ws.id !== id)
            );
            const nextWorkspaceLastOpenedAt = { ...state.workspaceLastOpenedAt };
            delete nextWorkspaceLastOpenedAt[id];
            const nextCollectionLastOpenedAt = { ...state.collectionLastOpenedAt };
            removedWorkspace.collections.forEach((collection) => {
                delete nextCollectionLastOpenedAt[collection.id];
            });

            const removedIdeaIds = new Set(removedWorkspace.ideas.map((idea) => idea.id));
            const removedClipIds = new Set(
                removedWorkspace.ideas.flatMap((idea) => idea.clips.map((clip) => clip.id))
            );
            audioUrisToDelete = filterUnreferencedManagedAudioUris(
                collectManagedWorkspaceAudioUris(removedWorkspace),
                nextWorkspaces
            );
            archiveUriToDelete = removedWorkspace.archiveState?.archiveUri;

            // Deleting a whole workspace is an explicit bulk action — it can legitimately drop
            // the library to zero, or just take a large bite out of it, so authorize either way.
            authorizeIntentionalEmptyStateWrite(6);

            return {
                ...buildRuntimeCleanupPatch(state, {
                    nextWorkspaces,
                    removedWorkspaceIds: [id],
                    removedCollectionIds: removedWorkspace.collections.map((collection) => collection.id),
                    removedIdeaIds,
                    removedClipIds,
                }),
                workspaces: nextWorkspaces,
                primaryWorkspaceId: resolvePrimaryWorkspaceId(
                    nextWorkspaces,
                    state.primaryWorkspaceId
                ),
                workspaceLastOpenedAt: nextWorkspaceLastOpenedAt,
                collectionLastOpenedAt: nextCollectionLastOpenedAt,
                primaryCollectionIdByWorkspace: resolvePrimaryCollectionIdByWorkspace(
                    nextWorkspaces,
                    state.primaryCollectionIdByWorkspace
                ),
                activityEvents: state.activityEvents.filter((event) => event.workspaceId !== id),
                playlists: state.playlists.map((playlist) => ({
                    ...playlist,
                    items: playlist.items.filter((item) => item.workspaceId !== id),
                })),
                ...(kept ? { recentlyDeleted: [kept, ...state.recentlyDeleted] } : null),
            };
        });
        // Durably commit the metadata change before trashing files, so a crash can never
        // leave persisted metadata pointing at moved/removed audio. A Restore that landed
        // meanwhile keeps its files (re-checked at trash time).
        void persistAppStoreSnapshot(get())
            .then(() => {
                const live = get().workspaces;
                const restored = live.some((workspace) => workspace.id === id);
                return Promise.all([
                    deleteManagedAudioUris(filterUnreferencedManagedAudioUris(audioUrisToDelete, live)),
                    restored ? undefined : deleteManagedArchiveUri(archiveUriToDelete),
                ]);
            })
            .catch((error) => {
                console.warn("[DataSafety] Workspace media deletion skipped because metadata was not durable.", error);
            });
        const keptItem = kept as DeletedItem | null;
        return keptItem ? [keptItem.id] : [];
    },

    archiveWorkspace: (id, isArchived) => {
        set((state) => {
            const spaces = state.workspaces.map((ws) => (ws.id === id ? { ...ws, isArchived } : ws));
            // if we archive the active one, pick the first workspace of your own
            let activeId = state.activeWorkspaceId;
            if (id === activeId && isArchived) {
                activeId = firstWritableWorkspaceId(spaces);
            }
            const fallbackWorkspaceId = firstWritableWorkspaceId(spaces);
            return {
                workspaces: spaces,
                activeWorkspaceId: activeId,
                primaryWorkspaceId: resolvePrimaryWorkspaceId(spaces, state.primaryWorkspaceId),
                primaryCollectionIdByWorkspace: resolvePrimaryCollectionIdByWorkspace(
                    spaces,
                    state.primaryCollectionIdByWorkspace
                ),
                lastUsedWorkspaceId:
                    isArchived && state.lastUsedWorkspaceId === id
                        ? fallbackWorkspaceId
                        : state.lastUsedWorkspaceId,
            };
        });
    },

    ideasFilter: "all",
    setIdeasFilter: (v) => set({ ideasFilter: v }),
    ideasTagFilter: [],
    setIdeasTagFilter: (v) => set({ ideasTagFilter: v }),
    ideasSort: "newest",
    ideasGroup: "date",
    setIdeasGroup: (v) => set({ ideasGroup: v }),
    setIdeasSort: (v) => set({ ideasSort: v }),

    primaryFilter: "all",
    setPrimaryFilter: (v) => set({ primaryFilter: v }),
    primarySort: "newest",
    setPrimarySort: (v) => set({ primarySort: v }),
    setIdeasHidden: (collectionId, ideaIds, hidden) => {
        const nextIdeaIds = Array.from(new Set(ideaIds));
        if (nextIdeaIds.length === 0) return;

        set((state) => {
            const ownerId = writableCollectionOwner(state.workspaces, collectionId, "hide");
            if (!ownerId) return state;
            const hideIdSet = new Set(nextIdeaIds);

            return {
                workspaces: state.workspaces.map((workspace) => {
                    if (workspace.id !== ownerId) return workspace;
                    const collectionIdeas = workspace.ideas.filter((idea) => idea.collectionId === collectionId);

                    return {
                        ...workspace,
                        collections: workspace.collections.map((collection) => {
                            if (collection.id !== collectionId) return collection;
                            const prevState = normalizeWorkspaceIdeasListState(collection.ideasListState, collectionIdeas);
                            const hiddenIdeaIds = hidden
                                ? Array.from(new Set([...prevState.hiddenIdeaIds, ...nextIdeaIds]))
                                : prevState.hiddenIdeaIds.filter((id) => !hideIdSet.has(id));
                            return {
                                ...collection,
                                ideasListState: {
                                    ...prevState,
                                    hiddenIdeaIds,
                                },
                            };
                        }),
                    };
                }),
            };
        });
    },
    setTimelineDaysHidden: (collectionId, days, hidden) => {
        const nextDays = normalizeHiddenDays(days);
        if (nextDays.length === 0) return;

        set((state) => {
            const ownerId = writableCollectionOwner(state.workspaces, collectionId, "hide days");
            if (!ownerId) return state;

            return {
                workspaces: state.workspaces.map((workspace) => {
                    if (workspace.id !== ownerId) return workspace;
                    const collectionIdeas = workspace.ideas.filter((idea) => idea.collectionId === collectionId);

                    return {
                        ...workspace,
                        collections: workspace.collections.map((collection) => {
                            if (collection.id !== collectionId) return collection;
                            const prevState = normalizeWorkspaceIdeasListState(collection.ideasListState, collectionIdeas);
                            // Folding adds the days; unfolding removes exactly those
                            // days, so a wider fold around them shrinks, never vanishes.
                            return {
                                ...collection,
                                ideasListState: {
                                    ...prevState,
                                    hiddenDays: hidden
                                        ? addHiddenDays(prevState.hiddenDays, nextDays)
                                        : removeHiddenDays(prevState.hiddenDays, nextDays),
                                },
                            };
                        }),
                    };
                }),
            };
        });
    },
    showAllHidden: (collectionId) => {
        set((state) => {
            const ownerId = writableCollectionOwner(state.workspaces, collectionId, "show all");
            if (!ownerId) return state;
            return {
                workspaces: state.workspaces.map((workspace) => {
                    if (workspace.id !== ownerId) return workspace;
                    return {
                        ...workspace,
                        collections: workspace.collections.map((collection) => {
                            if (collection.id !== collectionId) return collection;
                            const prev = collection.ideasListState;
                            if (!prev || (prev.hiddenIdeaIds.length === 0 && prev.hiddenDays.length === 0)) {
                                return collection;
                            }
                            return {
                                ...collection,
                                ideasListState: { hiddenIdeaIds: [], hiddenDays: [] },
                            };
                        }),
                    };
                }),
            };
        });
    },

    setClipManualSortOrder: (ideaId, orderedClipIds) => {
        set((state) => {
            const { workspaces } = state;
            const ownerId = ideaOwnerWorkspaceId(workspaces, ideaId);
            if (!ownerId) return state;
            if (!isWritableWorkspaceId(workspaces, ownerId)) {
                warnReadOnlyWrite("clip order", ownerId);
                return state;
            }
            const orderMap = new Map(orderedClipIds.map((id, index) => [id, index]));
            return {
                workspaces: workspaces.map((ws) =>
                    ws.id !== ownerId
                        ? ws
                        : {
                              ...ws,
                              ideas: ws.ideas.map((idea) =>
                                  idea.id !== ideaId
                                      ? idea
                                      : {
                                            ...idea,
                                            clips: idea.clips.map((clip) =>
                                                orderMap.has(clip.id)
                                                    ? { ...clip, manualSortOrder: orderMap.get(clip.id)! }
                                                    : clip
                                            ),
                                        }
                              ),
                          }
                ),
            };
        });
    },

    updateIdeas: (updater, options) => {
        let written = true;
        set((state) => {
            const { activeWorkspaceId, workspaces } = state;
            const targetWorkspaceId = options?.workspaceId ?? activeWorkspaceId;
            const target = targetWorkspaceId ? workspaces.find((ws) => ws.id === targetWorkspaceId) : undefined;
            if (!target) {
                written = false;
                return state;
            }
            if (!options?.allowReadOnly && isReadOnlyWorkspace(target)) {
                warnReadOnlyWrite("updateIdeas", target.id);
                written = false;
                return state;
            }

            const now = Date.now();
            const nextWorkspaces = workspaces.map((ws) =>
                    ws.id === targetWorkspaceId
                        ? (() => {
                            const prevIdeas = ws.ideas;
                            const prevIdeaMap = new Map(prevIdeas.map((idea) => [idea.id, idea]));
                            // Collections whose MEMBERSHIP changed (idea added, removed or
                            // moved) — the only thing their list state depends on.
                            const touchedCollectionIds = new Set<string>();
                            const seenIds = new Set<string>();
                            const nextIdeas = updater(prevIdeas).map((idea) => {
                                seenIds.add(idea.id);
                                const prevIdea = prevIdeaMap.get(idea.id);
                                // Untouched ideas keep their identity: stored ideas are already
                                // normalized (hydration and every write normalize), and a fresh
                                // object per idea per edit re-rendered the whole library and
                                // stamped every sketch "active now" (2026-09-21).
                                if (idea === prevIdea) return prevIdea;
                                const normalized = normalizeIdea(idea);
                                if (!prevIdea) {
                                    touchedCollectionIds.add(normalized.collectionId);
                                    return normalized;
                                }
                                if (prevIdea.collectionId !== normalized.collectionId) {
                                    touchedCollectionIds.add(prevIdea.collectionId);
                                    touchedCollectionIds.add(normalized.collectionId);
                                }
                                if (options?.preserveActivity) return normalized;
                                // "Updated" means the idea's content changed — one rule
                                // for clips and sketches (founder, 2026-10-12). Moves,
                                // bookmarks, groups, mix re-renders, hydrated metadata
                                // and the like pass through here without stamping.
                                if (!ideaWorkChanged(prevIdea, normalized)) return normalized;
                                if (normalized.lastActivityAt > prevIdea.lastActivityAt) return normalized;
                                return { ...normalized, lastActivityAt: now };
                            });
                            for (const prevIdea of prevIdeas) {
                                if (!seenIds.has(prevIdea.id)) touchedCollectionIds.add(prevIdea.collectionId);
                            }

                            // Nothing changed: keep the workspace (and so the whole state)
                            // identical, and no subscriber is notified at all.
                            if (
                                touchedCollectionIds.size === 0 &&
                                nextIdeas.length === prevIdeas.length &&
                                nextIdeas.every((idea, index) => idea === prevIdeas[index])
                            ) {
                                return ws;
                            }

                            return {
                                ...ws,
                                ideas: nextIdeas,
                                collections:
                                    touchedCollectionIds.size === 0
                                        ? ws.collections
                                        : ws.collections.map((collection) =>
                                              touchedCollectionIds.has(collection.id)
                                                  ? {
                                                        ...collection,
                                                        ideasListState: normalizeWorkspaceIdeasListState(
                                                            collection.ideasListState,
                                                            nextIdeas.filter((idea) => idea.collectionId === collection.id)
                                                        ),
                                                    }
                                                  : collection
                                          ),
                            };
                        })()
                        : ws
                );
            return nextWorkspaces.every((ws, index) => ws === workspaces[index])
                ? state
                : { workspaces: nextWorkspaces };
        });
        return written;
    },

    addIdea: (title, collectionId) => {
        // The collection's own workspace, not the active one: a collection page shows
        // the route's workspace, and a sketch started there used to land in another
        // workspace where no collection showed it (data-safety audit 08-R1).
        const workspaceId = writableCollectionOwner(get().workspaces, collectionId, "new sketch");
        if (!workspaceId) return null;
        const id = `idea-${Date.now()}`;
        const now = Date.now();
        const newProject: SongIdea = {
            id,
            title,
            notes: "",
            status: "seed",
            completionPct: 0,
            kind: "project",
            collectionId,
            clips: [],
            lyrics: createEmptyProjectLyrics(),
            createdAt: now,
            lastActivityAt: now,
            isDraft: true,
        };
        if (!get().updateIdeas((p) => [newProject, ...p], { workspaceId })) return null;
        get().markRecentlyAdded([id]);
        return id; // Return ID so caller can select it
    },

    quickRecordIdea: (title, collectionId) => {
        // Same rule as addIdea: the take lands in the collection it was recorded from.
        const workspaceId = writableCollectionOwner(get().workspaces, collectionId, "record");
        if (!workspaceId) return null;
        const id = `idea-${Date.now()}`;
        const now = Date.now();
        const written = get().updateIdeas((p) => [
            {
                id,
                title,
                notes: "",
                status: "clip",
                completionPct: 0,
                kind: "clip",
                collectionId,
                clips: [],
                createdAt: now,
                lastActivityAt: now,
            },
            ...p,
        ], { workspaceId });
        if (!written) return null;
        get().markRecentlyAdded([id]);
        return id;
    },

    addClipVersion: (targetIdeaId, override) => {
        const owner = locateIdea(get().workspaces, targetIdeaId);
        if (!owner) return;
        const targetIdea = owner.idea;
        const parentClip = override?.parentClipId
            ? targetIdea.clips.find((clip) => clip.id === override.parentClipId) ?? null
            : null;

        const title = parentClip
            ? genChildClipTitle(targetIdea.clips, parentClip)
            : genRootClipTitle(targetIdea.clips);

        const clip: ClipVersion = {
            id: `clip-${Date.now()}`,
            title,
            isTitleAutoGenerated: true,
            notes: "",
            createdAt: Date.now(),
            isPrimary: targetIdea.clips.length === 0,
            parentClipId: override?.parentClipId,
            audioUri: override?.audioUri,
            durationMs: override?.durationMs,
            waveformPeaks: override?.waveformPeaks,
            tags: parentClip?.tags?.length ? [...parentClip.tags] : undefined,
        };

        const written = get().updateIdeas(
            (p) =>
                p.map((i) => {
                    if (i.id !== targetIdeaId) return i;
                    return { ...i, clips: [clip, ...i.clips] };
                }),
            { workspaceId: owner.workspace.id }
        );
        if (!written) return;
        get().markRecentlyAdded([clip.id]);
    },

    addPlaylist: (title) => {
        const now = Date.now();
        const playlistId = buildPlaylistId();
        const nextPlaylist: Playlist = {
            id: playlistId,
            title: title.trim() || i18n.t("defaults.untitledPlaylist"),
            createdAt: now,
            updatedAt: now,
            items: [],
        };

        set((state) => ({
            playlists: [nextPlaylist, ...state.playlists],
        }));

        return playlistId;
    },

    addItemsToPlaylist: (playlistId, items) => {
        if (items.length === 0) return;
        set((state) => {
            const now = Date.now();
            return {
                playlists: updateEntityList(state.playlists, playlistId, (playlist) => ({
                    ...playlist,
                    updatedAt: now,
                    items: [
                        ...playlist.items,
                        ...items.map((item, index) => ({
                            ...item,
                            id: `${buildPlaylistItemId()}-${index}`,
                            addedAt: now + index,
                        })),
                    ],
                })),
            };
        });
    },

    reorderPlaylistItems: (playlistId, orderedItemIds) => {
        set((state) => ({
            playlists: updateEntityList(state.playlists, playlistId, (playlist) => ({
                ...playlist,
                updatedAt: Date.now(),
                items: reorderByIds(playlist.items, orderedItemIds),
            })),
        }));
    },

    removePlaylistItem: (playlistId, playlistItemId) => {
        set((state) => ({
            playlists: updateEntityList(state.playlists, playlistId, (playlist) => ({
                ...playlist,
                updatedAt: Date.now(),
                items: playlist.items.filter((item) => item.id !== playlistItemId),
            })),
        }));
    },

    // Unlike songbook/setlist rename, a blank playlist rename is a full no-op.
    renamePlaylist: (playlistId, title) => {
        const nextTitle = title.trim();
        if (!nextTitle) return;
        set((state) => ({
            playlists: updateEntityList(state.playlists, playlistId, (playlist) => ({
                ...playlist,
                title: nextTitle,
                updatedAt: Date.now(),
            })),
        }));
    },

    deletePlaylist: (playlistId, opts) => {
        const playlist = get().playlists.find((candidate) => candidate.id === playlistId);
        if (!playlist) return [];
        const kept = opts?.recentlyDeleted === false ? null : captureDeletedPlaylist(playlist);
        set((state) => ({
            playlists: state.playlists.filter((candidate) => candidate.id !== playlistId),
            ...(kept ? { recentlyDeleted: [kept, ...state.recentlyDeleted] } : null),
        }));
        return kept ? [kept.id] : [];
    },

    addSongbook: (title) => {
        const now = Date.now();
        const id = buildSongbookId();
        set((state) => ({
            songbooks: [
                { id, title: title.trim() || i18n.t("defaults.untitledChartBook"), createdAt: now, updatedAt: now, items: [] },
                ...state.songbooks,
            ],
        }));
        return id;
    },

    addItemsToSongbook: (songbookId, items) => {
        if (items.length === 0) return;
        set((state) => {
            const now = Date.now();
            return {
                songbooks: updateEntityList(state.songbooks, songbookId, (songbook) => {
                    // The same chart (idea + kind + version) can arrive twice — a
                    // repeat "Add to songbook" or collector pass — and would then
                    // duplicate in shares. Keep the first copy.
                    const seen = new Set(
                        songbook.items.map((item) => `${item.ideaId}:${item.kind}:${item.versionId ?? ""}`)
                    );
                    const fresh = items.filter((item) => {
                        const key = `${item.ideaId}:${item.kind}:${item.versionId ?? ""}`;
                        if (seen.has(key)) return false;
                        seen.add(key);
                        return true;
                    });
                    if (fresh.length === 0) return songbook;
                    return {
                        ...songbook,
                        updatedAt: now,
                        items: [
                            ...songbook.items,
                            ...fresh.map((item, index) => ({
                                ...item,
                                id: `${buildSongbookItemId()}-${index}`,
                                addedAt: now + index,
                            })),
                        ],
                    };
                }),
            };
        });
    },

    reorderSongbookItems: (songbookId, orderedItemIds) => {
        set((state) => ({
            songbooks: updateEntityList(state.songbooks, songbookId, (songbook) => ({
                ...songbook,
                updatedAt: Date.now(),
                items: reorderByIds(songbook.items, orderedItemIds),
            })),
        }));
    },

    removeSongbookItem: (songbookId, songbookItemId) => {
        set((state) => ({
            songbooks: updateEntityList(state.songbooks, songbookId, (songbook) => ({
                ...songbook,
                updatedAt: Date.now(),
                items: songbook.items.filter((item) => item.id !== songbookItemId),
            })),
        }));
    },

    renameSongbook: (songbookId, title) => {
        set((state) => ({
            songbooks: updateEntityList(state.songbooks, songbookId, (songbook) => ({
                ...songbook,
                updatedAt: Date.now(),
                title: title.trim() || songbook.title,
            })),
        }));
    },

    deleteSongbook: (songbookId, opts) => {
        const songbook = get().songbooks.find((candidate) => candidate.id === songbookId);
        if (!songbook) return [];
        const kept = opts?.recentlyDeleted === false ? null : captureDeletedSongbook(songbook);
        set((state) => ({
            songbooks: state.songbooks.filter((candidate) => candidate.id !== songbookId),
            ...(kept ? { recentlyDeleted: [kept, ...state.recentlyDeleted] } : null),
        }));
        return kept ? [kept.id] : [];
    },

    addSetlist: (title) => {
        const now = Date.now();
        const id = buildSetlistId();
        set((state) => ({
            setlists: [
                { id, title: title.trim() || i18n.t("defaults.untitledSetlist"), createdAt: now, updatedAt: now, entries: [] },
                ...state.setlists,
            ],
        }));
        return id;
    },

    addSetlistEntry: (setlistId, entry) => {
        const now = Date.now();
        set((state) => ({
            setlists: updateEntityList(state.setlists, setlistId, (setlist) => ({
                ...setlist,
                updatedAt: now,
                entries: [...setlist.entries, { ...entry, id: buildSetlistEntryId(), addedAt: now }],
            })),
        }));
    },

    updateSetlistEntry: (setlistId, entryId, patch) => {
        set((state) => ({
            setlists: updateEntityList(state.setlists, setlistId, (setlist) => ({
                ...setlist,
                updatedAt: Date.now(),
                entries: setlist.entries.map((entry) =>
                    entry.id === entryId ? { ...entry, ...patch } : entry
                ),
            })),
        }));
    },

    removeSetlistEntry: (setlistId, entryId) => {
        set((state) => ({
            setlists: updateEntityList(state.setlists, setlistId, (setlist) => ({
                ...setlist,
                updatedAt: Date.now(),
                entries: setlist.entries.filter((entry) => entry.id !== entryId),
            })),
        }));
    },

    reorderSetlistEntries: (setlistId, orderedEntryIds) => {
        set((state) => ({
            setlists: updateEntityList(state.setlists, setlistId, (setlist) => ({
                ...setlist,
                updatedAt: Date.now(),
                entries: reorderByIds(setlist.entries, orderedEntryIds),
            })),
        }));
    },

    renameSetlist: (setlistId, title, description) => {
        set((state) => ({
            setlists: updateEntityList(state.setlists, setlistId, (setlist) => ({
                ...setlist,
                updatedAt: Date.now(),
                title: title.trim() || setlist.title,
                // Only the details sheet passes a description; a bare rename keeps it.
                ...(description === undefined ? {} : { description: description.trim() || undefined }),
            })),
        }));
    },

    deleteSetlist: (setlistId, opts) => {
        const setlist = get().setlists.find((candidate) => candidate.id === setlistId);
        if (!setlist) return [];
        const kept = opts?.recentlyDeleted === false ? null : captureDeletedSetlist(setlist);
        set((state) => ({
            setlists: state.setlists.filter((candidate) => candidate.id !== setlistId),
            ...(kept ? { recentlyDeleted: [kept, ...state.recentlyDeleted] } : null),
        }));
        return kept ? [kept.id] : [];
    },

    deleteIdea: (ideaId, opts) => {
        // Nothing inside a parcel or an archive is deleted item by item: a parcel goes
        // whole (Delete) or is kept (Keep). A stray id must never delete there.
        const owner = locateIdea(get().workspaces, ideaId);
        if (owner && isReadOnlyWorkspace(owner.workspace)) {
            warnReadOnlyWrite("delete", owner.workspace.id);
            return [];
        }
        let audioUrisToDelete: string[] = [];
        const keptItems =
            owner && opts?.recentlyDeleted !== false
                ? captureDeletedIdeas(get(), owner.workspace.id, [owner.idea])
                : [];
        set((state) => {
            let removedIdea: SongIdea | undefined;
            const nextWorkspaces = state.workspaces.map((workspace) => {
                const nextIdeas = workspace.ideas.filter((idea) => {
                    if (idea.id === ideaId) {
                        removedIdea = idea;
                        return false;
                    }
                    return true;
                });
                if (nextIdeas.length === workspace.ideas.length) {
                    return workspace;
                }
                return normalizeWorkspaceCollectionVisibility({
                    ...workspace,
                    ideas: nextIdeas,
                });
            });

            if (!removedIdea) {
                return state;
            }
            const removedIdeaSnapshot = removedIdea;

            const removedClipIds = new Set(
                removedIdeaSnapshot.clips.map((clip: ClipVersion) => clip.id)
            );
            audioUrisToDelete = filterUnreferencedManagedAudioUris(
                collectManagedIdeaAudioUris(removedIdeaSnapshot),
                nextWorkspaces
            );

            if (countTotalIdeas(nextWorkspaces) === 0) {
                // This explicitly preserves the intentional "delete my final idea" case.
                authorizeIntentionalEmptyStateWrite(6);
            }

            return {
                ...buildRuntimeCleanupPatch(state, {
                    nextWorkspaces,
                    removedIdeaIds: [ideaId],
                    removedClipIds,
                }),
                workspaces: nextWorkspaces,
                activityEvents: state.activityEvents.filter((event) => event.ideaId !== ideaId),
                playlists: state.playlists.map((playlist) => ({
                    ...playlist,
                    items: playlist.items.filter((item) => item.ideaId !== ideaId),
                })),
                ...(keptItems.length > 0 ? { recentlyDeleted: [...keptItems, ...state.recentlyDeleted] } : null),
            };
        });
        // Durably commit the metadata change before trashing files, so a crash cannot erase
        // media before the persisted model has forgotten the idea. The files wait in the
        // trash as long as the record; a Restore that landed meanwhile keeps them.
        void persistAppStoreSnapshot(get())
            .then(() => deleteManagedAudioUris(filterUnreferencedManagedAudioUris(audioUrisToDelete, get().workspaces)))
            .catch((error) => {
                console.warn("[DataSafety] Media deletion skipped because metadata was not durable.", error);
            });
        return get().recentlyDeleted.some((item) => item.id === keptItems[0]?.id) ? keptItems.map((item) => item.id) : [];
    },
    };
};

export { normalizeActivityEvents };
