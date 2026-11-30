import type { RecorderLyrics } from "../domain/recorderLyrics";

/**
 * A page handed to the recorder from outside it (a Lyric Pad page's "Record with
 * it", founder 2026-11-30). The recorder reads it as it opens and lets it go once it
 * is on screen: peek in the first render (React may run it twice), clear on mount.
 */
let pending: RecorderLyrics | null = null;

export const pendingRecorderLyrics = {
  set(lyrics: RecorderLyrics | null) {
    pending = lyrics;
  },
  peek(): RecorderLyrics | null {
    return pending;
  },
  clear() {
    pending = null;
  },
};
