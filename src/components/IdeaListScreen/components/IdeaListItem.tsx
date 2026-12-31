import { metaLine } from "../../../i18n/direction";
import { shownPhotoOf } from "../../../domain/ideaPhoto";
import React, { useState } from "react";
import { Pressable, Text, View, Animated } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { dirIcon } from "../../../design/directionalIcons";
import { styles } from "../../../styles";
import { ClipVersion, InlinePlayerControls } from "../../../types";
import { fmtCardDuration, formatClipCardTime, formatClipDate, isIdeaTitleAutoNamed } from "../../../utils";
import { getDateBucket, getDateBucketLabel } from "../../../domain/dateBuckets";
import { useNavigation } from "@react-navigation/native";
import { getIdeaCreatedAt, getIdeaUpdatedAt, type IdeaSortMetric } from "../../../domain/ideaSort";
import { isClipWaveformSynthetic } from "../../../domain/clipPresentation";
import { buildDefaultSongbookItemsForIdea } from "../../../domain/songbookGrouping";
import { getIdeaListItemMeta } from "../ideaListItemMeta";
import { computeIdeaSearchMeta, EMPTY_SEARCH_META } from "../ideaSearchMeta";
import { getIdSet, getPickedIdeaIdSet, selectIdeaById } from "../../../state/librarySelectors";
import type { IdeaListItemMeta } from "../types";

const EMPTY_ITEM_META: IdeaListItemMeta = {
    playClip: null,
    clipDurationLabel: "0:00",
    projectPrimaryDurationLabel: "0:00",
    projectClipCount: 0,
    hasProjectLyrics: false,
    hasProjectChart: false,
    hasProjectNotes: false,
    hasProjectClipCount: false,
    hasExpandedProjectIndicators: false,
};

import { useStore } from "../../../state/useStore";
import { useFullPlayerControls } from "../../../hooks/FullPlayerProvider";
import { appActions } from "../../../state/actions";
import { useWorkspaceTheme } from "../../../context/WorkspaceThemeContext";
import { StageInk } from "../../common/StageMark";
import { IdeaCard } from "../../common/IdeaCard";
import { AppAlert } from "../../common/AppAlert";
import { colors } from "../../../design/tokens";
import { haptic } from "../../../design/haptics";
import { rowKind } from "../listGeometry";
import { toast } from "../../common/toastStore";
import { useTranslation } from "react-i18next";
import { getClipIdeaTags } from "../../../domain/ideaTags";
import { getTagColor, getTagLabel } from "../../IdeaDetailScreen/songClipControls";

type IdeaListItemProps = {
    /** The row reads its own idea from the store by id, so a library write that
     *  leaves this idea untouched never reaches it (its idea keeps its identity). */
    ideaId: string;
    rowLayoutsRef: React.MutableRefObject<Record<string, { y: number; height: number }>>;
    highlightMapRef: React.MutableRefObject<Record<string, Animated.Value>>;
    inlinePlayer: InlinePlayerControls,
    playIdeaFromList: (ideaId: string, clip: ClipVersion) => Promise<void> | void,
    openIdeaFromList: (ideaId: string, clip: ClipVersion) => Promise<void> | void,
    /** Stable fn + primitives (instead of a per-render closure) so the row's memo
     *  holds; the hide-day closure is built inside the row. */
    hideTimelineDay?: (metric: "created" | "updated", dayStartTs: number) => Promise<void> | void,
    activeTimelineMetric: "created" | "updated" | null,
    dayStartTs?: number | null,
    dayDividerLabel?: string | null,
    /** Names the collection after the date (All ideas). */
    collectionTitle?: string | null,
    searchNeedle: string,
    listDensity: "comfortable" | "compact",
    showDateDividers: boolean,
    sortMetric: IdeaSortMetric,
    lyricsFilterMode: "all" | "with" | "without",
    /** The row's measured height, for the list's exact geometry (listGeometry). */
    onRowHeight?: (entryKey: string, kind: string, height: number) => void,
    /** The fast-scroll handle is held: draw cheaply (hairline for the waveform). */
    listScrubbing?: boolean,
};

