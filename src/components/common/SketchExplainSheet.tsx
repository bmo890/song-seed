import type { ComponentProps } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { BottomSheet } from "./BottomSheet";
import { Button } from "./Button";
import { colors, spacing, text as textTokens } from "../../design/tokens";

/**
 * What a sketch is for, said where it matters (founder, 2026-11-30: a tester never
 * understood clip vs sketch): asking a clip for lyrics or a chart is the moment it
 * becomes a sketch, so the sheet gives the three reasons in one glance. Versions
 * lead: keeping every take together is what a sketch is for.
 */
export function SketchExplainSheet({
  visible,
  onClose,
  onMake,
}: {
  visible: boolean;
  onClose: () => void;
  onMake: () => void;
}) {
  const { t } = useTranslation();
  const reasons: { icon: ComponentProps<typeof Ionicons>["name"]; label: string }[] = [
    { icon: "layers-outline", label: t("explainSketch.versions") },
    { icon: "document-text-outline", label: t("explainSketch.lyricsWhileRecording") },
    { icon: "grid-outline", label: t("explainSketch.chords") },
  ];
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <Text style={s.title}>{t("explainSketch.title")}</Text>
      <Text style={s.body}>{t("explainSketch.body")}</Text>
      <View style={s.reasons}>
        {reasons.map((reason) => (
          <View key={reason.icon} style={s.reason}>
            <Ionicons name={reason.icon} size={18} color={colors.primaryDeep} />
            <Text style={s.reasonText}>{reason.label}</Text>
          </View>
        ))}
      </View>
      {/* One primary; the other answer stays quiet. */}
      <View style={s.actions}>
        {/* A dismissal, not a way onward: the quiet tier, no chevron. */}
        <Button label={t("explainSketch.notNow")} variant="quiet" onPress={onClose} />
        <Button label={t("songDetail.makeSong")} onPress={onMake} testID="explain-sketch-make" />
      </View>
    </BottomSheet>
  );
}

const s = StyleSheet.create({
  title: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 18,
    lineHeight: 24,
    color: colors.textPrimary,
  },
  body: {
    ...textTokens.supporting,
    marginTop: spacing.xs,
  },
  reasons: {
    marginTop: spacing.lg,
    gap: spacing.md,
  },
  reason: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  reasonText: {
    ...textTokens.body,
    color: colors.textPrimary,
    flexShrink: 1,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    marginTop: spacing.xl,
  },
});
