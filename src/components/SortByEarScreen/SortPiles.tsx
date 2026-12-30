import type { ComponentProps, RefObject } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors, radii, spacing, text as textTokens } from "../../design/tokens";
import { UserText } from "../../i18n";
import { CollectionCoverById } from "../common/CollectionCover";
import { Press } from "../common/Press";

export type SortPile = {
  id: string;
  icon: ComponentProps<typeof Ionicons>["name"];
  /** A collection wears its cover in place of the glyph. */
  collectionId?: string;
  title: string;
  /** How many live there, "Here now", or which workspace it belongs to. */
  meta: string;
  /** What a card held over it will do. */
  dropMeta: string;
  /** A person's own words follow their own direction. */
  userTitle: boolean;
};

/**
 * The piles: places to put the idea that is up. Structure, so rows on paper: a bare
 * glyph and a name between hairlines. The one under a held card takes terracotta.
 */
export function SortPiles({
  piles,
  hoveredId,
  onPress,
  pileRefs,
  tight = false,
}: {
  piles: SortPile[];
  /** A short phone: the rows close up. */
  tight?: boolean;
  hoveredId: string | null;
  onPress: (id: string) => void;
  pileRefs: RefObject<Map<string, View>>;
}) {
  return (
    <View style={s.grid}>
      {piles.map((pile, index) => {
        const target = pile.id === hoveredId;
        return (
          <View
            key={pile.id}
            style={s.cell}
            collapsable={false}
            ref={(view) => {
              if (view) pileRefs.current?.set(pile.id, view);
              else pileRefs.current?.delete(pile.id);
            }}
          >
            <Press
              // haptics.ts: light → the idea is set down on it.
              haptic="light"
              style={[s.pile, tight ? s.pileTight : null, index < 2 ? s.pileFirstRow : null, target ? s.pileTarget : null]}
              onPress={() => onPress(pile.id)}
              accessibilityRole="button"
              accessibilityLabel={`${pile.title}, ${pile.meta}`}
              testID={`sort-pile-${pile.id}`}
            >
              <PileMark pile={pile} size={28} glyph={19} color={target ? colors.primaryDeep : colors.textStrong} />
              <View style={s.copy}>
                <PileName pile={pile} style={[s.title, target ? s.inkTarget : null]} />
                <Text style={[s.meta, target ? s.inkTarget : null]} numberOfLines={1}>
                  {target ? pile.dropMeta : pile.meta}
                </Text>
              </View>
            </Press>
          </View>
        );
      })}
    </View>
  );
}

/** While the card is open to read, the piles fold to one line you tap along. */
export function SortPileLine({
  piles,
  allLabel,
  onPress,
  onAll,
}: {
  piles: SortPile[];
  allLabel: string;
  onPress: (id: string) => void;
  onAll: () => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={s.line}
      contentContainerStyle={s.lineContent}
    >
      {piles.map((pile) => (
        <Press
          key={pile.id}
          haptic="light"
          style={s.lineKey}
          onPress={() => onPress(pile.id)}
          accessibilityRole="button"
          accessibilityLabel={`${pile.title}, ${pile.meta}`}
        >
          <PileMark pile={pile} size={20} glyph={17} color={colors.textStrong} />
          <PileName pile={pile} style={s.lineTitle} />
        </Press>
      ))}
      <Press style={s.lineKey} onPress={onAll} accessibilityRole="button">
        <Text style={s.lineAll}>{allLabel}</Text>
      </Press>
    </ScrollView>
  );
}

function PileMark({ pile, size, glyph, color }: { pile: SortPile; size: number; glyph: number; color: string }) {
  const icon = (
    <View style={{ width: size, alignItems: "center" }}>
      <Ionicons name={pile.icon} size={glyph} color={color} />
    </View>
  );
  return pile.collectionId ? <CollectionCoverById id={pile.collectionId} size={size} fallback={icon} /> : icon;
}

function PileName({ pile, style }: { pile: SortPile; style: ComponentProps<typeof Text>["style"] }) {
  return pile.userTitle ? (
    <UserText value={pile.title} style={style} numberOfLines={1}>
      {pile.title}
    </UserText>
  ) : (
    <Text style={style} numberOfLines={1}>
      {pile.title}
    </Text>
  );
}

const s = StyleSheet.create({
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
  },
  cell: {
    width: "48.5%",
  },
  pile: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    minHeight: 62,
    paddingHorizontal: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderMuted,
  },
  pileTight: {
    minHeight: 48,
  },
  pileFirstRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  pileTarget: {
    borderColor: colors.primary,
    borderRadius: radii.sm,
    backgroundColor: colors.primarySurface,
  },
  copy: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 14.5,
    lineHeight: 20,
    color: colors.textPrimary,
  },
  meta: {
    ...textTokens.supporting,
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ["tabular-nums"],
  },
  inkTarget: {
    color: colors.primaryDeep,
  },
  line: {
    flexGrow: 0,
    marginHorizontal: -spacing.lg,
  },
  lineContent: {
    paddingHorizontal: spacing.lg,
    gap: spacing.xl,
  },
  lineKey: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    minHeight: 44,
  },
  lineTitle: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 14,
    color: colors.textPrimary,
    maxWidth: 160,
  },
  lineAll: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 14,
    color: colors.primaryDeep,
  },
});