function IdeaListItemInner({
    ideaId,
    rowLayoutsRef,
    highlightMapRef,
    inlinePlayer,
    playIdeaFromList,
    openIdeaFromList,
    hideTimelineDay,
    activeTimelineMetric,
    dayStartTs,
    dayDividerLabel,
    collectionTitle,
    searchNeedle,
    listDensity,
    showDateDividers,
    sortMetric,
    lyricsFilterMode,
    onRowHeight,
    listScrubbing = false,
}: IdeaListItemProps) {
    const workspaceAccent = useWorkspaceTheme().accent;
    const { t } = useTranslation();
    // Null only for the frame between a deletion and the list dropping the row.
    const item = useStore((s) => selectIdeaById(s.workspaces, ideaId, s.activeWorkspaceId));
    // Selection mode is only consulted inside press handlers, so the row reads it
    // from the store at press time instead of re-rendering every mounted card
    // when the mode flips (2026-09-29).
    // A compilation is collecting: the collection is a picker. Cards wear a
    // pick ring, a tap picks instead of opening, and eligibility is visible —
    // a card the compilation can't take is dimmed with the reason (2026-09-11).
    const collectorKind = useStore((s) => s.libraryCollector?.kind ?? null);
    const globalCustomTags = useStore((s) => s.globalCustomClipTags);
    const collecting = collectorKind != null;
    const songTargetPicker = useStore((s) => s.songTargetPicker);
    const pickingSongTarget = songTargetPicker != null;
    const setSelectedIdeaId = useStore((s) => s.setSelectedIdeaId);

    const navigation = useNavigation();
    const rootNavigation = (navigation as any).getParent?.();
    const navigateRoot = (route: string, params?: object) =>
        (rootNavigation ?? navigation).navigate(route as never, params as never);

    const {
        playClip,
        clipDurationLabel,
        projectPrimaryDurationLabel,
        projectClipCount,
        hasProjectLyrics,
        hasProjectChart,
        hasProjectNotes,
        hasProjectClipCount,
        hasExpandedProjectIndicators,
    } = item ? getIdeaListItemMeta(item) : EMPTY_ITEM_META;
    // The matched line under the card — computed here for this idea only, and only
    // when the idea or the needle changes.
    const searchMeta = React.useMemo(
        () => (item ? computeIdeaSearchMeta(item, searchNeedle) : EMPTY_SEARCH_META),
        [item, searchNeedle]
    );
    const matchSnippet = searchMeta.snippet;
    const matchField = searchMeta.snippetField;
    const inlineActive = useStore(
        (s) => !!playClip && s.inlineTarget?.ideaId === ideaId && s.inlineTarget.clipId === playClip.id
    );
    const isInlinePlaying = useStore(
        (s) =>
            !!playClip &&
            s.inlineTarget?.ideaId === ideaId &&
            s.inlineTarget.clipId === playClip.id &&
            s.inlineIsPlaying
    );
    // Live inline preview position — subscribed only while this card is the
    // active preview target, so the 5Hz position commits re-render one row.
    const inlinePositionMs = useStore((s) => (inlineActive ? s.inlinePositionMs : 0));
    // While the strip is held, the elapsed caption reads the position under the thumb.
    const [scrubPreviewMs, setScrubPreviewMs] = useState<number | null>(null);
    const inlineDurationMs = useStore((s) => (inlineActive ? s.inlineDurationMs : 0));
    // This idea is the active dock / full-player session (any of its clips) —
    // idea-level, so a song card lights up whichever take is playing.
    const sessionActive = useStore((s) => s.playerTarget?.ideaId === ideaId);
    // Scoped to THIS idea: a play/pause flip anywhere (every track change, every
    // inline preview start) used to re-render every mounted card.
    const sessionPlaying = useStore((s) => s.playerTarget?.ideaId === ideaId && s.playerIsPlaying);
    // Clip-precise: the session is on THIS card's play clip. Then the lead glyph
    // mirrors and drives the session (pause/resume the dock) instead of starting
    // a second, competing inline preview of the same clip from 0:00.
    const sessionOnPlayClip = useStore(
        (s) =>
            !!playClip &&
            s.playerTarget?.ideaId === ideaId &&
            s.playerTarget.clipId === playClip.id
    );
    const { togglePlayer } = useFullPlayerControls();
    // "Now playing" (EQ indicator + terracotta title) is reserved for the durable
    // dock / full-player session. A clip-card inline PREVIEW keeps its own plain
    // presentation (its own play/pause button + scrubber) — it must not borrow the
    // now-playing treatment.
    const nowPlaying = sessionActive;
    const nowPlayingIsPlaying = sessionActive && sessionPlaying;
    const inlineTotalMs = inlineDurationMs || playClip?.durationMs || 0;

    // While a compilation is collecting, "selected" means "in the session's
    // basket" — the basket outlives this page (it spans collections and
    // workspaces), so it lives on the collector, not in the list selection.
    const isSelected = useStore((s) =>
        s.libraryCollector
            ? getPickedIdeaIdSet(s.libraryCollector.picks).has(ideaId)
            : getIdSet(s.selectedListIdeaIds).has(ideaId)
    );
    const compact = listDensity === "compact";
    // Eligibility per compilation kind: a songbook takes charts; a playlist and
    // a setlist take anything (a set packages whatever the song has — a
    // lyrics-only sketch is a valid entry). The song-target picker takes sketches
    // and loose clips (founder, 2026-11-30): a clip given a page becomes a sketch.
    const pickEligible = React.useMemo(() => {
        if (!item) return false;
        if (pickingSongTarget) return item.kind === "project" || item.kind === "clip";
        if (collectorKind === "songbook") return buildDefaultSongbookItemsForIdea(item).length > 0;
        return true;
    }, [collectorKind, item, pickingSongTarget]);
    // Every hook above runs unconditionally; nothing below is a hook.
    if (!item) return null;
    const pick: "on" | "disabled" | undefined =
        collecting || pickingSongTarget ? (pickEligible ? "on" : "disabled") : undefined;
    const pickNote = pick === "disabled" && collectorKind === "songbook" ? t("selection.noChartYet") : null;
    const togglePick = () => {
        if (!pickEligible) return;
        // haptics vocabulary: `tap` — an acknowledged press.
        haptic.tap();
        useStore.getState().toggleLibraryCollectorPick(ideaId);
    };
    const sortTs = sortMetric === "updated" ? getIdeaUpdatedAt(item) : getIdeaCreatedAt(item);
    // Rebuilt from stable pieces here (not passed as a closure) so memo props stay flat.
    // Grouped timeline entries always carry dayStartTs; the sortTs bucket is a fallback.
    const onHideDay =
        hideTimelineDay && activeTimelineMetric && showDateDividers && dayDividerLabel
            ? () => void hideTimelineDay(activeTimelineMetric, dayStartTs ?? getDateBucket(sortTs).startTs)
            : undefined;
    // Metadata only: one cohesive relative date. When the timeline is grouped it
    // dovetails with the section divider (never echoing it) instead of repeating
    // the day. The title is always the clip's own title — for unnamed clips that's
    // the auto date/time plug (e.g. "10:43 AM Jun 28th"); the relative date is the
    // footer's job, never the headline's.
    const displayTitle = item.title;
    // Earned serif: only titles the user actually named get Lora. Unedited
    // auto-timestamps AND imports still wearing their filename stay in quiet
    // tabular Jakarta until renamed.
    const titleIsAuto = isIdeaTitleAutoNamed({
        title: item.title,
        createdAt: getIdeaCreatedAt(item),
        importedAt: item.importedAt,
        isTitleAutoGenerated: item.isTitleAutoGenerated,
    });
    // Auto-named cards already carry the absolute time in their title, so the
    // meta row shows relative recency ("12m ago") instead of echoing it. Named
    // cards keep the time-of-day voice.
    const dateLabel = titleIsAuto
        ? formatClipDate(sortTs, showDateDividers ? getDateBucketLabel(sortTs) : undefined)
        : formatClipCardTime(sortTs, showDateDividers ? getDateBucketLabel(sortTs) : undefined);
    // A clip's tags, as quiet words in the meta row (comfortable density only;
    // compact drops all metadata). Three at most — the filter sees them all.
    const clipTagWords =
        !compact && item.kind === "clip"
            ? getClipIdeaTags(item)
                  .slice(0, 3)
                  .map((key) => ({
                      key,
                      label: t(`clipTags.${key}`, { defaultValue: getTagLabel(key, undefined, globalCustomTags) }),
                      ink: getTagColor(key, undefined, globalCustomTags).text,
                  }))
            : [];
    const beginSelection = () => {
        haptic.grab();
        useStore.getState().startListSelection(ideaId);
    };

    const confirmPickAsSongTarget = () => {
        if (!songTargetPicker) return;
        const count = songTargetPicker.noteIds.length;
        const isClip = item.kind === "clip";
        haptic.tap();
        AppAlert.confirm(
            isClip ? t("collection.addToClipTitle") : t("collection.addToSongTitle"),
            isClip
                ? t("collection.addToClipBody", { count, title: item.title })
                : t("collection.addToSongBody", { count, title: item.title }),
            () => {
                const result = appActions.completeSongTargetPicking(ideaId);
                if (result.count === 0) {
                    haptic.error();
                    return;
                }
                haptic.success();
                // The words land where they now live (founder, 2026-11-30): the
                // sketch's Lyrics tab, with the obvious next step in the toast.
                setSelectedIdeaId(ideaId);
                navigateRoot("IdeaDetail", { ideaId, initialSongTab: "lyrics" });
                toast(t("collection.lyricsAdded"), "document-text-outline", {
                    action: {
                        label: t("collection.recordTake"),
                        onPress: () => {
                            useStore.getState().armRecording({ ideaId });
                            navigateRoot("Recording");
                        },
                    },
                });
            },
            { confirmLabel: t("collection.add") }
        );
    };

    // Full-card meta cluster: bare caption-scale glyphs on a consistent 10pt
    // rhythm — no separators, no pills. What the sketch holds besides its takes, in
    // the order of its tabs (2026-11-15): lyrics, chart, notes.
    const contentGlyphs: { name: keyof typeof Ionicons.glyphMap; on: boolean }[] = [
        { name: "document-text-outline", on: hasProjectLyrics },
        { name: "grid-outline", on: hasProjectChart },
        { name: "create-outline", on: hasProjectNotes },
    ];
    const renderProjectRightMeta = () => (
        <View style={styles.ideasListMetaRightCluster}>
            {contentGlyphs.map((glyph) =>
                glyph.on ? (
                    <View key={glyph.name} style={styles.ideasListMetaToken}>
                        <View style={styles.ideasListMetaIconWrap}>
                            <Ionicons name={glyph.name} size={12} color={colors.textSecondary} />
                        </View>
                    </View>
                ) : null
            )}
        </View>
    );
    // A sketch says how many takes it holds in words (2026-11-13), after the date
    // (founder, 2026-11-15): the date always leads, so "Mon" sits in one column
    // down a list of clips and sketches alike, and "Mon · 4 takes" still tells
    // a sketch from a clip's bare "Mon".
    const footerLabel = metaLine([
        dateLabel,
        item.kind === "project" && hasProjectClipCount ? t("brand.takeCount", { count: projectClipCount }) : null,
        // Isolated: a Hebrew name after an English date (or the reverse) keeps its place.
        collectionTitle ? `\u2068${collectionTitle}\u2069` : null,
    ]
        .filter(Boolean));

    // (Compact intentionally shows no take/lyrics meta — only the bookmark + duration.)
    // Search matches now surface the matched LINE (see matchSnippet → IdeaCard),
    // not a "match" chip — the snippet shows why the card surfaced.

    // Collapsing is instant and reversible (tap the day marker to expand), so no
    // confirm — just fold it with a light haptic.
    const collapseSection = () => {
        if (!onHideDay) return;
        haptic.grab();
        onHideDay();
    };

    return (
        <View
            style={styles.ideasListItemWrap}
            onLayout={
                onRowHeight
                    ? (evt) =>
                          onRowHeight(
                              `idea:${ideaId}`,
                              rowKind(item?.kind === "project" ? "sketch" : "idea", listDensity, !!dayDividerLabel),
                              evt.nativeEvent.layout.height
                          )
                    : undefined
            }
        >
            {dayDividerLabel ? (
                <Pressable
                    style={[styles.ideasDayDividerRow, compact ? styles.ideasDayDividerRowDense : null]}
                    onLongPress={onHideDay ? collapseSection : undefined}
                    delayLongPress={450}
                >
                    <View style={styles.ideasDayDividerLine} />
                    <Text style={styles.ideasDayDividerText}>{dayDividerLabel}</Text>
                    {onHideDay ? (
                        <Pressable
                            style={({ pressed }) => [
                                styles.ideasDayDividerHideBtn,
                                pressed ? styles.pressDown : null,
                            ]}
                            onPress={(evt) => {
                                evt.stopPropagation();
                                collapseSection();
                            }}
                            hitSlop={8}
                            accessibilityRole="button"
                            accessibilityLabel={dayDividerLabel ? t("collection.hideDay", { label: dayDividerLabel }) : t("collection.hideSection")}
                        >
                            <Ionicons name="eye-off-outline" size={13} color="#84736f" />
                        </Pressable>
                    ) : null}
                    <View style={styles.ideasDayDividerLine} />
                </Pressable>
            ) : null}

            {(
                <View
                    onLayout={(evt) => {
                        rowLayoutsRef.current[ideaId] = {
                            y: evt.nativeEvent.layout.y,
                            height: evt.nativeEvent.layout.height,
                        };
                    }}
                    style={styles.listRowWrap}
                >
                    <View style={styles.cardFlex}>
                        <IdeaCard
                            selected={isSelected}
                            inlineActive={inlineActive}
                            isInlinePlaying={isInlinePlaying}
                            nowPlaying={nowPlaying}
                            nowPlayingIsPlaying={nowPlayingIsPlaying}
                            isSong={item.kind === "project"}
                            stacked={item.kind === "project"}
                            compact={compact}
                            denseRow={compact}
                            pick={pick}
                            pickNote={pickNote}
                            highlightValue={highlightMapRef.current[ideaId] ?? null}
                            canPlay={!!playClip}
                            sketchColor={item.kind === "project" ? workspaceAccent : undefined}
                            photoUri={shownPhotoOf(item)?.thumbUri}
                            sessionLead={sessionOnPlayClip ? (sessionPlaying ? "playing" : "paused") : null}
                            durationLabel={item.kind === "project" ? projectPrimaryDurationLabel : clipDurationLabel}
                            onPressLead={() => {
                                // The lead is always the preview — picker, selection mode or
                                // not: hearing the clip is how you know you picked the right
                                // one (2026-09-11; selection mode too, 2026-10-03). The card
                                // body is what selects.
                                if (!playClip) {
                                    return;
                                }
                                haptic.tap();
                                if (sessionOnPlayClip) {
                                    // The dock already owns this clip — drive it.
                                    void togglePlayer();
                                    return;
                                }
                                void playIdeaFromList(ideaId, playClip);
                            }}
                            onLongPressLead={() => {
                                if (useStore.getState().listSelectionMode || pickingSongTarget || collecting) return;
                                beginSelection();
                            }}
                            onPress={async () => {
                                if (pickingSongTarget) {
                                    if (pickEligible) confirmPickAsSongTarget();
                                    return;
                                }
                                if (collecting) {
                                    togglePick();
                                    return;
                                }
                                if (useStore.getState().listSelectionMode) {
                                    useStore.getState().toggleListSelection(ideaId);
                                    return;
                                }
                                if (item.kind === "clip") {
                                    if (playClip) {
                                        await openIdeaFromList(ideaId, playClip);
                                    }
                                    return;
                                }
                                await inlinePlayer.resetInlinePlayer();
                                setSelectedIdeaId(ideaId);
                                navigateRoot("IdeaDetail", { ideaId });
                            }}
                            onLongPress={() => {
                                // Pickers have no long-press mode: it's a tap.
                                if (pickingSongTarget) {
                                    if (pickEligible) confirmPickAsSongTarget();
                                    return;
                                }
                                if (collecting) {
                                    togglePick();
                                    return;
                                }
                                if (useStore.getState().listSelectionMode) {
                                    useStore.getState().toggleListSelection(ideaId);
                                    return;
                                }
                                beginSelection();
                            }}
                            title={displayTitle}
                            titleSemiBold={item.kind === "project"}
                            titleIsAuto={titleIsAuto}
                            waveformPeaks={playClip?.waveformPeaks ?? null}
                            waveformSynthetic={playClip ? isClipWaveformSynthetic(playClip) : undefined}
                            waveformLightweight={listScrubbing}
                            searchNeedle={searchNeedle}
                            // Stage rides the title row (like PRIMARY on a clip) — the
                            // most-read line, so it lands without adding a surface.
                            // Compact drops it: the sketch spine + weight already signal it.
                            titleAccessory={
                                !compact && item.kind === "project" ? (
                                    <StageInk status={item.status} />
                                ) : null
                            }
                            trailing={
                                <>
                                    {item.isBookmarked ? (
                                        // Non-interactive indicator — toggling lives in the
                                        // selection flow (long-press → Bookmark).
                                        <Ionicons name="bookmark" size={13} color={colors.primary} />
                                    ) : null}
                                </>
                            }
                            matchSnippet={matchSnippet}
                            matchField={matchField}
                            // Compact has no date grouping, so a time-created is contextless —
                            // dropped entirely there; comfortable keeps its relative date.
                            footerDate={compact ? undefined : footerLabel}
                            footerRightContent={
                                // Compact keeps only the bookmark (in `trailing`) — the
                                // take-count and other metadata are dropped for density.
                                !compact && hasExpandedProjectIndicators
                                    ? renderProjectRightMeta()
                                    : clipTagWords.length > 0
                                      ? (
                                          <View style={styles.ideasListTagRow}>
                                              {clipTagWords.map((tag) => (
                                                  <Text
                                                      key={tag.key}
                                                      style={[styles.ideasListTagWord, { color: tag.ink }]}
                                                      numberOfLines={1}
                                                  >
                                                      {tag.label}
                                                  </Text>
                                              ))}
                                          </View>
                                      )
                                      : null
                            }
                            // The waveform strip is the inline player (full card):
                            // progress + scrub map straight onto the existing inline
                            // preview state — no engine changes.
                            inlineProgress={
                                inlineTotalMs > 0 ? Math.min(1, inlinePositionMs / inlineTotalMs) : 0
                            }
                            inlineElapsedLabel={fmtCardDuration(scrubPreviewMs ?? inlinePositionMs)}
                            onInlineScrubPreview={(fraction) => {
                                // Whole seconds: the same second again is the same state, no render.
                                setScrubPreviewMs(
                                    fraction == null ? null : Math.floor((fraction * inlineTotalMs) / 1000) * 1000
                                );
                            }}
                            inlineClock={inlinePlayer.clock}
                            onInlineScrubStart={() => {
                                void inlinePlayer.beginInlineScrub();
                            }}
                            onInlineScrub={(fraction) => {
                                void inlinePlayer.endInlineScrub(fraction * inlineTotalMs);
                            }}
                            onInlineScrubCancel={() => {
                                void inlinePlayer.cancelInlineScrub();
                            }}
                            onInlineClose={() => {
                                void inlinePlayer.resetInlinePlayer();
                            }}
                        />
                    </View>
                </View>
            )}
        </View>
    );
}

