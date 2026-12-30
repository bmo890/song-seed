import type { ReactNode } from "react";
import { coverUris } from "../../design/covers";
import { coverNameOf } from "../../domain/collectionCovers";
import { originCollectionId } from "../../domain/originLabel";
import { useOriginRoute } from "../../hooks/useOriginLabel";
import { useStore } from "../../state/useStore";
import type { Collection } from "../../types";
import { IdeaPhotoThumb, useShownPhoto } from "./IdeaPhotoThumb";

/** Beside the small capitals of a nav row. */
export const NAV_COVER_SIZE = 18;

/** A collection's cover as a small square: the person's own, else the built-in one. A
 *  photo whose file is missing falls back to the built-in one too. */
export function CollectionCover({
  collection,
  size,
}: {
  collection: Pick<Collection, "id" | "photo" | "cover">;
  size: number;
}) {
  const photo = useShownPhoto(collection.photo?.thumbUri);
  return photo.shown ? (
    <IdeaPhotoThumb uri={photo.shown} size={size} onMissing={photo.onMissing} />
  ) : (
    <IdeaPhotoThumb uri={coverUris(coverNameOf(collection)).thumbUri} size={size} />
  );
}

/** Beside a back button's label: the cover of the collection back lands on, or nothing when
 *  back lands anywhere else (founder, 2026-12-30). Read from the same route as the label. */
export function OriginCover() {
  return <CollectionCoverById id={originCollectionId(useOriginRoute())} size={NAV_COVER_SIZE} />;
}

/** The same cover where only the collection's id is at hand: a row, a pile, a search
 *  result. `fallback` stands in when no such collection exists. */
export function CollectionCoverById({
  id,
  size,
  fallback = null,
}: {
  id: string | null | undefined;
  size: number;
  fallback?: ReactNode;
}) {
  const collection = useStore((state) => {
    if (!id) return undefined;
    for (const workspace of state.workspaces) {
      const found = workspace.collections.find((entry) => entry.id === id);
      if (found) return found;
    }
    return undefined;
  });
  return collection ? <CollectionCover collection={collection} size={size} /> : <>{fallback}</>;
}
