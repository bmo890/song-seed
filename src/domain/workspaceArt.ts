/**
 * The SongNook picture that stands in where nothing has a photo: a field of one colour
 * with the paper mark bottom right (scripts/brand/render-brand.mjs is the master for the
 * layout). One geometry for the lock screen's file and the listening page's drawing.
 */
export const WORKSPACE_ART_SIZE = 512;
export const WORKSPACE_ART_MARK_BOX = 160;
export const WORKSPACE_ART_MARK_LEFT = WORKSPACE_ART_SIZE - 7.5 - WORKSPACE_ART_MARK_BOX;
export const WORKSPACE_ART_MARK_TOP = WORKSPACE_ART_SIZE + 23.5 - WORKSPACE_ART_MARK_BOX;
/** The mark is drawn in the SVG's own 120 units. */
export const WORKSPACE_ART_MARK_UNITS = 120;
/** assets/brand/songnook-mark.svg: the two leaves. Stem and stand are drawn as rects. */
export const WORKSPACE_ART_LEAVES = [
  "M60 32 A25 25 0 0 0 23 59 A25 25 0 0 0 60 32 Z",
  "M60 32 A25 25 0 0 1 97 59 A25 25 0 0 1 60 32 Z",
];
