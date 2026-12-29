import type { MetronomeMeterId } from "./domain/metronome";
import type { TempoMap } from "./domain/tempoMap";
import type { SharedValue } from "react-native-reanimated";

export type IdeaStatus = "seed" | "sprout" | "stem" | "song" | "clip";

export type Note = {
  id: string;
  title: string;
  body: string;
  createdAt: number;
  updatedAt: number;
  isPinned: boolean;
  /** Direction of the authored note, independent of app UI language. Mirrors
   * LyricsVersion — "auto" (default) can guess wrong on mixed-script notes. */
  textDirection?: ContentDirection;
};

/** "Word Ladder" is a Jeff Tweedy-style writing exercise: name a job/role and a
 * room/location, then list the verbs that job does (column A) and the nouns
 * found in that room (column B). Pairing the two columns sparks odd, unplanned
 * lyric collisions. Lives in the global Lyrics Notebook alongside Notes, not
 * attached to a song unless the writer chooses to send a line on. */
export type WordLadderWord = {
  id: string;
  text: string;
};

export type WordLadderPairing = {
  id: string;
  columnAWordId: string;
  columnBWordId: string;
  locked: boolean;
};

/** The exercise runs as a linear wizard following Tweedy's method: list words,
 * pair them, write a loose first draft from the pairs, then revise it into
 * something worth keeping. "setup" is a one-time gate that freezes the seeds. */
/** "setup" is the Verbs step (the job and its verbs; the key predates the
 *  split), "nouns" the place and its nouns, kept apart so one list can't lean
 *  on the other (2026-10-17). */
export type WordLadderStep = "setup" | "nouns" | "pairs" | "draft" | "revise";

export type WordLadderExercise = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** Wizard position; "setup" until the writer commits their seeds + words. */
  step: WordLadderStep;
  /** The job/role whose verbs fill column A — e.g. "doctor", "thief". */
  roleSeed: string;
  /** The room/location whose nouns fill column B — e.g. "kitchen", "chapel". */
  placeSeed: string;
  columnA: WordLadderWord[];
  columnB: WordLadderWord[];
  pairings: WordLadderPairing[];
  /** Steps whose help has already been opened — so the help affordance can
   * highlight on a step's first visit, then recede to a quiet link. */
  seenHelpSteps: WordLadderStep[];
  /** Pairing ids the writer has crossed off as "used" while drafting. */
  usedSparkIds: string[];
  /** The loose, unjudged first draft written from the pairs. */
  draft: string;
  /** The tightened rewrite — what gets saved as lyrics. */
  revision: string;
  /** The Lyric Pad page this spark was last sent to (a copy; the spark stays).
   *  Was set by the old Save, which also deleted the spark (until 2026-10-17). */
  savedLyricId?: string;
  /** The words that send put on that page: a later send can tell whether the page
   *  was written on since, and never replaces those words without asking. */
  savedLyricBody?: string;
  /** When the writer finished the spark. A finished spark stays in Lyric Spark
   *  and can be reopened; sending to the Lyric Pad is a separate step. */
  finishedAt?: number;
};

// ── Cut-Up Spark ─────────────────────────────────────────────────────────────
/** A second Lyrics Spark exercise, after Jeff Tweedy's cut-up technique (How to
 * Write One Song, 2020): take something already written, slice it into moveable
 * chunks, rearrange them like cut-out paper strips to find unexpected phrase
 * relationships, then rebuild a fresh draft. Lives in the global Lyrics Notebook
 * alongside Notes and Word Ladders; not attached to a song unless sent on. */
export type CutUpChunkMode = "phrase" | "line" | "word" | "custom";

export type CutUpChunk = {
  id: string;
  text: string;
  /** Character span in the source text this chunk was cut from (reference only;
   * approximate after manual splits/merges). */
  sourceStartIndex: number;
  sourceEndIndex: number;
  included: boolean;
  locked?: boolean;
  createdAt: number;
  updatedAt: number;
};

/** A chunk placed on the cut-out board. References a chunk by id; may carry a
 * light text edit (textOverride), be locked against shuffles, or be removed —
 * kept for restore rather than deleted outright. */
export type CutUpBoardItem = {
  id: string;
  chunkId: string;
  textOverride?: string;
  order: number;
  /** Position on the Arrange table: `x` in px from the leading edge, `y` the
   * ruled-line (band) index the scrap sits on. Scraps sharing a band read as one
   * draft line (by x); an empty band between scraps is a blank line. */
  x?: number;
  y?: number;
  locked?: boolean;
  removed?: boolean;
};

/** Wizard position: paste/choose a source, cut it into chunks, rearrange them on
 * the board, then rebuild and edit the draft. */
export type CutUpStep = "source" | "chunk" | "board" | "draft";

