import { Platform } from "react-native";
import { File } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import SongNookPitchShiftModule, { type NativeMixedRenderInput } from "../../modules/songnook-pitch-shift";
import type { ClipVersion } from "../types";
import { parseWavLayout, planWavHeadCut, WAV_HEADER_PROBE_BYTES } from "../domain/wavHeader";
import { persistLog } from "./persistLog";

/**
 * A layer that begins before the song has its head cut by the mixer. On Android that cut
 * made the layer late (founder, 2026-12-30): media3 forgets how many priming samples open
 * a compressed file as soon as its start is clipped (ClippingMediaPeriod sets encoderDelay
 * to 0), so the ~45 ms it normally skips stayed in. Every recorded layer is placed 15 ms
 * before the song, so every one was hit, and Line up drew it where it should have been.
 *
 * So the head is cut here, to the sample, and the mixer gets a file that starts on time.
 */
export async function cutMixInputHeads(
  inputs: NativeMixedRenderInput[]
): Promise<{ inputs: NativeMixedRenderInput[]; release: () => void }> {
  const scratch: string[] = [];
  const release = () => {
    for (const uri of scratch) void FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
  };
  if (Platform.OS !== "android" || typeof SongNookPitchShiftModule?.decodeToWav !== "function") {
    return { inputs, release };
  }
  const ready: NativeMixedRenderInput[] = [];
  for (const input of inputs) {
    if ((input.offsetMs ?? 0) >= 0) {
      ready.push(input);
      continue;
    }
    try {
      const { outputUri } = await SongNookPitchShiftModule.decodeToWav({ inputUri: input.inputUri });
      scratch.push(outputUri);
      ready.push(cutHead(outputUri, -input.offsetMs!) ? { ...input, inputUri: outputUri, offsetMs: 0 } : input);
    } catch (error) {
      persistLog("mix.head", `not cut: ${error instanceof Error ? error.message : String(error)}`);
      ready.push(input);
    }
  }
  return { inputs: ready, release };
}

function cutHead(uri: string, cutMs: number): boolean {
  const handle = new File(uri).open();
  try {
    const size = handle.size ?? 0;
    handle.offset = 0;
    const layout = parseWavLayout(handle.readBytes(Math.min(WAV_HEADER_PROBE_BYTES, size)), size);
    const plan = layout ? planWavHeadCut(layout, cutMs) : null;
    if (!plan) return false;
    for (const { offset, bytes } of plan) {
      handle.offset = offset;
      handle.writeBytes(bytes);
    }
    return true;
  } finally {
    handle.close();
  }
}

/** In the name of every mix made since the head cut is exact. */
export const EXACT_MIX_MARK = "-preview-x2-";

/**
 * A mix made before that, holding a late layer. Only layers still where they were recorded:
 * one moved by hand was placed by ear against the old sound, and stays as it was heard.
 */
export function mixHasLateLayer(clip: ClipVersion, platform: string = Platform.OS): boolean {
  const overdub = clip.overdub;
  if (platform !== "android" || !overdub?.renderedMixUri || overdub.renderedMixUri.includes(EXACT_MIX_MARK)) return false;
  const early = overdub.stems.filter((stem) => stem.audioUri && !stem.isMuted && stem.offsetMs < 0);
  return early.length > 0 && early.every((stem) => stem.offsetMs === stem.recordedOffsetMs);
}
