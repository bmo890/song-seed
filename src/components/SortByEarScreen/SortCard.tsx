import { META_DOT_WIDE, metaLine } from "../../i18n/direction";
import { shownPhotoOf } from "../../domain/ideaPhoto";
import { ideaPlace } from "../../domain/places";
import { useCallback, useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useTranslation } from "react-i18next";
import { colors, spacing, text as textTokens } from "../../design/tokens";
import { collapseIn, durations, riseIn, springs } from "../../design/motion";
import { haptic } from "../../design/haptics";
import { buildClipLineages } from "../../domain/clipGraph";
import { getClipPlaybackDurationMs, getClipPlaybackWaveformPeaks, isClipWaveformSynthetic } from "../../domain/clipPresentation";
import { getIdeaCreatedAt } from "../../domain/ideaSort";
import { getLatestLyricsText } from "../../domain/lyrics";
import { buildChartPreview } from "../../domain/pagePreview";
import { UserText } from "../../i18n";
import { useStore } from "../../state/useStore";
import { styles as appStyles } from "../../styles";
import type { ClipVersion, InlinePlayerClock, SongIdea } from "../../types";
import { fmtDuration, formatClipCardTime, isIdeaTitleAutoNamed } from "../../utils";
import { getTagLabel } from "../IdeaDetailScreen/songClipControls";
import { LiveTimeReadout } from "../common/LiveTimeReadout";
import { IdeaPhotoThumb, useShownPhoto } from "../common/IdeaPhotoThumb";
import { WorkspaceArt } from "../common/WorkspaceArt";
import { findWorkspaceOfIdea } from "../../state/librarySelectors";
import { Press } from "../common/Press";
import { WaveformStrip } from "../common/WaveformStrip";

/** Where a pile is on screen, for the card held over it. */
export type PileRect = { id: string; x: number; y: number; width: number; height: number };

/** Room around a pile that still counts as on it: a rough drop lands. */
const DROP_SLOP = 6;
/** Travel before a touch on the card is a lift. The wave's own scrub claims a
 *  sideways drag sooner (6 pt), so on the wave a sideways finger scrubs. */
const LIFT_TRAVEL = 12;
/** The lifted card shrinks and rides above the finger, so the pile under it shows. */
const LIFTED_SCALE = 0.62;
const FINGER_GAP = 14;

export type SortCardDetails = { notes: string; lyrics: string; chart: ReturnType<typeof buildChartPreview> };

/** What there is to read on the card, and nothing it doesn't have. */
export function sortCardDetails(idea: SongIdea, clip: ClipVersion | null): SortCardDetails {
  const notes = Array.from(new Set([idea.notes, clip?.notes].map((note) => (note ?? "").trim()).filter(Boolean)));
  return {
    notes: notes.join("\n\n"),
    lyrics: getLatestLyricsText(idea).trim(),
    chart: buildChartPreview(idea.chordSheet),
  };
}

/**
 * The idea that is up: it plays, it can be read in place, and it lifts onto a pile.
 * One card per idea (the screen keys it), so its drag and its open pages start fresh.
 */