export type CutUpSpark = {
  id: string;
  type: "cut-up";
  title: string;
  createdAt: number;
  updatedAt: number;
  /** Wizard position; resumes here on reopen. */
  step: CutUpStep;
  sourceText: string;
  sourceLyricId?: string;
  sourceSongId?: string;
  sourceLyricVersionId?: string;
  chunkMode: CutUpChunkMode;
  /** Cut seams for the seam-based Cut surface: seam `s` (1..words-1) sits before
   * word `s` and, when present here, marks a chunk boundary. Undefined until the
   * writer first enters the Cut step (seeded from the source's phrase breaks). */
  cutSeams?: number[];
  chunks: CutUpChunk[];
  boardItems: CutUpBoardItem[];
  /** The rebuilt + edited draft; preserved alongside the chunks. */
  assembledDraftText: string;
  /** The Lyric Pad page this spark was last sent to (a copy; the spark stays).
   *  Was set by the old Save, which also deleted the spark (until 2026-10-17). */
  savedLyricId?: string;
  /** The words that send put on that page: a later send can tell whether the page
   *  was written on since, and never replaces those words without asking. */
  savedLyricBody?: string;
  /** When the writer finished the spark. A finished spark stays in Lyric Spark
   *  and can be reopened; sending to the Lyric Pad is a separate step. */
  finishedAt?: number;
  /** Steps whose help has already been opened — highlight on first visit. */
  seenHelpSteps: CutUpStep[];
};

// ── Magpie Spark ─────────────────────────────────────────────────────────────
/** A third Lyrics Spark exercise, after Jeff Tweedy's "stealing words from a
 * book" prompt (How to Write One Song, 2020): open a real book to a random page,
 * hum a melody, and pocket the words and phrases that sound good against it — then
 * compile the collected fragments into a fresh lyric. Named "Magpie" for the bird
 * that gathers what catches its eye. Lives in the global Lyrics Notebook alongside
 * Notes, Word Ladders, and Cut-Ups; not attached to a song unless sent on. */
export type MagpieStep = "page" | "build";

/** Which language's public-domain library Magpie draws from: English (Project
 * Gutenberg) or Hebrew (Project Ben-Yehuda). */
export type MagpieLanguage = "en" | "he" | "es" | "de" | "pt";

/** Which public-domain library a Magpie page was pulled from. */
export type MagpieSource = "gutenberg" | "benyehuda";

/** The public-domain book a page is pulled from. For Gutenberg, `textUrl` is a
 * plain-text file we Range-fetch a page from; for Ben-Yehuda the passage is
 * fetched whole via the worker and `textUrl` just references the source page. */
export type MagpieBook = {
  /** Gutenberg id as a string, a "by-*" id for Ben-Yehuda, or "bundled-*". */
  id: string;
  title: string;
  author: string;
  textUrl: string;
  /** Which library this came from; absent on legacy sparks (treat as gutenberg). */
  source?: MagpieSource;
  /** Small cover thumbnail (Gutenberg only; Ben-Yehuda has none — see the credit
   * block's tonal placeholder). */
  thumbnailUrl?: string;
  /** Canonical page for the work, for the source credit / click-through. */
  sourceUrl?: string;
};

/** A word or phrase pocketed from a page. Carries provenance (which book) and the
 * text as originally pocketed, so a later edit (e.g. a tense change) can show what
 * it came from. */
export type MagpieFragment = {
  id: string;
  /** Current text — may have been edited on the build step. */
  text: string;
  /** The text exactly as pocketed from the page; `text` differs once edited. */
  originalText: string;
  bookTitle: string;
  bookAuthor: string;
  order: number;
  createdAt: number;
  /** Where it sits on the page it was taken from, so that page keeps its words
   *  marked. Dropped once the fragment is reshaped on the build step. */
  source?: MagpieFragmentSource;
};

/** A page (`page` = magpiePageKey of its text) and the word indices taken from it. */
export type MagpieFragmentSource = { page: string; words: number[] };

