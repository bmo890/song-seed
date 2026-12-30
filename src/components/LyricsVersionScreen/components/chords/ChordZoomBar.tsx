import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Slider } from "../../../common/Slider";
import { colors, spacing } from "../../../../design/tokens";
import { styles as appStyles } from "../../../../styles";
import { useTranslation } from "react-i18next";

export const CHORD_ZOOM_MIN = 0.5;
export const CHORD_ZOOM_MAX = 1.6;

/** Horizontal font-zoom for the chord chart — shrink to fit a long line on one
 * screen, or enlarge for readability. Mirrors the chord-sheet full-view zoom. */
export function ChordZoomBar({
  zoom,
  onChange,
  compact = false,
  label,
}: {
  zoom: number;
  onChange: (value: number) => void;
  compact?: boolean;
  /** What a screen reader calls the slider. */
  label?: string;
}) {
  const { t } = useTranslation();
  const atDefault = Math.abs(zoom - 1) < 0.001;
  return (
    <View style={[styles.zoomBar, compact ? styles.zoomBarCompact : null]}>
      <Ionicons name="text" size={13} color={colors.textMuted} />
      <Slider
        style={styles.slider}
        minimumValue={CHORD_ZOOM_MIN}
        maximumValue={CHORD_ZOOM_MAX}
        step={0.05}
        detent={0.1}
        value={zoom}
        onValueChange={onChange}
        accessibilityLabel={label}
      />
      <Ionicons name="text" size={20} color={colors.textMuted} />
      <Pressable
        onPress={() => onChange(1)}
        disabled={atDefault}
        hitSlop={8}
        accessibilityLabel={t("chordEditor.resetZoom")}
        style={({ pressed }) => [styles.reset, pressed ? appStyles.pressDown : null]}
      >
        <Ionicons name="refresh" size={18} color={atDefault ? colors.borderMuted : colors.textStrong} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  zoomBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.borderMuted,
  },
  zoomBarCompact: {
    paddingHorizontal: 16,
    paddingVertical: 4,
  },
  slider: {
    flex: 1,
  },
  // A bare ink glyph (no disc): ink when there is a zoom to undo, faint when not.
  reset: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
  },
});
