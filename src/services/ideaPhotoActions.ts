import { AppAlert } from "../components/common/AppAlert";
import { ensurePro } from "../components/common/proUpsell";
import { toast } from "../components/common/toastStore";
import { haptic } from "../design/haptics";
import { durations } from "../design/motion";
import { hasProAccess } from "../domain/entitlements";
import type { CollectionCoverName } from "../domain/collectionCovers";
import { ideaPhotoUris } from "../domain/ideaPhoto";
import { locateCollection } from "../domain/itemLocator";
import { i18n } from "../i18n/instance";
import { appActions } from "../state/actions";
import { findIdeaInLibrary } from "../state/librarySelectors";
import { useIdeaPhotoStore, type PhotoTarget } from "../state/useIdeaPhotoStore";
import { useStore } from "../state/useStore";
import type { IdeaPhoto } from "../types";
import { discardPhotoFiles, discardPickedPhoto, makeIdeaPhoto, pickPhotoFile } from "./ideaPhotos";
import { restoreFilesFromTrash } from "./managedMedia";

/** The menu a row sits in has to be off the screen before the system picker can open
 *  over it (iOS shows one sheet at a time). */
const MENU_GONE_MS = durations.sheetExit + durations.base;

let picking = false;

/** The photo a target wears now. */
function photoOf(target: PhotoTarget): IdeaPhoto | undefined {
  const workspaces = useStore.getState().workspaces;
  return target.kind === "idea"
    ? findIdeaInLibrary(workspaces, target.id)?.photo
    : locateCollection(workspaces, target.id)?.collection.photo;
}

function exists(target: PhotoTarget): boolean {
  const workspaces = useStore.getState().workspaces;
  return target.kind === "idea" ? !!findIdeaInLibrary(workspaces, target.id) : !!locateCollection(workspaces, target.id);
}

function setPhotoOf(target: PhotoTarget, photo: IdeaPhoto | undefined): boolean {
  return target.kind === "idea"
    ? appActions.setIdeaPhoto(target.id, photo)
    : appActions.setCollectionPhoto(target.id, photo);
}

/** Photos are for sketches and collections, never a loose clip (founder, 2026-12-29). */
export function canWearPhoto(target: PhotoTarget): boolean {
  if (target.kind === "collection") return true;
  return findIdeaInLibrary(useStore.getState().workspaces, target.id)?.kind === "project";
}

/** Pick a photo and give it to the target (its first, or in place of the one it has).
 *  Resolves true when the target wears it. */
export async function choosePhoto(target: PhotoTarget): Promise<boolean> {
  if (picking || !canWearPhoto(target)) return false;
  picking = true;
  let picked: string | null = null;
  try {
    picked = await pickPhotoFile();
    if (!picked) return false;
    const photo = await makeIdeaPhoto(picked, target.id);
    if (!setPhotoOf(target, photo)) {
      // The idea or collection went away while the gallery was open.
      await discardPhotoFiles(ideaPhotoUris({ photo }));
      return false;
    }
    haptic.success();
    return true;
  } catch (error) {
    console.warn("Add photo error", error);
    AppAlert.error(i18n.t("ideaPhoto.failed"), i18n.t("ideaPhoto.failedBody"));
    return false;
  } finally {
    picking = false;
    if (picked) await discardPickedPhoto(picked);
  }
}

/** The one door every menu row opens: a collection's cover sheet, a sketch's photo, or
 *  the gallery when a sketch has none. `after` lets a menu leave first; a picture tapped on
 *  the page has nothing to wait for. */
export function openPhoto(target: PhotoTarget, after: number = MENU_GONE_MS): void {
  if (!exists(target)) return;
  if (target.kind === "collection" || photoOf(target)) {
    useIdeaPhotoStore.getState().open(target);
    return;
  }
  if (!canWearPhoto(target)) return;
  setTimeout(() => {
    if (!ensurePro("idea-photo")) return;
    void choosePhoto(target).then((added) => {
      if (added) toast(i18n.t("ideaPhoto.added"), "image-outline");
    });
  }, after);
}

/** Change, from the photo's own sheet. False when the Pro page opens instead: the sheet
 *  has to leave first (iOS shows one at a time), so the caller closes it. */
export function mayChangePhoto(): boolean {
  if (hasProAccess("idea-photo")) return ensurePro("idea-photo");
  setTimeout(() => ensurePro("idea-photo"), MENU_GONE_MS);
  return false;
}

/** Take the photo off. Free, like every way back. Its files wait in the trash, so Undo
 *  brings them back. */
export function removePhoto(target: PhotoTarget): void {
  const photo = photoOf(target);
  if (!photo || !setPhotoOf(target, undefined)) return;
  toast(i18n.t("ideaPhoto.removed"), "image-outline", {
    action: {
      label: i18n.t("recentlyDeleted.undo"),
      onPress: () => {
        // A photo added since then stays.
        if (!exists(target) || photoOf(target)) return;
        void restoreFilesFromTrash(ideaPhotoUris({ photo })).then(() => {
          setPhotoOf(target, photo);
        });
      },
    },
  });
}

/** Wear a built-in cover. Over one's own photo it takes the photo's place, and the toast's
 *  Undo brings the photo back. */
export function chooseCover(collectionId: string, cover: CollectionCoverName): void {
  if (!useStore.getState().setCollectionCover(collectionId, cover)) return;
  removePhoto({ kind: "collection", id: collectionId });
}

// ── An idea's photo ──────────────────────────────────────────────────────────

export const choosePhotoForIdea = (ideaId: string) => choosePhoto({ kind: "idea", id: ideaId });
export const openIdeaPhoto = (ideaId: string) => openPhoto({ kind: "idea", id: ideaId });
/** From the picture on the sketch's own page. */
export const openIdeaPhotoNow = (ideaId: string) => openPhoto({ kind: "idea", id: ideaId }, 0);
export const removePhotoFromIdea = (ideaId: string) => removePhoto({ kind: "idea", id: ideaId });

// ── A collection's cover (founder, 2026-12-29: a collection can be an album) ──

export const openCollectionCover = (collectionId: string) => openPhoto({ kind: "collection", id: collectionId });