export type MagpieSpark = {
  id: string;
  type: "magpie";
  title: string;
  createdAt: number;
  updatedAt: number;
  /** Wizard position: pluck words from the page, then build a draft. */
  step: MagpieStep;
  /** The book the current page belongs to; null until the first page loads. */
  book: MagpieBook | null;
  /** The trimmed passage currently on screen (persisted so it survives reopen). */
  pageText: string;
  /** The growing pile — persists across new pages and new books. */
  fragments: MagpieFragment[];
  /** The compiled + edited draft, preserved alongside the fragments. */
  draft: string;
  /** Which language's shelf to draw from, set from the word-tools language when
   * the spark is made. Defaults to "en" (legacy sparks have no field). "he"
   * draws from Project Ben-Yehuda. */
  language: MagpieLanguage;
  /** Retired 2026-11-09 (founder: curated shelves only); kept so old sparks and
   *  backups still read. Nothing draws from the whole library any more. */
  wholeLibrary: boolean;
  /** The Lyric Pad page this spark was last sent to (a copy; the spark stays).
   *  Was set by the old Save, which also deleted the spark (until 2026-10-17). */
  savedLyricId?: string;
  /** The words that send put on that page: a later send can tell whether the page
   *  was written on since, and never replaces those words without asking. */
  savedLyricBody?: string;
  /** When the writer finished the spark. A finished spark stays in Lyric Spark
   *  and can be reopened; sending to the Lyric Pad is a separate step. */
  finishedAt?: number;
  /** Steps whose help has already been opened — highlight on first visit. */
  seenHelpSteps: MagpieStep[];
  /** Fragment ids the writer has dropped into the draft at least once — a soft
   * "used" tally shown on the build-step palette. Not bound to the draft text
   * (so free editing never invalidates it); cleared per-scrap by the writer. */
  usedFragmentIds: string[];
};

export type BluetoothMonitoringCalibration = {
  routeKey: string;
  routeLabel: string;
  /** Ear-measured latency of the MEDIA PLAYER pipeline (guide/master playback path).
   *  Historically the only measured number; ExoPlayer buffering makes it much larger
   *  than the click path on many devices. */
  offsetMs: number;
  /** Ear-measured latency of the METRONOME CLICK pipeline (raw audio track path).
   *  Absent on calibrations saved before the two-pass flow — resolvers fall back. */
  clickOffsetMs?: number;
  /** OS-reported output latency at the moment this calibration was taken. BT sink
   *  latency renegotiates per connection; storing the contemporaneous OS number lets
   *  resolvers apply the ear-measured values as a BIAS on top of the CURRENT OS report,
   *  so per-connection drift tracks automatically instead of staling the calibration. */
  osOutputAtCalibrationMs?: number;
  /** How the taps were timed. "touchDown" = the moment the finger met the glass, stamped
   *  on the touch thread (2026-10-18). Absent = an older calibration timed on the finger's
   *  LIFT on the JS thread, which read every delay ~60–150 ms high; the recorder asks for
   *  those to be redone. */
  tapTiming?: "touchDown";
  updatedAt: number;
};

export type EditActionType = "keep" | "remove";

export type EditRegion = {
  id: string;
  startMs: number;
  endMs: number;
  type: EditActionType;
};

export type ChordRoot = "A" | "B" | "C" | "D" | "E" | "F" | "G";
export type ChordAccidental = "natural" | "sharp" | "flat";

/** A chord anchored to a position in a lyric line. `chord` is the rendered
 * display text (e.g. "C♯m7/G♯") and `at` is the character index it sits above —
 * both kept for backward compatibility. The optional structured fields let the
 * picker rebuild/edit the chord without re-parsing the display string. */
export type ChordPlacement = {
  id: string;
  /** Display text, e.g. "Cmaj7". */
  chord: string;
  /** Character index in the lyric line this chord is anchored above. */
  at: number;
  /** Grapheme-cluster anchor used by Unicode lyrics; `at` remains for old backups. */
  graphemeAt?: number;
  /** Structured parts (optional; absent on legacy chords typed as free text). */
  root?: ChordRoot;
  accidental?: ChordAccidental;
  quality?: string;
  extension?: string;
  bassRoot?: ChordRoot;
  bassAccidental?: ChordAccidental;
  customSuffix?: string;
  wordIndex?: number;
  createdAt?: number;
  updatedAt?: number;
};

/** A reusable chord saved/used within a single song, surfaced as quick-insert
 * buttons. Not a global favourites system. */
export type SongChordPaletteItem = {
  id: string;
  displayText: string;
  root?: ChordRoot;
  accidental?: ChordAccidental;
  quality?: string;
  extension?: string;
  bassRoot?: ChordRoot;
  bassAccidental?: ChordAccidental;
  customSuffix?: string;
  useCount?: number;
  lastUsedAt?: number;
};

/** A single bar in a block chord chart — usually one or two chord symbols.
 * `chords` holds display strings (e.g. "Cmaj7", "A7"). */
export type ChordSheetMeasure = {
  id: string;
  chords: string[];
};

/** A block in a chord chart. `kind: "text"` is a free-form prose block (its
 * `text` is shown instead of bars) — used for spoken-word parts, structure notes,
 * etc. between musical sections. Anything else is a normal measure block. The
 * field is optional so legacy charts (all measure blocks) deserialize unchanged. */
export type ChordSheetSection = {
  id: string;
  label: string;
  measures: ChordSheetMeasure[];
  notes: string;
  kind?: "section" | "text";
  text?: string;
};

/** A standalone "real book"-style chord chart for a song: ordered blocks of
 * measures, separate from the lyric-anchored chord chart. */
