import React from "react";
import { I18nManager, Pressable, StyleSheet, Text, View } from "react-native";
import { GestureDetector, type PanGesture } from "react-native-gesture-handler";
import type { SharedValue } from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";
import { UserText } from "../../../i18n";
import { IconButton } from "../../common/IconButton";
import { IdeaPhotoThumb, useShownPhoto } from "../../common/IdeaPhotoThumb";
import { Press } from "../../common/Press";
import { LiveTimeReadout } from "../../common/LiveTimeReadout";
import { formatClipDate } from "../../../utils";
import { colors, spacing } from "../../../design/tokens";
import { playerScreenStyles } from "../styles";
import { useTranslation } from "react-i18next";

type PlayerHeaderSectionProps = {
  clipTitle: string;
  /** The sketch it is a take of, else the collection it lies in. */
  placeTitle?: string | null;
  createdAt: number;
  /** The idea's photo, small copy, and the sheet that shows it whole. */
  photoUri?: string | null;
  /** The picture is the collection's cover, not the sketch's own photo. */
  photoIsCover?: boolean;
  onOpenPhoto: () => void;
  /** The reel's playhead (0..1) and duration, read on the UI thread so the
   *  readout follows a drag live instead of waiting for the seek to land. */
  sharedProgress: SharedValue<number>;
  sharedDurationMs: SharedValue<number>;
  displayDuration: number;
  /** Collapsed (practice / reading): title tucks into the nav row so the reel
   *  and the open surface get the vertical room. */
  collapsed: boolean;
  /** Finger-tracking drag-to-collapse — bound to the HEADER ONLY so it never
   *  contests the reel scrub, loop handles, sliders, or lyric scrolling below. */
  dragGesture: PanGesture;
  /** Tapping the grabber closes the sheet — the card's handle is also its exit. */
  onDismiss: () => void;
  onOverflow: () => void;
  /** To the sketch this is a take of, or a loose clip's card in its collection. */
  onOpenPlace: () => void;
};

export function PlayerHeaderSection({
  clipTitle,
  placeTitle,
  createdAt,
  photoUri,
  photoIsCover = false,
  onOpenPhoto,
  sharedProgress,
  sharedDurationMs,
  displayDuration,
  collapsed,
  dragGesture,
  onDismiss,
  onOverflow,
  onOpenPlace,
}: PlayerHeaderSectionProps) {
  const { t } = useTranslation();
  const photo = useShownPhoto(photoUri);
  const openPlaceLabel = t("nowPlaying.openPlace", { name: placeTitle || clipTitle });
  const grabber = (
    <Pressable
      style={grabberStyles.grabberRow}
      onPress={onDismiss}
      hitSlop={{ top: 8, bottom: 10, left: 40, right: 40 }}
      accessibilityRole="button"
      accessibilityLabel={t("common.closePlayer")}
    >
      <View style={grabberStyles.grabber} />
    </Pressable>
  );
  // The player is a now-playing sheet, not a destination: the grabber (drag
  // down) and the footer ✕ are its exits — no chevron doubling them. The
  // overflow ⋯ shares the title row as a quiet warm-gray bare glyph.
  const overflowMenuButton = (
    <IconButton
      icon="ellipsis-horizontal"
      tone="muted"
      size={20}
      onPress={onOverflow}
      accessibilityLabel={t("common.moreOptions")}
    />
  );

  // Collapsed (practice / reading): title tucks into the nav row, metadata
  // hidden, so the reel sits near the top and the open surface / practice
  // console get the vertical room.
  if (collapsed) {
    return (
      <GestureDetector gesture={dragGesture}>
        <View style={playerScreenStyles.headerBlock}>
          {grabber}
          <View style={playerScreenStyles.navRow}>
            <Text style={playerScreenStyles.navTitle} numberOfLines={1}>
              {clipTitle}
            </Text>
            <View style={playerScreenStyles.navRowRight}>{overflowMenuButton}</View>
          </View>
        </View>
      </GestureDetector>
    );
  }

  // Expanded (player / listening): full title + metadata.
  return (
    <GestureDetector gesture={dragGesture}>
      <View style={playerScreenStyles.headerBlock}>
        {grabber}
      <View style={photo.shown ? artStyles.row : null}>
      {photo.shown ? (
        <Press onPress={onOpenPhoto} accessibilityRole="imagebutton" accessibilityLabel={t(photoIsCover ? "ideaPhoto.cover" : "ideaPhoto.photo")} testID="player-photo">
          <IdeaPhotoThumb uri={photo.shown} size={PLAYER_PHOTO_SIZE} onMissing={photo.onMissing} />
        </Press>
      ) : null}
      <View style={[playerScreenStyles.titleBlock, photo.shown ? artStyles.words : null]}>
        <View style={playerScreenStyles.titleRow}>
          <Press
            haptic="navigate"
            style={playerScreenStyles.titleFlex}
            onPress={onOpenPlace}
            accessibilityRole="button"
            accessibilityLabel={`${clipTitle}, ${openPlaceLabel}`}
          >
            <Text style={playerScreenStyles.title}>{clipTitle}</Text>
          </Press>
          {overflowMenuButton}
        </View>
        {/* One line: where it lives (the way there), when, and the time. How many layers
            there are is said once, over the lanes under the reel. */}
        <View style={playerScreenStyles.metaRow}>
          {placeTitle ? (
            <Press
              haptic="navigate"
              style={headerStyles.place}
              hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
              onPress={onOpenPlace}
              accessibilityRole="button"
              accessibilityLabel={openPlaceLabel}
              testID="playing-place"
            >
              <UserText style={[playerScreenStyles.metaText, headerStyles.placeText]} numberOfLines={1}>
                {placeTitle}
              </UserText>
              <Ionicons
                name={I18nManager.isRTL ? "chevron-back" : "chevron-forward"}
                size={12}
                color={colors.textMuted}
              />
            </Press>
          ) : null}
          <Text style={playerScreenStyles.metaText} numberOfLines={1}>{formatClipDate(createdAt)}</Text>
          <View style={playerScreenStyles.metaSpacer} />
          <LiveTimeReadout
            sharedProgress={sharedProgress}
            sharedDurationMs={sharedDurationMs}
            durationMs={displayDuration}
            style={playerScreenStyles.timingText}
          />
        </View>
      </View>
      </View>
      </View>
    </GestureDetector>
  );
}

/** The title and its meta line: the art never moves the reel down. */
const PLAYER_PHOTO_SIZE = 52;

const artStyles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  words: {
    flex: 1,
    minWidth: 0,
  },
});

const headerStyles = StyleSheet.create({
  // A long name gives way; the date and the time never do.
  place: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    flexShrink: 1,
    minWidth: 0,
    marginEnd: spacing.xs,
  },
  placeText: {
    flexShrink: 1,
  },
});

const grabberStyles = StyleSheet.create({
  grabberRow: {
    alignItems: "center",
    paddingTop: 6,
    paddingBottom: 2,
  },
  // Visible on paper: the old borderMuted sliver all but vanished, which is how a
  // draggable sheet got mistaken for a page (2026-09-07).
  grabber: {
    width: 40,
    height: 5,
    borderRadius: 3,
    backgroundColor: colors.textMuted,
  },
});
