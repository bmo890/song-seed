import { persistLog } from "./persistLog";

const EVERY_MS = 250;
const WATCH_MS = 120_000;
const STALLED_MS = 700;
let timer: ReturnType<typeof setInterval> | null = null;

/** After a layer is saved, says in the diagnostic log whether the app itself stood still,
 *  and for how long, so "it froze" can be told from "it was waiting" (founder, 2026-12-30). */
export function watchForStalls(after: string) {
  if (timer) clearInterval(timer);
  const startedAt = Date.now();
  let last = startedAt;
  timer = setInterval(() => {
    const now = Date.now();
    const stalledMs = now - last - EVERY_MS;
    last = now;
    // A phone put to sleep stops the clock too; that is not a stall.
    if (stalledMs > STALLED_MS && stalledMs < 60_000) {
      persistLog("app.stalled", `${Math.round(stalledMs)}ms, ${Math.round((now - startedAt) / 1000)}s after ${after}`);
    }
    if (now - startedAt > WATCH_MS && timer) {
      clearInterval(timer);
      timer = null;
    }
  }, EVERY_MS);
}