export type ChordSheet = {
  sections: ChordSheetSection[];
  updatedAt: number;
};

export type LyricsLine = {
  id: string;
  text: string;
  chords: ChordPlacement[];
};

export type LyricsDocument = {
  lines: LyricsLine[];
};

export type ContentDirection = "auto" | "ltr" | "rtl";

export type LyricsVersion = {
  id: string;
  createdAt: number;
  updatedAt: number;
  /** Direction of the authored lyric document, independent of the app UI language. */
  textDirection?: ContentDirection;
  document: LyricsDocument;
};

export type ProjectLyrics = {
  versions: LyricsVersion[];
};

export type PracticeMarker = {
  id: string;
  label: string;
  atMs: number;
  /** Optional free-text note ("try minor IV here"). */
  note?: string;
};

export type ClipSectionKind =
  | "intro"
  | "verse"
  | "prechorus"
  | "chorus"
  | "bridge"
  | "solo"
  | "outro"
  | "custom";

/** A labelled span of a clip's structure (verse, chorus, …). Each section has an explicit
 *  start and end; sections never overlap but may leave gaps between them. `color` is only
 *  set for custom sections (presets derive their colour from the kind). Legacy sections
 *  stored without `endMs` are backfilled on load (see normalizeSections). */
export type ClipSection = {
  id: string;
  startMs: number;
  endMs: number;
  label: string;
  kind: ClipSectionKind;
  color?: string;
};

export type MusicalMode = "major" | "minor";

/** Cached result of offline tempo detection for a clip. Schema 1 also stored an
 * unreliable key estimate; the nullable key fields remain for persisted-data compatibility. */
export type ClipAnalysis = {
  schemaVersion: number;
  analyzedAt: number;
  /** Legacy schema-1 tonal centre. New analysis always stores null. */
  key: string | null;
  mode: MusicalMode | null;
  /** Legacy schema-1 confidence. New analysis always stores 0. */
  keyConfidence: number;
  /** Detected tempo (BPM), rounded. null when inconclusive. */
  bpm: number | null;
  /** 0..1 — confidence that the detected global pulse is real. Added in schema 2. */
  bpmConfidence?: number;
  /** 0..1 — how steady the tempo is; gates the steady click / count-in. */
  bpmSteadiness: number;
  /** Next-best pulse candidate, commonly a half/double-tempo interpretation. */
  bpmAlternative?: number | null;
  /** Set once the user confirms or overrides the suggestion. */
  confirmed?: boolean;
};

/** How a clip's recording grid was established. */
export type RecordingGridSource = "metronome" | "detected" | "manual";

/** The beat grid a take was recorded against. Snapshotted from the metronome at the
 *  moment recording started, so the tempo/meter a take belongs to survives the global
 *  metronome settings changing later, travels with the clip through archive/share, and
 *  presets the metronome when the user returns to overdub or re-record. */
export type RecordingGrid = {
  /** Tempo/meter of segment 1. REQUIRED and always mirrors `tempoMap.segments[0]` when a
   *  map is present, so every reader built before tempo maps keeps working untouched. */
  bpm: number;
  meterId: MetronomeMeterId;
  /** Full musical timebase when the take has tempo/meter changes. Absent = the constant
   *  bpm/meterId grid above (bridge via `gridTempoMap()`, never read segments directly). */
  tempoMap?: TempoMap;
  /** How the bar was FELT (pulse counts, e.g. [3, 2] for 5/4). Snapshotted from the
   *  metronome's grouping so overdubs and the playback click accent the same beats the
   *  take was played to. Absent = the meter's default grouping. */
  grouping?: number[];
  /** Per-pulse click weights when the feel can't be described by the grouping
   *  alone — rests ("in two" in 6/8) or a custom pattern. Absent = derive from
   *  the grouping. Same length as the meter's pulses. */
  accentPattern?: number[];
  /** Count-in bars used for this take (0 = none). Kept for re-record parity. */
  countInBars: number;
  /** Whether the click sounded through the take (vs count-in only). */
  clickThroughTake: boolean;
  /** ms from file t=0 to the first downbeat of the grid. null = unknown (takes recorded
   *  before downbeat measurement existed). Becomes 0 by construction once recordings are
   *  trimmed to the downbeat. */
  firstDownbeatMs: number | null;
  /** Set when something invalidated the grid mid-take (audio route change, interruption):
   *  the grid is trustworthy only up to this take position. Absent = valid throughout. */
  gridValidToMs?: number;
  source: RecordingGridSource;
};

/** Tone is a set of EQ flags encoded canonically — "neutral", one flag ("low-cut"),
 *  or a "+"-joined combination ("low-cut+hi-cut+mid-boost"); legacy singles
 *  "warm"/"bright" remain valid. Parse/format via domain/overdub tone helpers. */
