import type { ClipOverdubRootSettings, ClipOverdubStem, ClipVersion, RecordingGrid, SongIdea } from "../types";
import type { NativeMixedRenderInput } from "../../modules/songnook-pitch-shift";
import { getMetronomeMeterPreset } from "./metronome";
import { fmtDuration } from "../utils";
import { hueToAccentHex } from "./workspaceTheme";
import { i18n } from "../i18n/instance";
import { signedNumberText } from "../i18n/direction";

export const OVERDUB_GAIN_MIN_DB = -24;
export const OVERDUB_GAIN_MAX_DB = 12;
/** The level knob's travel (Sound room, 2026-10-14): ±12 dB with a limiter after
 *  the lift. Persisted gains keep the wider legacy clamp above so an old stem at
 *  −20 is not silently changed; the knob pins at its end and the readout says −20. */
export const SOUND_LEVEL_MIN_DB = -12;
export const SOUND_LEVEL_MAX_DB = 12;
/** The knob's felt stops: a tick every 3 dB, a landing at flat. */
export const SOUND_LEVEL_DETENT_DB = 3;

export function clampSoundLevelDb(value: number) {
  return Math.max(SOUND_LEVEL_MIN_DB, Math.min(SOUND_LEVEL_MAX_DB, Math.round(value)));
}
export const DEFAULT_CLIP_OVERDUB_ROOT_SETTINGS: ClipOverdubRootSettings = {
  gainDb: 0,
  tonePreset: "neutral",
};

export function clampOverdubGainDb(value: number) {
  return Math.max(OVERDUB_GAIN_MIN_DB, Math.min(OVERDUB_GAIN_MAX_DB, Math.round(value)));
}

/** "Layer N" in the current language, N past every number already taken: counting
 *  layers named a second "Layer 2" after Layer 1 was removed. */
export function getDefaultOverdubStemTitle(clip: ClipVersion) {
  const stems = clip.overdub?.stems ?? [];
  let highest = stems.length;
  for (const stem of stems) {
    const match = stem.title.trim().match(/(\d+)$/);
    if (match && /^(layer|שכבה)\s/i.test(stem.title.trim())) {
      highest = Math.max(highest, Number(match[1]));
    }
  }
  return i18n.t("player.defaultLayerName", { number: highest + 1 });
}

// ── Layer colour ─────────────────────────────────────────────────────────────
// Each layer is stamped with an accent colour at creation — a golden-angle hue
// rotation (~137.5°) so consecutive layers land far apart on the wheel without
// tracking which hues are "taken". Kept as data (archives carry it); nothing draws
// it since the lanes went to ink (2026-10-22).
const OVERDUB_STEM_HUE_STEP = 137.5;
const OVERDUB_STEM_HUE_SEED = 18; // offsets the first layer off pure red

export function assignNextOverdubStemColor(existingStemCount: number): string {
  const hue = (OVERDUB_STEM_HUE_SEED + existingStemCount * OVERDUB_STEM_HUE_STEP) % 360;
  return hueToAccentHex(hue);
}

export function getClipOverdubRootSettings(clip: ClipVersion): ClipOverdubRootSettings {
  return {
    gainDb: clampOverdubGainDb(clip.overdub?.root?.gainDb ?? DEFAULT_CLIP_OVERDUB_ROOT_SETTINGS.gainDb),
    tonePreset: clip.overdub?.root?.tonePreset ?? DEFAULT_CLIP_OVERDUB_ROOT_SETTINGS.tonePreset,
  };
}

export function buildCombinedClipTitle(_idea: SongIdea, clip: ClipVersion) {
  return `${clip.title} Mix`;
}

