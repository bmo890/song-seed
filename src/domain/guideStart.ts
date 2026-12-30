/** More than this is a stall, not a settling player. */
const MAX_SHIFT_MS = 250;
/** A reading that took longer than this to come back says nothing about when it was true. */
const MAX_READ_MS = 12;

export type PositionReading = { askedAt: number; answeredAt: number; positionMs: number };

/** For the diagnostic log only. It used to place Android layers, and made them later: two
 *  layers lined up by ear came out 160 and 52 ms late with it, 48 and 36 without (2026-12-30).
 *  When the song started, from several readings of where it is: the middle one of those that
 *  came back at once. Null when the phone was too busy to say. */
export function steadyStartEpochMs(readings: readonly PositionReading[]): number | null {
  const starts = readings
    .filter((r) => r.answeredAt - r.askedAt <= MAX_READ_MS)
    .map((r) => (r.askedAt + r.answeredAt) / 2 - r.positionMs)
    .sort((a, b) => a - b);
  return starts.length >= 3 ? starts[Math.floor(starts.length / 2)] : null;
}

/**
 * The cut at the head was worked out from the best word there was on when the microphone
 * began, which a take with no count-in asks for ~150 ms in, often before the phone has said.
 * This is how much further into the file the song really starts, once it has.
 */
export function lateCaptureStartMs(usedEpochMs: number | null, nativeEpochMs: number | null): number {
  if (usedEpochMs == null || nativeEpochMs == null) return 0;
  const shift = usedEpochMs - nativeEpochMs;
  return Math.abs(shift) <= MAX_SHIFT_MS ? Math.round(shift) : 0;
}