export type ClipOverdubTonePreset = string;

export type ClipOverdubRootSettings = {
  gainDb: number;
  tonePreset: ClipOverdubTonePreset;
};

export type ClipOverdubStem = {
  id: string;
  title: string;
  audioUri?: string;
  gainDb: number;
  offsetMs: number;
  tonePreset: ClipOverdubTonePreset;
  isMuted: boolean;
  durationMs?: number;
  waveformPeaks?: number[];
  recordingGrid?: RecordingGrid;
  createdAt: number;
  /** Where the layer was placed when it was recorded (or merged): what "Original"
   *  returns to. Absent on layers saved before 2026-10-22. */
  recordedOffsetMs?: number;
  /** Accent hex stamped when the stem is created (well-spaced hue rotation). Kept as
   *  data and carried by archives; the lanes draw in ink, so nothing shows it today.
   *  Absent on stems saved before this field existed. */
  color?: string;
};

export type ClipOverdubState = {
  root?: ClipOverdubRootSettings;
  stems: ClipOverdubStem[];
  renderedMixUri?: string;
  renderedMixDurationMs?: number;
  renderedMixWaveformPeaks?: number[];
  lastRenderedAt?: number;
};

/** Practice settings a musician chose to keep with a take (the player's Keep
 *  switches, 2026-10-24: one per drawer, so the pitch can stay while the loop
 *  goes). A part is present only while its Keep is on; absent altogether, the
 *  take opens neutral. The take's own level and tone are not here; they always
 *  live on `overdub.root`. */
export type ClipKeptPractice = {
  /** The Sound drawer: speed, pitch, click. */
  sound?: {
    pitchSemitones: number;
    playbackRate: number;
    clickEnabled: boolean;
  };
  /** The Loop drawer: count-in, and the loop's region when the loop was on. */
  loop?: {
    countIn: "off" | "3s" | "1b" | "2b";
    region?: { startMs: number; endMs: number };
  };
};

export type ClipVersion = {
  id: string;
  title: string;
  /** True when the title was auto-generated (naming system) and has not been manually edited.
   *  Used to decide which child clips to offer renaming when a parent is renamed. */
  isTitleAutoGenerated?: boolean;
  notes: string;
  createdAt: number;
  importedAt?: number;
  sourceCreatedAt?: number;
  isPrimary: boolean;
  parentClipId?: string;
  /** Time this clip was attached to its current lineage parent. Falls back to createdAt for older clips. */
  parentAssignedAt?: number;
  audioUri?: string;
  sourceAudioUri?: string;
  durationMs?: number;
  waveformPeaks?: number[];
  /** Set once background analysis has given up on this clip (a file past the detailed
   *  cap, or one whose container gives a duration but won't decode). Signals the launch
   *  backfill to stop re-enqueuing it forever; the clip keeps its sub-resolution
   *  placeholder so an interactive player-open decode can still heal a transient failure.
   *  Cleared whenever real (full-resolution) peaks land. */
  detailedWaveformUnavailable?: boolean;
  editRegions?: EditRegion[];
  tags?: string[];
  isBookmarked?: boolean;
  practiceMarkers?: PracticeMarker[];
  sections?: ClipSection[];
  analysis?: ClipAnalysis;
  recordingGrid?: RecordingGrid;
  /** The lyrics version current when this take was recorded — the page that was
   *  actually sung from. Absent on takes from before stamping existed and on
   *  imports; readers fall back to the latest version. */
  lyricsVersionId?: string;
  manualSortOrder?: number;
  overdub?: ClipOverdubState;
  keptPractice?: ClipKeptPractice;
  /** Recorded here and never played back yet (Revisit's Unheard). Set when a take is
   *  saved, dropped once it has been listened to (services/heardTracker) or placed by
   *  hand. Absent on imports and on everything recorded before the app counted. */
  unheard?: true;
  /** Where the take was recorded, when the musician asked for that (domain/places). */
  place?: RecordedPlace;
};

/** A place by name only: never a position. At least one of the two is there. */
export type RecordedPlace = {
  /** Neighbourhood. */
  area?: string;
  city?: string;
};

export type CustomTagDefinition = {
  key: string;
  label: string;
  color: string;
};

export type ClipGroup = {
  id: string;
  name: string;
  collapsed: boolean;
  createdAt: number;
  updatedAt: number;
};

/** An idea's photo (domain/ideaPhoto.ts): two managed files, a small square for
 *  lists and a larger copy for the player. */
export type IdeaPhoto = {
  uri: string;
  thumbUri: string;
  addedAt: number;
};

