/**
 * The clip someone was listening to when they pressed Record (founder, 2026-11-30,
 * 4C): recording right after listening is usually another take of the same song,
 * the classic "chorus_final_v3" moment. Read once, by the save it belongs to.
 */
const WINDOW_MS = 10 * 60 * 1000;
let last: { ideaId: string; at: number } | null = null;

export const recentListen = {
  note(ideaId: string | null | undefined) {
    last = ideaId ? { ideaId, at: Date.now() } : null;
  },
  /** The idea listened to within the window (read in a render: no side effect). */
  peek(): string | null {
    return last && Date.now() - last.at <= WINDOW_MS ? last.ideaId : null;
  },
  clear() {
    last = null;
  },
};
