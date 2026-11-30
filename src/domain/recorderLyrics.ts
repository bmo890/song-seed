/**
 * Lyrics read in the recorder (founder, 2026-11-30: a tester never found that
 * lyrics can be on screen while recording).
 *
 * Any recording can carry a page: one from the Lyric Pad, a spark's lines, or a
 * blank page typed or pasted in the recorder. A sketch's own lyrics are not this:
 * they live on the sketch and the recorder reads them from there.
 *
 * The page is a COPY. Recording with it never writes back to the pad by itself:
 * saving puts the words in the new sketch (lyrics v1), and the pad page stays as
 * it was. Leaving without saving asks, only when there are words the pad does not
 * already hold (a blank page that was written on, or a page that was edited).
 */

export type RecorderLyrics =
  | { kind: "page"; noteId: string; title: string; baseText: string; text: string }
  | { kind: "spark"; title: string; baseText: string; text: string }
  | { kind: "blank"; title: ""; baseText: ""; text: string };

export function blankRecorderLyrics(): RecorderLyrics {
  return { kind: "blank", title: "", baseText: "", text: "" };
}

export function hasRecorderLyricsText(lyrics: RecorderLyrics | null | undefined): lyrics is RecorderLyrics {
  return !!lyrics && lyrics.text.trim().length > 0;
}

/** The words differ from what the pad (or the spark) already holds. */
export function recorderLyricsEdited(lyrics: RecorderLyrics): boolean {
  return lyrics.text.trim() !== lyrics.baseText.trim();
}

/**
 * What leaving the recorder without saving should offer for the words.
 * - "keep": words written here (a blank page, or a spark changed here) go to the
 *   pad as a new page.
 * - "update": an edited pad page can carry the edit back to that page.
 * - null: nothing would be lost (no words, or an untouched page or spark).
 */
export function recorderLyricsLeaveOffer(
  lyrics: RecorderLyrics | null | undefined
): { kind: "keep" } | { kind: "update"; noteId: string; title: string } | null {
  if (!hasRecorderLyricsText(lyrics)) return null;
  if (!recorderLyricsEdited(lyrics)) return null;
  if (lyrics.kind === "page") return { kind: "update", noteId: lyrics.noteId, title: lyrics.title };
  return { kind: "keep" };
}

const NAME_MAX = 48;

/**
 * The name a sketch made from these words is offered (founder, 2026-11-30: "fill in
 * the title as the autofill but user can change it"): the page's own title, else
 * its first line, cut at a word near NAME_MAX. Empty when there are no words.
 */
export function recorderLyricsName(lyrics: RecorderLyrics | null | undefined): string {
  if (!lyrics) return "";
  const title = lyrics.title.trim();
  if (title) return title;
  const firstLine = lyrics.text.split("\n").map((line) => line.trim()).find((line) => line.length > 0) ?? "";
  if (firstLine.length <= NAME_MAX) return firstLine;
  const cut = firstLine.slice(0, NAME_MAX);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > NAME_MAX / 2 ? cut.slice(0, lastSpace) : cut).trim();
}
