import { AppAlert } from "../components/common/AppAlert";
import { ensurePro } from "../components/common/proUpsell";
import { toast } from "../components/common/toastStore";
import { haptic } from "../design/haptics";
import { durations } from "../design/motion";
import { hasProAccess } from "../domain/entitlements";
import { ideaPhotoUris } from "../domain/ideaPhoto";
import { i18n } from "../i18n/instance";
import { appActions } from "../state/actions";
import { findIdeaInLibrary } from "../state/librarySelectors";
import { useIdeaPhotoStore } from "../state/useIdeaPhotoStore";
import { useStore } from "../state/useStore";
import { discardPhotoFiles, discardPickedPhoto, makeIdeaPhoto, pickPhotoFile } from "./ideaPhotos";
import { restoreFilesFromTrash } from "./managedMedia";

/** The menu a row sits in has to be off the screen before the system picker can open
 *  over it (iOS shows one sheet at a time). */
const MENU_GONE_MS = durations.sheetExit + durations.base;

let picking = false;

/** Pick a photo and give it to the idea (its first, or in place of the one it has).
 *  Resolves true when the idea wears it. */
export async function choosePhotoForIdea(ideaId: string): Promise<boolean> {
  if (picking) return false;
  picking = true;
  let picked: string | null = null;
  try {
    picked = await pickPhotoFile();
    if (!picked) return false;
    const photo = await makeIdeaPhoto(picked, ideaId);
    if (!appActions.setIdeaPhoto(ideaId, photo)) {
      // The idea went away while the gallery was open.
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

/** The one door every menu row opens: the gallery when the idea has no photo, its
 *  photo when it has one. */
export function openIdeaPhoto(ideaId: string): void {
  const idea = findIdeaInLibrary(useStore.getState().workspaces, ideaId);
  if (!idea) return;
  if (idea.photo) {
    useIdeaPhotoStore.getState().open(ideaId);
    return;
  }
  setTimeout(() => {
    if (!ensurePro("idea-photo")) return;
    void choosePhotoForIdea(ideaId).then((added) => {
      if (added) toast(i18n.t("ideaPhoto.added"), "image-outline");
    });
  }, MENU_GONE_MS);
}

/** Change, from the photo's own sheet. False when the Pro page opens instead: the sheet
 *  has to leave first (iOS shows one at a time), so the caller closes it. */
export function mayChangePhoto(): boolean {
  if (hasProAccess("idea-photo")) return ensurePro("idea-photo");
  setTimeout(() => ensurePro("idea-photo"), MENU_GONE_MS);
  return false;
}

/** Take the photo off. Free, like every way back. Its files wait in the trash, so Undo brings them back. */
export function removePhotoFromIdea(ideaId: string): void {
  const photo = findIdeaInLibrary(useStore.getState().workspaces, ideaId)?.photo;
  if (!photo || !appActions.setIdeaPhoto(ideaId, undefined)) return;
  toast(i18n.t("ideaPhoto.removed"), "image-outline", {
    action: {
      label: i18n.t("recentlyDeleted.undo"),
      onPress: () => {
        // A photo added since then stays.
        const current = findIdeaInLibrary(useStore.getState().workspaces, ideaId);
        if (!current || current.photo) return;
        void restoreFilesFromTrash(ideaPhotoUris({ photo })).then(() => {
          appActions.setIdeaPhoto(ideaId, photo);
        });
      },
    },
  });
}
