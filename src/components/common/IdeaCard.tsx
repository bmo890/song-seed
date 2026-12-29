import { Animated, Pressable, Text, View, type StyleProp, type ViewStyle } from "react-native";
import type { ReactNode } from "react";
import { Ionicons } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { styles } from "../../styles";
import { colors } from "../../design/tokens";
import { NowPlayingIndicator } from "./NowPlayingIndicator";
import { WaveformStrip } from "./WaveformStrip";
import { ScrubBar } from "./ScrubBar";
import { IconButton } from "./IconButton";
import { IdeaPhotoThumb, useShownPhoto } from "./IdeaPhotoThumb";
import { WorkspaceArt } from "./WorkspaceArt";
import { UserText } from "../../i18n";
import type { InlinePlayerClock } from "../../types";

/** The play triangle's optical centring: its weight sits left, so it moves right
 *  by 2 pt. Physical, because the glyph itself never mirrors. */
const PLAY_NUDGE = { marginLeft: 2 };

/** The photo on a card: as tall as a two-line card's words, so it never grows the card. */
const CARD_PHOTO_SIZE = 52;

/** Renders title text with optional search-needle highlighting */
function HighlightedText({
    text,
    needle,
    textStyle,
    hitStyle,
    numberOfLines,
}: {
    text: string;
    needle?: string;
    textStyle: any;
    hitStyle: any;
    numberOfLines?: number;
}) {
    if (!needle) {
        return <UserText value={text} style={textStyle} numberOfLines={numberOfLines}>{text}</UserText>;
    }
    const lower = text.toLowerCase();
    const lowerNeedle = needle.toLowerCase();
    const start = lower.indexOf(lowerNeedle);
    if (start === -1 || lowerNeedle.length === 0) {
        return <UserText value={text} style={textStyle} numberOfLines={numberOfLines}>{text}</UserText>;
    }
    const end = start + needle.length;
    return (
        <UserText value={text} style={textStyle} numberOfLines={numberOfLines}>
            {text.slice(0, start)}
            <Text style={hitStyle}>{text.slice(start, end)}</Text>
            {text.slice(end)}
        </UserText>
    );
}

/** The search-match line: a field glyph (lyric page / note) + the matched text
 *  with the query highlighted. Used in both densities to show why a card surfaced. */
function MatchSnippetLine({
    snippet,
    field,
    needle,
    dense,
}: {
    snippet: string;
    field?: "notes" | "lyrics" | null;
    needle?: string;
    dense?: boolean;
}) {
    return (
        <View style={dense ? styles.ideaDenseSnippet : styles.ideasCardSnippet}>
            <Ionicons
                name={field === "notes" ? "create-outline" : "document-text-outline"}
                size={13}
                color={colors.primary}
            />
            <HighlightedText
                text={snippet}
                needle={needle}
                textStyle={dense ? styles.ideaDenseSnippetText : styles.ideasCardSnippetText}
                hitStyle={styles.ideasListCardTitleHighlight}
                numberOfLines={1}
            />
        </View>
    );
}