// ── Tone flags ───────────────────────────────────────────────────────────────
// Tone is a SET of quick EQ switches under their real names (settled 2026-08-07),
// encoded canonically as flags joined by "+" in the order below — "low-cut+hi-cut" —
// with "neutral" standing for none. The single legacy values ("low-cut", and the never-
// surfaced "warm"/"bright") parse as themselves, so no stored data needs migrating.
// "low-boost" joined on 2026-10-14 (the Sound room's fourth key, for thin phone
// recordings); it and "low-cut" are one band's two directions, so they exclude
// each other. The order here is the persisted encoding's order, kept stable.
// "even" joined on 2026-11-22: gentle compression (Level's "Even" key, set by Auto on a
// rehearsal). It rides the same encoding so archives and backups carry it untouched;
// it is not a tone key, so the Tone group neither shows nor resets it.
// "hi-boost" joined the same day (founder: "yes add high boost"): a gentle lift of the top
// for a dull take (a phone in a pocket, across the room). It and "hi-cut" are the high
// band's two directions, so they exclude each other, as the low band's do.
// "mid-cut" joined on 2026-11-23 (founder: "should we have cut/boost for all lo mids and
// hi?"): a wide dip around 600 Hz, the boxy middle of a room recording. With it every band
// has both directions; it and "mid-boost" exclude each other like the other pairs.
export const OVERDUB_TONE_FLAGS = ["low-cut", "low-boost", "hi-cut", "mid-boost", "even", "hi-boost", "mid-cut"] as const;
export type OverdubToneFlag = (typeof OVERDUB_TONE_FLAGS)[number];
/** The keys' order in the Sound room's two-by-two bank: the low band's two
 *  directions on the first row, mid and high beneath. */
export const SOUND_TONE_KEY_ORDER: readonly OverdubToneFlag[] = ["low-cut", "low-boost", "mid-cut", "mid-boost", "hi-cut", "hi-boost"];
/** The tone keys as the drawer lays them out (2026-11-22): low to high, a band's two
 *  directions side by side in two columns (three were too tight for German's labels):
 *  cut on the left, boost on the right. */
export const SOUND_TONE_KEY_ROWS: readonly (readonly OverdubToneFlag[])[] = [
  ["low-cut", "low-boost"],
  ["mid-cut", "mid-boost"],
  ["hi-cut", "hi-boost"],
];
/**
 * The tone as three bands, each in one of three positions (2026-11-23, founder: "it's not
 * clear ... give me a better ui"): six loose keys read as a checklist; a band that is cut,
 * flat or boosted reads as what it is. The flags underneath are unchanged.
 */
export type ToneBand = "low" | "mid" | "high";
export type ToneBandPosition = "cut" | "flat" | "boost";
export const TONE_BANDS: readonly { band: ToneBand; cut: OverdubToneFlag; boost: OverdubToneFlag }[] = [
  { band: "low", cut: "low-cut", boost: "low-boost" },
  { band: "mid", cut: "mid-cut", boost: "mid-boost" },
  { band: "high", cut: "hi-cut", boost: "hi-boost" },
];

export function toneBandPosition(preset: string | undefined, band: ToneBand): ToneBandPosition {
  const flags = parseToneFlags(preset);
  const { cut, boost } = TONE_BANDS.find((entry) => entry.band === band)!;
  return flags.includes(cut) ? "cut" : flags.includes(boost) ? "boost" : "flat";
}

/** The one flag to toggle to move a band to `next`, or null when it is already there
 *  (lighting a direction puts out its opposite: `toggleToneFlag`). */
export function toneBandToggle(
  preset: string | undefined,
  band: ToneBand,
  next: ToneBandPosition
): OverdubToneFlag | null {
  const now = toneBandPosition(preset, band);
  if (now === next) return null;
  const { cut, boost } = TONE_BANDS.find((entry) => entry.band === band)!;
  if (next === "flat") return now === "cut" ? cut : boost;
  return next === "cut" ? cut : boost;
}

/** The keys a binary older than 2026-11-22 cannot play (its sound chain ignores them):
 *  hidden there, so an over-the-air update never shows a key that does nothing. */
export const SOUND_KEYS_NEEDING_NEW_CHAIN: readonly OverdubToneFlag[] = ["even", "hi-boost", "mid-cut"];

/** Flags that cannot both be on: the same band pulled two ways. */
const EXCLUSIVE_TONE_FLAGS: Record<OverdubToneFlag, OverdubToneFlag | null> = {
  "low-cut": "low-boost",
  "low-boost": "low-cut",
  "mid-boost": "mid-cut",
  "hi-cut": "hi-boost",
  even: null,
  "hi-boost": "hi-cut",
  "mid-cut": "mid-boost",
};