export type SongIdea = {
  id: string;
  title: string;
  notes: string;
  status: IdeaStatus;
  completionPct: number;
  kind: "project" | "clip";
  collectionId: string;
  clips: ClipVersion[];
  lyrics?: ProjectLyrics;
  /** Chords saved/used within this song, surfaced as quick-insert buttons. */
  chordPalette?: SongChordPaletteItem[];
  /** Standalone block chord chart (real-book style) for this song. */
  chordSheet?: ChordSheet;
  customTags?: CustomTagDefinition[];
  clipGroups?: ClipGroup[];
  clipGroupAssignments?: Record<string, string>;
  /** The sketch's planned beat grid (tempo/meter + programmed changes). The PLAN future
   *  takes record against — each take still freezes its own `recordingGrid` snapshot at
   *  record start, and editing this never rewrites existing takes. */
  songGrid?: TempoMap;
  songGridUpdatedAt?: number;
  /** True while the title is still machine-supplied (an auto timestamp, or the
   *  filename an import arrived with) and the musician has not named it.
   *  Renaming sets this false. Drives the earned-serif rule. */
  isTitleAutoGenerated?: boolean;
  createdAt: number;
  importedAt?: number;
  sourceCreatedAt?: number;
  lastActivityAt: number;
  isDraft?: boolean;
  /** This draft sketch IS a clip idea mid-conversion ("Make sketch"): discarding
   *  it turns the idea back into that clip, in place. Cleared on save. */
  draftFromClipIdea?: boolean;
  /** The clip that was primary before "Make sketch" made the first one primary,
   *  so Discard restores the clip exactly. Cleared on save. */
  draftClipPrimaryId?: string;
  isBookmarked?: boolean;
  /** When the musician last placed this idea by hand: moved, filed, kept or shelved.
   *  Absent = it is still where it landed (what the Sorting Table walks). */
  placedAt?: number;
  /** When a sketch last became a song. Recorded from 2026-12-26 on: absent on a song
   *  finished before that, and cleared when it goes back to an earlier stage. */
  finishedAt?: number;
  /** A sketch's photo. Loose clips show none (domain/ideaPhoto shownPhotoOf). */
  photo?: IdeaPhoto;
};

export type PlaybackQueueItem = {
  ideaId: string;
  clipId: string;
  /** Items sharing a groupId move together when the queue shuffles — the
   *  parts of one setlist song stay one song (see domain/queueShuffle). */
  groupId?: string;
};
export type PlayerTarget = PlaybackQueueItem | null;
export type InlineTarget = { ideaId: string; clipId: string } | null;
export type LyricsAutoscrollMode = "off" | "follow" | "manual";
export type LyricsAutoscrollState = {
  mode: LyricsAutoscrollMode;
  currentTimeMs: number;
  durationMs: number;
  activeLineId?: string | null;
};

export type IdeasTimelineMetric = "created" | "updated";

export type ActivityMetric = "created" | "updated";
export type ActivitySource =
  | "recording"
  | "import"
  | "song-save"
  | "lyrics-save"
  | "audio-edit"
  | "history-seed";
export type ActivityIdeaKind = "song" | "clip";

export type ActivityEvent = {
  id: string;
  at: number;
  workspaceId: string;
  collectionId: string;
  ideaId: string;
  ideaKind: ActivityIdeaKind;
  ideaTitle: string;
  clipId?: string | null;
  metric: ActivityMetric;
  source: ActivitySource;
};

/** A folded date group, stored as the local calendar days it covered when it
 *  was folded ("YYYY-MM-DD", inclusive), never as a relative label: "Today"
 *  hidden on 7 Oct stays 7 Oct. Older builds stored `dayStartTs` (the group's
 *  moving start); `domain/hiddenDayGroups.ts` migrates it on load (07-H1). */
export type IdeasHiddenDay = {
  metric: IdeasTimelineMetric;
  fromDay: string;
  toDay: string;
};

export type IdeasListState = {
  hiddenIdeaIds: string[];
  hiddenDays: IdeasHiddenDay[];
};

export type WorkspaceHiddenDay = IdeasHiddenDay;
export type WorkspaceIdeasListState = IdeasListState;

export type WorkspaceArchiveState = {
  schemaVersion: number;
  archivedAt: number;
  archiveUri: string;
  packageSizeBytes: number;
  originalAudioBytes: number;
  originalMetadataBytes: number;
  archivedMetadataBytes: number;
  savingsBytes: number;
  audioFileCount: number;
  missingFileCount: number;
  /** Set when the package was moved off-device (Files/Drive) and the local copy deleted.
   *  Restoring then prompts the user to pick the package file. */
  offloadedAt?: number;
  /** File name the package was saved under, shown when asking for it back. */
  offloadedFileName?: string;
};

export type Collection = {
  id: string;
  title: string;
  description?: string;
  workspaceId: string;
  parentCollectionId?: string | null;
  createdAt: number;
  updatedAt: number;
  ideasListState: IdeasListState;
  /** The person's own cover, like an album's: the same two files an idea's photo has. */
  photo?: IdeaPhoto;
  /** The built-in cover under it, by name (domain/collectionCovers.ts). */
  cover?: string;
};