/**
 * Memoized: the collection screen re-renders on every selection toggle / store
 * change, and re-rendering every mounted row (each with ~8 store subscriptions
 * and a heavy card tree) made selection taps visibly lag on large libraries.
 * All props are stable refs, stable callbacks, or primitives; per-row live state
 * (selected, now-playing, inline preview, and since 2026-09-24 the idea itself)
 * comes from the row's own store subscriptions, which re-render just that row.
 */
export const IdeaListItem = React.memo(IdeaListItemInner);

/**
 * A folded day group: a labelled divider standing in for all of a day's items,
 * with a count of what's tucked inside. Tap to expand the whole day back into
 * the list. Atomic — there's no reaching inside a collapsed day.
 */
export function CollapsedDayRow({
    entryKey,
    label,
    count,
    compact,
    onExpand,
    onRowHeight,
}: {
    entryKey: string;
    label: string;
    count: number;
    compact?: boolean;
    onExpand?: () => void;
    onRowHeight?: (entryKey: string, kind: string, height: number) => void;
}) {
    const { t } = useTranslation();
    return (
        <View
            style={styles.ideasListItemWrap}
            onLayout={
                onRowHeight
                    ? (evt) =>
                          onRowHeight(
                              entryKey,
                              rowKind("collapsedDay", compact ? "compact" : "comfortable", false),
                              evt.nativeEvent.layout.height
                          )
                    : undefined
            }
        >
            <Pressable
                style={({ pressed }) => [
                    styles.ideasDayDividerRow,
                    compact ? styles.ideasDayDividerRowDense : null,
                    pressed ? styles.pressDown : null,
                ]}
                onPress={onExpand}
                accessibilityRole="button"
                accessibilityLabel={t("common.expandDayA11y", { label, count })}
            >
                <View style={styles.ideasDayDividerLine} />
                <Ionicons name={dirIcon("chevron-forward")} size={12} color="#84736f" />
                <Text style={styles.ideasDayDividerText}>{label}</Text>
                <View style={styles.ideasCollapsedDayCountPill}>
                    <Text style={styles.ideasCollapsedDayCountText}>{t("common.hiddenCount", { count })}</Text>
                </View>
                <View style={styles.ideasDayDividerLine} />
            </Pressable>
        </View>
    );
}
