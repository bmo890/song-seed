import { useTranslation } from "react-i18next";
import { useStore } from "../../state/useStore";

/**
 * The picker line while Lyric Pad pages look for a home (founder, 2026-11-30): it
 * names the page and what it is looking for, "Choosing a clip for River song",
 * so the browse never forgets why it started. Several pages read as before.
 */
export function usePickingSongLabel(): string {
  const { t } = useTranslation();
  const picker = useStore((s) => s.songTargetPicker);
  const pageTitle = useStore((s) => {
    const ids = s.songTargetPicker?.noteIds;
    if (!ids || ids.length !== 1) return null;
    return s.notes.find((note) => note.id === ids[0])?.title.trim() || null;
  });
  if (!picker) return "";
  const title = pageTitle ?? t("common.untitled");
  if (picker.noteIds.length === 1 && picker.target === "clip") return t("selection.pickingClipFor", { title });
  if (picker.noteIds.length === 1 && picker.target === "sketch") return t("selection.pickingSketchFor", { title });
  return t("selection.pickingSongFor");
}