/** What a shared SongNook file declares itself to be — stamped at export in
 *  the archive manifest's `share` block, trusted over any inference. */
export type ShareKind =
  | "setlist"
  | "playlist"
  | "songbook"
  | "sketch"
  | "collection"
  | "workspace"
  | "clips"
  | "library";

/** Provenance for a received package (a workspace with origin "received"). */
export type ReceivedMeta = {
  /** Sender-typed display name (v1 trust level — like an email "From" line). */
  senderName: string | null;
  /** Reserved: filled once accounts exist; enables verified senders. */
  senderUserId: string | null;
  /** Transfer-service id; dedupe key so re-opening a link can't duplicate. */
  transferId: string | null;
  receivedAt: number;
  shareKind: ShareKind;
  shareTitle: string;
  /** When the recipient first opened the package. Absent = still "new" (the
   *  drawer's Received badge counts these). */
  openedAt?: number;
  /** The note the sender typed on the Send sheet. Shown at the door; on Keep it
   *  moves to where notes live on the kept thing (domain/receivedParcel). */
  message?: string;
  /** The name of the sender's workspace this came from, as they had it. Keep
   *  offers your workspace of that name (domain/receivedParcel senderHome). */
  fromWorkspaceTitle?: string;
};

export type Workspace = {
  id: string;
  title: string;
  description?: string;
  color?: string;
  avatarKey?: number;
  isArchived?: boolean;
  archiveState?: WorkspaceArchiveState;
  collections: Collection[];
  ideas: SongIdea[];
  ideasListState?: WorkspaceIdeasListState;
  /** Absent = "personal" (the user's own creative work). "received" = a
   *  snapshot someone sent (a package; never shown among personal workspaces).
   *  "shared" is reserved for future co-owned synced workspaces. */
  origin?: "personal" | "received" | "shared";
  /** Present when origin is "received". */
  received?: ReceivedMeta;
  /** The workspace this one is a copy of, across phones (a kept parcel, a
   *  restored backup). Absent = it is the original. Lets a later parcel from the
   *  same workspace find its way home, even after a rename. */
  sourceWorkspaceId?: string;
};

export type WorkspaceStartupPreference = "primary" | "last-used";
export type WorkspaceListOrder = "last-worked" | "least-recent" | "title-az" | "title-za";
export type BackupReminderFrequency = "off" | "weekly" | "monthly" | "quarterly";

export type PlaylistItemKind = "song" | "clip";

export type PlaylistItem = {
  id: string;
  kind: PlaylistItemKind;
  workspaceId: string;
  collectionId: string;
  ideaId: string;
  clipId?: string | null;
  addedAt: number;
};

export type Playlist = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  items: PlaylistItem[];
  /** Present when this playlist arrived from someone else — see Songbook. */
  received?: ReceivedMeta;
};

/** A chart collected into a global Songbook. References its source song live
 * (by id) rather than snapshotting — exports produce the self-contained copy. */
export type SongbookItemKind = "lyricChart" | "chordChart";

export type SongbookItem = {
  id: string;
  kind: SongbookItemKind;
  workspaceId: string;
  ideaId: string;
  /** The lyric version for a lyricChart; chordChart uses the song's chordSheet. */
  versionId?: string;
  addedAt: number;
};

/** A global, cross-workspace collection of lyric/chord charts. */
export type Songbook = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  items: SongbookItem[];
  /** Present when this songbook arrived from someone else (Songnook Send or a
   *  shared file): Compilations tags it "from <sender>" and can hide it. */
  received?: ReceivedMeta;
};

/** One song in a setlist, trimmed to just what the band needs: the chosen clips
 * and charts from that song (no version history/lineage). */
export type SetlistEntry = {
  id: string;
  workspaceId: string;
  ideaId: string;
  /** Clip ids to include (e.g. main mix + an isolated bass part). */
  clipIds: string[];
  /** Lyric version ids whose charts to include. */
  lyricVersionIds: string[];
  /** Whether to include the song's standalone chord chart. */
  includeChordSheet: boolean;
  /** Whether to include the song's notes in the packaged folder. Optional for
   *  backward compatibility with persisted entries; absent = false. */
  includeSongNotes?: boolean;
  addedAt: number;
};

/** An ordered, shareable set of songs (clips + charts) for a gig/rehearsal. */
export type Setlist = {
  id: string;
  title: string;
  /** A note for the set itself — the venue, the night, what to remember. */
  description?: string;
  createdAt: number;
  updatedAt: number;
  entries: SetlistEntry[];
  /** Present when this setlist arrived from someone else — see Songbook. */
  received?: ReceivedMeta;
};

