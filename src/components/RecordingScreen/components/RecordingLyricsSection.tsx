import React, { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { PlayerLyricsPanel, type RecordingLyricsPage } from "../../PlayerScreen/PlayerLyricsPanel";
import { formatClipDate } from "../../../utils";
import type { ChordSheet, LyricsLine } from "../../../types";

type RecordingLyricsSectionProps = {
  text: string;
  chordLines?: LyricsLine[];
  /** A sketch's own lyrics: their version. A page read from the pad has none. */
  versionCount: number | null;
  updatedAt: number | null;
  elapsedMs: number;
  isRecording: boolean;
  isPaused: boolean;
  expanded: boolean;
  autoscrollMode: "off" | "follow" | "manual";
  autoscrollSpeedMultiplier: number;
  onToggleExpanded: (value: boolean) => void;
  onToggleAutoscroll: (enabled: boolean) => void;
  onAutoscrollInterrupted: () => void;
  onSelectAutoscrollSpeedMultiplier: (value: number) => void;
  ideaId?: string | null;
  /** A page from the pad: its name, and a press to choose another page. */
  label?: string;
  onPressLabel?: () => void;
  editable?: boolean;
  editing?: boolean;
  onChangeText?: (text: string) => void;
  onToggleEditing?: (editing: boolean) => void;
  /** Inside a sketch: its chart and notes beside the lyrics, when it has them. */
  chartSheet?: ChordSheet | null;
  notesText?: string;
};

export function RecordingLyricsSection({
  text,
  chordLines,
  versionCount,
  updatedAt,
  elapsedMs: _elapsedMs,
  isRecording,
  isPaused,
  expanded,
  autoscrollMode,
  autoscrollSpeedMultiplier,
  onToggleExpanded,
  onToggleAutoscroll,
  onAutoscrollInterrupted,
  onSelectAutoscrollSpeedMultiplier,
  ideaId = null,
  label,
  onPressLabel,
  editable = false,
  editing = false,
  onChangeText,
  onToggleEditing,
  chartSheet = null,
  notesText = "",
}: RecordingLyricsSectionProps) {
  // One object per mode: the panel never reads the time fields (its follow
  // scroll runs on its own interval), so the tick used to defeat the panel's
  // memo for nothing.
  const autoscrollState = useMemo(
    () => ({ mode: autoscrollMode, currentTimeMs: 0, durationMs: 0, activeLineId: null }),
    [autoscrollMode]
  );
  const { t } = useTranslation();
  // The sketch's pages, the ones that hold something (founder, 2026-11-30). The
  // choice is this screen's own: it starts on the lyrics every time.
  const [activePage, setActivePage] = React.useState<RecordingLyricsPage>("lyrics");
  const pages = useMemo(() => {
    const list: { key: RecordingLyricsPage; label: string }[] = [{ key: "lyrics", label: t("screens.lyrics") }];
    if (chartSheet && chartSheet.sections.length > 0) list.push({ key: "chart", label: t("screens.chart") });
    if (notesText.trim()) list.push({ key: "notes", label: t("screens.notes") });
    return list;
  }, [chartSheet, notesText, t]);
  const shownPage = pages.some((page) => page.key === activePage) ? activePage : "lyrics";
  return (
    <PlayerLyricsPanel
      text={text}
      chordLines={chordLines}
      versionLabel={versionCount != null ? t("lyrics.version", { number: versionCount }) : ""}
      // The app's recency ladder ("Yesterday", "Tue", "Jun 26"), not
      // toLocaleString's "27/07/2026, 16:08:48" — a machine stamp is the one
      // voice this app never uses.
      updatedAtLabel={updatedAt != null ? formatClipDate(updatedAt) : ""}
      autoscrollState={autoscrollState}
      variant="recording"
      ideaId={ideaId}
      expanded={expanded}
      defaultExpanded={false}
      onToggleExpanded={onToggleExpanded}
      autoscrollEnabled={autoscrollMode === "follow"}
      // Scroll is allowed when not take-paused; the panel decides idle (Test) vs take.
      autoscrollActive={!isPaused}
      isRecording={isRecording}
      autoscrollSpeedMultiplier={autoscrollSpeedMultiplier}
      onToggleAutoscroll={onToggleAutoscroll}
      onAutoscrollInterrupted={onAutoscrollInterrupted}
      onSelectAutoscrollSpeedMultiplier={onSelectAutoscrollSpeedMultiplier}
      label={label}
      onPressLabel={onPressLabel}
      editable={editable}
      editing={editing}
      onChangeText={onChangeText}
      onToggleEditing={onToggleEditing}
      pages={pages}
      activePage={shownPage}
      onSelectPage={setActivePage}
      chartSheet={chartSheet}
      notesText={notesText}
    />
  );
}
