import { META_DOT_WIDE, metaLine } from "../../../i18n/direction";
import { ViewInCollectionButton } from "../../common/ViewInCollectionButton";
import { SentLinkChip } from "../../common/SentLinkChip";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import DraggableFlatList from "react-native-draggable-flatlist";
import { Ionicons } from "@expo/vector-icons";
import { colors, radii, spacing, text as textTokens } from "../../../design/tokens";
import { haptic } from "../../../design/haptics";
import { styles } from "../styles";
import { fmtDuration } from "../../../utils";
import { SelectionActionSheet } from "../../common/SelectionActionSheet";
import { EmptyState } from "../../common/EmptyState";
import { NowPlayingIndicator } from "../../common/NowPlayingIndicator";
import { Press } from "../../common/Press";
import { useStore } from "../../../state/useStore";
import type { Playlist } from "../../../types";
import type { PlaylistTrack } from "../../../domain/playlistPlayback";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useLocale } from "../../../i18n";

function formatTotalDuration(ms: number | null, t: TFunction) {
  if (ms == null) return null;
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return t("library.lessMinute");
  if (minutes < 60) return t("library.minutes", { count: minutes });
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? t("library.hoursMinutes", { hours, minutes: rest }) : t("library.hours", { count: hours });
}

function formatUpdatedAt(timestamp: number, t: TFunction, locale: string) {
  const ageHours = Math.max(0, Math.floor((Date.now() - timestamp) / 3600000));
  if (ageHours < 1) return t("library.updatedNow");
  if (ageHours < 24) return t("library.updatedHours", { count: ageHours });
  const ageDays = Math.floor(ageHours / 24);
  if (ageDays < 7) return t("library.updatedDays", { count: ageDays });
  return t("library.updatedDate", { date: new Date(timestamp).toLocaleDateString(locale, { month: "short", day: "numeric" }) });
}

/**
 * The playlist page as a media player: editorial header with one primary Play
 * and a quiet shuffle key beside it, then simple numbered track rows — tap a
 * row to play the playlist from there (playback runs in the global mini dock).
 * Reorder/remove live behind Edit.
 */
