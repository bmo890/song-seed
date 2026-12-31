import { META_DOT, metaLine } from "../../../i18n/direction";
import React, { useState } from "react";
import { Alert, View } from "react-native";
import { Press } from "../../common/Press";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation } from "@react-navigation/native";
import { useTranslation } from "react-i18next";
import { styles } from "../styles";
import { useStore } from "../../../state/useStore";
import { useIsReadOnlyIdea } from "../../../hooks/useReadOnly";
import { getIdSet } from "../../../state/librarySelectors";
import { useFullPlayerControls } from "../../../hooks/FullPlayerProvider";
import {
  getClipOverdubStemCount,
  getClipPlaybackDurationMs,
  hasClipPlaybackSource,
  isClipTitleAutoNamed,
  isClipWaveformSynthetic,
} from "../../../domain/clipPresentation";
import { fmtCardDuration, formatClipCardTime, formatClipDate } from "../../../utils";
import { type EvolutionListClipEntry, type TimelineClipEntry } from "../../../domain/clipGraph";
import { type SongIdea, type ClipVersion, type CustomTagDefinition, type InlinePlayerControls } from "../../../types";
import { getTagColor, getTagLabel, suggestedSectionTagsForClip } from "../songClipControls";
import { ClipCardEditForm } from "./clipCard/ClipCardEditForm";
import { ClipCardEvolutionGuide } from "./clipCard/ClipCardEvolutionGuide";
import { ClipCardPrimaryIndicator, PrimaryInk } from "./clipCard/ClipCardPrimaryIndicator";
import { ClipCardFoldKey, ClipCardVersionKey } from "./clipCard/ClipCardVersionKey";
import { EvolutionGlyph } from "../../common/EvolutionGlyph";
import { ClipNoteLine } from "../../common/clip/ClipNoteLine";
import { ClipTagBadges } from "../../common/clip/ClipTagBadges";
import { CARD_HOLD_MS, IdeaCard } from "../../common/IdeaCard";
import type { GestureResponderEvent } from "react-native";
import { haptic } from "../../../design/haptics";
import { colors } from "../../../design/tokens";

export type ClipCardEntry = TimelineClipEntry | EvolutionListClipEntry;

export type ClipCardModeProps = {
  idea: SongIdea;
  displayPrimaryId: string | null;
  isEditMode: boolean;
  isDraftProject: boolean;
  isParentPicking: boolean;
  parentPickSourceIdSet: Set<string>;
  parentPickInvalidTargetIdSet: Set<string>;
};

export type ClipCardEditingProps = {
  editingClipId: string | null;
  editingClipDraft: string;
  setEditingClipDraft: (value: string) => void;
  editingClipNotesDraft: string;
  setEditingClipNotesDraft: (value: string) => void;
  onBeginEditing: (clip: ClipVersion) => void;
  onSaveEditing: (clipId: string) => void;
  onCancelEditing: () => void;
};

export type ClipCardActionProps = {
  onOpenActions: (clip: ClipVersion) => void;
  longPressBehavior?: "select" | "actions";
  onOpenNotesSheet?: (clip: ClipVersion) => void;
  onPickParentTarget: (clipId: string) => void;
  onOpenTagPicker?: (clip: ClipVersion) => void;
  onLocateClip?: (clipId: string) => void;
};

export type ClipCardPlaybackProps = {
  globalCustomTags: CustomTagDefinition[];
  inlinePlayer: InlinePlayerControls;
  getHighlightValue: (clipId: string) => import("react-native").Animated.Value | null | undefined;
};

export type ClipCardContextProps = {
  mode: ClipCardModeProps;
  editing: ClipCardEditingProps;
  actions: ClipCardActionProps;
  playback: ClipCardPlaybackProps;
};

/** A thread head's history: how many older versions, and the fold. */
export type ClipCardFold = {
  count: number;
  expanded: boolean;
  onToggle: () => void;
};

type ClipCardProps = {
  entry: ClipCardEntry;
  context: ClipCardContextProps;
  displayOnly?: boolean;
  displayPrimary?: boolean;
  /** A thread head: the "N older" key in the footer unfolds its history. */
  fold?: ClipCardFold;
  /** Paper edges under the card: a take with versions, folded. */
  stacked?: boolean;
};

