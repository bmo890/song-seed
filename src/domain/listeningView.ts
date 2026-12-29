/** Which face the player sheet shows: the practice tools, or the quiet listening page. */
export type PlayerView = "tools" | "listening";

/** The listening page's "Up next" never grows past this; the queue sheet holds the rest. */
const MAX_UP_NEXT_ROWS = 3;

/**
 * How many "Up next" rows the listening page keeps room for. Read from the sheet's height
 * and the queue's length only, never from how much of the queue is left: the picture above
 * must not change size as the last tracks go by.
 */
export function upNextRowCount(sheetHeight: number, queueLength: number): number {
  const fits = sheetHeight >= 740 ? MAX_UP_NEXT_ROWS : sheetHeight >= 680 ? 2 : 1;
  return Math.max(0, Math.min(fits, queueLength - 1));
}

/**
 * The view the player opens in when a collection plays its clips. Several are
 * something to listen through, so they open in the view last used; one clip was opened to
 * work on, so it always opens the tools.
 */
export function viewForNewQueue(queueLength: number, lastView: PlayerView): PlayerView {
  return queueLength > 1 ? lastView : "tools";
}
