import { File } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import SongNookPitchShiftModule from "../../modules/songnook-pitch-shift";
import { addPcmPeaks, buildLineUpWave, LINE_UP_BIN_MS, type LineUpWave } from "../domain/lineUpWave";
import { addLineUpSamples, emptyLineUpSound, type LineUpSound } from "../domain/lineUpMix";
import { parseWavLayout, WAV_HEADER_PROBE_BYTES } from "../domain/wavHeader";
import { persistLog } from "./persistLog";

const CHUNK_BYTES = 64 * 1024;
/** Past this the raw audio would not fit comfortably on a phone; the stored wave stays. */
const MAX_DURATION_MS = 15 * 60_000;

const isWav = (uri: string) => /\.wav$/i.test(uri.split("?")[0] ?? "");
const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

type LineUpAudio = { wave: LineUpWave; sound: LineUpSound };
/** Sounds already read, newest last: the song isn't decoded again each time the page opens. */
const KEEP_BYTES = 32 * 1024 * 1024;
const kept = new Map<string, LineUpAudio>();
const reading = new Map<string, Promise<LineUpAudio | null>>();

/** Settles once nothing is being read for the Line up page, or after a while regardless. The
 *  phone reads and mixes on one worker, so a mix started first makes the page wait it out. */
export async function lineUpReadsDone(): Promise<void> {
  if (reading.size === 0) return;
  await Promise.race([
    Promise.allSettled([...reading.values()]),
    new Promise<void>((resolve) => setTimeout(resolve, 30_000)),
  ]);
}

/** A library file's sound, read once however many ask for it. Its file never changes. */
export function readLineUpAudio(audioUri: string, durationMs: number): Promise<LineUpAudio | null> {
  const have = kept.get(audioUri);
  if (have) {
    kept.delete(audioUri);
    kept.set(audioUri, have);
    return Promise.resolve(have);
  }
  const already = reading.get(audioUri);
  if (already) return already;
  const startedAt = Date.now();
  const read = measureLineUpAudio(audioUri, durationMs, () => false)
    .then((audio) => {
      const tookMs = Date.now() - startedAt;
      if (tookMs > 700) persistLog("lineup.wave", `slow: ${tookMs}ms for ${Math.round(durationMs / 1000)}s`);
      if (audio) {
        kept.set(audioUri, audio);
        let bytes = 0;
        for (const { sound } of kept.values()) bytes += sound.samples.byteLength;
        for (const [uri, { sound }] of kept) {
          if (bytes <= KEEP_BYTES) break;
          kept.delete(uri);
          bytes -= sound.samples.byteLength;
        }
      }
      return audio;
    })
    .finally(() => reading.delete(audioUri));
  reading.set(audioUri, read);
  return read;
}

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
): Promise<LineUpAudio | null> {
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
