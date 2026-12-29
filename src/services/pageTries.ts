import { useSyncExternalStore } from "react";
import { readDurable, writeDurable } from "./freeMonthClock";

/**
 * One free try of a Pro page after the free month (founder, 2026-12-29: "even if they
 * don't have Pro, they should be able to use it like one time ... that way they can see
 * if it's a relevant feature that's worth paying for"). Table sort and Sort by ear each
 * open once, with everything working; what was done there stays.
 *
 * A try is a sitting, not a tap: for half an hour it opens again, so a phone call or a
 * wrong tap on Back doesn't cost it. Kept beside the free month (services/sparkTries.ts
 * says why), so reinstalling or a restored backup gives none back. Opening with Pro or
 * in the free month spends nothing.
 */
export type TryPage = "table" | "sort-by-ear";

export const TRY_SITTING_MS = 30 * 60 * 1000;

const KEY = "songnook.pageTries";
const PAGES: TryPage[] = ["table", "sort-by-ear"];

/** When each page's try began (ms); a page not here still has its try. */
let began: Partial<Record<TryPage, number>> = {};
const listeners = new Set<() => void>();

const changed = () => listeners.forEach((listener) => listener());

/** The sitting ends while the app is open: the Pro mark comes back by itself. */
function markWhenOver(page: TryPage): void {
  const left = (began[page] ?? 0) + TRY_SITTING_MS - Date.now();
  if (left > 0 && left <= TRY_SITTING_MS) setTimeout(changed, left + 50);
}

export function isTryPage(feature: string | undefined): feature is TryPage {
  return PAGES.includes(feature as TryPage);
}

/** Once at launch. The earlier start wins: a try spent before this finished stays spent. */
export async function loadPageTries(): Promise<void> {
  const raw = await readDurable(KEY).catch(() => null);
  if (!raw) return;
  try {
    const stored = JSON.parse(raw) as Partial<Record<TryPage, unknown>>;
    const next = { ...began };
    for (const page of PAGES) {
      const at = Number(stored?.[page]);
      if (Number.isFinite(at) && at > 0) next[page] = Math.min(at, next[page] ?? at);
    }
    began = next;
    PAGES.forEach(markWhenOver);
    changed();
  } catch {
    // Unreadable: the page keeps its try rather than losing one it may still have.
  }
}

/** Whether the page still opens without Pro: never tried, or in the same sitting. */
export function pageTryOpen(page: TryPage, now = Date.now()): boolean {
  const at = began[page];
  return at == null || (now >= at && now - at < TRY_SITTING_MS);
}

/** The page opened without Pro. True the first time, when the try begins. */
export function spendPageTry(page: TryPage, now = Date.now()): boolean {
  if (began[page] != null) return false;
  began = { ...began, [page]: now };
  markWhenOver(page);
  changed();
  void writeDurable(KEY, JSON.stringify(began)).catch(() => {});
  return true;
}

export function usePageTryOpen(feature: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => isTryPage(feature) && pageTryOpen(feature)
  );
}
