import type { ComponentProps } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import Animated from "react-native-reanimated";
import { useTranslation } from "react-i18next";
import { colors, spacing, text as textTokens } from "../../design/tokens";
import { riseIn } from "../../design/motion";
import type { SortSummary } from "../../domain/sortByEar";
import { Button } from "../common/Button";
import { Press } from "../common/Press";

/** The end of a session: what it came to, line by line, and the way back. */
export function SortSummaryPage({
  summary,
  onDone,
  onUndoAll,
}: {
  summary: SortSummary;
  onDone: () => void;
  onUndoAll: () => void;
}) {
  const { t } = useTranslation();
  const rows: { icon: ComponentProps<typeof Ionicons>["name"]; label: string; count: number }[] = [
    { icon: "folder-outline", label: t("sortByEar.summaryPlaced"), count: summary.placed },
    { icon: "pricetag-outline", label: t("sortByEar.summaryMarked"), count: summary.marked },
    { icon: "file-tray-outline", label: t("sortByEar.summaryShelf"), count: summary.shelf },
    { icon: "trash-outline", label: t("sortByEar.letGo"), count: summary.letGo },
    { icon: "play-skip-forward-outline", label: t("sortByEar.summarySkipped"), count: summary.skipped },
  ];
  const ideas = t("brand.ideaCount", { count: summary.total });
  return (
    <Animated.View entering={riseIn} style={s.page}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.content}>
        <Text style={s.title}>{t("sortByEar.allSorted")}</Text>
        <Text style={s.meta}>
          {summary.minutes > 0
            ? t("sortByEar.ideasInMinutes", { ideas, minutes: t("sortByEar.minutes", { count: summary.minutes }) })
            : ideas}
        </Text>
        <View style={s.rows}>
          {rows
            .filter((row) => row.count > 0)
            .map((row) => (
              <View key={row.label} style={s.row} accessible accessibilityLabel={`${row.label}, ${row.count}`}>
                <Ionicons name={row.icon} size={19} color={colors.textStrong} />
                <Text style={s.rowLabel}>{row.label}</Text>
                <Text style={s.count}>{row.count}</Text>
              </View>
            ))}
        </View>
        <Button label={t("common.done")} onPress={onDone} testID="sort-done" />
        {summary.total > 0 ? (
          <Press feel="glyph" onPress={onUndoAll} style={s.undo} accessibilityRole="button" testID="sort-undo-all">
            <Text style={s.undoText}>{t("sortByEar.undoSession")}</Text>
          </Press>
        ) : null}
      </ScrollView>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  page: {
    flex: 1,
  },
  content: {
    paddingTop: spacing.xxl,
    paddingBottom: spacing.xxl,
  },
  title: {
    ...textTokens.cardTitle,
  },
  meta: {
    ...textTokens.supporting,
    marginTop: spacing.xs,
    fontVariant: ["tabular-nums"],
  },
  rows: {
    marginTop: spacing.xl,
    marginBottom: spacing.xxl,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderMuted,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    minHeight: 52,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderMuted,
  },
  rowLabel: {
    flex: 1,
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 15,
    color: colors.textPrimary,
  },
  count: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 15,
    color: colors.textPrimary,
    fontVariant: ["tabular-nums"],
  },
  undo: {
    alignSelf: "center",
    justifyContent: "center",
    minHeight: 44,
    marginTop: spacing.sm,
  },
  undoText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 13.5,
    color: colors.primaryDeep,
  },
});
