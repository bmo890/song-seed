import { META_DOT_WIDE, metaLine } from "../../../i18n/direction";
import { StyleSheet, Text, View } from "react-native";
import { Press } from "../../common/Press";
import { Ionicons } from "@expo/vector-icons";
import { dirIcon } from "../../../design/directionalIcons";
import { colors, radii } from "../../../design/tokens";
import { styles } from "../../../styles";
import type { CollectionSearchMatchKind } from "../../../domain/libraryNavigation";
import type { Collection } from "../../../types";
import { CollectionCover } from "../../common/CollectionCover";
import { formatLastEdited } from "../../../utils";
import { UserText, i18n } from "../../../i18n";
import { useTranslation } from "react-i18next";

const ROW_COVER_SIZE = 44;

type WorkspaceCollectionCardProps = {
  entry: {
    collection: Collection;
    itemCount: number;
    childCollectionCount: number;
    matches: Array<{ kind: CollectionSearchMatchKind; label: string; context?: string | null }>;
  };
  isPrimary: boolean;
  searchQuery: string;
  selectionMode: boolean;
  isSelected: boolean;
  /** Draws the hairline above this row (every row but the first in a group). */
  onPress: () => void;
  onLongPress: () => void;
};

function getMatchLabel(kind: CollectionSearchMatchKind): string {
  switch (kind) {
    case "collection": return i18n.t("collectionMatch.collection");
    case "subcollection": return i18n.t("collectionMatch.subcollection");
    case "song": return i18n.t("collectionMatch.sketch");
    case "notes": return i18n.t("collectionMatch.notes");
    case "lyrics": return i18n.t("collectionMatch.lyrics");
    case "chords": return i18n.t("collectionMatch.chords");
    case "clip":
    default: return i18n.t("collectionMatch.clip");
  }
}

function HighlightedText({ value, query }: { value: string; query: string }) {
  const needle = query.trim();
  if (!needle) return <>{value}</>;
  const lowerValue = value.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  const matchIndex = lowerValue.indexOf(lowerNeedle);
  if (matchIndex < 0) return <>{value}</>;
  const before = value.slice(0, matchIndex);
  const match = value.slice(matchIndex, matchIndex + needle.length);
  const after = value.slice(matchIndex + needle.length);
  return (
    <>
      {before}
      <Text style={rowStyles.matchHighlight}>{match}</Text>
      {after}
    </>
  );
}

/**
 * A collection as a STRUCTURAL row (2026-09-07): cover, name, count, and a
 * chevron, grouped in one flat surface. It used to wear the content-card recipe,
 * which made the workspace hub read as another collection page — the container
 * and its contents looked the same. Everything the card carried is still here:
 * selection dot, primary badge, description, and search-match badges.
 */
export function WorkspaceCollectionCard({
  entry,
  isPrimary,
  searchQuery,
  selectionMode,
  isSelected,
  onPress,
  onLongPress,
}: WorkspaceCollectionCardProps) {
  const { t } = useTranslation();
  const { collection, itemCount, childCollectionCount, matches } = entry;

  const metaParts = metaLine([
    t("brand.ideaCount", { count: itemCount }),
    childCollectionCount > 0
      ? t("workspaceBrowse.subcollection", { count: childCollectionCount })
      : null,
    formatLastEdited(collection.updatedAt),
  ].filter(Boolean), META_DOT_WIDE);

  return (
    <Press
      haptic="none"
      testID={`collection-card-${collection.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")}`}
      accessibilityRole="button"
      accessibilityState={selectionMode ? { selected: isSelected } : undefined}
      style={[rowStyles.row, isSelected ? rowStyles.rowSelected : null]}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={450}
    >
      {/* The cover tells collections apart at a glance (founder, 2026-12-29). While
          selecting it stays, with the dot before it. */}
      {selectionMode ? (
        <View style={[rowStyles.selectionDot, isSelected ? rowStyles.selectionDotActive : null]}>
          {isSelected ? <Ionicons name="checkmark" size={10} color={colors.onPrimary} /> : null}
        </View>
      ) : null}
      <CollectionCover collection={collection} size={ROW_COVER_SIZE} />

      <View style={rowStyles.copy}>
        <View style={rowStyles.titleRow}>
          <UserText value={collection.title} style={rowStyles.title} numberOfLines={1}>
            <HighlightedText value={collection.title} query={searchQuery} />
          </UserText>
          {isPrimary ? (
            <View style={rowStyles.primaryBadge}>
              <Ionicons name="star" size={10} color={colors.textSecondary} />
              <Text style={rowStyles.primaryLabel}>{t("workspaceBrowse.primary")}</Text>
            </View>
          ) : null}
        </View>
        <Text style={rowStyles.meta} numberOfLines={1}>{metaParts}</Text>
        {collection.description ? (
          <UserText value={collection.description} style={rowStyles.description} numberOfLines={2}>
            {collection.description}
          </UserText>
        ) : null}
        {searchQuery.trim().length > 0 && matches.length > 0 ? (
          <View style={rowStyles.matchRow}>
            {matches.map((match, index) => (
              <View key={`${match.kind}-${match.label}-${index}`} style={rowStyles.matchBadge}>
                <Text style={rowStyles.matchText} numberOfLines={1}>
                  {getMatchLabel(match.kind)}{" "}
                  <HighlightedText value={match.label} query={searchQuery} />
                  {match.context ? (
                    <Text style={rowStyles.matchContext}>{i18n.t("collectionMatch.inContext", { context: match.context })}</Text>
                  ) : null}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>

      {selectionMode ? null : (
        <Ionicons name={dirIcon("chevron-forward")} size={18} color={colors.textMuted} />
      )}
    </Press>
  );
}

const rowStyles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
    minHeight: 64,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderMuted,
  },
  rowSelected: {
    backgroundColor: colors.primarySurface,
  },
  selectionDot: {
    width: 18,
    height: 18,
    borderRadius: radii.round,
    borderWidth: 1.5,
    borderColor: colors.borderMuted,
    backgroundColor: "transparent",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  selectionDotActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  copy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  // A collection's name is typed by a person: it earns the serif.
  title: {
    flexShrink: 1,
    fontFamily: "Lora_500Medium",
    fontSize: 17,
    lineHeight: 22,
    color: colors.textPrimary,
  },
  meta: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    lineHeight: 16,
    color: colors.textSecondary,
  },
  description: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13,
    lineHeight: 18,
    color: colors.textStrong,
    marginTop: 2,
  },
  primaryBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexShrink: 0,
  },
  primaryLabel: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 9,
    letterSpacing: 1.2,
    textTransform: "uppercase",
    color: colors.textSecondary,
  },
  matchRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 4,
  },
  matchBadge: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    paddingHorizontal: 8,
    paddingVertical: 3,
    maxWidth: "100%",
  },
  matchText: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 11,
    color: colors.textStrong,
  },
  matchContext: {
    fontFamily: "PlusJakartaSans_400Regular",
    color: colors.textSecondary,
  },
  matchHighlight: {
    fontFamily: "PlusJakartaSans_700Bold",
    color: colors.primaryDeep,
  },
});
