import { ScrollView, StyleSheet, Text, useWindowDimensions } from "react-native";
import { useTranslation } from "react-i18next";
import { colors, spacing } from "../../design/tokens";
import { scopeKey, type TableScope } from "../../domain/table";
import { writableWorkspaces } from "../../domain/workspaceVisibility";
import { useStore } from "../../state/useStore";
import { BottomSheet } from "../common/BottomSheet";
import { ListRow, ListRows } from "../common/ListRow";

/** What lies on the Table: everything, one workspace, or one collection. */
export function ScopeSheet({
  visible,
  scope,
  onClose,
  onPick,
}: {
  visible: boolean;
  scope: TableScope;
  onClose: () => void;
  onPick: (scope: TableScope) => void;
}) {
  const { t } = useTranslation();
  const { height } = useWindowDimensions();
  const workspaces = useStore((state) => state.workspaces);
  const chosen = scopeKey(scope);
  const row = (next: TableScope) => ({
    chevron: false,
    haptic: "tap" as const,
    selected: scopeKey(next) === chosen,
    onPress: () => onPick(next),
  });
  const shown = visible ? writableWorkspaces(workspaces) : [];

  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <Text style={s.title}>{t("table.onTheTable")}</Text>
      <ScrollView style={{ maxHeight: height * 0.6 }} showsVerticalScrollIndicator={false}>
        <ListRows>
          {shown.length > 1 ? (
            <ListRow icon="layers-outline" title={t("table.allWorkspaces")} userTitle={false} {...row({ kind: "all" })} />
          ) : null}
          {shown.map((workspace) => [
            <ListRow
              key={workspace.id}
              icon="albums-outline"
              title={workspace.title}
              meta={t("table.wholeWorkspace")}
              {...row({ kind: "workspace", id: workspace.id })}
            />,
            ...workspace.collections.map((collection) => (
              <ListRow
                key={collection.id}
                icon="folder-outline"
                collectionId={collection.id}
                title={collection.title}
                serifTitle={false}
                {...row({ kind: "collection", id: collection.id })}
              />
            )),
          ])}
        </ListRows>
      </ScrollView>
    </BottomSheet>
  );
}

const s = StyleSheet.create({
  title: {
    fontFamily: "Lora_600SemiBold",
    fontSize: 20,
    color: colors.textPrimary,
    marginBottom: spacing.md,
  },
});