export function SortCard({
  idea,
  clip,
  collectionTitle,
  clock,
  waveHeight,
  open,
  onToggleOpen,
  onTogglePlay,
  onScrubStart,
  onScrubTo,
  onScrubCancel,
  pileRects,
  onLift,
  onHover,
  onDrop,
}: {
  idea: SongIdea;
  clip: ClipVersion;
  collectionTitle: string;
  clock: InlinePlayerClock;
  waveHeight: number;
  open: boolean;
  onToggleOpen: () => void;
  onTogglePlay: () => void;
  onScrubStart: () => void;
  onScrubTo: (ms: number) => void;
  onScrubCancel: () => void;
  pileRects: SharedValue<PileRect[]>;
  /** The card is in the hand: measure the piles now. */
  onLift: () => void;
  onHover: (pileId: string | null) => void;
  /** Put down on a pile. False when it isn't going there after all: it comes back. */
  onDrop: (pileId: string) => boolean | Promise<boolean>;
}) {
  const { t } = useTranslation();
  const active = useStore((state) => state.inlineTarget?.clipId === clip.id);
  const playing = useStore((state) => state.inlineTarget?.clipId === clip.id && state.inlineIsPlaying);
  const customTags = useStore((state) => state.globalCustomClipTags);
  const details = useMemo(() => sortCardDetails(idea, clip), [idea, clip]);
  const durationMs = getClipPlaybackDurationMs(clip) ?? 0;
  const isSketch = idea.kind === "project";
  const photo = useShownPhoto(shownPhotoOf(idea)?.thumbUri);
  const workspaceColor = useStore((state) =>
    isSketch ? findWorkspaceOfIdea(state.workspaces, idea.id)?.color ?? null : null
  );

  const pages = [
    details.notes ? t("sortByEar.notes") : null,
    details.lyrics ? t("sortByEar.lyrics") : null,
    details.chart.length > 0 ? t("sortByEar.chords") : null,
  ].filter((page): page is string => page != null);
  const tags = (clip.tags ?? []).map((tag) => getTagLabel(tag, idea.customTags, customTags)).join(", ");
  const meta = metaLine([
    collectionTitle,
    isSketch ? `${t("brand.sketch")}, ${t("brand.takeCount", { count: buildClipLineages(idea.clips).length })}` : formatClipCardTime(getIdeaCreatedAt(idea)),
    tags,
    ideaPlace(idea)?.area ?? ideaPlace(idea)?.city,
  ]
    .filter(Boolean), META_DOT_WIDE);

  // ── The playhead's reading, following a held scrub ─────────────────────────
  const [scrubbing, setScrubbing] = useState<number | null>(null);
  const progress = useDerivedValue(() => {
    const duration = clock.sharedDurationMs.value;
    return duration > 0 ? clock.sharedPositionMs.value / duration : 0;
  });

  // ── Lifting ────────────────────────────────────────────────────────────────
  const size = useSharedValue({ width: 0, height: 0 });
  const grabbedAt = useSharedValue({ x: 0, y: 0 });
  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  const lift = useSharedValue(0);
  const over = useSharedValue<string | null>(null);

  const placed = useSharedValue(0);
  const comeBack = useCallback(() => {
    placed.value = withTiming(0, { duration: durations.base });
    lift.value = withTiming(0, { duration: durations.base });
    dragX.value = withSpring(0, springs.settle);
    dragY.value = withSpring(0, springs.settle);
  }, [dragX, dragY, lift, placed]);
  const putDown = useCallback(
    async (pileId: string) => {
      if (!(await onDrop(pileId))) comeBack();
    },
    [comeBack, onDrop]
  );

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!open)
        .maxPointers(1)
        .activeOffsetX([-LIFT_TRAVEL, LIFT_TRAVEL])
        .activeOffsetY([-LIFT_TRAVEL, LIFT_TRAVEL])
        .shouldCancelWhenOutside(false)
        .onBegin((event) => {
          "worklet";
          grabbedAt.value = { x: event.x - size.value.width / 2, y: event.y - size.value.height / 2 };
        })
        .onStart(() => {
          "worklet";
          lift.value = withTiming(1, { duration: durations.base });
          // haptics.ts: `grab` — drag lift.
          runOnJS(haptic.grab)();
          runOnJS(onLift)();
        })
        .onUpdate((event) => {
          "worklet";
          dragX.value = event.translationX;
          dragY.value = event.translationY;
          let hit: string | null = null;
          for (const rect of pileRects.value) {
            if (
              event.absoluteX >= rect.x - DROP_SLOP &&
              event.absoluteX <= rect.x + rect.width + DROP_SLOP &&
              event.absoluteY >= rect.y - DROP_SLOP &&
              event.absoluteY <= rect.y + rect.height + DROP_SLOP
            ) {
              hit = rect.id;
              break;
            }
          }
          if (hit === over.value) return;
          over.value = hit;
          runOnJS(onHover)(hit);
          // haptics.ts: `tick` — a detent crossed mid-gesture, here a pile under the card.
          if (hit) runOnJS(haptic.tick)();
        })
        .onEnd(() => {
          "worklet";
          if (!over.value) return;
          // It stays where it was let go and goes into the pile, until the next card.
          placed.value = withTiming(1, { duration: durations.fast });
          // haptics.ts: `light` — the held thing is set down.
          runOnJS(haptic.light)();
          runOnJS(putDown)(over.value);
        })
        .onFinalize((_event, success) => {
          "worklet";
          const landed = success && over.value != null;
          over.value = null;
          runOnJS(onHover)(null);
          if (!landed) runOnJS(comeBack)();
        }),
    [comeBack, dragX, dragY, grabbedAt, lift, onHover, onLift, open, over, pileRects, placed, putDown, size]
  );

  const liftedStyle = useAnimatedStyle(() => {
    const raised = (size.value.height * LIFTED_SCALE) / 2 + FINGER_GAP;
    // It follows the finger but never leaves the page at its sides.
    const reach = (size.value.width * lift.value * (1 - LIFTED_SCALE)) / 2 + spacing.sm;
    const x = dragX.value + lift.value * grabbedAt.value.x;
    return {
      opacity: 1 - placed.value,
      transform: [
        { translateX: Math.min(reach, Math.max(-reach, x)) },
        { translateY: dragY.value + lift.value * (grabbedAt.value.y - raised) + placed.value * raised },
        { scale: (1 - lift.value * (1 - LIFTED_SCALE)) * (1 - placed.value * 0.5) },
      ],
    };
  });
  const slotStyle = useAnimatedStyle(() => ({ opacity: lift.value }));

  const named = !isIdeaTitleAutoNamed(idea);
  const words = (
    <>
      <UserText value={idea.title} style={named ? s.title : s.titleAuto} numberOfLines={1}>
        {idea.title}
      </UserText>
      <Text style={s.meta} numberOfLines={1}>
        {meta}
      </Text>
    </>
  );
  // A sketch always has a picture, a loose clip never does.
  const heading = isSketch ? (
    <View style={s.heading}>
      {photo.shown ? (
        <IdeaPhotoThumb uri={photo.shown} size={CARD_PHOTO_SIZE} onMissing={photo.onMissing} />
      ) : (
        <View style={appStyles.ideaCardQuietArt}>
          <WorkspaceArt quiet color={workspaceColor} size={CARD_PHOTO_SIZE} />
        </View>
      )}
      <View style={s.headingWords}>{words}</View>
    </View>
  ) : (
    words
  );
  const card = (
    <View style={[appStyles.ideasListCard, s.card, open ? s.fill : null]}>
      {pages.length > 0 ? (
        <Press
          haptic="light"
          onPress={onToggleOpen}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={[idea.title, meta, ...pages].join(", ")}
        >
          {heading}
        </Press>
      ) : (
        <View accessible accessibilityLabel={[idea.title, meta].join(", ")}>
          {heading}
        </View>
      )}

      <View style={s.wave}>
        <WaveformStrip
          peaks={getClipPlaybackWaveformPeaks(clip) ?? null}
          synthetic={isClipWaveformSynthetic(clip)}
          height={open ? OPEN_WAVE_HEIGHT : waveHeight}
          clock={active ? clock : undefined}
          onScrub={active ? (fraction) => onScrubTo(fraction * (clock.sharedDurationMs.value || durationMs)) : undefined}
          onScrubStart={onScrubStart}
          onScrubCancel={onScrubCancel}
          onScrubPreview={setScrubbing}
        />
      </View>

      <View style={s.transport}>
        <Press
          feel="glyph"
          onPress={onTogglePlay}
          hitSlop={10}
          style={s.play}
          accessibilityRole="button"
          accessibilityLabel={t(playing ? "common.pause" : "common.play")}
          testID="sort-play"
        >
          <Ionicons name={playing ? "pause" : "play"} size={22} color={colors.textStrong} />
        </Press>
        <View style={s.elapsed}>
          {scrubbing != null || !active ? (
            <Text style={s.time}>{fmtDuration((scrubbing ?? 0) * durationMs)}</Text>
          ) : (
            <LiveTimeReadout
              show="elapsed"
              sharedProgress={progress}
              sharedDurationMs={clock.sharedDurationMs}
              durationMs={durationMs}
              style={s.time}
            />
          )}
        </View>
        <Text style={s.time}>{fmtDuration(durationMs)}</Text>
      </View>

      {open ? (
        <Animated.View entering={collapseIn} style={s.fill}>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.pages}>
            {details.notes ? (
              <View>
                <Text style={s.pageLabel}>{t("sortByEar.notes")}</Text>
                <UserText value={details.notes} style={s.pageText}>
                  {details.notes}
                </UserText>
              </View>
            ) : null}
            {details.lyrics ? (
              <View>
                <Text style={s.pageLabel}>{t("sortByEar.lyrics")}</Text>
                <UserText value={details.lyrics} style={s.pageText}>
                  {details.lyrics}
                </UserText>
              </View>
            ) : null}
            {details.chart.length > 0 ? (
              <View>
                <Text style={s.pageLabel}>{t("sortByEar.chords")}</Text>
                {details.chart.map((row) =>
                  row.kind === "bars" ? (
                    // Bars run in time: left to right in every language.
                    <Text key={row.key} style={[s.pageText, s.bars]}>
                      {row.cells.join("   |   ")}
                    </Text>
                  ) : (
                    <UserText key={row.key} value={row.text} style={row.kind === "label" ? s.partName : s.pageText}>
                      {row.text}
                    </UserText>
                  )
                )}
              </View>
            ) : null}
          </ScrollView>
        </Animated.View>
      ) : null}

      {/* The line keeps its place on an idea with nothing to read, so the wave and
          the piles stay put from card to card. */}
      <View style={s.foot}>
        {pages.length > 0 ? (
          <Press
            haptic="light"
            onPress={onToggleOpen}
            style={s.footPress}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <Text style={s.footText} numberOfLines={1}>
              {open ? t("common.close") : metaLine(pages, META_DOT_WIDE)}
            </Text>
            <Ionicons name={open ? "chevron-up" : "chevron-down"} size={13} color={colors.textSecondary} />
          </Press>
        ) : null}
      </View>
    </View>
  );

  return (
    <Animated.View entering={riseIn} style={[s.slot, open ? s.fill : null]}>
      <Animated.View style={[s.stillPlaying, slotStyle]} pointerEvents="none">
        <Text style={s.meta}>{playing ? t("sortByEar.stillPlaying") : ""}</Text>
      </Animated.View>
      <GestureDetector gesture={pan}>
        <Animated.View
          style={[liftedStyle, open ? s.fill : null]}
          onLayout={(event) => {
            const { width, height } = event.nativeEvent.layout;
            size.value = { width, height };
          }}
        >
          {/* A sketch wears its stack of pages here as in every list. */}
          <View style={[isSketch ? appStyles.ideasListStack : s.single, open ? s.fill : null]}>
            {isSketch ? (
              <>
                <View pointerEvents="none" style={appStyles.ideasListStackBack} />
                <View pointerEvents="none" style={appStyles.ideasListStackMiddle} />
              </>
            ) : null}
            {card}
          </View>
        </Animated.View>
      </GestureDetector>
    </Animated.View>
  );
}

