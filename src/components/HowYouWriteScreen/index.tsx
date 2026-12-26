import { useMemo } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { EmptyState } from "../common/EmptyState";
import { ScreenHeader } from "../common/ScreenHeader";
import { SideMenuButton } from "../common/SideMenuButton";
import { describeHowYouWrite, ideasForHowYouWrite, type HowYouWrite } from "../../domain/howYouWrite";
import { personalWorkspaces } from "../../domain/workspaceVisibility";
import { useStore } from "../../state/useStore";
import { useActivityStore } from "../../state/useActivityStore";
import { colors, radii, spacing, text as textTokens } from "../../design/tokens";
import { useLocale } from "../../i18n";
import { styles as base } from "../../styles";

/**
 * What a library says about its writer, in plain facts (founder-approved mockup 5A,
 * 2026-12-26). Read only: nothing here is a goal, a streak or a control. A fact with
 * too little behind it is simply absent (domain/howYouWrite).
 */
export function HowYouWriteScreen() {
  const { t } = useTranslation();
  const { formatLocale } = useLocale();
  const allWorkspaces = useStore((state) => state.workspaces);
  const workspaceIds = useActivityStore((state) => state.excludedWorkspaceIds);
  const collectionIds = useActivityStore((state) => state.excludedCollectionIds);
  const page = useMemo(
    () => describeHowYouWrite(ideasForHowYouWrite(personalWorkspaces(allWorkspaces), { workspaceIds, collectionIds })),
    [allWorkspaces, collectionIds, workspaceIds]
  );

  return (
    <SafeAreaView style={base.screen} edges={["top", "left", "right"]}>
      <ScreenHeader
        title={t("howYouWrite.title")}
        variant="place"
        leftIcon="back"
        rightElement={<SideMenuButton />}
      />
      {page ? (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.content}>
          <Text style={s.from}>
            {t("howYouWrite.from", { count: page.ideaCount, date: monthLabel(page.since, formatLocale) })}
          </Text>
          <Starts starts={page.starts} />
          <Facts page={page} />
          <Text style={s.foot}>{t("howYouWrite.private")}</Text>
        </ScrollView>
      ) : (
        <EmptyState title={t("howYouWrite.emptyTitle")} body={t("howYouWrite.emptyBody")} />
      )}
    </SafeAreaView>
  );
}

function Starts({ starts }: { starts: HowYouWrite["starts"] }) {
  const { t } = useTranslation();
  const most = Math.max(1, starts[0]?.count ?? 1);
  return (
    <View>
      <Text style={s.label}>{t("howYouWrite.whenStart")}</Text>
      {starts.map(({ time, count, percent }) => (
        <View
          key={time}
          style={s.startRow}
          accessible
          accessibilityLabel={`${t(`ideaGroups.${time}`)}, ${percent}%`}
        >
          <Text style={s.startName} numberOfLines={1}>
            {t(`ideaGroups.${time}`)}
          </Text>
          <View style={s.track}>
            {count > 0 ? <View style={[s.bar, { width: `${(count / most) * 100}%` }]} /> : null}
          </View>
          <View style={s.percentCell}>
            <Text style={s.percent}>{percent}%</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

function Facts({ page }: { page: HowYouWrite }) {
  const { t } = useTranslation();
  const { finished, toSong, returned } = page;
  return (
    <>
      {finished ? (
        <Fact
          label={t("howYouWrite.finishedLabel")}
          value={
            finished.time
              ? t(`howYouWrite.finished.${finished.time}`, { count: finished.count, total: finished.total })
              : t("howYouWrite.finished.anyTime")
          }
        />
      ) : null}
      {toSong ? (
        <Fact label={t("howYouWrite.toSongLabel")} value={t(`howYouWrite.${toSong.unit}`, { count: toSong.count })} />
      ) : null}
      {returned ? (
        <Fact
          label={t("howYouWrite.returnedLabel")}
          value={t("howYouWrite.returned", { count: returned.count, total: returned.total })}
          detail={returned.mostlyNamed ? t("howYouWrite.mostlyNamed") : undefined}
        />
      ) : null}
    </>
  );
}

function Fact({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <View style={s.fact} accessible accessibilityLabel={[label, value, detail].filter(Boolean).join(", ")}>
      <Text style={s.label}>{label}</Text>
      <Text style={s.value}>{value}</Text>
      {detail ? <Text style={s.detail}>{detail}</Text> : null}
    </View>
  );
}

/** "March", or "March 2025" once the year is not this one. */
function monthLabel(at: number, formatLocale: string): string {
  const date = new Date(at);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(formatLocale, { month: "long", ...(sameYear ? null : { year: "numeric" }) });
}

const s = StyleSheet.create({
  content: { paddingBottom: 120 },
  from: { ...textTokens.supporting },
  label: { ...textTokens.sectionTitle, marginTop: spacing.xl, marginBottom: spacing.sm },
  startRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 36 },
  startName: { ...textTokens.body, width: 104 },
  track: { flex: 1, height: 6, borderRadius: radii.xs, backgroundColor: colors.surfaceHigh, overflow: "hidden" },
  // Ink, not terracotta: a fact is not an action.
  bar: { height: 6, borderRadius: radii.xs, backgroundColor: colors.textSecondary },
  percentCell: { width: 40, alignItems: "flex-end" },
  percent: { ...textTokens.supporting, fontVariant: ["tabular-nums"] },
  fact: {
    marginTop: spacing.xl,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderMuted,
  },
  // What a person would say about themselves reads as writing, not as a metric.
  value: { ...textTokens.headerTitle, fontFamily: "Lora_500Medium", lineHeight: 30 },
  detail: { ...textTokens.supporting, marginTop: spacing.xs },
  foot: { ...textTokens.supporting, color: colors.textMuted, marginTop: spacing.xxl },
});
