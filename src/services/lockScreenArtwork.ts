import { Asset } from "expo-asset";
import * as FileSystem from "expo-file-system/legacy";
import { colors } from "../design/tokens";
import { useStore } from "../state/useStore";
import type { IdeaPhoto } from "../types";
import { writePhotoSquare } from "./ideaPhotos";
import { artPhotoForIdea } from "../domain/ideaPhoto";

// The native lock-screen surfaces (iOS MPNowPlayingInfoCenter, Android media
// notification) load artwork through a plain URL connection, so the bundled
// asset has to be materialized as a file:// (or http:// in dev) URL first.
let resolvedUrl: string | undefined;
let inflight: Promise<void> | null = null;

export function prefetchLockScreenArtwork(): void {
  warmWorkspaceArtwork();
  if (resolvedUrl || inflight) return;
  inflight = (async () => {
    try {
      const asset = Asset.fromModule(require("../../assets/lock-screen-artwork.png"));
      if (!asset.localUri) {
        await asset.downloadAsync();
      }
      resolvedUrl = asset.localUri ?? asset.uri ?? undefined;
    } catch {
      // Artwork is decorative — playback and lock-screen controls proceed without it.
      resolvedUrl = undefined;
    } finally {
      inflight = null;
    }
  })();
}

// ── A workspace's own artwork ────────────────────────────────────────────────
//
// The card cannot be restyled (the system draws it), but it takes its colours
// from the artwork. So the artwork is the bundled one in the workspace's colour:
// the same field, the same paper mark bottom right (scripts/brand/render-brand.mjs
// is the master for the layout), drawn once per colour and kept in the cache
// folder (founder, 2026-12-26). A workspace with no colour of its own, or the
// app's terracotta, uses the bundled file.

const ARTWORK_SIZE = 512;
/** The bundled artwork's geometry at 1024 (a 320 box, 15 from the right, 47 below
 *  the bottom edge), halved. The mark is drawn in the SVG's own 120 units. */
const MARK_BOX = 160;
const MARK_LEFT = ARTWORK_SIZE - 7.5 - MARK_BOX;
const MARK_TOP = ARTWORK_SIZE + 23.5 - MARK_BOX;
const MARK_UNITS = 120;
/** assets/brand/songnook-mark.svg: the two leaves. Stem and stand are drawn as rects. */
const MARK_LEAVES = [
  "M60 32 A25 25 0 0 0 23 59 A25 25 0 0 0 60 32 Z",
  "M60 32 A25 25 0 0 1 97 59 A25 25 0 0 1 60 32 Z",
];

const HEX = /^#[0-9a-fA-F]{6}$/;
const renderedByColor = new Map<string, string>();
const rendering = new Set<string>();

function artworkPath(color: string): string | null {
  if (!FileSystem.cacheDirectory) return null;
  return `${FileSystem.cacheDirectory}lock-artwork-v1-${color.slice(1).toLowerCase()}.png`;
}

/** The colour a workspace's artwork is drawn in, or null for the bundled one. */
export function artworkColorForWorkspace(color: string | undefined): string | null {
  if (!color || !HEX.test(color)) return null;
  if (color.toLowerCase() === colors.primary.toLowerCase()) return null;
  return color.toLowerCase();
}

function drawArtwork(color: string): string | null {
  // Loaded here, not at the top: the players import this file, and Skia is only
  // needed the first time a coloured workspace plays.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Skia, ImageFormat, PaintStyle, StrokeJoin } = require("@shopify/react-native-skia");
  const surface = Skia.Surface.Make(ARTWORK_SIZE, ARTWORK_SIZE);
  if (!surface) return null;
  const canvas = surface.getCanvas();
  canvas.clear(Skia.Color(color));

  const fill = Skia.Paint();
  fill.setAntiAlias(true);
  fill.setColor(Skia.Color(colors.page));
  const outline = fill.copy();
  outline.setStyle(PaintStyle.Stroke);
  outline.setStrokeWidth(3);
  outline.setStrokeJoin(StrokeJoin.Round);

  const scale = MARK_BOX / MARK_UNITS;
  canvas.save();
  canvas.translate(MARK_LEFT, MARK_TOP);
  canvas.scale(scale, scale);
  canvas.drawRRect(Skia.RRectXY(Skia.XYWHRect(57.5, 42, 5, 44), 2.5, 2.5), fill);
  canvas.drawRRect(Skia.RRectXY(Skia.XYWHRect(41, 84, 38, 5), 2.5, 2.5), fill);
  for (const d of MARK_LEAVES) {
    const leaf = Skia.Path.MakeFromSVGString(d);
    if (!leaf) continue;
    canvas.drawPath(leaf, fill);
    canvas.drawPath(leaf, outline);
  }
  canvas.restore();
  surface.flush();
  return surface.makeImageSnapshot().encodeToBase64(ImageFormat.PNG, 100);
}

