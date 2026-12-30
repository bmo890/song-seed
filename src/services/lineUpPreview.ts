import { File } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import { lineUpSoundAt, mixLineUpBlock, monoWavHeader, type LineUpMixPart } from "../domain/lineUpMix";

const BLOCK_SAMPLES = 96 * 1024;
const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
let made = 0;

/** Writes the page's sound to a scratch file as long as the song. Null when a newer move
 *  has made it pointless. */
export async function writeLineUpPreview(
  parts: LineUpMixPart[],
  lengthMs: number,
  isStale: () => boolean
): Promise<string | null> {
  const rate = parts[0]?.sound.rate;
  if (!rate) return null;
  const level = parts.map((part) => ({ ...part, sound: lineUpSoundAt(part.sound, rate) }));
  const total = Math.max(1, Math.round((lengthMs * rate) / 1000));
  made += 1;
  const uri = `${FileSystem.cacheDirectory}line-up-${Date.now()}-${made}.wav`;
  const file = new File(uri);
  file.create({ overwrite: true });
  const out = file.open();
  let whole = false;
  try {
    out.writeBytes(monoWavHeader(rate, total));
    for (let start = 0; start < total; start += BLOCK_SAMPLES) {
      if (isStale()) return null;
      const block = new Int16Array(Math.min(BLOCK_SAMPLES, total - start));
      mixLineUpBlock(block, level, rate, start);
      out.writeBytes(new Uint8Array(block.buffer));
      await yieldToUi();
    }
    whole = true;
    return uri;
  } finally {
    out.close();
    if (!whole) deleteLineUpPreview(uri);
  }
}

export function deleteLineUpPreview(uri: string) {
  void FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
}
