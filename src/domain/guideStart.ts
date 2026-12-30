import { Platform } from "react-native";

/** More than this is a stall or a bad reading, not a settling player. */
const MAX_SHIFT_MS = 80;

/**
 * How far to trust the second reading of when the song started under a layer: ms later
 * than the first (negative: earlier). Android's player gives its first positions before its
 * clock has settled; the one two seconds in is what the layer was really played against.
 */
export function trustedGuideStartShiftMs(shiftMs: number | null, platform: string = Platform.OS): number {
  if (platform !== "android" || shiftMs == null || !Number.isFinite(shiftMs)) return 0;
  return Math.abs(shiftMs) <= MAX_SHIFT_MS ? Math.round(shiftMs) : 0;
}
