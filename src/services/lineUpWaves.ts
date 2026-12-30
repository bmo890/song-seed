import { File } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import SongNookPitchShiftModule from "../../modules/songnook-pitch-shift";
import { addPcmPeaks, buildLineUpWave, LINE_UP_BIN_MS, type LineUpWave } from "../domain/lineUpWave";
import { addLineUpSamples, emptyLineUpSound, type LineUpSound } from "../domain/lineUpMix";
import { parseWavLayout, WAV_HEADER_PROBE_BYTES } from "../domain/wavHeader";
import { persistLog } from "./persistLog";

const CHUNK_BYTES = 192 * 1024;
/** Past this the raw audio would not fit comfortably on a phone; the stored wave stays. */
const MAX_DURATION_MS = 15 * 60_000;

const isWav = (uri: string) => /\.wav$/i.test(uri.split("?")[0] ?? "");
const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Measures a clip's wave every 2 ms (domain/lineUpWave). A compressed clip is first written
 * out as raw audio by the same decoder Export for DAW uses, which starts exactly where the
 * player starts, so what is drawn is where it sounds. That copy is deleted straight after.
 * The same pass keeps the sound itself, for the page's own light mix (domain/lineUpMix).
 * Null: no decoder here, or too long; the page keeps the stored wave.
 */
export async function measureLineUpAudio(
  audioUri: string,
  durationMs: number,
  isCancelled: () => boolean
): Promise<{ wave: LineUpWave; sound: LineUpSound } | null> {
  if (durationMs > MAX_DURATION_MS) return null;
  let decodedUri: string | null = null;
  try {
    if (!isWav(audioUri)) {
      if (typeof SongNookPitchShiftModule?.decodeToWav !== "function") return null;
      decodedUri = (await SongNookPitchShiftModule.decodeToWav({ inputUri: audioUri })).outputUri;
    }
    if (isCancelled()) return null;
    const source = new File(decodedUri ?? audioUri).open();
    try {
      const size = source.size ?? 0;
      source.offset = 0;
      const layout = parseWavLayout(source.readBytes(Math.min(WAV_HEADER_PROBE_BYTES, size)), size);
      if (!layout) return null;
      const frames = layout.dataBytes / layout.blockAlign;
      const measuredMs = (frames * 1000) / layout.sampleRate;
      const bins = new Float32Array(Math.ceil(measuredMs / LINE_UP_BIN_MS));
      const sound = emptyLineUpSound(layout);
      const chunk = CHUNK_BYTES - (CHUNK_BYTES % (layout.blockAlign * 2));
      for (let at = 0; at < layout.dataBytes; at += chunk) {
        if (isCancelled()) return null;
        source.offset = layout.dataStart + at;
        const bytes = source.readBytes(Math.min(chunk, layout.dataBytes - at));
        addPcmPeaks(bins, bytes, layout, at / layout.blockAlign, LINE_UP_BIN_MS);
        addLineUpSamples(sound, bytes, layout, at / layout.blockAlign);
        await yieldToUi();
      }
      return { wave: buildLineUpWave(bins, LINE_UP_BIN_MS, measuredMs), sound };
    } finally {
      source.close();
    }
  } catch (error) {
    persistLog("lineup.wave", `not measured: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  } finally {
    if (decodedUri) await FileSystem.deleteAsync(decodedUri, { idempotent: true }).catch(() => undefined);
  }
}
