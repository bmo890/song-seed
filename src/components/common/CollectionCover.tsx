import { coverUris } from "../../design/covers";
import { coverNameOf } from "../../domain/collectionCovers";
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
