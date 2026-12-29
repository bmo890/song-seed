import * as FileSystem from "expo-file-system/legacy";
import type { IdeaPhoto } from "../types";
import { PHOTO_FULL_PX, PHOTO_THUMB_PX, centredSquare, fitWithin, type PhotoRect } from "../domain/ideaPhoto";
import { colors } from "../design/tokens";
import { isInAppCache } from "./pickedCopies";
import { SONG_NOOK_PHOTO_DIR } from "./storagePaths";

/**
 * Making an idea's photo files (domain/ideaPhoto.ts holds the rules). The picked
 * photo is drawn twice with Skia: a small centred square for lists and a copy for
 * the player. The original stays in the phone's own gallery; the picker's cache
 * copy goes as soon as both are written.
 */

const FULL_QUALITY = 86;
const THUMB_QUALITY = 82;

type SkiaModule = typeof import("@shopify/react-native-skia");

/** Loaded on use: lists and the store import this file's neighbours, and Skia is
 *  only needed the moment a photo is added. */
function skia(): SkiaModule {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require("@shopify/react-native-skia") as SkiaModule;
}

/** Draw one part of a photo into a JPEG of the given size, as base64. */
function drawPhoto(
  image: import("@shopify/react-native-skia").SkImage,
  from: PhotoRect,
  size: { width: number; height: number },
  quality: number
): string {
  const { Skia, FilterMode, MipmapMode, ImageFormat } = skia();
  const surface = Skia.Surface.Make(size.width, size.height);
  if (!surface) throw new Error("No surface to draw the photo on.");
  try {
    const canvas = surface.getCanvas();
    // JPEG has no transparency: a cut-out PNG sits on our paper, not on black.
    canvas.clear(Skia.Color(colors.page));
    canvas.drawImageRectOptions(
      image,
      Skia.XYWHRect(from.x, from.y, from.width, from.height),
      Skia.XYWHRect(0, 0, size.width, size.height),
      FilterMode.Linear,
      MipmapMode.Linear
    );
    surface.flush();
    const snapshot = surface.makeImageSnapshot();
    try {
      return snapshot.encodeToBase64(ImageFormat.JPEG, quality);
    } finally {
      snapshot.dispose();
    }
  } finally {
    surface.dispose();
  }
}

async function readPhoto(uri: string) {
  const { Skia } = skia();
  const data = await Skia.Data.fromURI(uri);
  try {
    // Phone photos carry their turn in the file; Skia's decoder applies it.
    const image = Skia.Image.MakeImageFromEncoded(data);
    if (!image || image.width() < 1 || image.height() < 1) throw new Error("This file is not a photo.");
    return { image, width: image.width(), height: image.height() };
  } finally {
    data.dispose();
  }
}

async function writeBase64(uri: string, base64: string) {
  await FileSystem.writeAsStringAsync(uri, base64, { encoding: FileSystem.EncodingType.Base64 });
}

async function ensurePhotoDir() {
  await FileSystem.makeDirectoryAsync(SONG_NOOK_PHOTO_DIR, { intermediates: true }).catch(() => {});
}

/** Both files of an idea's photo, made from any picture file. Throws, leaving nothing
 *  behind, when the file can't be read as one. */
export async function makeIdeaPhoto(sourceUri: string, ideaId: string, now: number = Date.now()): Promise<IdeaPhoto> {
  await ensurePhotoDir();
  // A new name each time: the list and the player never show a cached older photo.
  const stem = `${SONG_NOOK_PHOTO_DIR}/${ideaId}-${now.toString(36)}`;
  const uri = `${stem}.jpg`;
  const thumbUri = `${stem}-small.jpg`;
  const { image, width, height } = await readPhoto(sourceUri);
  try {
    await writeBase64(
      uri,
      drawPhoto(image, { x: 0, y: 0, width, height }, fitWithin(width, height, PHOTO_FULL_PX), FULL_QUALITY)
    );
    await writeBase64(
      thumbUri,
      drawPhoto(image, centredSquare(width, height), { width: PHOTO_THUMB_PX, height: PHOTO_THUMB_PX }, THUMB_QUALITY)
    );
    return { uri, thumbUri, addedAt: now };
  } catch (error) {
    await discardPhotoFiles([uri, thumbUri]);
    throw error;
  } finally {
    image.dispose();
  }
}

/** A square of the photo for the lock screen card (services/lockScreenArtwork.ts). */
export async function writePhotoSquare(sourceUri: string, targetUri: string, px: number): Promise<void> {
  const { image, width, height } = await readPhoto(sourceUri);
  try {
    await writeBase64(targetUri, drawPhoto(image, centredSquare(width, height), { width: px, height: px }, FULL_QUALITY));
  } finally {
    image.dispose();
  }
}

/** Files nothing points at yet (a photo that never reached its idea). */
export async function discardPhotoFiles(uris: Iterable<string>): Promise<void> {
  for (const uri of uris) await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
}

/** One photo from the phone's gallery, or null when none was chosen. No permission is
 *  asked for: both systems' pickers hand over only what was tapped. */
export async function pickPhotoFile(): Promise<string | null> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const picker = require("expo-image-picker") as typeof import("expo-image-picker");
  const result = await picker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsMultipleSelection: false,
    allowsEditing: false,
    quality: 0.9,
    // iPhones shoot HEIC, which Skia can't read there and the picker passes through
    // as it is, whatever the quality: ask iOS for its JPEG. Android ignores this.
    preferredAssetRepresentationMode: picker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
    exif: false,
  });
  return result.canceled ? null : (result.assets?.[0]?.uri ?? null);
}

/** The picker's copy in our cache; the photo in the gallery is never touched. */
export async function discardPickedPhoto(uri: string): Promise<void> {
  if (isInAppCache(uri)) await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
}
