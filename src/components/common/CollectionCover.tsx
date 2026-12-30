import type { ReactNode } from "react";
import { coverUris } from "../../design/covers";
import { coverNameOf } from "../../domain/collectionCovers";
import { useStore } from "../../state/useStore";
import type { Collection } from "../../types";
import { IdeaPhotoThumb, useShownPhoto } from "./IdeaPhotoThumb";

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