// Memoized: entries come from memoized lineage rows and `context` keeps referential
// stability (stable-handle callbacks + useMemo in ClipList/SongClipListContent), so a
// song-screen render only re-renders the cards whose data actually changed.
export const ClipCard = React.memo(function ClipCard({
  entry,
  context,
  displayOnly,
  displayPrimary,
  fold,
  stacked,
}: ClipCardProps) {
  const { t } = useTranslation();
  const {
    mode: {
      idea,
      displayPrimaryId,
      isEditMode,
      isDraftProject,
      isParentPicking,
      parentPickSourceIdSet,
      parentPickInvalidTargetIdSet,
    },
    editing: {
      editingClipId,
      editingClipDraft,
      setEditingClipDraft,
      editingClipNotesDraft,
      setEditingClipNotesDraft,
      onBeginEditing,
      onSaveEditing,
      onCancelEditing,
    },
    actions: {
      onOpenActions,
      longPressBehavior = "select",
      onOpenNotesSheet,
      onPickParentTarget,
      onOpenTagPicker,
      onLocateClip,
    },
    playback: { globalCustomTags, inlinePlayer, getHighlightValue },
  } = context;

  const { clip } = entry;
  const navigation = useNavigation();
  const clipSelectionMode = useStore((s) => s.clipSelectionMode);
  const isSelected = useStore((s) => getIdSet(s.selectedClipIds).has(clip.id));
  const isMoving = useStore((s) => s.movingClipId === clip.id);
  const startClipSelection = useStore((s) => s.startClipSelection);
  const toggleClipSelection = useStore((s) => s.toggleClipSelection);
  const setPendingPrimaryClipId = useStore((s) => s.setPendingPrimaryClipId);
  const setPlayerQueueForScreen = useStore((s) => s.setPlayerQueueForScreen);
  const inlineActive = useStore(
    (s) => s.inlineTarget?.ideaId === idea.id && s.inlineTarget.clipId === clip.id
  );
  const isInlinePlaying = useStore(
    (s) =>
      s.inlineTarget?.ideaId === idea.id &&
      s.inlineTarget.clipId === clip.id &&
      s.inlineIsPlaying
  );
  // This clip is the active dock / full-player session target.
  const sessionActive = useStore(
    (s) => s.playerTarget?.ideaId === idea.id && s.playerTarget.clipId === clip.id
  );
  // Scoped to this clip: a global play/pause flip used to re-render every take card.
  const sessionPlaying = useStore(
    (s) => s.playerTarget?.ideaId === idea.id && s.playerTarget.clipId === clip.id && s.playerIsPlaying
  );
  const { togglePlayer } = useFullPlayerControls();
  // Live inline preview position — subscribed only while this card is the
  // active preview target, so 5Hz position commits re-render one card.
  const inlinePositionMs = useStore((s) => (inlineActive ? s.inlinePositionMs : 0));
  // While the strip is held, the elapsed caption reads the position under the thumb.
  const [scrubPreviewMs, setScrubPreviewMs] = useState<number | null>(null);
  const inlineDurationMs = useStore((s) => (inlineActive ? s.inlineDurationMs : 0));
  // Now-playing treatment is reserved for the durable dock / full-player session.
  // A clip-card inline preview keeps its own plain look (its play/pause + scrubber).
  const nowPlaying = sessionActive;
  const nowPlayingIsPlaying = sessionActive && sessionPlaying;
  const highlightValue = getHighlightValue(clip.id);
  const isPrimaryCandidate = displayPrimaryId === clip.id;
  const compactDensity = entry.kind === "evolution" ? entry.compactPreview : false;
  const isParentPickSource = parentPickSourceIdSet.has(clip.id);
  const isInvalidParentTarget = isParentPicking && parentPickInvalidTargetIdSet.has(clip.id);
  const isValidParentTarget = isParentPicking && !isInvalidParentTarget;
  // Memoized: cards re-render often (store selectors, parent renders during playback),
  // and rebuilding tag colours + running the section-tag TITLE STRING MATCHER on every
  // render of every card was pure waste — the collection list precomputes its card meta
  // for the same reason.
  const tagBadges = React.useMemo(
    () =>
      (clip.tags ?? []).map((tagKey) => {
        const color = getTagColor(tagKey, idea.customTags, globalCustomTags);
        const label = getTagLabel(tagKey, idea.customTags, globalCustomTags);
        return {
          key: tagKey,
          label,
          backgroundColor: color.bg,
          textColor: color.text,
        };
      }),
    [clip.tags, globalCustomTags, idea.customTags]
  );
  // A parcel's take (until Keep) or an archived one reads and plays; it takes no
  // tags, notes or new versions (decision B).
  const readOnly = useIsReadOnlyIdea(idea.id);
  const canEditTags =
    !displayOnly && !readOnly && !isEditMode && !isDraftProject && !isParentPicking && !clipSelectionMode;
  const visibleTagBadges = tagBadges;
  // The add affordance is always offered while editable (labeled "Tag" when the
  // clip has none yet), so tagging is discoverable whether or not tags exist.
  const showAddTagButton = canEditTags;
  const tagSuggestions = React.useMemo(
    () =>
      canEditTags
        ? // One at a time: the footer is one line, and the next is offered once this is taken.
          suggestedSectionTagsForClip(clip.title, clip.tags ?? []).slice(0, 1).map((suggestion) => {
            const color = getTagColor(suggestion.key, idea.customTags, globalCustomTags);
            return { key: suggestion.key, label: suggestion.label, textColor: color.text };
          })
        : [],
    [canEditTags, clip.tags, clip.title, globalCustomTags, idea.customTags]
  );
  const applyTag = (tagKey: string) => {
    haptic.tap();
    const current = clip.tags ?? [];
    if (current.includes(tagKey)) return;
    useStore.getState().setClipTags(idea.id, clip.id, [...current, tagKey]);
  };
  const playbackDurationMs = getClipPlaybackDurationMs(clip);
  const overdubStemCount = getClipOverdubStemCount(clip);
  const durationLabel = playbackDurationMs ? fmtCardDuration(playbackDurationMs) : "0:00";
  const inlineTotalMs = inlineDurationMs || playbackDurationMs || 0;
  // Auto-named clips carry the absolute time in their title, so the meta row
  // shows relative recency instead of echoing it; named clips keep time-of-day.
  const titleIsAuto = isClipTitleAutoNamed(clip);
  const createdAtTime = titleIsAuto
    ? formatClipDate(clip.createdAt)
    : formatClipCardTime(clip.createdAt);
  const createdAtWithLayers =
    overdubStemCount > 0
      ? `${createdAtTime}${META_DOT}${t("navigation.layerCount", { count: overdubStemCount })}`
      : createdAtTime;
  // Thread heads carry their version quietly in the footer: "v2 · Just now".
  const createdAtLabel =
    entry.kind === "evolution" && !entry.indented && (entry.versionCount ?? 0) > 1
      ? metaLine([
          t("clipLineage.versionTag", { number: entry.versionNumber ?? entry.versionCount }),
          createdAtWithLayers,
        ])
      : createdAtWithLayers;
  // Playback survives selection mode: the lead glyph is its own hit target, so
  // you can audition each candidate before committing to a multi-select.
  const canToggleInlinePlayback = !isDraftProject && !isParentPicking;
  const canShowTrailingAction =
    !displayOnly && !clipSelectionMode && !isEditMode && !isDraftProject && !isParentPicking;
  // "+ Version" (record a new version) is on every Evolution card, a lone take
  // and a thread's head alike (2026-10-15); an indented child is part of a
  // thread, which carries it on its head.
  const showVersionKey =
    canShowTrailingAction && !readOnly && entry.kind === "evolution" && !entry.indented;
  // Timeline cards swap reply for a "jump to Evolution" locate action.
  const showLocateButton =
    canShowTrailingAction && entry.kind === "timeline" && !!onLocateClip;
  const openPlayer = async () => {
    if (!hasClipPlaybackSource(clip)) return;
    await inlinePlayer.resetInlinePlayer();
    setPlayerQueueForScreen([{ ideaId: idea.id, clipId: clip.id }], 0, true);
  };

  const beginActions = () => {
    onOpenActions(clip);
  };
  const beginSelection = () => {
    haptic.grab();
    startClipSelection(clip.id);
  };
  const handleSetPrimary = () => {
    setPendingPrimaryClipId(clip.id);
  };
  const handleReply = async () => {
    await inlinePlayer.resetInlinePlayer();
    useStore.getState().requestPlayerClose();
    // A take that already holds the recorder is brought back, never re-aimed (D-H2).
    useStore.getState().armRecording({ ideaId: idea.id, parentClipId: clip.id });
    navigation.navigate("Recording" as never);
  };
  const handleLongPress = () => {
    if (displayOnly || isParentPicking) return;
    if (clipSelectionMode) {
      toggleClipSelection(clip.id);
      return;
    }
    if (longPressBehavior === "actions") {
      beginActions();
      return;
    }
    beginSelection();
  };
  // The keys on the card forward the same hold (the card owns the gesture); a
  // read-only card has none, so its keys keep their plain press.
  const keyLongPress = displayOnly ? undefined : handleLongPress;
  const handlePress = async () => {
    if (displayOnly) {
      await openPlayer();
      return;
    }
    if (isDraftProject) return;
    if (isParentPicking) {
      if (isInvalidParentTarget) return;
      onPickParentTarget(clip.id);
      return;
    }
    if (clipSelectionMode) {
      toggleClipSelection(clip.id);
      return;
    }
    if (isEditMode) {
      onBeginEditing(clip);
      return;
    }
    await openPlayer();
  };
  const handleTagsPress = (event: GestureResponderEvent) => {
    event.stopPropagation();
    if (onOpenTagPicker) {
      onOpenTagPicker(clip);
      return;
    }
    onOpenNotesSheet?.(clip);
  };

  const showPrimaryInk =
    !displayOnly && (displayPrimary || isPrimaryCandidate || clip.isPrimary);

  // Compute container extra style for parent-picking visual states
  // Choosing a parent: the moving take fades, the ones it can't join dim,
  // the rest stay as they are (no outline on every card).
  const parentPickContainerStyle = isParentPickSource
    ? styles.songDetailVersionCardParentSource
    : isParentPicking && isInvalidParentTarget
      ? styles.songDetailVersionCardParentTargetDisabled
      : undefined;

  return (
    <View style={styles.songDetailClipRowWrap}>
      <ClipCardEvolutionGuide entry={entry.kind === "evolution" ? entry : null} />

      <IdeaCard
        containerStyle={[{ flex: 1 }, parentPickContainerStyle ?? null]}
        // Primary rides the title row (before the duration) — the line the eye
        // reads first. No spine, no crown: a rare status earns visibility from
        // placement, not from another surface on an already-layered page.
        titleAccessory={
          clip.isBookmarked || showPrimaryInk ? (
            <>
              {/* Bookmark is a mark, not a badge: it sits in the reading line
                  like the stem rows' glyph, never on top of the duration. */}
              {clip.isBookmarked ? (
                <Ionicons name="bookmark" size={12} color={colors.primary} />
              ) : null}
              {showPrimaryInk ? <PrimaryInk label={t("common.primary")} /> : null}
            </>
          ) : undefined
        }
        // While choosing a parent the moving take fades instead (no outline).
        selected={(isSelected || isMoving) && !isParentPicking}
        inlineActive={inlineActive}
        isInlinePlaying={isInlinePlaying}
        nowPlaying={nowPlaying}
        nowPlayingIsPlaying={nowPlayingIsPlaying}
        compact={compactDensity}
        stacked={stacked}
        highlightValue={highlightValue ?? null}
        canPlay={hasClipPlaybackSource(clip)}
        // Session sits on this exact take → the lead mirrors/drives the dock
        // rather than starting a second inline preview of the same clip.
        sessionLead={sessionActive ? (sessionPlaying ? "playing" : "paused") : null}
        durationLabel={durationLabel}
        onPressLead={() => {
          if (!canToggleInlinePlayback) return;
          if (!hasClipPlaybackSource(clip)) return;
          haptic.tap();
          if (sessionActive) {
            void togglePlayer();
            return;
          }
          // The sketch's takes, in the order its own Play all uses.
          void inlinePlayer.toggleInlinePlayback(idea.id, clip, () =>
            idea.clips
              .filter((candidate) => hasClipPlaybackSource(candidate))
              .map((candidate) => ({ ideaId: idea.id, clip: candidate }))
          );
        }}
        onLongPressLead={displayOnly ? undefined : handleLongPress}
        onPress={handlePress}
        onLongPress={handleLongPress}
        title={clip.title}
        titleIsAuto={titleIsAuto}
        waveformPeaks={clip.waveformPeaks ?? null}
        waveformSynthetic={isClipWaveformSynthetic(clip)}
        trailing={
          <>
            <ClipCardPrimaryIndicator
              displayOnly={displayOnly}
              isParentPickSource={isParentPickSource}
              isEditMode={isEditMode}
              isPrimaryCandidate={isPrimaryCandidate}
              isPrimary={clip.isPrimary}
              onSetPrimary={handleSetPrimary}
              onLongPress={keyLongPress}
            />
            {showLocateButton ? (
              <Press
                haptic="none"
                style={styles.songDetailVersionHistoryBtn}
                onPress={(e) => {
                  e.stopPropagation();
                  onLocateClip?.(clip.id);
                }}
                onLongPress={keyLongPress}
                delayLongPress={CARD_HOLD_MS}
                accessibilityRole="button"
                accessibilityLabel={t("clipLineage.findEvolution")}
              >
                <EvolutionGlyph size={16} color={colors.textMuted} />
              </Press>
            ) : null}
            {/* "+ Version" stays farthest right: the forward action. */}
            {showVersionKey ? (
              <ClipCardVersionKey title={clip.title} onPress={handleReply} onLongPress={keyLongPress} />
            ) : null}
          </>
        }
        bodyContent={
          clip.notes ? (
            <ClipNoteLine
              notes={clip.notes ?? ""}
              disabled={!!displayOnly}
              // Read-only (a parcel's take, an archived one): the sheet opens to read
              // the whole note, never to edit it (decision B).
              onOpen={!displayOnly ? () => onOpenNotesSheet?.(clip) : undefined}
              onLongPress={handleLongPress}
            />
          ) : undefined
        }
        editContent={
          !displayOnly && editingClipId === clip.id ? (
            <ClipCardEditForm
              titleDraft={editingClipDraft}
              notesDraft={editingClipNotesDraft}
              onChangeTitle={setEditingClipDraft}
              onChangeNotes={setEditingClipNotesDraft}
              onSave={() => onSaveEditing(clip.id)}
              onCancel={onCancelEditing}
            />
          ) : undefined
        }
        footerDate={createdAtLabel}
        footerRightContent={
          <>
          {fold ? (
            <ClipCardFoldKey
              count={fold.count}
              expanded={fold.expanded}
              onToggle={fold.onToggle}
              onLongPress={keyLongPress}
            />
          ) : null}
          <ClipTagBadges
            tags={visibleTagBadges}
            disabled={!!displayOnly || readOnly}
            showAddButton={showAddTagButton}
            onPress={displayOnly || readOnly ? undefined : handleTagsPress}
            onLongPress={keyLongPress}
            suggestions={tagSuggestions}
            onApplySuggestion={applyTag}
            containerStyle={styles.clipCardTagsRowFooter}
          />
          </>
        }
        // The waveform strip is the inline player: progress + scrub map straight
        // onto the existing inline preview state — no engine changes. displayOnly
        // cards keep their previous behavior (no inline controls surface).
        inlineProgress={
          inlineTotalMs > 0 ? Math.min(1, inlinePositionMs / inlineTotalMs) : 0
        }
        inlineElapsedLabel={fmtCardDuration(scrubPreviewMs ?? inlinePositionMs)}
        onInlineScrubPreview={
          displayOnly
            ? undefined
            : (fraction) => {
                // Whole seconds: the same second again is the same state, no render.
                setScrubPreviewMs(
                  fraction == null ? null : Math.floor((fraction * inlineTotalMs) / 1000) * 1000
                );
              }
        }
        inlineClock={inlinePlayer.clock}
        onInlineScrubStart={
          displayOnly
            ? undefined
            : () => {
                void inlinePlayer.beginInlineScrub();
              }
        }
        onInlineScrub={
          displayOnly
            ? undefined
            : (fraction) => {
                void inlinePlayer.endInlineScrub(fraction * inlineTotalMs);
              }
        }
        onInlineScrubCancel={
          displayOnly
            ? undefined
            : () => {
                void inlinePlayer.cancelInlineScrub();
              }
        }
        onInlineClose={
          displayOnly
            ? undefined
            : () => {
                void inlinePlayer.resetInlinePlayer();
              }
        }
      />
    </View>
  );
});
