import { Linking } from "react-native";
import { AppAlert } from "../components/common/AppAlert";
import { ensurePro } from "../components/common/proUpsell";
import { toast } from "../components/common/toastStore";
import { haptic } from "../design/haptics";
import { i18n } from "../i18n/instance";
import { usePlacePrefsStore } from "../state/usePlacePrefsStore";
import { useStore } from "../state/useStore";
import type { SongIdea } from "../types";
import { askForPlaces } from "./recordedPlaces";

/** The one way Places turns on: Pro, then the phone's own question. */
export async function turnOnPlaces(): Promise<boolean> {
  if (!ensurePro("places")) return false;
  const answer = await askForPlaces().catch(() => "denied" as const);
  if (answer === "granted") {
    usePlacePrefsStore.getState().setKeepPlaces(true);
    haptic.success();
    return true;
  }
  usePlacePrefsStore.getState().setKeepPlaces(false);
  // Said no just now: that was the answer. Said no before: only Settings can change it.
  if (answer === "blocked") {
    AppAlert.confirm(i18n.t("places.blockedTitle"), i18n.t("places.blockedBody"), () => void Linking.openSettings(), {
      confirmLabel: i18n.t("recordingErrors.openSettings"),
    });
  }
  return false;
}

/** Takes the place off these ideas, with a short Undo. */
export function forgetPlaces(ideas: readonly SongIdea[]): void {
  const before = ideas.flatMap((idea) => idea.clips.flatMap((clip) => (clip.place ? [{ id: clip.id, place: clip.place }] : [])));
  if (before.length === 0) return;
  useStore.getState().dropIdeaPlaces(ideas.map((idea) => idea.id));
  haptic.success();
  toast(i18n.t("places.forgotten"), "location-outline", {
    action: {
      label: i18n.t("recentlyDeleted.undo"),
      onPress: () => {
        for (const { id, place } of before) useStore.getState().setClipPlace(id, place);
      },
    },
  });
}