/** True once any tone flag is on: the tab's dot and the group's reset key. */
export function isTonePresetNeutral(preset: string | undefined): boolean {
  return parseToneFlags(preset).length === 0;
}

export function parseToneFlags(preset: string | undefined): OverdubToneFlag[] {
  if (!preset) {
    return [];
  }
  const parts = preset.split("+");
  return OVERDUB_TONE_FLAGS.filter((flag) => parts.includes(flag));
}

export function hasToneFlag(preset: string | undefined, flag: OverdubToneFlag): boolean {
  return parseToneFlags(preset).includes(flag);
}

/** Canonical encoding for a flag set: fixed order, "+"-joined, "neutral" for none. */
export function formatToneFlags(flags: readonly OverdubToneFlag[]): string {
  const ordered = OVERDUB_TONE_FLAGS.filter((flag) => flags.includes(flag));
  return ordered.length > 0 ? ordered.join("+") : "neutral";
}

export function toggleToneFlag(preset: string | undefined, flag: OverdubToneFlag): string {
  const flags = parseToneFlags(preset);
  if (flags.includes(flag)) {
    return formatToneFlags(flags.filter((candidate) => candidate !== flag));
  }
  // Lighting one direction of a band puts out the other.
  const excluded = EXCLUSIVE_TONE_FLAGS[flag];
  return formatToneFlags([...flags.filter((candidate) => candidate !== excluded), flag]);
}

/** Hydration guard: canonicalize whatever was persisted. Unknown values fall back to
 *  "neutral"; the legacy singles "warm"/"bright" survive untouched (old data, no UI). */
export function sanitizeTonePreset(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    return "neutral";
  }
  if (value === "neutral" || value === "warm" || value === "bright") {
    return value;
  }
  return formatToneFlags(parseToneFlags(value));
}

/**
 * The most layers one take carries (founder, 2026-10-17), an eight-track's worth.
 * Each layer makes the mix slower to rebuild and the stack harder to read on a
 * phone; at eight, Combine folds them into the take and layering starts again,
 * the way tracks were bounced on tape.
 */
export const MAX_LAYERS_PER_TAKE = 8;

/** How far a stem may be pulled EARLIER than the guide (negative offset = the mixer
 *  drops the first |offset| of the stem). Recording latency makes stems land late, so
 *  correction is usually in this direction; bounded so a runaway nudge can't silence
 *  the whole stem. */
export const MIN_CLIP_OVERDUB_STEM_OFFSET_MS = -2000;

/** Extra positive headroom past the "fits inside the master" bound. A typical overdub is
 *  the same length as its guide, which used to make the natural max 0 — no positive
 *  nudge at all. Pushing later may extend the stem past the master's end; the mix render
 *  already sizes its output to the longest input, so the tail simply plays out. */
export const MAX_EXTRA_CLIP_OVERDUB_STEM_OFFSET_MS = 2000;

export function getMinClipOverdubStemOffsetMs(stemDurationMs: number | undefined) {
  if (!Number.isFinite(stemDurationMs)) {
    return MIN_CLIP_OVERDUB_STEM_OFFSET_MS;
  }
  return Math.max(MIN_CLIP_OVERDUB_STEM_OFFSET_MS, -Math.round(stemDurationMs!));
}

export function getMaxClipOverdubStemOffsetMs(
  rootDurationMs: number | undefined,
  stemDurationMs: number | undefined
) {
  if (!Number.isFinite(rootDurationMs) || !Number.isFinite(stemDurationMs)) {
    return MAX_EXTRA_CLIP_OVERDUB_STEM_OFFSET_MS;
  }

  return (
    Math.max(0, Math.round(rootDurationMs!) - Math.round(stemDurationMs!)) +
    MAX_EXTRA_CLIP_OVERDUB_STEM_OFFSET_MS
  );
}

export function clampClipOverdubStemOffsetMs(
  nextOffsetMs: number,
  rootDurationMs: number | undefined,
  stemDurationMs: number | undefined
) {
  const maxOffsetMs = getMaxClipOverdubStemOffsetMs(rootDurationMs, stemDurationMs);
  const minOffsetMs = getMinClipOverdubStemOffsetMs(stemDurationMs);
  return Math.max(minOffsetMs, Math.min(maxOffsetMs, Math.round(nextOffsetMs)));
}

