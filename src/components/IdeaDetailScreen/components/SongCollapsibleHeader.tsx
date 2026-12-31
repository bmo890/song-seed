import { META_DOT_WIDE, metaLine } from "../../../i18n/direction";
import { SegmentedControl } from "../../common/SegmentedControl";
import { StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Press } from "../../common/Press";
import { IdeaPhotoThumb, useShownPhoto } from "../../common/IdeaPhotoThumb";
import { WorkspaceArt } from "../../common/WorkspaceArt";
import { shownPhotoOf } from "../../../domain/ideaPhoto";
import { findWorkspaceOfIdea } from "../../../state/librarySelectors";
import { openIdeaPhotoNow } from "../../../services/ideaPhotoActions";
import { useStore } from "../../../state/useStore";
import { styles } from "../styles";
import { useSongScreen } from "../provider/SongScreenProvider";
import { ReadOnlyLine } from "../../common/ReadOnlyLine";
import { STAGE_INK, StageMark } from "../../common/StageMark";
import { colors, radii, spacing, text as textTokens } from "../../../design/tokens";
import { useTranslation } from "react-i18next";
import { UserText } from "../../../i18n";
import { formatLastEdited } from "../../../utils";
import { buildClipLineages } from "../../../domain/clipGraph";
import { type ClipVersion } from "../../../types";
import { PrimaryTakeLine } from "./PrimaryTakeLine";
import { sketchContents } from "../../../domain/sketchContents";

/** The one line that says what a sketch is for, on the first one opened (4B). */
export const FIRST_SKETCH_HINT = "firstSketchLine";

const SONG_TABS = [
  { key: "takes", labelKey: "screens.takes" },
  { key: "lyrics", labelKey: "screens.lyrics" },
  { key: "chart", labelKey: "screens.chart" },
  { key: "notes", labelKey: "screens.notes" },
] as const;

type SongCollapsibleHeaderProps = {
  /** The Takes tab hands in the primary it shows (an edit may have staged a
   *  new one) and the way to find it in the list. Other tabs read the stored
   *  primary, and its name opens the Takes tab. */
  primaryClip?: ClipVersion | null;
  onLocatePrimary?: () => void;
};

/**
 * The collapsible portion of the song-detail header: large title, the meta
 * line, the primary take line (sketches), then the Takes/Lyrics/Chart/Notes
 * tabs. The primary line sits ABOVE the tabs and on every tab, so switching
 * tabs never moves them. Rendered inside `CollapsingHeaderOverlay` so it slides up
 * and clips away on scroll.
 */
