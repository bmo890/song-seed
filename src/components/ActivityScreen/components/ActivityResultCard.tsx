import { shownPhotoOf } from "../../../domain/ideaPhoto";
import { StyleSheet, Text, View } from "react-native";
import { InlineIdeaCard } from "../../common/InlineIdeaCard";
import { ViewInCollectionButton } from "../../common/ViewInCollectionButton";
import { styles } from "../styles";
import type { ActivityItemResult } from "../helpers";
import { getDateBucket } from "../../../domain/dateBuckets";
import { findIdeaInLibrary } from "../../../state/librarySelectors";
import { useStore } from "../../../state/useStore";
import { colors } from "../../../design/tokens";
import { getPlayableClipForIdea, isClipWaveformSynthetic } from "../../../domain/clipPresentation";
import { useTranslation } from "react-i18next";

type ActivityResultCardProps = {
  result: ActivityItemResult;
  previousResult: ActivityItemResult | null;
  /** Several days chosen: each day is named above its first card. One day is already
   *  the page's own line. */
  showDayNames: boolean;
  onDayLayout: (dayLabel: string, y: number, height: number) => void;
  playback: {
    canPlayItem: (item: ActivityItemResult) => boolean;
    isItemPlaying: (item: ActivityItemResult) => boolean;
    getItemDurationMs: (item: ActivityItemResult) => number;
    activeInlineItemId: string | null;
    onTogglePlayItem: (item: ActivityItemResult) => void;
    onStopPlayItem: () => void;
    onSeekInline: (ms: number) => void;
    onSeekInlineStart: () => void;
    onSeekInlineCancel: () => void;
  };
  onOpenItem: () => void;
  onViewInCollection: () => void;
  onOpenMenu: () => void;
};

export function ActivityResultCard({
  result,
  previousResult,
  showDayNames,
  onDayLayout,
  playback,
  onOpenItem,
  onViewInCollection,
  onOpenMenu,
}: ActivityResultCardProps) {
  const { t } = useTranslation();
  const idea = useStore((s) => findIdeaInLibrary(s.workspaces, result.ideaId));
  const playClip = idea ? getPlayableClipForIdea(idea) : null;
  const isSong = result.ideaKind === "song";
  const canPlay = playback.canPlayItem(result);
  const isActive = playback.activeInlineItemId === result.ideaId && canPlay;
  const durationMs = playback.getItemDurationMs(result);
  const resultBucket = getDateBucket(result.latestAt);
  const previousBucket = previousResult ? getDateBucket(previousResult.latestAt) : null;
  const startsDay = previousBucket?.key !== resultBucket.key;

  const footerContent = (
    <View style={cardStyles.footer}>
      <Text style={cardStyles.actionLabel} numberOfLines={1}>
        {result.activityLabel}
      </Text>
      <ViewInCollectionButton
        testID="activity-view-in-collection"
        onPress={onViewInCollection}
        accessibilityLabel={t("activity.viewInCollection", { title: result.ideaTitle })}
      />
    </View>
  );

  return (
    <View
      style={styles.ideasListItemWrap}
      onLayout={(event) => {
        const { y, height } = event.nativeEvent.layout;
        if (startsDay) onDayLayout(resultBucket.label, y, height);
      }}
    >
      {startsDay && showDayNames ? (
        <View style={styles.ideasDayDividerRow}>
          <View style={styles.ideasDayDividerLine} />
          <Text style={styles.ideasDayDividerText}>{resultBucket.label}</Text>
          <View style={styles.ideasDayDividerLine} />
        </View>
      ) : null}

      <InlineIdeaCard
        title={result.ideaTitle}
        isProject={isSong}
        status={isSong ? result.ideaStatus : null}
        durationMs={durationMs}
        canPlay={canPlay}
        workspaceId={result.workspaceId}
        photoUri={shownPhotoOf(idea)?.thumbUri}
        waveform={playClip ? { peaks: playClip.waveformPeaks ?? null, synthetic: isClipWaveformSynthetic(playClip) } : undefined}
        isActive={isActive}
        isPlaying={playback.isItemPlaying(result)}
        footerContent={footerContent}
        onOpen={onOpenItem}
        onOpenMenu={onOpenMenu}
        onTogglePlay={() => playback.onTogglePlayItem(result)}
        onStopPlay={playback.onStopPlayItem}
        onSeekStart={playback.onSeekInlineStart}
        onSeek={playback.onSeekInline}
        onSeekCancel={playback.onSeekInlineCancel}
      />
    </View>
  );
}

const cardStyles = StyleSheet.create({
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    minHeight: 16,
  },
  actionLabel: {
    flexShrink: 1,
    fontSize: 11,
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontVariant: ["tabular-nums"],
    color: colors.textSecondary,
  },
});