export type InlinePlayerSnapshot = {
  inlineTarget: InlineTarget;
  inlinePosition: number;
  inlineDuration: number;
  isInlinePlaying: boolean;
};

/**
 * The inline preview's VISUAL clock — position straight from the audio engine as
 * shared values, bypassing React. The store's inlinePositionMs commits once per
 * displayed second (by design: a React commit mid-animation unglues Skia from the
 * views above it), which is far too coarse for a playhead. Surfaces that draw the
 * playhead read these on the UI thread instead.
 */
export type InlinePlayerClock = {
  sharedPositionMs: SharedValue<number>;
  sharedDurationMs: SharedValue<number>;
  sharedIsPlaying: SharedValue<boolean>;
  /** Move the visual playhead NOW (scrub release) and ignore the engine's stale
   *  "where I came from" reports until it lands there. */
  setDisplayPositionMs: (ms: number) => void;
};

/** One card a preview can move to: the clip a list's card would play. */
export type InlinePreviewNeighbour = { ideaId: string; clip: ClipVersion };
/** The list a preview was started from, in the order it is shown, read when a
 *  headset or the lock screen asks for next / previous. */
export type InlinePreviewNeighbours = () => InlinePreviewNeighbour[];

export type InlinePlayerControls = {
  getSnapshot: () => InlinePlayerSnapshot;
  /** Stable for the provider's lifetime — safe to hand to leaf renderers. */
  clock: InlinePlayerClock;
  toggleInlinePlayback: (
    ideaId: string,
    clip: ClipVersion,
    neighbours?: InlinePreviewNeighbours
  ) => Promise<void>;
  beginInlineScrub: () => Promise<void>;
  endInlineScrub: (ms: number) => Promise<void>;
  cancelInlineScrub: () => Promise<void>;
  seekInline: (ms: number) => Promise<void>;
  /** `awaitPause: false` resolves once the preview's state is cleared, without
   *  waiting on the native pause — for a caller that is about to open the player. */
  resetInlinePlayer: (options?: { awaitPause?: boolean }) => Promise<void>;
};

export type IdeasFilter = "all" | "clips" | "projects" | "bookmarked";
export type IdeaSort =
  | "newest"
  | "oldest"
  | "updated-newest"
  | "updated-oldest"
  | "title-az"
  | "title-za"
  | "duration-long"
  | "duration-short"
  | "completion-high"
  | "completion-low";

/**
 * @description Type definition for the clipboard content. This is a type, not a component.
 */
export type ClipClipboard = {
  mode: "copy" | "move";
  itemType: "clip" | "project" | "mixed";
  sourceWorkspaceId: string;
  sourceCollectionId?: string;
  sourceIdeaId?: string;
  clipIds: string[];
  from: "list" | "project";
};

/** What a Recently deleted record holds (decision A, 2026-11-02). */
export type DeletedItemKind =
  | "idea"
  | "takes"
  | "collection"
  | "workspace"
  | "setlist"
  | "songbook"
  | "playlist"
  | "note"
  | "spark";

/** One entry a delete took out of a compilation, with where it stood. */
export type DeletedListEntry<T> = { listId: string; index: number; entry: T };

export type DeletedSpark =
  | { tool: "wordLadder"; record: WordLadderExercise }
  | { tool: "cutUp"; record: CutUpSpark }
  | { tool: "magpie"; record: MagpieSpark };

/**
 * A deleted thing kept whole for 30 days: the record with every id intact, and
 * what pointed at it (activity, playlist, chart book and setlist entries, its
 * hidden state), so Restore puts it back as it was. Its audio waits in the media
 * trash at least as long (services/managedMedia TRASH_RETENTION_MS).
 */
export type DeletedItem = {
  id: string;
  kind: DeletedItemKind;
  title: string;
  deletedAt: number;
  /** The workspace it lived in (idea, takes, collection, workspace). */
  workspaceId?: string;
  /** idea: its collection. collection: its parent (null = top level). */
  collectionId?: string | null;
  /** takes: the sketch they came from. */
  ideaId?: string;
  ideas?: SongIdea[];
  collections?: Collection[];
  workspace?: Workspace;
  clips?: ClipVersion[];
  /** Ideas that were hidden in their collection's list. */
  hiddenIdeaIds?: string[];
  activityEvents?: ActivityEvent[];
  playlistItems?: DeletedListEntry<PlaylistItem>[];
  songbookItems?: DeletedListEntry<SongbookItem>[];
  setlistEntries?: DeletedListEntry<SetlistEntry>[];
  /** workspace: its place in the list and its primary collection. */
  index?: number;
  primaryCollectionId?: string | null;
  setlist?: Setlist;
  songbook?: Songbook;
  playlist?: Playlist;
  note?: Note;
  spark?: DeletedSpark;
};