export function PlaylistDetailView({
  playlist,
  tracks,
  durationMs,
  nowPlayingItemId,
  isPlaying,
  editMode,
  onToggleEditMode,
  onTogglePlayback,
  onPlayFromTrack,
  onShuffle,
  onAddItems,
  onRename,
  onShare,
  onGetLink,
  onDelete,
  onRemoveItem,
  onReorderItems,
  onLocateTrack,
}: {
  playlist: Playlist;
  tracks: PlaylistTrack[];
  durationMs: number | null;
  nowPlayingItemId: string | null;
  isPlaying: boolean;
  editMode: boolean;
  onToggleEditMode: () => void;
  onTogglePlayback: () => void;
  onPlayFromTrack: (startItemId?: string) => void;
  /** Shuffle play — or, while this playlist plays, shuffle on/off. */
  onShuffle: () => void;
  onAddItems: () => void;
  onRename: () => void;
  onShare: () => void;
  onGetLink?: () => void;
  onDelete: () => void;
  onRemoveItem: (itemId: string) => void;
  onReorderItems: (orderedItemIds: string[]) => void;
  /** Show where a track lives: its collection, card highlighted. */
  onLocateTrack: (track: PlaylistTrack) => void;
}) {
  const { t } = useTranslation();
  const { formatLocale } = useLocale();
  const [menuVisible, setMenuVisible] = useState(false);
  // Share… drills into a second sheet: a file, or SongNook Send.
  const [shareMenuVisible, setShareMenuVisible] = useState(false);
  // Keep the last tracks scrollable above the media dock once playback starts.
  const playerDockHeight = useStore((s) => s.playerDockHeight);
  const isPlaylistActive = nowPlayingItemId != null;
  // Lit only while THIS playlist is the one playing shuffled.
  const queueShuffled = useStore((s) => s.playerQueueUnshuffled != null);
  const shuffleOn = isPlaylistActive && queueShuffled;
  const playableCount = tracks.filter((track) => track.available).length;

  const metaParts = [
    t("library.tracks", { count: tracks.length }),
    formatTotalDuration(durationMs, t),
    formatUpdatedAt(playlist.updatedAt, t, formatLocale),
  ].filter(Boolean);

  const header = (
    <View style={detailStyles.header}>
      <Text style={detailStyles.eyebrow}>{t("library.playlist")}</Text>
      <Text style={detailStyles.title} numberOfLines={2}>
        {playlist.title}
      </Text>
      <Text style={detailStyles.meta}>{metaLine(metaParts, META_DOT_WIDE)}</Text>
      <View style={detailStyles.linkChipRow}>
        <SentLinkChip entityId={playlist.id} />
      </View>

      <View style={detailStyles.actionRow}>
        <Pressable
          style={({ pressed }) => [
            detailStyles.playBtn,
            playableCount === 0 ? detailStyles.playBtnDisabled : null,
            pressed ? styles.pressDown : null,
          ]}
          onPress={() => {
            haptic.tap();
            if (isPlaylistActive) {
              onTogglePlayback();
            } else {
              onPlayFromTrack();
            }
          }}
          accessibilityRole="button"
          accessibilityLabel={isPlaylistActive && isPlaying ? t("common.pause") : t("library.playPlaylist")}
        >
          <Ionicons
            name={isPlaylistActive && isPlaying ? "pause" : "play"}
            size={22}
            color={colors.onPrimary}
            style={isPlaylistActive && isPlaying ? null : detailStyles.playIconNudge}
          />
        </Pressable>

        <Press
          // A mode flip that should land (haptics.ts: light).
          haptic="light"
          style={[detailStyles.quietBtn, shuffleOn ? detailStyles.quietBtnActive : null]}
          onPress={onShuffle}
          disabled={playableCount < 2}
          accessibilityRole="button"
          accessibilityState={{ selected: shuffleOn, disabled: playableCount < 2 }}
          accessibilityLabel={t("library.shufflePlaylist")}
          testID="playlist-shuffle"
        >
          <Ionicons name="shuffle" size={18} color={shuffleOn ? colors.primaryDeep : colors.textStrong} />
        </Press>

        <Pressable
          style={({ pressed }) => [detailStyles.quietBtn, pressed ? styles.pressDown : null]}
          onPress={onAddItems}
          accessibilityRole="button"
          accessibilityLabel={t("library.addTracksA11y")}
        >
          <Ionicons name="add" size={19} color={colors.textStrong} />
        </Pressable>

        <Pressable
          style={({ pressed }) => [
            detailStyles.quietBtn,
            editMode ? detailStyles.quietBtnActive : null,
            pressed ? styles.pressDown : null,
          ]}
          onPress={onToggleEditMode}
          accessibilityRole="button"
          accessibilityLabel={editMode ? t("library.doneEditing") : t("library.editPlaylist")}
        >
          <Ionicons
            name={editMode ? "checkmark" : "pencil"}
            size={16}
            color={editMode ? colors.primaryDeep : colors.textStrong}
          />
        </Pressable>

        <View style={detailStyles.actionSpacer} />

        <Pressable
          style={({ pressed }) => [detailStyles.quietBtn, pressed ? styles.pressDown : null]}
          onPress={() => setMenuVisible(true)}
          accessibilityRole="button"
          accessibilityLabel={t("library.playlistOptions")}
        >
          <Ionicons name="ellipsis-horizontal" size={16} color={colors.textStrong} />
        </Pressable>
      </View>

      {editMode ? (
        <Text style={detailStyles.editHint}>{t("library.reorderHint")}</Text>
      ) : null}
    </View>
  );

  return (
    <>
      <DraggableFlatList
        // The list must be given the screen's remaining height: without it the
        // wrapper grows to its content and a long list runs off the bottom
        // with nothing to scroll (founder, 2026-10-13).
        containerStyle={styles.flexFill}
        data={tracks}
        keyExtractor={(track) => track.itemId}
        onDragBegin={haptic.grab}
        onDragEnd={({ data }) => onReorderItems(data.map((track) => track.itemId))}
        contentContainerStyle={[styles.libraryScrollContent, { paddingBottom: 36 + playerDockHeight }]}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={header}
        ListEmptyComponent={
          <EmptyState
            compact
            icon="musical-notes-outline"
            title={t("library.noTracks")}
            body={t("library.noTracksBody")}
            actionLabel={t("library.addTracks")}
            onAction={onAddItems}
          />
        }
        renderItem={({ item: track, drag, isActive, getIndex }) => {
          const isNowPlaying = track.itemId === nowPlayingItemId;
          const index = (getIndex() ?? 0) + 1;

          return (
            <View style={[detailStyles.trackRow, isActive ? detailStyles.trackRowDragging : null]}>
              {editMode ? (
                <Pressable
                  style={({ pressed }) => [detailStyles.removeBtn, pressed ? styles.pressDown : null]}
                  onPress={() => onRemoveItem(track.itemId)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={t("library.removeItemA11y", { title: track.title })}
                >
                  <Ionicons name="remove-circle-outline" size={19} color={colors.danger} />
                </Pressable>
              ) : (
                <View style={detailStyles.trackNum}>
                  {isNowPlaying ? (
                    <NowPlayingIndicator playing={isPlaying} color={colors.primary} />
                  ) : (
                    <Text style={detailStyles.trackNumText}>{index}</Text>
                  )}
                </View>
              )}

              <Pressable
                style={({ pressed }) => [
                  detailStyles.trackMain,
                  pressed && !editMode && track.available ? styles.pressDown : null,
                ]}
                onPress={() => {
                  if (editMode || !track.available) return;
                  haptic.tap();
                  onPlayFromTrack(track.itemId);
                }}
                disabled={editMode || !track.available}
                accessibilityRole="button"
                accessibilityLabel={
                  track.available
                    ? t("library.playFromA11y", { title: track.title })
                    : t("library.unavailableA11y", { title: track.title })
                }
              >
                <Text
                  style={[
                    detailStyles.trackTitle,
                    isNowPlaying ? detailStyles.trackTitleActive : null,
                    !track.available ? detailStyles.trackTitleMissing : null,
                  ]}
                  numberOfLines={1}
                >
                  {track.title}
                </Text>
                <Text
                  style={[detailStyles.trackContext, !track.available ? detailStyles.trackContextMissing : null]}
                  numberOfLines={1}
                >
                  {track.available ? track.context : t("library.unavailableTrack")}
                </Text>
              </Pressable>

              {track.durationMs != null && track.available ? (
                <Text style={[detailStyles.trackDuration, isNowPlaying ? detailStyles.trackDurationActive : null]}>
                  {fmtDuration(track.durationMs)}
                </Text>
              ) : null}

              {!editMode && track.available && track.ideaId ? (
                <ViewInCollectionButton
                  testID="playlist-view-in-collection"
                  onPress={() => onLocateTrack(track)}
                  accessibilityLabel={t("common.viewInCollection", { title: track.title })}
                />
              ) : null}

              {editMode ? (
                <Pressable
                  style={({ pressed }) => [detailStyles.dragHandle, pressed ? styles.pressDown : null]}
                  onLongPress={drag}
                  delayLongPress={120}
                  accessibilityRole="button"
                  accessibilityLabel={t("common.reorderItem", { title: track.title })}
                >
                  <Ionicons name="reorder-three" size={18} color={colors.textSecondary} />
                </Pressable>
              ) : null}
            </View>
          );
        }}
      />

      <SelectionActionSheet
        visible={menuVisible}
        title={t("library.playlistOptions")}
        onClose={() => setMenuVisible(false)}
        actions={[
          {
            key: "rename",
            label: t("library.renamePlaylistAction"),
            icon: "pencil-outline",
            onPress: onRename,
          },
          {
            key: "share",
            label: t("library.share"),
            icon: "share-outline",
            opens: true,
            onPress: () => setShareMenuVisible(true),
          },
          {
            key: "delete",
            label: t("library.deletePlaylist"),
            icon: "trash-outline",
            tone: "danger",
            onPress: onDelete,
          },
        ]}
      />
      <SelectionActionSheet
        visible={shareMenuVisible}
        title={t("library.shareTitle")}
        onClose={() => setShareMenuVisible(false)}
        onBack={() => setMenuVisible(true)}
        actions={[
          { key: "export", label: t("shareExit.fileLabel"), icon: "folder-open-outline", exit: "export", onPress: onShare },
          ...(onGetLink
            ? [{ key: "songnook-send", label: t("library.getLink"), icon: "paper-plane-outline" as const, exit: "send" as const, onPress: onGetLink }]
            : []),
        ]}
      />
    </>
  );
}

const detailStyles = StyleSheet.create({
  linkChipRow: {
    marginTop: 12,
  },
  header: {
    paddingTop: 2,
    paddingBottom: 14,
  },
  eyebrow: {
    ...textTokens.annotation,
    color: colors.primary,
    marginBottom: 4,
  },
  title: {
    fontFamily: "Lora_500Medium",
    fontSize: 32,
    lineHeight: 38,
    color: colors.textPrimary,
  },
  meta: {
    ...textTokens.supporting,
    color: colors.textSecondary,
    marginTop: 6,
    fontVariant: ["tabular-nums"],
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    marginTop: 16,
  },
  playBtn: {
    width: 52,
    height: 52,
    borderRadius: radii.round,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  playBtnDisabled: {
    opacity: 0.4,
  },
  playIconNudge: {
    marginStart: 3,
  },
  // Secondary keys are bare ink glyphs (2026-10-18): no fill, no circle.
  // Active (editing, shuffle on) is terracotta ink.
  quietBtn: {
    width: 40,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  quietBtnActive: {},
  actionSpacer: {
    flex: 1,
  },
  editHint: {
    ...textTokens.caption,
    color: colors.textMuted,
    marginTop: 12,
  },
  trackRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingVertical: 11,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.page,
  },
  trackRowDragging: {
    backgroundColor: colors.surfaceHigh,
    borderRadius: radii.sm,
  },
  trackNum: {
    width: 24,
    alignItems: "center",
  },
  trackNumText: {
    ...textTokens.supporting,
    color: colors.textMuted,
    fontVariant: ["tabular-nums"],
  },
  trackMain: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  trackTitle: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 14,
    lineHeight: 19,
    color: colors.textPrimary,
  },
  trackTitleActive: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    color: colors.primary,
  },
  trackTitleMissing: {
    color: colors.textMuted,
  },
  trackContext: {
    ...textTokens.caption,
    fontFamily: "PlusJakartaSans_400Regular",
    color: colors.textSecondary,
  },
  trackContextMissing: {
    color: colors.textMuted,
    fontStyle: "italic",
  },
  trackDuration: {
    ...textTokens.caption,
    color: colors.textMuted,
    fontVariant: ["tabular-nums"],
  },
  trackDurationActive: {
    color: colors.primary,
  },
  removeBtn: {
    width: 24,
    alignItems: "center",
  },
  dragHandle: {
    width: 30,
    height: 30,
    alignItems: "center",
    justifyContent: "center",
  },
});