const OPEN_WAVE_HEIGHT = 44;
/** The title and its meta line, so a photo never moves the wave from card to card. */
const CARD_PHOTO_SIZE = 45;

const s = StyleSheet.create({
  slot: {
    // The lifted card travels over the piles below it.
    zIndex: 2,
  },
  fill: {
    flex: 1,
    minHeight: 0,
  },
  // The stack's own extra height, kept under a clip so both kinds end on one line.
  single: {
    paddingBottom: 12,
  },
  card: {
    flexDirection: "column",
    alignItems: "stretch",
    marginBottom: 0,
    paddingTop: spacing.lg,
    paddingHorizontal: spacing.lg,
  },
  heading: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  headingWords: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontFamily: "Lora_500Medium",
    fontSize: 20,
    lineHeight: 27,
    color: colors.textPrimary,
  },
  titleAuto: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 17,
    lineHeight: 27,
    color: colors.textPrimary,
    fontVariant: ["tabular-nums"],
  },
  meta: {
    ...textTokens.supporting,
    fontSize: 12.5,
    lineHeight: 18,
  },
  wave: {
    marginTop: spacing.lg,
  },
  // Time runs left to right in every language, so its line does too.
  transport: {
    direction: "ltr",
    flexDirection: "row",
    alignItems: "center",
    marginTop: spacing.sm,
    minHeight: 40,
  },
  play: {
    width: 32,
    height: 36,
    alignItems: "flex-start",
    justifyContent: "center",
  },
  elapsed: {
    flex: 1,
    alignItems: "flex-start",
  },
  time: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 12,
    lineHeight: 16,
    color: colors.textSecondary,
    fontVariant: ["tabular-nums"],
  },
  foot: {
    height: 32,
    justifyContent: "center",
  },
  footPress: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: spacing.xs,
    minHeight: 32,
  },
  footText: {
    ...textTokens.caption,
    flexShrink: 1,
  },
  pages: {
    gap: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  pageLabel: {
    ...textTokens.sectionTitle,
    marginBottom: spacing.xs,
  },
  pageText: {
    ...textTokens.body,
    lineHeight: 21,
  },
  bars: {
    writingDirection: "ltr",
    textAlign: "left",
  },
  partName: {
    ...textTokens.caption,
    marginTop: spacing.xs,
  },
  stillPlaying: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
  },
});