/** Punch points closer to the top than this record as a classic from-the-start layer —
 *  a sub-second punch is indistinguishable from "I just hit record". */
const MIN_PUNCH_IN_MS = 1000;

/** Bar length of a clip's tempo grid, or null when the clip has no usable grid. */
export function getRecordingGridBarMs(grid: RecordingGrid | null | undefined): number | null {
  if (!grid || !Number.isFinite(grid.bpm) || grid.bpm <= 0) {
    return null;
  }
  const pulsesPerBar = Math.max(1, getMetronomeMeterPreset(grid.meterId).pulsesPerBar);
  return (60000 / grid.bpm) * pulsesPerBar;
}

/**
 * Snap a requested punch-in point to the master's bar grid so the layer starts in the
 * pocket, not at a ragged scrub timestamp. Grid bars are anchored at the measured
 * firstDownbeatMs — no grid (or no measured downbeat) means no snapping, only clamping.
 * Returns 0 for punch points too close to the top (classic full-length layer).
 */
export function snapPunchInMsToGrid(
  requestedMs: number,
  grid: RecordingGrid | null | undefined,
  masterDurationMs?: number
): number {
  if (!Number.isFinite(requestedMs) || requestedMs <= 0) {
    return 0;
  }
  let snapped = Math.round(requestedMs);
  const barMs = getRecordingGridBarMs(grid);
  if (barMs != null && grid?.firstDownbeatMs != null) {
    const barsFromAnchor = Math.round((snapped - grid.firstDownbeatMs) / barMs);
    snapped = Math.round(grid.firstDownbeatMs + barsFromAnchor * barMs);
  }
  if (Number.isFinite(masterDurationMs) && masterDurationMs! > 0) {
    // A punch at/past the end records over nothing — pull it back inside the master.
    snapped = Math.min(snapped, Math.max(0, Math.round(masterDurationMs!) - MIN_PUNCH_IN_MS));
  }
  return snapped < MIN_PUNCH_IN_MS ? 0 : snapped;
}

/**
 * Where a layer's start falls inside the song's bar, in ms after the bar line.
 *
 * With the click on, the recorder starts the song so the start lands on a click bar
 * line. That keeps the song's beats on the click's only when the start is itself on one
 * of the song's bar lines; anywhere else the click ran up to half a bar off the song,
 * and a layer played to the click sat between the song's beats (founder, 2026-10-22).
 * Shifting the song's entry by this much puts the song's own bar lines on the click's.
 * 0 when the song has no measured downbeat (nothing to lock to).
 */
export function punchPhaseInBarMs(
  punchMs: number,
  grid: RecordingGrid | null | undefined,
  barMs: number | null | undefined
): number {
  if (!grid || grid.firstDownbeatMs == null || !barMs || !(barMs > 0) || !(punchMs > 0)) {
    return 0;
  }
  const phase = (((punchMs - grid.firstDownbeatMs) % barMs) + barMs) % barMs;
  // A start a hair before a bar line IS on it.
  return phase > barMs - 1 ? 0 : phase;
}

/**
 * A start chosen by dragging the recorder's guide: kept where it was put (the reel
 * already settles a drag that lands near a bar line onto it), only clamped. Forcing
 * every drag to the nearest bar moved a deliberate start, and near the top it
 * rounded to 0 and recorded from the beginning (founder, 2026-10-22).
 */
export function clampPunchInMs(requestedMs: number, masterDurationMs?: number): number {
  if (!Number.isFinite(requestedMs) || requestedMs <= 0) {
    return 0;
  }
  let ms = Math.round(requestedMs);
  if (Number.isFinite(masterDurationMs) && masterDurationMs! > 0) {
    ms = Math.min(ms, Math.max(0, Math.round(masterDurationMs!) - MIN_PUNCH_IN_MS));
  }
  return ms < MIN_PUNCH_IN_MS ? 0 : ms;
}