export type IdeaCardProps = {
    // Container visual state
    selected?: boolean;
    /** True while this card is being dragged (activates selected border) */
    isActive?: boolean;
    /** Inline audio is playing for this card */
    inlineActive?: boolean;
    /** Show warm border + terracotta title + EQ indicator when this card's clip
     *  is the active playback (inline preview OR the dock/full-player session). */
    nowPlaying?: boolean;
    /** Whether that active playback is actually playing (EQ animates) vs paused
     *  (EQ freezes to a pause glyph). */
    nowPlayingIsPlaying?: boolean;
    /** Songs (multi-take projects) get a small disc glyph before the title so
     *  they read as "a song that opens to a page", distinct from a clip. */
    isSong?: boolean;
    /** Drag-over inside target — scale up slightly */
    isInsideTarget?: boolean;
    /** Drag active inside — scale down slightly */
    isDragActiveInside?: boolean;
    /** A sketch: the card wears a stack of pages beneath it. */
    stacked?: boolean;
    /** Status mark in the title row, just before the duration — the most-read
     *  line on the card, so a rare status lands without adding a surface. */
    titleAccessory?: ReactNode;
    compact?: boolean;
    /** Flush, single-line dense row (collection "compact" density). Replaces the
     * whole card shell — small play, inline meta, hairline divider. */
    denseRow?: boolean;
    highlightValue?: Animated.Value | null;
    /** Extra styles on the outer container (e.g. parent-pick tints) */
    containerStyle?: StyleProp<ViewStyle>;
    /** Picker mode (2026-09-11): "on" swaps the lead play glyph for a check
     *  circle (filled when `selected`); "disabled" dims the whole card and mutes
     *  the ring — the card can't be picked. Omit / "off" for the normal card. */
    pick?: "off" | "on" | "disabled";
    /** Why a card can't be picked ("No chart yet") — rides the meta line in
     *  place of the date (comfortable) or beside the duration (dense). */
    pickNote?: string | null;

    // Lead column (play button + duration)
    canPlay: boolean;
    isInlinePlaying?: boolean;
    /** When the dock / full-player session's current clip IS this card's play
     *  clip, the lead glyph mirrors and drives THAT session instead of the inline
     *  preview: "playing" → pause glyph, "paused" → play glyph. The caller routes
     *  `onPressLead` to the session toggle. Null/undefined → inline-preview lead. */
    sessionLead?: "playing" | "paused" | null;
    durationLabel: string;
    /** Called when the play/pause button is pressed */
    onPressLead: () => void;
    onLongPressLead?: () => void;
    /** The idea's photo, small copy: it sits behind the play glyph, straight and
     *  centred. The full card only; a dense row stays one line of words. */
    photoUri?: string | null;
    /** A sketch: its workspace's colour (null for the app's own). Without a photo it wears
     *  the quiet SongNook picture there, so a sketch never looks like a loose clip. */
    sketchColor?: string | null;
    /** Extra element in the lead column (e.g. stop button when inline active) */
    leadAccessory?: ReactNode;

    // Main content interaction
    onPress: () => void | Promise<void>;
    /** A hold anywhere on the card, the controls inside it included (callers
     *  forward it to the keys they pass in), so one gesture has one meaning. */
    onLongPress: () => void;
    delayLongPress?: number;

    // Title area
    title: string;
    /** Use semibold weight (songs vs clips) */
    titleSemiBold?: boolean;
    /** Earned serif: named titles get Lora; auto-named (timestamp) titles stay in
     *  quiet tabular Jakarta. Defaults to a named (serif) title. */
    titleIsAuto?: boolean;
    searchNeedle?: string;
    /** Trailing area: status badge + bookmark (list) or primary/reply/overdub (detail) */
    trailing?: ReactNode;

    // Content rows below title
    /** Sidecar peaks for the resting waveform strip (visual identity only — never
     *  a control). Pass null to show the aligned placeholder while peaks are
     *  pending; omit entirely to render no strip. Skipped in compact/denseRow. */
    waveformPeaks?: number[] | null;
    /** True when `waveformPeaks` are synthetic (placeholder / past the analysis
     *  cap): the strip then draws them as-is instead of stretching their contrast. */
    waveformSynthetic?: boolean;
    /** The strip draws a hairline, not a canvas (list is being fast-scrolled). */
    waveformLightweight?: boolean;
    /** Contextual tags shown below title (search match badges) */
    searchTagsContent?: ReactNode;
    /** Search match: the matched line (windowed). When set, the comfortable card
     *  swaps its waveform for a snippet line, and compact adds a quiet second line.
     *  `matchField` picks the leading glyph (lyric page vs note). */
    matchSnippet?: string | null;
    matchField?: "notes" | "lyrics" | null;
    /**
     * Extra body content between title and footer.
     * Used by ClipCard for notes preview and tag badges.
     * When editContent is provided, bodyContent is ignored.
     */
    bodyContent?: ReactNode;
    /**
     * When set, replaces the entire main column content (title, body, footer,
     * inline player) with this node. Used by ClipCard in edit mode.
     */
    editContent?: ReactNode;

    // Footer row
    footerDate?: string;
    footerRightContent?: ReactNode;
    /** Replaces the whole footer row (date + right content) with custom content,
     * e.g. an Activity card's action label + inline "view in collection" link. */
    footerContent?: ReactNode;

    // Inline preview — new strip-player wiring (full-card path). While
    // inlineActive AND onInlineScrub is provided, the waveform strip itself is
    // the player (progress tint + drag-to-scrub) and the footer position shows
    // a compact control row: elapsed time left · ✕ close right. Nothing else.
    /** Live inline position as a 0..1 fraction of the clip — the once-per-second
     *  React value. Drives the dense row's scrub line only; the full card's strip
     *  reads `inlineClock` on the UI thread instead. */
    inlineProgress?: number;
    /** Engine-fed shared clock for the strip's playhead + played tint. */
    inlineClock?: InlinePlayerClock;
    /** Elapsed-time caption for the compact inline control row ("0:12"). */
    inlineElapsedLabel?: string;
    /** Scrub commit — final fraction on drag release. */
    onInlineScrub?: (fraction: number) => void;
    onInlineScrubStart?: () => void;
    onInlineScrubCancel?: () => void;
    /** 0..1 fraction under the finger while the scrub line is held, `null` when the drag ends. */
    onInlineScrubPreview?: (fraction: number | null) => void;
    /** ✕ — stop the preview. */
    onInlineClose?: () => void;

    // Inline player (legacy slider row) — still used by denseRow, and by
    // full-card callers that don't pass the strip-player props above.
    inlinePlayerContent?: ReactNode;
};