function ensureArtwork(color: string): void {
  if (renderedByColor.has(color) || rendering.has(color)) return;
  const path = artworkPath(color);
  if (!path) return;
  rendering.add(color);
  void (async () => {
    try {
      const info = await FileSystem.getInfoAsync(path);
      if (!info.exists) {
        const base64 = drawArtwork(color);
        if (!base64) return;
        await FileSystem.writeAsStringAsync(path, base64, { encoding: FileSystem.EncodingType.Base64 });
      }
      renderedByColor.set(color, path);
    } catch {
      // Decorative: the bundled artwork stands in.
    } finally {
      rendering.delete(color);
    }
  })();
}

// ── An idea's own photo ──────────────────────────────────────────────────────
//
// An idea with a photo wears it on the card (founder, 2026-12-26): a centred square of
// the larger copy, kept in the cache folder under the photo's own name. Until it is
// drawn (the first play) the small copy, already a square, stands in.

const photoSquares = new Map<string, string>();

function photoArtwork(photo: IdeaPhoto): string {
  const ready = photoSquares.get(photo.uri);
  if (ready) return ready;
  const name = photo.uri.split("/").pop();
  if (name && FileSystem.cacheDirectory && !rendering.has(photo.uri)) {
    const path = `${FileSystem.cacheDirectory}lock-photo-v1-${name}`;
    rendering.add(photo.uri);
    void (async () => {
      try {
        const info = await FileSystem.getInfoAsync(path);
        if (!info.exists) await writePhotoSquare(photo.uri, path, ARTWORK_SIZE);
        photoSquares.set(photo.uri, path);
      } catch {
        // Decorative: the small copy goes on standing in.
      } finally {
        rendering.delete(photo.uri);
      }
    })();
  }
  return photo.thumbUri;
}

/** Draw (or find) the artwork of every workspace, so the first play already has it. */
function warmWorkspaceArtwork(): void {
  try {
    for (const workspace of useStore.getState().workspaces ?? []) {
      const color = artworkColorForWorkspace(workspace.color);
      if (color) ensureArtwork(color);
    }
  } catch {
    // The store is not ready yet; the next play warms it.
  }
}

/**
 * The artwork for the card: the idea's photo, else its collection's cover (or the nearest
 * one up its parents, domain/ideaPhoto artPhotoForIdea), else its workspace colour when it has one and its
 * file is ready, else the bundled artwork. Best-effort: undefined until the
 * prefetch (kicked off here or earlier) resolves.
 */
export function getLockScreenArtworkUrl(ideaId?: string | null): string | undefined {
  prefetchLockScreenArtwork();
  if (ideaId) {
    try {
      const workspace = useStore
        .getState()
        .workspaces.find((candidate) => candidate.ideas.some((idea) => idea.id === ideaId));
      const idea = workspace?.ideas.find((candidate) => candidate.id === ideaId);
      const photo = idea && workspace ? artPhotoForIdea(idea, workspace.collections) : undefined;
      if (photo) return photoArtwork(photo);
      const color = artworkColorForWorkspace(workspace?.color);
      if (color) {
        const rendered = renderedByColor.get(color);
        if (rendered) return rendered;
        ensureArtwork(color);
      }
    } catch {
      // fall through to the bundled artwork
    }
  }
  return resolvedUrl;
}