export function formatClipOverdubStemOffsetLabel(offsetMs: number) {
  if (!Number.isFinite(offsetMs) || offsetMs === 0) {
    return i18n.t("player.offsetInPlace");
  }
  // Second-scale offsets are punch-in placements — read as a song position, not a nudge.
  if (offsetMs >= MIN_PUNCH_IN_MS) {
    return i18n.t("player.offsetAt", { time: fmtDuration(offsetMs) });
  }
  const ms = Math.round(offsetMs);
  return i18n.t("player.offsetMs", { ms: signedNumberText(ms > 0 ? `+${ms}` : `${ms}`) });
}

/**
 * Headroom trim applied to EVERY input of an N-way mix, in dB. The native mixers SUM the
 * sources with no attenuation, so a master plus several similarly-hot layers saturates
 * and clips — heard on device as "booming"/overdrive once enough layers stack. Power-
 * preserving 1/√N scaling (−10·log10(N) dB) keeps the mix's overall energy comparable
 * to a single track while making the summed peaks fit: −3 dB at 2 inputs, −7.8 dB at 6.
 */
export function getMixHeadroomDb(inputCount: number): number {
  if (!Number.isFinite(inputCount) || inputCount <= 1) {
    return 0;
  }
  return -10 * Math.log10(inputCount);
}

export function buildClipOverdubMixInputs(clip: ClipVersion): NativeMixedRenderInput[] {
  const rootAudioUri = clip.audioUri;
  if (!rootAudioUri) {
    return [];
  }
  const rootSettings = getClipOverdubRootSettings(clip);
  const rootDurationMs = clip.durationMs;
  const activeStems = (clip.overdub?.stems ?? []).filter((stem) => stem.audioUri && !stem.isMuted);
  const headroomDb = getMixHeadroomDb(1 + activeStems.length);

  const inputs: NativeMixedRenderInput[] = [
    {
      inputUri: rootAudioUri,
      gainDb: rootSettings.gainDb + headroomDb,
      offsetMs: 0,
      tonePreset: rootSettings.tonePreset,
    },
  ];

  for (const stem of activeStems) {
    inputs.push({
      inputUri: stem.audioUri!,
      gainDb: clampOverdubGainDb(stem.gainDb) + headroomDb,
      offsetMs: clampClipOverdubStemOffsetMs(stem.offsetMs, rootDurationMs, stem.durationMs),
      tonePreset: stem.tonePreset,
    });
  }

  return inputs;
}

/** Gain for an input that only holds the mix's length: well under any playback floor. */
const SILENT_INPUT_DB = -120;

/**
 * Solo (founder, 2026-10-22): the soloed layers alone, as they sound in the mix.
 * Everything else is still an input, at SILENT_INPUT_DB, so the file has exactly the
 * mix's length and the reel, the readout and the end of the song never move; the
 * soloed layers keep the full mix's level and tone. A soloed layer plays even when
 * it is muted: soloing it is asking to hear it. TAKE_SOLO_ID among the ids is the take
 * itself, for the Line up page's "Song" (2026-12-30); the lanes never solo it.
 */
export const TAKE_SOLO_ID = "take";

export function buildSoloMixInputs(clip: ClipVersion, soloedIds: readonly string[]): NativeMixedRenderInput[] | null {
  const rootAudioUri = clip.audioUri;
  const stems = (clip.overdub?.stems ?? []).filter((stem) => !!stem.audioUri);
  const soloed = new Set(soloedIds);
  const takeHeard = soloed.has(TAKE_SOLO_ID);
  if (!rootAudioUri || (!takeHeard && !stems.some((stem) => soloed.has(stem.id)))) {
    return null;
  }
  const rootSettings = getClipOverdubRootSettings(clip);
  const heard = stems.filter((stem) => !stem.isMuted || soloed.has(stem.id));
  const headroomDb = getMixHeadroomDb(1 + heard.length);
  return [
    {
      inputUri: rootAudioUri,
      gainDb: takeHeard ? rootSettings.gainDb + headroomDb : SILENT_INPUT_DB,
      offsetMs: 0,
      tonePreset: takeHeard ? rootSettings.tonePreset : "neutral",
    },
    ...heard.map((stem) => ({
      inputUri: stem.audioUri!,
      gainDb: soloed.has(stem.id) ? clampOverdubGainDb(stem.gainDb) + headroomDb : SILENT_INPUT_DB,
      offsetMs: clampClipOverdubStemOffsetMs(stem.offsetMs, clip.durationMs, stem.durationMs),
      tonePreset: soloed.has(stem.id) ? stem.tonePreset : "neutral",
    })),
  ];
}