/** How long a still finger rests on a card before it counts as a hold. Between
 *  the two platforms' own defaults (iOS 500, Android 400). */
export const CARD_HOLD_MS = 450;

/**
 * Shared card shell used by both IdeaListItem (collection page) and ClipCard
 * (song detail page). Provides a consistent warm-palette look: same outer
 * container, same lead column (play button + duration), same title typography,
 * same meta footer.
 */
export function IdeaCard({
    selected,
    isActive,
    inlineActive,
    nowPlaying,
    nowPlayingIsPlaying,
    isSong,
    isInsideTarget,
    isDragActiveInside,
    stacked = false,
    titleAccessory,
    compact,
    denseRow,
    highlightValue,
    containerStyle,
    pick,
    pickNote,
    canPlay,
    isInlinePlaying,
    sessionLead,
    durationLabel,
    onPressLead,
    onLongPressLead,
    photoUri,
    sketchColor,
    leadAccessory,
    onPress,
    onLongPress,
    delayLongPress = CARD_HOLD_MS,
    title,
    titleSemiBold,
    titleIsAuto,
    searchNeedle,
    trailing,
    waveformPeaks,
    waveformSynthetic,
    waveformLightweight,
    searchTagsContent,
    matchSnippet,
    matchField,
    bodyContent,
    editContent,
    footerDate,
    footerRightContent,
    footerContent,
    inlineProgress,
    inlineClock,
    inlineElapsedLabel,
    onInlineScrub,
    onInlineScrubStart,
    onInlineScrubCancel,
    onInlineScrubPreview,
    onInlineClose,
    inlinePlayerContent,
}: IdeaCardProps) {
    const { t } = useTranslation();
    const photo = useShownPhoto(photoUri);
    const hasPicture = photo.shown != null || sketchColor !== undefined;
    // The strip is the inline player only when the caller wired the new props;
    // otherwise (InlineIdeaCard et al.) the legacy slider row still renders.
    const stripIsInlinePlayer = inlineActive && onInlineScrub != null;
    // Whatever is making sound — the dock's session or this card's own preview —
    // wears one look, so the ear and the eye agree on which card it is.
    const sounding = !!nowPlaying || !!inlineActive;
    // One glyph, two engines: while the dock/full-player session sits on this
    // exact clip the lead mirrors the session (so a minimized dock never shows an
    // enabled "play" that would start a second, competing preview); otherwise it
    // mirrors the card's own inline preview.
    const leadShowsPause = sessionLead != null
        ? sessionLead === "playing"
        : !!inlineActive && !!isInlinePlaying;
    const leadA11yLabel = leadShowsPause ? t("common.pause") : t("common.play");
    const picking = pick === "on" || pick === "disabled";
    const pickDisabled = pick === "disabled";
    // The ring is a checkbox named by the card; `checked` carries the pick.
    const pickA11yLabel = pickDisabled && pickNote ? `${title} — ${pickNote}` : title;
    // The whole card is the hold target (founder, 2026-11-13): its padding, the
    // lead column around the play glyph and the gaps between its parts used to
    // be dead, which left a compact row holdable on its title line alone. The
    // shell answers a hold only; taps stay with the parts inside it. It is not
    // an accessibility element, so the controls inside keep their own names.
    const holdShell = {
        onLongPress: pickDisabled ? undefined : onLongPress,
        delayLongPress,
        accessible: false,
    } as const;
    // The ring sits in a trailing column of its own, so the play glyph stays in
    // the lead slot: you can still audition a clip while picking it (founder
    // ruling 2026-09-11 — preview is the point of selecting from cards).
    const renderPickRing = (dense: boolean) => (
        <View
            style={[
                styles.ideaCardPickRing,
                dense ? styles.ideaCardPickRingDense : null,
                pickDisabled ? styles.ideaCardPickRingDisabled : null,
                selected && !pickDisabled ? styles.ideaCardPickRingOn : null,
                // The ring only appears once picked (founder, 2026-10-11): an
                // empty circle on every card was noise. The column keeps its
                // width so titles don't shift when the check lands.
                !selected ? styles.ideaCardPickRingHidden : null,
            ]}
        >
            {selected && !pickDisabled ? (
                <Ionicons name="checkmark" size={dense ? 12 : 14} color={colors.onPrimary} />
            ) : null}
        </View>
    );
    if (denseRow) {
        // Compact exists to scan and audition many clips fast — subtraction, but
        // still a real player: while this row is the active preview it EXTENDS to
        // reveal an on-brand scrub line (terracotta track + thumb) so you can move
        // through the clip without leaving the list. Play flips to pause, title
        // goes terracotta, elapsed / duration flank the draggable line, ✕ ends it.
        const denseScrubActive = inlineActive && onInlineScrub != null;
        const denseTitleActive = nowPlaying || inlineActive;
        const denseProgress = inlineActive && inlineProgress != null
            ? Math.max(0, Math.min(1, inlineProgress))
            : 0;
        return (
            <Pressable
                {...holdShell}
                style={[
                    styles.ideaDenseRow,
                    (selected || isActive) ? styles.ideaDenseRowSelected : null,
                    sounding ? styles.ideaDenseRowNowPlaying : null,
                    pickDisabled ? styles.btnDisabled : null,
                    containerStyle ?? null,
                ]}
            >
                {highlightValue != null ? (
                    <Animated.View
                        style={[styles.ideasListCardHighlightOverlay, { opacity: highlightValue }]}
                        pointerEvents="none"
                    />
                ) : null}
                <View style={styles.ideaDenseInner}>
                    {/* Bare play/pause glyph — no circle, no border. The 44pt hit
                        area lives in the Pressable's hitSlop. */}
                    <Pressable
                        style={({ pressed }) => [
                            styles.ideaDensePlay,
                            pressed && canPlay ? styles.pressDown : null,
                        ]}
                        onPress={(evt) => {
                            evt.stopPropagation();
                            onPressLead();
                        }}
                        onLongPress={onLongPressLead}
                        delayLongPress={delayLongPress}
                        // The row's full height: its vertical padding is 10.
                        hitSlop={{ top: 10, bottom: 10, left: 12, right: 8 }}
                        accessibilityRole="button"
                        accessibilityLabel={leadA11yLabel}
                        disabled={!canPlay}
                    >
                        <Ionicons
                            name={leadShowsPause ? "pause" : "play"}
                            size={15}
                            color={!canPlay ? colors.textMuted : colors.textStrong}
                            style={leadShowsPause ? undefined : PLAY_NUDGE}
                        />
                    </Pressable>
                    {/* The main pressable spans title AND the meta cluster: the meta
                        (duration/badges) used to sit outside every pressable, so
                        the right half of a dense row was a dead zone — especially bad
                        in selection mode, where a tap "didn't register". Interactive
                        trailing bits (bookmark) keep their own nested Pressables. */}
                    <Pressable
                        style={[styles.ideaDenseMain, { flexDirection: "row", alignItems: "center" }]}
                        onPress={() => { void onPress(); }}
                        onLongPress={onLongPress}
                        delayLongPress={delayLongPress}
                        hitSlop={{ top: 4, bottom: 4 }}
                        disabled={pickDisabled}
                    >
                        {nowPlaying ? (
                            <View style={{ marginEnd: 6 }}>
                                <NowPlayingIndicator playing={!!nowPlayingIsPlaying} color={colors.primary} size={12} />
                            </View>
                        ) : null}
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <HighlightedText
                                text={title}
                                needle={searchNeedle}
                                textStyle={[
                                    styles.ideaDenseTitle,
                                    titleSemiBold ? styles.ideaDenseTitleProject : null,
                                    denseTitleActive ? { color: colors.primary } : null,
                                ]}
                                hitStyle={styles.ideasListCardTitleHighlight}
                                numberOfLines={1}
                            />
                        </View>
                        {denseScrubActive ? null : (
                            // Right cluster, right edge = duration. Compact keeps only
                            // the bookmark (when set), a small dot divider, then the
                            // clip length — all other metadata is dropped for density.
                            <View style={styles.ideaDenseMeta}>
                                {pickNote ? (
                                    <Text style={styles.ideaDenseDuration} numberOfLines={1}>{pickNote}</Text>
                                ) : null}
                                {trailing ?? null}
                                {trailing != null ? <View style={styles.ideaDenseDot} /> : null}
                                <Text style={styles.ideaDenseDuration}>{durationLabel}</Text>
                            </View>
                        )}
                    </Pressable>
                    {picking ? (
                        <View
                            style={styles.ideaCardPickCol}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: !!selected, disabled: pickDisabled }}
                            accessibilityLabel={pickA11yLabel}
                        >
                            {renderPickRing(true)}
                        </View>
                    ) : null}
                </View>
                {denseScrubActive ? (
                    // The extend: the row grows to hold a real, draggable scrub line.
                    <View style={styles.ideaDenseScrubRow}>
                        <View style={styles.ideaDenseScrubTimeline}>
                            <Text style={styles.ideaDenseDuration}>{inlineElapsedLabel ?? ""}</Text>
                            <View style={{ flex: 1 }}>
                                <ScrubBar
                                    progress={denseProgress}
                                    onScrub={onInlineScrub}
                                    onScrubStart={onInlineScrubStart}
                                    onScrubCancel={onInlineScrubCancel}
                                    onScrubPreview={onInlineScrubPreview}
                                />
                            </View>
                            <Text style={styles.ideaDenseDuration}>{durationLabel}</Text>
                        </View>
                        {onInlineClose != null ? (
                            <IconButton
                                icon="close"
                                tone="muted"
                                size={15}
                                hitSlop={12}
                                onPress={onInlineClose}
                                stopPropagation
                                accessibilityLabel={t("common.stopPreview")}
                            />
                        ) : null}
                    </View>
                ) : matchSnippet ? (
                    // Search match: a quiet second line showing the matched text.
                    // Appears only while searching, only on matching rows.
                    <MatchSnippetLine snippet={matchSnippet} field={matchField} needle={searchNeedle} dense />
                ) : null}
            </Pressable>
        );
    }

    const card = (
        <Pressable
            {...holdShell}
            style={[
                styles.ideasListCard,
                compact ? styles.ideasListCardCompact : null,
                (selected || isActive) ? styles.ideasListCardSelected : null,
                sounding ? styles.ideasListCardSounding : null,
                isInsideTarget ? styles.cardInsideHover : null,
                isDragActiveInside ? styles.cardActiveInside : null,
                pickDisabled ? styles.btnDisabled : null,
                stacked ? null : (containerStyle ?? null),
            ]}
        >
            {highlightValue != null ? (
                <Animated.View
                    style={[
                        styles.ideasListCardHighlightOverlay,
                        {
                            opacity: highlightValue,
                            transform: [
                                {
                                    scale: highlightValue.interpolate({
                                        inputRange: [0, 0.9],
                                        outputRange: [0.97, 1.05],
                                    }),
                                },
                            ],
                        },
                    ]}
                    pointerEvents="none"
                />
            ) : null}

            <View style={styles.ideasListCardRow}>
                {/* Lead column: bare play/pause glyph + optional accessory */}
                <View style={[styles.ideaCardLeadCol, hasPicture ? styles.ideaCardLeadColPhoto : null]}>
                    <Pressable
                        style={({ pressed }) => [
                            styles.ideasInlinePlayBtn,
                            pressed && canPlay ? styles.pressDown : null,
                        ]}
                        onPress={(evt) => {
                            evt.stopPropagation();
                            onPressLead();
                        }}
                        onLongPress={onLongPressLead}
                        delayLongPress={delayLongPress}
                        // The column itself, plus the card's padding around it
                        // and half the gap to the text.
                        hitSlop={{ top: 10, bottom: 8, left: 9, right: 5 }}
                        accessibilityRole="button"
                        accessibilityLabel={leadA11yLabel}
                        disabled={!canPlay}
                    >
                        {hasPicture ? (
                            <View style={styles.ideaCardPhoto}>
                                {photo.shown ? (
                                    <IdeaPhotoThumb
                                        uri={photo.shown}
                                        size={CARD_PHOTO_SIZE}
                                        onMissing={photo.onMissing}
                                    />
                                ) : (
                                    <View style={styles.ideaCardQuietArt}>
                                        <WorkspaceArt quiet color={sketchColor} size={CARD_PHOTO_SIZE} />
                                    </View>
                                )}
                                <View style={styles.ideaCardPhotoDisc}>
                                    <Ionicons
                                        name={leadShowsPause ? "pause" : "play"}
                                        size={15}
                                        color={!canPlay ? colors.textMuted : colors.textStrong}
                                        style={leadShowsPause ? undefined : PLAY_NUDGE}
                                    />
                                </View>
                            </View>
                        ) : (
                            <Ionicons
                                name={leadShowsPause ? "pause" : "play"}
                                size={18}
                                color={!canPlay ? colors.textMuted : colors.textStrong}
                                style={leadShowsPause ? undefined : PLAY_NUDGE}
                            />
                        )}
                    </Pressable>
                    {leadAccessory ?? null}
                </View>

                {/* Main content column */}
                <Pressable
                    style={styles.ideasListCardMain}
                    onPress={() => { void onPress(); }}
                    onLongPress={onLongPress}
                    delayLongPress={delayLongPress}
                    disabled={pickDisabled}
                >
                    {editContent != null ? (
                        editContent
                    ) : (
                        <>
                            {/* Title row: title + duration ONLY — badges live in the meta row.
                                No disc marker: a sketch is identified by its spine + ♪ N alone. */}
                            <View style={styles.ideasListCardTitleRow}>
                                {nowPlaying ? (
                                    <View style={{ marginEnd: 7 }}>
                                        <NowPlayingIndicator playing={!!nowPlayingIsPlaying} color={colors.primary} size={13} />
                                    </View>
                                ) : null}
                                <HighlightedText
                                    text={title}
                                    needle={searchNeedle}
                                    textStyle={[
                                        styles.ideasListCardTitle,
                                        // Earned serif: named → Lora_500Medium (one weight for
                                        // every named title); auto-named → tabular Jakarta.
                                        titleIsAuto
                                            ? styles.ideasListCardTitleAuto
                                            : styles.ideasListCardTitleSerif,
                                        compact ? styles.ideasListCardTitleCompact : null,
                                        sounding ? { color: colors.primary } : null,
                                    ]}
                                    hitStyle={styles.ideasListCardTitleHighlight}
                                    numberOfLines={1}
                                />
                                {titleAccessory ?? null}
                                {durationLabel ? (
                                    <Text style={styles.ideasListTitleDurationText}>
                                        {durationLabel}
                                    </Text>
                                ) : null}
                            </View>

                            {/* During a lyric/note search match, the matched line
                                replaces the waveform — it shows WHY the card surfaced
                                (a title match keeps its waveform). While previewing, the
                                live strip wins so scrubbing is never lost. */}
                            {matchSnippet && !inlineActive ? (
                                <View style={styles.ideaCardStripZone}>
                                    <MatchSnippetLine snippet={matchSnippet} field={matchField} needle={searchNeedle} />
                                </View>
                            ) : waveformPeaks !== undefined && (!compact || stripIsInlinePlayer) ? (
                                // Fixed-geometry zone, identical at rest and while
                                // previewing: strip (flex) · reserved right slot. The slot
                                // holds the ✕ during preview and stays an empty spacer at
                                // rest, so the strip's width — and the bar pitch derived
                                // from it — never changes, and the card keeps one height.
                                <View style={styles.ideaCardStripZone}>
                                    <View style={styles.ideaCardStripFlex}>
                                        <WaveformStrip
                                            peaks={waveformPeaks}
                                            synthetic={waveformSynthetic}
                                            lightweight={!!waveformLightweight && !stripIsInlinePlayer}
                                            clock={stripIsInlinePlayer ? inlineClock : undefined}
                                            onScrub={stripIsInlinePlayer ? onInlineScrub : undefined}
                                            onScrubStart={stripIsInlinePlayer ? onInlineScrubStart : undefined}
                                            onScrubCancel={stripIsInlinePlayer ? onInlineScrubCancel : undefined}
                                            onScrubPreview={stripIsInlinePlayer ? onInlineScrubPreview : undefined}
                                        />
                                    </View>
                                    <View style={styles.ideaCardStripCloseSlot}>
                                        {stripIsInlinePlayer && onInlineClose != null ? (
                                            // Same visual size/tone as the play glyph; 18pt glyph
                                            // + 13pt slop = 44pt effective target.
                                            <IconButton
                                                icon="close"
                                                tone="strong"
                                                size={18}
                                                hitSlop={13}
                                                onPress={onInlineClose}
                                                stopPropagation
                                                accessibilityLabel={t("common.stopPreview")}
                                            />
                                        ) : null}
                                    </View>
                                </View>
                            ) : null}

                            {searchTagsContent ?? null}
                            {bodyContent ?? null}

                            {/* Meta row / inline control row */}
                            {stripIsInlinePlayer ? (
                                // The strip above is the player (✕ lives on its axis) —
                                // down here just the elapsed caption on the left.
                                <View style={styles.ideaCardInlineControlRow}>
                                    <Text style={styles.ideasListCreatedAtText} numberOfLines={1}>
                                        {inlineElapsedLabel ?? ""}
                                    </Text>
                                </View>
                            ) : inlineActive ? (
                                inlinePlayerContent ?? null
                            ) : footerContent != null ? (
                                trailing != null ? (
                                    <View style={styles.ideasListMetaRow}>
                                        <View style={{ flex: 1, minWidth: 0 }}>{footerContent}</View>
                                        <View style={styles.ideasListCardTrailing}>{trailing}</View>
                                    </View>
                                ) : (
                                    footerContent
                                )
                            ) : (pickNote || footerDate != null || footerRightContent != null || trailing != null) ? (
                                <View style={styles.ideasListMetaRow}>
                                    {pickNote || footerDate != null ? (
                                        <Text style={[styles.ideasListCreatedAtText, styles.ideasListFooterDate]} numberOfLines={1}>
                                            {pickNote || footerDate}
                                        </Text>
                                    ) : (
                                        // Keeps the right cluster pinned right when dateless.
                                        <View style={{ flex: 1 }} />
                                    )}
                                    <View style={styles.ideasListCardTrailing}>
                                        {footerRightContent ?? null}
                                        {trailing ?? null}
                                    </View>
                                </View>
                            ) : null}
                        </>
                    )}
                </Pressable>
                    {picking ? (
                        <View
                            style={styles.ideaCardPickCol}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: !!selected, disabled: pickDisabled }}
                            accessibilityLabel={pickA11yLabel}
                        >
                            {renderPickRing(false)}
                        </View>
                    ) : null}
            </View>
        </Pressable>
    );
    if (!stacked) return card;
    // A sketch is a few pages held together (2026-10-15): two paper edges peek
    // out under its card, so it reads as more than one sheet at scroll speed,
    // without colour. Margins move to the wrapper so the stack keeps them.
    return (
        <View style={[styles.ideasListStack, containerStyle ?? null]}>
            <View pointerEvents="none" style={styles.ideasListStackBack} />
            <View pointerEvents="none" style={styles.ideasListStackMiddle} />
            {card}
        </View>
    );
}
