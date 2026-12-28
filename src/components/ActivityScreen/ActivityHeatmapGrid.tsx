import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Animated, {
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { I18nManager, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { dirIcon } from "../../design/directionalIcons";
import { Press } from "../common/Press";
import { activityShade, startOfActivityDay } from "../../domain/activity";
import { styles } from "../../styles";
import { ACTIVITY_SHADES, CELL_GAP, firstColumnFor, fitWeeks } from "./helpers";
import { haptic } from "../../design/haptics";
import { durations } from "../../design/motion";
import { colors, radii, spacing } from "../../design/tokens";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n";
import { getWeekdayName } from "../../domain/dateNames";

/** Hebrew calendars run right to left (founder, 2026-10-26: mirror the heatmap like
 *  Apple's and Google's Hebrew calendars): the newest week sits at the left, the
 *  weekday labels at the right. The scroll view itself stays physically left to
 *  right (RTL horizontal scrolling differs by platform), so the order is drawn
 *  mirrored instead. */
const RTL = I18nManager.isRTL;

type ActivityHeatmapGridProps = {
  year: number;
  currentYear: number;
  scopeLabel: string;
  selectedRange: { startTs: number; endTs: number } | null;
  monthMarkers: Array<{ month: number; label: string; weekIndex: number }>;
  weeks: number[][];
  countsByDay: Map<number, number>;
  onChangeYear: (nextYear: number) => void;
  onJumpToToday: () => void;
  onPressMonth: (month: number) => void;
  onPressDay: (dayTs: number) => void;
  /** Changes when the selection should be scrolled into view (year, Today). */
  revealToken: number;
  /** A way onward, on the key's line. */
  footLink?: ReactNode;
};

export function ActivityHeatmapGrid({
  year,
  currentYear,
  scopeLabel,
  selectedRange,
  monthMarkers,
  weeks,
  countsByDay,
  onChangeYear,
  onJumpToToday,
  onPressMonth,
  onPressDay,
  revealToken,
  footLink,
}: ActivityHeatmapGridProps) {
  const { t } = useTranslation();
  const gridScrollRef = useAnimatedRef<Animated.ScrollView>();
  // Right on the first frame (the page's own gutters), then as measured.
  const windowWidth = useWindowDimensions().width;
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const viewportWidth = measuredWidth || windowWidth - spacing.lg * 2 - WEEKDAYS_WIDTH;
  const { columns, stride } = fitWeeks(viewportWidth, weeks.length);
  const cellSize = stride - CELL_GAP;
  const gridWidth = Math.max(0, weeks.length * stride - CELL_GAP);
  const scrollX = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((event) => {
    scrollX.value = event.contentOffset.x;
  });
  const { formatLocale } = useLocale();
  // One line, always (founder, 2026-10-16: the row was one line or two by the
  // length of the weekday): a day reads "Wed, Sep 16", the span's own style.
  const displayRangeLabel =
    selectedRange == null
      ? t("activity.chooseRange")
      : selectedRange.startTs === selectedRange.endTs
        ? new Date(selectedRange.startTs).toLocaleDateString(formatLocale, {
            weekday: "short",
            month: "short",
            day: "numeric",
          })
        : // The year stands beside it already, in every language.
          [selectedRange.startTs, selectedRange.endTs]
            .map((ts) => new Date(ts).toLocaleDateString(formatLocale, { month: "short", day: "numeric" }))
            .join(" – ");
  const todayTs = useMemo(() => startOfActivityDay(Date.now()), []);
  const isSpan = selectedRange != null && selectedRange.endTs > selectedRange.startTs;
  // The weeks the selection covers, for the rule beneath the grid.
  const selectedWeeks = useMemo(() => {
    if (!selectedRange) return null;
    let start = -1;
    let end = -1;
    weeks.forEach((week, weekIndex) => {
      const covered = week.some((dayTs) => {
        const day = startOfActivityDay(dayTs);
        return (
          new Date(day).getFullYear() === year && day >= selectedRange.startTs && day <= selectedRange.endTs
        );
      });
      if (!covered) return;
      if (start < 0) start = weekIndex;
      end = weekIndex;
    });
    return start < 0 ? null : { start, end };
  }, [selectedRange, weeks, year]);
  const focusedDayTs = selectedRange?.endTs ?? (year === currentYear ? todayTs : null);
  const focusedWeekIndex = useMemo(
    () =>
      focusedDayTs == null
        ? -1
        : weeks.findIndex((week) =>
            week.some((dayTs) => startOfActivityDay(dayTs) === focusedDayTs)
          ),
    [focusedDayTs, weeks]
  );

  // The grid scrolls only to bring the selection in when the page opens, the
  // year changes or Today is pressed. A tap on the grid never moves it: a grid
  // that slid under each tap made the next tap land on another day (founder,
  // 2026-10-16). The focused week is read at reveal time, not a dependency.
  const focusedWeekRef = useRef(focusedWeekIndex);
  focusedWeekRef.current = focusedWeekIndex;

  useEffect(() => {
    const weekIndex = focusedWeekRef.current;
    if (measuredWidth <= 0 || weekIndex < 0) return;
    const column = RTL ? weeks.length - 1 - weekIndex : weekIndex;
    const x = firstColumnFor(column, columns, weeks.length, RTL) * stride;
    const frame = requestAnimationFrame(() => {
      gridScrollRef.current?.scrollTo({ x, animated: false });
    });

    return () => cancelAnimationFrame(frame);
  }, [columns, gridScrollRef, measuredWidth, revealToken, stride, weeks.length, year]);

  return (
    // The heatmap on paper (2026-10-16, founder picked A): the chosen date is
    // the page's line, Today and the year are ink beside it, the key sits under
    // the grid. Shared by the drawer page and a collection's scoped Activity.
    <View>
      <View style={local.headRow}>
        <View style={local.headCopy}>
          <Text style={local.date} numberOfLines={1}>
            {displayRangeLabel}
          </Text>
          {scopeLabel !== t("activity.allWorkspaces") ? (
            <Text style={local.scope} numberOfLines={1}>
              {scopeLabel}
            </Text>
          ) : null}
        </View>
        <View style={local.controls}>
          <Press
            // Haptics vocabulary: tap, an acknowledged press.
            haptic="tap"
            feel="glyph"
            style={local.key}
            onPress={onJumpToToday}
            hitSlop={8}
            accessibilityRole="button"
          >
            <Text style={local.today}>{t("activity.today")}</Text>
          </Press>
          <View style={local.year}>
            <Press
              haptic="tap"
              feel="glyph"
              style={local.key}
              onPress={() => onChangeYear(year - 1)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t("activity.previousYear")}
            >
              <Ionicons name={dirIcon("chevron-back")} size={16} color={colors.textStrong} />
            </Press>
            <Text style={local.yearText}>{year}</Text>
            <Press
              haptic="tap"
              feel="glyph"
              style={local.key}
              onPress={() => onChangeYear(year + 1)}
              disabled={year >= currentYear}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t("activity.nextYear")}
              accessibilityState={{ disabled: year >= currentYear }}
            >
              <Ionicons
                name={dirIcon("chevron-forward")}
                size={16}
                color={year >= currentYear ? colors.borderMuted : colors.textStrong}
              />
            </Press>
          </View>
        </View>
      </View>

      <View style={[styles.activityGridRow, RTL ? { flexDirection: "row-reverse" } : null]}>
        <View style={[styles.activityWeekdayLabels, { gap: CELL_GAP }]}>
          {[0, 1, 2, 3, 4, 5, 6].map((day) => getWeekdayName(formatLocale, day, "narrow")).map((label, index) => (
            <Text key={`${label}-${index}`} style={[styles.activityWeekdayLabel, { height: cellSize, lineHeight: cellSize }]}>
              {label}
            </Text>
          ))}
        </View>

        <Animated.ScrollView
          ref={gridScrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          style={local.gridScroll}
          contentContainerStyle={{ width: gridWidth }}
          onLayout={(event) => setMeasuredWidth(event.nativeEvent.layout.width)}
          onScroll={onScroll}
          scrollEventThrottle={16}
          // Comes to rest on whole weeks.
          snapToInterval={stride}
        >
          <View style={styles.activityHeatmapContent}>
            <View style={[styles.activityMonthRow, { width: gridWidth }]}>
              {monthMarkers.map((marker, index) => {
                // Underlined only when the whole month is the selection, not
                // whenever the chosen day happens to fall inside it.
                const rangeStart = selectedRange ? new Date(selectedRange.startTs) : null;
                const rangeEnd = selectedRange ? new Date(selectedRange.endTs) : null;
                const monthSelected =
                  rangeStart != null &&
                  rangeEnd != null &&
                  rangeStart.getFullYear() === year &&
                  rangeStart.getMonth() === marker.month &&
                  rangeStart.getDate() === 1 &&
                  rangeEnd.getFullYear() === year &&
                  rangeEnd.getMonth() === marker.month &&
                  rangeEnd.getDate() === new Date(year, marker.month + 1, 0).getDate();

                return (
                  <MonthLabel
                    key={`${marker.month}-${marker.weekIndex}`}
                    label={marker.label}
                    selected={monthSelected}
                    start={marker.weekIndex * stride}
                    end={(monthMarkers[index + 1]?.weekIndex ?? weeks.length) * stride}
                    gridWidth={gridWidth}
                    viewportWidth={viewportWidth}
                    scrollX={scrollX}
                    onPress={() => onPressMonth(marker.month)}
                  />
                );
              })}
            </View>

            <View style={[styles.activityWeeksWrap, { width: gridWidth, gap: CELL_GAP }]}>
              {(RTL ? weeks.map((week, weekIndex) => ({ week, weekIndex })).reverse() : weeks.map((week, weekIndex) => ({ week, weekIndex }))).map(({ week, weekIndex }) => (
                <View key={`${year}-week-${weekIndex}`} style={styles.activityWeekColumn}>
                  {week.map((dayTs) => {
                    const normalizedDayTs = startOfActivityDay(dayTs);
                    const inYear = new Date(dayTs).getFullYear() === year;
                    if (!inYear) return <View key={dayTs} style={{ width: cellSize, height: cellSize }} />;
                    const shade = activityShade(countsByDay.get(normalizedDayTs) ?? 0);
                    const isToday = normalizedDayTs === todayTs;
                    const inSelectedRange =
                      selectedRange != null &&
                      normalizedDayTs >= selectedRange.startTs &&
                      normalizedDayTs <= selectedRange.endTs;
                    // One day wears an outline; a span (two taps, or a month)
                    // instead lets the days outside it recede, so a month never
                    // turns into thirty outlined squares (2026-10-16).
                    const spanSelected = isSpan && inSelectedRange;
                    const outsideSpan = isSpan && !inSelectedRange;

                    return (
                      <Pressable
                        key={dayTs}
                        style={({ pressed }) => [
                          styles.activityDayCell,
                          { width: cellSize, height: cellSize },
                          isToday ? local.todayRing : null,
                          inSelectedRange && !spanSelected ? local.chosen : null,
                          outsideSpan ? local.outsideSpan : null,
                          pressed ? styles.activityDayCellPressed : null,
                        ]}
                        // The gaps belong to the nearest day: a 15 pt square is a
                        // small target, so its touch reaches halfway to each neighbour.
                        hitSlop={CELL_HIT_SLOP}
                        onPress={() => {
                          // Haptics vocabulary: tap, an acknowledged press.
                          haptic.tap();
                          onPressDay(dayTs);
                        }}
                      >
                        {shade === 0 ? (
                          <View style={[local.point, normalizedDayTs > todayTs ? local.pointAhead : null]} />
                        ) : (
                          <View style={[local.fill, { backgroundColor: ACTIVITY_SHADES[shade] }]} />
                        )}
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </View>

            <SelectionRule
              startWeek={selectedWeeks?.start ?? -1}
              endWeek={selectedWeeks?.end ?? -1}
              weekCount={weeks.length}
              stride={stride}
            />
          </View>
        </Animated.ScrollView>
      </View>

      <View style={local.legendRow}>
        <View style={local.footLink}>{footLink}</View>
        {/* The scale's two ends, in ideas a day. */}
        <Text style={local.legendLabel}>1</Text>
        {ACTIVITY_SHADES.slice(1).map((backgroundColor) => (
          <View key={backgroundColor} style={[local.swatch, { backgroundColor }]} />
        ))}
        <Text style={local.legendLabel}>{EIGHT_AND_UP}</Text>
      </View>
    </View>
  );
}

const CELL_HIT_SLOP = { top: 2, bottom: 2, left: 2, right: 2 };
/** The weekday letters and the space after them (styles/activity.ts). */
const WEEKDAYS_WIDTH = 16 + spacing.sm;
const MONTH_LABEL_SPACE = 6;
/** Held left to right, or Hebrew reads it as "+8". */
const EIGHT_AND_UP = "\u200E8+\u200E";

/**
 * A month's name over its first week. It holds the edge while its month runs past it,
 * so the grid never opens on half a word, and gives way to the next month's.
 */
function MonthLabel({
  label,
  selected,
  start,
  end,
  gridWidth,
  viewportWidth,
  scrollX,
  onPress,
}: {
  label: string;
  selected: boolean;
  /** Where the month starts and ends along the year, before any mirroring. */
  start: number;
  end: number;
  gridWidth: number;
  viewportWidth: number;
  scrollX: SharedValue<number>;
  onPress: () => void;
}) {
  const width = useSharedValue(0);
  const style = useAnimatedStyle(() => {
    const room = Math.max(0, end - start - width.value - MONTH_LABEL_SPACE);
    // How far the reading edge (the left, the right in Hebrew) has passed the month's start.
    const passed = RTL ? gridWidth - (scrollX.value + viewportWidth) - start : scrollX.value - start;
    const shift = Math.min(room, Math.max(0, passed));
    // Out of room beside the next month: it bows out rather than show half a word.
    // The same at the far edge, where a month may only just begin.
    const cut = Math.max(0, passed - room, width.value - viewportWidth - passed);
    return { opacity: 1 - Math.min(1, cut), transform: [{ translateX: RTL ? -shift : shift }] };
  });
  return (
    <Animated.View
      style={[styles.activityMonthPressable, RTL ? { right: start } : { left: start }, style]}
      onLayout={(event) => {
        width.value = event.nativeEvent.layout.width;
      }}
    >
      <Pressable
        style={({ pressed }) => [
          selected ? styles.activityMonthPressableActive : null,
          pressed ? styles.pressDown : null,
        ]}
        hitSlop={MONTH_HIT_SLOP}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        onPress={() => {
          haptic.tap();
          onPress();
        }}
      >
        <Text style={[styles.activityMonthLabel, selected ? styles.activityMonthLabelActive : null]}>{label}</Text>
      </Pressable>
    </Animated.View>
  );
}

const MONTH_HIT_SLOP = { top: 8, bottom: 4, left: 4, right: 8 };

/**
 * A 2 pt rule under the weeks the selection covers (2026-10-16, founder: "some
 * subtle line around the selected block"). The ink tabs' mark for "chosen",
 * so the heatmap speaks the same language; it glides between selections.
 */
function SelectionRule({
  startWeek,
  endWeek,
  weekCount,
  stride,
}: {
  startWeek: number;
  endWeek: number;
  weekCount: number;
  stride: number;
}) {
  const visible = startWeek >= 0;
  // The span's left edge: its first week in English, its last in Hebrew (mirrored order).
  const leftWeek = RTL ? weekCount - 1 - endWeek : startWeek;
  const left = useSharedValue(Math.max(0, leftWeek) * stride);
  const width = useSharedValue(visible ? (endWeek - startWeek) * stride + stride - CELL_GAP : 0);
  const opacity = useSharedValue(visible ? 1 : 0);

  useEffect(() => {
    if (startWeek < 0) {
      opacity.value = withTiming(0, { duration: durations.fast });
      return;
    }
    // The ink tabs' own timing: the rule moves exactly as their rule does.
    const timing = { duration: durations.base };
    left.value = withTiming(leftWeek * stride, timing);
    width.value = withTiming((endWeek - startWeek) * stride + stride - CELL_GAP, timing);
    opacity.value = withTiming(1, { duration: durations.fast });
  }, [endWeek, left, leftWeek, opacity, startWeek, stride, width]);

  const style = useAnimatedStyle(() => ({
    opacity: opacity.value,
    width: width.value,
    transform: [{ translateX: left.value }],
  }));

  return (
    <View style={local.ruleTrack} pointerEvents="none">
      <Animated.View style={[local.rule, style]} />
    </View>
  );
}

const local = StyleSheet.create({
  gridScroll: { flex: 1 },
  fill: { flex: 1, borderRadius: radii.sm },
  // A day without ideas is a point on the paper, not a box. A day still to come, fainter.
  point: {
    width: 3,
    height: 3,
    borderRadius: radii.round,
    margin: "auto",
    backgroundColor: colors.borderStrong,
  },
  pointAhead: { opacity: 0.45 },
  // Rings: today's is quiet, the chosen day's is terracotta and wins when they meet.
  todayRing: {
    borderRadius: radii.md,
    borderColor: colors.textMuted,
    borderWidth: 1,
    padding: 1.5,
  },
  chosen: {
    borderRadius: radii.md,
    borderColor: colors.primaryDeep,
    borderWidth: 1.5,
    padding: 1.5,
  },
  // The controls sit on the date's centre line, not its foot.
  headRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingBottom: spacing.lg,
  },
  headCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  date: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 17,
    color: colors.textPrimary,
  },
  scope: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13,
    color: colors.textSecondary,
  },
  controls: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.lg,
  },
  key: {
    minHeight: 32,
    justifyContent: "center",
  },
  today: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 14,
    color: colors.primaryDeep,
  },
  year: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  yearText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 15,
    color: colors.textPrimary,
    fontVariant: ["tabular-nums"],
  },
  legendRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 4,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderMuted,
  },
  footLink: { flex: 1, alignItems: "flex-start" },
  legendLabel: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 10,
    color: colors.textMuted,
  },
  ruleTrack: {
    height: 2,
    marginTop: 6,
  },
  rule: {
    position: "absolute",
    left: 0,
    top: 0,
    height: 2,
    borderRadius: 1,
    backgroundColor: colors.primaryDeep,
  },
  // Strong enough that the span reads at a glance (founder: "hard to tell
  // which is selected" at 0.35); empty days inside keep their own grey, so
  // nothing outside the scale is mistaken for activity.
  outsideSpan: {
    opacity: 0.2,
  },
  swatch: {
    width: 9,
    height: 9,
    borderRadius: radii.xs,
  },
});