export function SongCollapsibleHeader({ primaryClip, onLocatePrimary }: SongCollapsibleHeaderProps) {
  const { t } = useTranslation();
  const { screen } = useSongScreen();
  const selectedIdea = screen.selectedIdea;
  const contents = sketchContents(selectedIdea);
  const photo = useShownPhoto(shownPhotoOf(selectedIdea)?.thumbUri);
  const ideaId = selectedIdea?.id;
  const workspaceColor = useStore((s) => (ideaId ? findWorkspaceOfIdea(s.workspaces, ideaId)?.color : undefined));
  const firstSketchLineSeen = useStore((s) => s.seenHints.includes(FIRST_SKETCH_HINT));
  if (!selectedIdea) return null;

  const isProject = selectedIdea.kind === "project";
  // Every sketch wears a picture here, as on its card: its photo, else the workspace's quiet
  // artwork with the way to add one (founder, 2026-12-30). A draft or a parcel can't take one.
  const canAddPhoto = !selectedIdea.isDraft && !screen.isReadOnly;
  const canOpenPhoto = !!selectedIdea.photo || canAddPhoto;
  // Takes = lineages (a take and its re-recordings count once), matching the
  // TAKES label on the list below — not raw clip versions.
  const takeCount = isProject ? buildClipLineages(selectedIdea.clips).length : 0;
  // In edit mode the title is edited in the fixed nav header, so the collapsible
  // title block + tabs are suppressed here to avoid a duplicate title.
  // Songs edit via a sheet, so their title + tabs stay visible while editing.
  // Clips still use the in-place edit (title moves into the nav), so hide there.
  const showTitle = isProject || !screen.isEditMode;
  const showTabs = isProject;
  const primary =
    primaryClip !== undefined
      ? primaryClip
      : isProject
        ? selectedIdea.clips.find((clip) => clip.isPrimary) ?? null
        : null;

  return (
    // box-none + a non-interactive title lets drags on the title fall through to
    // the scroll view beneath, while the tabs and the primary line capture taps.
    <View pointerEvents="box-none">
      {showTitle ? (
        <View style={isProject ? photoStyles.row : null} pointerEvents="box-none">
        <View style={[styles.songDetailTitleBlock, isProject ? photoStyles.words : null]} pointerEvents="none">
          {/* The type now rides in the nav row's back label ("‹ IDEAS · SKETCH"), so
              the title stands alone here (2026-09-07). */}
          <UserText style={styles.songDetailPageTitleLarge}>{selectedIdea.title}</UserText>
          {isProject ? (
            <View style={styles.songDetailProgressStrip}>
              {/* Stage as editorial ink (dial + word in the stage's warm hue) —
                  display-only here; the stage is changed in the edit sheet. It
                  leads a quiet meta line: stage · takes · last edit. */}
              <View style={styles.songDetailStageInk}>
                <StageMark status={selectedIdea.status} size={12} />
                <Text
                  style={[
                    styles.songDetailStageInkText,
                    { color: STAGE_INK[selectedIdea.status] ?? colors.textMuted },
                  ]}
                >
                  {t(`stages.${selectedIdea.status}`)}
                </Text>
              </View>
              <Text style={styles.songDetailMetaLine} numberOfLines={1}>
                {"·  " +
                  metaLine([
                    t("brand.takeCount", { count: takeCount }),
                    formatLastEdited(selectedIdea.lastActivityAt),
                  ], META_DOT_WIDE)}
              </Text>
            </View>
          ) : null}
          {/* A parcel (until Keep) or an archive: says why nothing here edits. */}
          <ReadOnlyLine reason={screen.readOnlyReason} />
        </View>
        {isProject ? (
          <Press
            onPress={() => openIdeaPhotoNow(selectedIdea.id)}
            disabled={!canOpenPhoto}
            accessibilityRole="imagebutton"
            accessibilityLabel={t(selectedIdea.photo || !canAddPhoto ? "ideaPhoto.photo" : "ideaPhoto.add")}
            testID="sketch-photo"
          >
            {photo.shown ? (
              <IdeaPhotoThumb uri={photo.shown} size={SKETCH_PHOTO_SIZE} onMissing={photo.onMissing} />
            ) : (
              <View style={photoStyles.art}>
                <WorkspaceArt quiet color={workspaceColor} size={SKETCH_PHOTO_SIZE} />
                {canOpenPhoto ? (
                  <View style={photoStyles.disc}>
                    <Ionicons name="image-outline" size={16} color={colors.textStrong} />
                  </View>
                ) : null}
              </View>
            )}
          </Press>
        ) : null}
        </View>
      ) : null}

      {/* What a sketch is for, said once, on paper (founder, 2026-11-30: versions
          are the point, not lyrics alone). The ✕ closes it for good. */}
      {showTitle && isProject && !firstSketchLineSeen && !screen.readOnlyReason ? (
        <View style={hintStyles.line}>
          <Ionicons name="information-circle-outline" size={16} color={colors.textMuted} />
          <Text style={hintStyles.text}>{t("explainSketch.firstSketchLine")}</Text>
          <Press
            feel="glyph"
            // Haptics vocabulary: light, a small state flip.
            haptic="light"
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t("common.close")}
            onPress={() => useStore.getState().markHintSeen(FIRST_SKETCH_HINT)}
          >
            <Ionicons name="close" size={16} color={colors.textMuted} />
          </Press>
        </View>
      ) : null}

      {showTitle && isProject && primary ? (
        <PrimaryTakeLine clip={primary} onLocate={onLocatePrimary} />
      ) : null}

      {showTabs ? (
        // The shared tab control (2026-10-15): it was a hand-built copy of the
        // segmented track; now the same ink tabs as every other choice.
        <View style={styles.songDetailSongTabs}>
          <SegmentedControl
            // A quiet dot on Lyrics, Chart and Notes when there is something there,
            // so a bandmate opening a sent sketch sees there are notes to read.
            options={SONG_TABS.map((tab) => ({
              key: tab.key,
              label: t(tab.labelKey),
              mark: tab.key !== "takes" && contents[tab.key],
            }))}
            selectedKey={screen.songTab}
            onSelect={(key) => screen.setSongTab(key)}
          />
        </View>
      ) : null}
    </View>
  );
}

/** The title's line and the meta line under it. */
const SKETCH_PHOTO_SIZE = 56;

const photoStyles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  words: {
    flex: 1,
    minWidth: 0,
  },
  art: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.lg,
    overflow: "hidden",
  },
  // The see-through disc a card's play key sits on.
  disc: {
    position: "absolute",
    width: 30,
    height: 30,
    borderRadius: radii.round,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.photoDisc,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.photoDiscRing,
  },
});

const hintStyles = StyleSheet.create({
  line: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    marginBottom: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderMuted,
  },
  text: {
    ...textTokens.supporting,
    color: colors.textStrong,
    flex: 1,
  },
});
