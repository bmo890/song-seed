import { Image } from "react-native";
import type { CollectionCoverName } from "../domain/collectionCovers";
import type { IdeaArt } from "../domain/ideaPhoto";

/** The built-in covers' files (drawn by scripts/covers): a large one for the player and
 *  the cover sheet, a small one for lists. */
export const COVER_FILES: Record<CollectionCoverName, { large: number; small: number }> = {
  bloom: { large: require("../../assets/covers/bloom.jpg"), small: require("../../assets/covers/bloom-s.jpg") },
  arcs: { large: require("../../assets/covers/arcs.jpg"), small: require("../../assets/covers/arcs-s.jpg") },
  waves: { large: require("../../assets/covers/waves.jpg"), small: require("../../assets/covers/waves-s.jpg") },
  lines: { large: require("../../assets/covers/lines.jpg"), small: require("../../assets/covers/lines-s.jpg") },
  quilt: { large: require("../../assets/covers/quilt.jpg"), small: require("../../assets/covers/quilt-s.jpg") },
  halves: { large: require("../../assets/covers/halves.jpg"), small: require("../../assets/covers/halves-s.jpg") },
  levels: { large: require("../../assets/covers/levels.jpg"), small: require("../../assets/covers/levels-s.jpg") },
  dots: { large: require("../../assets/covers/dots.jpg"), small: require("../../assets/covers/dots-s.jpg") },
  rays: { large: require("../../assets/covers/rays.jpg"), small: require("../../assets/covers/rays-s.jpg") },
  spiral: { large: require("../../assets/covers/spiral.jpg"), small: require("../../assets/covers/spiral-s.jpg") },
  trio: { large: require("../../assets/covers/trio.jpg"), small: require("../../assets/covers/trio-s.jpg") },
  turn: { large: require("../../assets/covers/turn.jpg"), small: require("../../assets/covers/turn-s.jpg") },
  zigzag: { large: require("../../assets/covers/zigzag.jpg"), small: require("../../assets/covers/zigzag-s.jpg") },
  sway: { large: require("../../assets/covers/sway.jpg"), small: require("../../assets/covers/sway-s.jpg") },
  swirl: { large: require("../../assets/covers/swirl.jpg"), small: require("../../assets/covers/swirl-s.jpg") },
  steps: { large: require("../../assets/covers/steps.jpg"), small: require("../../assets/covers/steps-s.jpg") },
  pipes: { large: require("../../assets/covers/pipes.jpg"), small: require("../../assets/covers/pipes-s.jpg") },
  strings: { large: require("../../assets/covers/strings.jpg"), small: require("../../assets/covers/strings-s.jpg") },
  pills: { large: require("../../assets/covers/pills.jpg"), small: require("../../assets/covers/pills-s.jpg") },
  glow: { large: require("../../assets/covers/glow.jpg"), small: require("../../assets/covers/glow-s.jpg") },
  knot: { large: require("../../assets/covers/knot.jpg"), small: require("../../assets/covers/knot-s.jpg") },
  warp: { large: require("../../assets/covers/warp.jpg"), small: require("../../assets/covers/warp-s.jpg") },
  stripe: { large: require("../../assets/covers/stripe.jpg"), small: require("../../assets/covers/stripe-s.jpg") },
  pebble: { large: require("../../assets/covers/pebble.jpg"), small: require("../../assets/covers/pebble-s.jpg") },
};

/** A built-in cover in the shape a photo has, for everything that draws `{ uri }`. On a
 *  release Android build the address is a resource name: images take it, files don't
 *  (services/lockScreenArtwork.ts copies the file out for the card). */
export function coverUris(name: CollectionCoverName): { uri: string; thumbUri: string } {
  const files = COVER_FILES[name];
  return {
    uri: Image.resolveAssetSource(files.large)?.uri ?? "",
    thumbUri: Image.resolveAssetSource(files.small)?.uri ?? "",
  };
}

/** The addresses of the picture that stands for an idea (domain/ideaPhoto artForIdea). */
export function artUris(art: IdeaArt | undefined): { uri: string; thumbUri: string } | undefined {
  if (!art) return undefined;
  return art.photo ?? coverUris(art.builtIn);
}
