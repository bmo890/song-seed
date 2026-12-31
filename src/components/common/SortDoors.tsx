import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { useStore } from "../../state/useStore";
import { useShelfStore } from "../../state/useShelfStore";
import { ideasToSort } from "../../domain/sortByEar";
import { openSortByEar, openTable } from "../../navigation";
import { InkKey, inkKeyColor } from "./InkKey";
import { ensureProOrTry } from "./proUpsell";
import { useProLocked } from "./ProMark";
import { toast } from "./toastStore";
import { spacing } from "../../design/tokens";

/**
 * The two ways to sort, side by side (founder, 2026-12-31: "hard to find"): Cleanup, one
 * idea at a time by ear, and Table sort, all of them by sight. One pair, drawn once, in the
 * side menu's workspace card, on the workspace page, and at the top of a collection while
 * something in it still lies where it landed.
 */
export function SortDoors({
  navigation,
  workspaceId,
  collectionId,
  beforeOpen,
  style,
  testID = "sort-doors",
}: {
  navigation: unknown;
  workspaceId: string;
  collectionId?: string;
  /** The side menu closes itself first. */
  beforeOpen?: () => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const { t } = useTranslation();
  const cleanupIsPro = useProLocked("sort-by-ear");
  const tableIsPro = useProLocked("table");

  const cleanUp = () => {
    // Asked on the press, so a door never re-renders with the library.
    const workspace = useStore.getState().workspaces.find((candidate) => candidate.id === workspaceId);
    const shelved = new Set(useShelfStore.getState().entries.map((entry) => entry.id));
    if (ideasToSort(workspace ?? null, collectionId ?? null, shelved).length === 0) {
      beforeOpen?.();
      toast(t("sortByEar.nothingWaiting"), "checkmark-outline");
      return;
    }
    if (!ensureProOrTry("sort-by-ear")) return;
    beforeOpen?.();
    openSortByEar(navigation, { workspaceId, collectionId });
  };

  const layOut = () => {
    if (!ensureProOrTry("table")) return;
    beforeOpen?.();
    openTable(navigation, collectionId ? { kind: "collection", id: collectionId } : { kind: "workspace", id: workspaceId });
  };

  return (
    <View style={[s.row, style]} testID={testID}>
      <InkKey
        testID={`${testID}-cleanup`}
        glyph={<Ionicons name="ear-outline" size={17} color={inkKeyColor("idle")} />}
        label={t("sortByEar.title")}
        pro={cleanupIsPro}
        haptic="navigate"
        onPress={cleanUp}
      />
      <InkKey
        testID={`${testID}-table`}
        glyph={<Ionicons name="grid-outline" size={16} color={inkKeyColor("idle")} />}
        label={t("table.layOut")}
        pro={tableIsPro}
        haptic="navigate"
        onPress={layOut}
      />
    </View>
  );
}

const s = StyleSheet.create({
  // Wraps rather than squeezing: a long language takes a second line.
  row: { flexDirection: "row", flexWrap: "wrap", columnGap: spacing.xl },
});
