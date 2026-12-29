import { looksMachineNamed } from "../../domain/titleNaming";
import React, { useState } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { IdeaCard } from "./IdeaCard";
import { ClipInlinePlayer } from "./ClipInlinePlayer";
import { IconButton } from "./IconButton";
import { StageInk } from "./StageMark";
import { styles } from "../../styles";
import type { IdeaStatus } from "../../types";
import { fmtCardDuration } from "../../utils";
import { useStore } from "../../state/useStore";
import { useMiniPlayerContext } from "../../hooks/FullPlayerProvider";
import { colors } from "../../design/tokens";
import { useTranslation } from "react-i18next";

export type InlineIdeaCardProps = {
  title: string;
  /** Earned serif: a machine name (timestamp, recorder filename) stays in
   *  plain Jakarta. Defaults to reading the title itself (titleNaming.ts);
   *  pass it when the caller knows the idea was renamed in the app. */
  titleIsAuto?: boolean;
  /** Projects get the semibold title + terracotta accent bar; clips don't. */
  isProject: boolean;
  /** Stage badge (projects only); pass null to hide it (e.g. clips). */
  status: IdeaStatus | null;
  durationMs: number;
  canPlay: boolean;
  /** The idea's photo, small copy (IdeaCard `photoUri`). */
  photoUri?: string | null;
  /** Where the idea lives: a sketch without a photo wears its colour. */
  workspaceId: string | null | undefined;
  /** Draws the collection card's waveform, which becomes the player while it sounds.
   *  `peaks` null holds its place while they are pending; omit for no strip. */
  waveform?: { peaks: number[] | null; synthetic?: boolean };
  /** This card is the active inline-player target. */
  isActive: boolean;
  isPlaying: boolean;
  /** Single muted footer line — a Revisit reason, an Activity action, etc. */
  footer?: string;
  /** Custom footer row; takes precedence over `footer` (e.g. an action label
   * plus an inline "view in collection" link). */
  footerContent?: React.ReactNode;
  onOpen: () => void;
  onTogglePlay: () => void;
  onStopPlay: () => void;
  onSeekStart: () => void;
  onSeek: (ms: number) => void;
  onSeekCancel: () => void;
  /** When provided, renders the trailing ⋯ button and wires long-press to it. */
  onOpenMenu?: () => void;
  containerStyle?: StyleProp<ViewStyle>;
};

/**
 * The canonical inline "idea row" card — a thin, opinionated wrapper over
 * IdeaCard shared by Revisit and Activity so both read exactly like the
 * collection card: lead play + duration, stage badge, a quiet ⋯ menu,
 * a tap-to-stop accessory, and an inline scrubber while playing. Callers only
 * supply normalized data + handlers and the single footer line.
 */
export function InlineIdeaCard({
  title,
  titleIsAuto,
  isProject,
  status,
  durationMs,
  canPlay,
  photoUri,
  workspaceId,
  waveform,
  isActive,
  isPlaying,
  footer,
  footerContent,
  onOpen,
  onTogglePlay,
  onStopPlay,
  onSeekStart,
  onSeek,
  onSeekCancel,
  onOpenMenu,
  containerStyle,
}: InlineIdeaCardProps) {
  const { t } = useTranslation();
  const durationLabel = durationMs > 0 ? fmtCardDuration(durationMs) : "--:--";
  const { clock } = useMiniPlayerContext();
  const workspaceColor = useStore((s) =>
    isProject ? s.workspaces.find((workspace) => workspace.id === workspaceId)?.color ?? null : null
  );
  const stripPlays = !!waveform && isActive;
  // Only the sounding card follows the player, and only by the second it shows.
  const elapsedSeconds = useStore((s) => (stripPlays ? Math.floor(s.inlinePositionMs / 1000) : 0));
  const liveDurationMs = useStore((s) => (stripPlays ? s.inlineDurationMs : 0));
  const [scrubSeconds, setScrubSeconds] = useState<number | null>(null);
  const totalMs = liveDurationMs || durationMs;

  const trailing =
    onOpenMenu ? (
      <View style={inlineStyles.trailing}>
        {onOpenMenu ? (
          <IconButton
            icon="ellipsis-horizontal"
            tone="muted"
            size={18}
            onPress={onOpenMenu}
            stopPropagation
            accessibilityLabel={t("common.moreOptions")}
          />
        ) : null}
      </View>
    ) : undefined;

  return (
    <IdeaCard
      stacked={isProject}
      canPlay={canPlay}
      photoUri={photoUri}
      sketchColor={isProject ? workspaceColor : undefined}
      isInlinePlaying={isPlaying}
      inlineActive={isActive}
      durationLabel={durationLabel}
      onPressLead={onTogglePlay}
      onPress={onOpen}
      onLongPress={onOpenMenu ?? onOpen}
      title={title}
      titleIsAuto={titleIsAuto ?? looksMachineNamed(title)}
      titleSemiBold={isProject}
      // Stage rides the title row everywhere it appears (collection, Shelf,
      // Revisit, Activity, Received) — one placement, one form.
      titleAccessory={status ? <StageInk status={status} /> : null}
      trailing={trailing}
      footerDate={footer}
      footerContent={footerContent}
      containerStyle={containerStyle}
      {...(waveform
        ? {
            waveformPeaks: waveform.peaks,
            waveformSynthetic: waveform.synthetic,
            inlineClock: clock,
            inlineElapsedLabel: fmtCardDuration((scrubSeconds ?? elapsedSeconds) * 1000),
            onInlineScrub: (fraction: number) => onSeek(fraction * totalMs),
            onInlineScrubStart: onSeekStart,
            onInlineScrubCancel: onSeekCancel,
            onInlineScrubPreview: (fraction: number | null) =>
              setScrubSeconds(fraction == null ? null : Math.floor((fraction * totalMs) / 1000)),
            onInlineClose: onStopPlay,
          }
        : null)}
      inlinePlayerContent={
        <ClipInlinePlayer
          fallbackDurationMs={durationMs}
          onSeek={onSeek}
          onSeekStart={onSeekStart}
          onSeekCancel={onSeekCancel}
          onClose={onStopPlay}
        />
      }
    />
  );
}

const inlineStyles = {
  trailing: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 6,
  },
};