/**
 * What the Line up page needs to make its own light mix (domain/lineUpMix): how loud the
 * song and the layer are in the real one, and what has to be rendered first because only
 * the native mixer can make it (other layers, a tone).
 */
export type LineUpMixPlan = {
  takeGainDb: number;
  layerGainDb: number;
  /** The song with its other layers and tone, when it is more than the bare take. */
  backing: { inputs: NativeMixedRenderInput[]; gainDb: number } | null;
  /** The layer through its own tone, when it has one. */
  tonedLayer: NativeMixedRenderInput[] | null;
};

export function buildLineUpMixPlan(clip: ClipVersion, stemId: string): LineUpMixPlan | null {
  const stem = clip.overdub?.stems.find((candidate) => candidate.id === stemId);
  if (!clip.audioUri || !stem?.audioUri || !clip.overdub) return null;
  const rest = clip.overdub.stems.filter((other) => other.id !== stemId && other.audioUri && !other.isMuted);
  const root = getClipOverdubRootSettings(clip);
  const headroomDb = getMixHeadroomDb(2 + rest.length);
  const inputs =
    rest.length > 0 || !isTonePresetNeutral(root.tonePreset)
      ? buildClipOverdubMixInputs({ ...clip, overdub: { ...clip.overdub, stems: rest } })
      : null;
  return {
    takeGainDb: root.gainDb + headroomDb,
    layerGainDb: clampOverdubGainDb(stem.gainDb) + headroomDb,
    backing: inputs ? { inputs, gainDb: headroomDb - getMixHeadroomDb(1 + rest.length) } : null,
    tonedLayer: isTonePresetNeutral(stem.tonePreset)
      ? null
      : [{ inputUri: stem.audioUri, gainDb: 0, offsetMs: 0, tonePreset: stem.tonePreset }],
  };
}

/**
 * Merging layers into one (founder, 2026-10-18): a harmony sung in five short
 * spots becomes ONE "Harmony" layer. The merged layer starts where the earliest
 * picked layer starts; every picked layer is mixed in at its own place, with
 * its own level and tone baked in, so the take sounds the same before and after.
 * Headroom is taken only when picked layers actually overlap in time: fragments
 * that sit side by side keep their full level.
 */
export function buildMergeLayerInputs(
  stems: Pick<ClipOverdubStem, "audioUri" | "offsetMs" | "durationMs" | "gainDb" | "tonePreset">[]
): { startMs: number; inputs: NativeMixedRenderInput[] } {
  const usable = stems.filter((stem) => !!stem.audioUri);
  if (usable.length === 0) return { startMs: 0, inputs: [] };
  const startMs = Math.min(...usable.map((stem) => stem.offsetMs));
  const spans = usable
    .map((stem) => ({ start: stem.offsetMs, end: stem.offsetMs + Math.max(0, stem.durationMs ?? 0) }))
    .sort((a, b) => a.start - b.start);
  let overlapDepth = 1;
  for (let i = 0; i < spans.length; i += 1) {
    let depth = 1;
    for (let j = 0; j < spans.length; j += 1) {
      if (i !== j && spans[j].start < spans[i].end && spans[j].end > spans[i].start) depth += 1;
    }
    overlapDepth = Math.max(overlapDepth, depth);
  }
  const headroomDb = overlapDepth > 1 ? getMixHeadroomDb(overlapDepth) : 0;
  return {
    startMs,
    inputs: usable.map((stem) => ({
      inputUri: stem.audioUri!,
      gainDb: clampOverdubGainDb(stem.gainDb) + headroomDb,
      offsetMs: stem.offsetMs - startMs,
      tonePreset: stem.tonePreset,
    })),
  };
}
