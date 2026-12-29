/**
 * The library's data version (11-M1, 2026-11-02). BUMP IT with every persisted-shape
 * change (a new field, a reshaped one, a new enum value) — the key-set test in
 * state/__tests__/storeVersion.test.ts fails until you do. It is what lets a build
 * refuse a backup "made by a newer SongNook", and hydrate newer data read-only instead
 * of stripping it on its next write (useStore migrate).
 *
 *   12  2026-07-10 … 2026-11-01 (frozen while ~13 additive changes shipped)
 *   13  2026-11-02 folded date groups as calendar days (hiddenDays fromDay/toDay),
 *       Recently deleted (recentlyDeleted, its own persisted row)
 *   14  2026-11-16 the metronome page's practice pattern (metronomePractice) and its
 *       switch (metronomePracticeOn) and the visual cue's dots and screen flash
 *       (metronomeVisualDots, metronomeScreenFlash); folded
 *       into 14 before 14 left the test phones
 *   15  2026-11-17 the practice mode (metronomePracticeMode: your pattern or Random)
 *       and how much Random silences (metronomeRandomSilence)
 *   16  2026-11-22 the stereo recording setting (recordInStereo)
 *   17  2026-12-26 a clip not listened to yet (clip.unheard), when an idea was last
 *       placed by hand (idea.placedAt), what lists are grouped by (ideasGroup),
 *       when a sketch became a song (idea.finishedAt), an idea's photo (idea.photo)
 *   18  2026-12-28 where a take was recorded, by name (clip.place); 2026-12-29 a
 *       collection's built-in cover (collection.cover), folded in before 18 left the
 *       simulator
 */
export const STORE_VERSION = 18;

/** The oldest backup data version Merge accepts: sanitizing on hydrate covers 12 → 14. */
export const MERGE_MIN_STORE_VERSION = 12;

/** Stored data written by a newer build than this one. */
export function isNewerStoreVersion(version: number | undefined, current: number = STORE_VERSION): boolean {
    return typeof version === "number" && Number.isFinite(version) && version > current;
}

/** Whether Merge can fold a backup of this data version into the current library. */
export function canMergeStoreVersion(
    version: number,
    current: number = STORE_VERSION,
    oldest: number = MERGE_MIN_STORE_VERSION
): boolean {
    return version <= current && version >= Math.min(oldest, current);
}
