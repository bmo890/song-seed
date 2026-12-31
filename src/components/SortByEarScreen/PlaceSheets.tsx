import { META_DOT_WIDE, metaLine } from "../../i18n/direction";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { colors, spacing, text as textTokens } from "../../design/tokens";
import { buildClipLineages } from "../../domain/clipGraph";
import { buildSaveDestinations, type SaveDestination } from "../../domain/collectionManagement";
import { getHierarchyIconName } from "../../domain/hierarchy";
import { writableWorkspaces } from "../../domain/workspaceVisibility";
import { UserText } from "../../i18n";
import { useStore } from "../../state/useStore";
import type { SongIdea } from "../../types";
import { isIdeaTitleAutoNamed } from "../../utils";
import { AnimatedCollapse } from "../common/AnimatedCollapse";
import { BottomSheet } from "../common/BottomSheet";
import { ListRow, ListRows } from "../common/ListRow";
import { Press } from "../common/Press";
import { SearchField } from "../common/SearchField";
import { WorkspaceAvatar } from "../common/WorkspaceAvatar";

/** A list longer than this is quicker to type into than to read. */
const SEARCH_FROM = 10;

const matches = (needle: string, ...haystack: (string | undefined)[]) =>
  haystack.some((entry) => entry?.toLowerCase().includes(needle));

function SheetFrame({
  visible,
  onClose,
  title,
  search,
  searchable,
  placeholder,
  onSearch,
  scrollRef,
  onContentSizeChange,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  search: string;
  searchable: boolean;
  placeholder: string;
  onSearch: (value: string) => void;
  scrollRef?: RefObject<ScrollView | null>;
  onContentSizeChange?: () => void;
  children: React.ReactNode;
}) {
  const { height } = useWindowDimensions();
  return (
    <BottomSheet visible={visible} onClose={onClose} keyboardAvoiding>
      <Text style={s.title}>{title}</Text>
      {searchable ? (
        <SearchField value={search} placeholder={placeholder} onChangeText={onSearch} containerStyle={s.search} />
      ) : null}
      <ScrollView
        ref={scrollRef}
        onContentSizeChange={onContentSizeChange}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        // A list you search keeps its height while it narrows; the sheet stays still.
        style={searchable ? { height: height * 0.52 } : { maxHeight: height * 0.6 }}
      >
        {children}
      </ScrollView>
    </BottomSheet>
  );
}

/** Every collection there is: this workspace's open, the others folded beneath. */
export function FileIntoSheet({
  visible,
  workspaceId,
  currentCollectionId,
  onClose,
  onPick,
  onNewCollection,
}: {
  visible: boolean;
  workspaceId: string;
  currentCollectionId: string | null;
  onClose: () => void;
  onPick: (target: { workspaceId: string; collectionId: string }) => void;
  onNewCollection: () => void;
}) {
  const { t } = useTranslation();
  const workspaces = useStore((state) => state.workspaces);
  const [search, setSearch] = useState("");
  const [openWorkspaceId, setOpenWorkspaceId] = useState<string | null>(null);
  useEffect(() => {
    if (!visible) return;
    setSearch("");
    setOpenWorkspaceId(null);
  }, [visible]);

  // What a workspace unfolds can lie below the sheet's edge: bring its row up with it.
  const scrollRef = useRef<ScrollView>(null);
  const groupTop = useRef(0);
  const rowTops = useRef<Record<string, number>>({});
  const showUnfolded = () => {
    const rowTop = openWorkspaceId ? rowTops.current[openWorkspaceId] : undefined;
    if (rowTop != null && !needle) scrollRef.current?.scrollTo({ y: groupTop.current + rowTop, animated: true });
  };

  const destinations = useMemo(
    () => (visible ? buildSaveDestinations(writableWorkspaces(workspaces), workspaceId) : []),
    [visible, workspaces, workspaceId]
  );
  const needle = search.trim().toLowerCase();
  const found = needle
    ? destinations.filter((entry) => matches(needle, entry.pathLabel ?? entry.label, entry.workspaceTitle))
    : destinations;
  const here = found.filter((entry) => entry.workspaceId === workspaceId);
  const elsewhere = new Map<string, SaveDestination[]>();
  for (const entry of found) {
    if (entry.workspaceId === workspaceId) continue;
    elsewhere.set(entry.workspaceId, [...(elsewhere.get(entry.workspaceId) ?? []), entry]);
  }

  const row = (entry: SaveDestination) => {
    const parent = entry.pathLabel?.slice(0, -(entry.label.length + 3));
    return (
      <ListRow
        key={entry.collectionId}
        icon="folder-outline"
        collectionId={entry.collectionId}
        title={entry.label}
        meta={metaLine([parent, t("brand.ideaCount", { count: entry.itemCount })].filter(Boolean), META_DOT_WIDE)}
        accessory={
          entry.collectionId === currentCollectionId ? <Text style={s.hereNow}>{t("sortByEar.hereNow")}</Text> : null
        }
        chevron={false}
        haptic="light"
        onPress={() => onPick({ workspaceId: entry.workspaceId, collectionId: entry.collectionId })}
      />
    );
  };

  return (
    <SheetFrame
      visible={visible}
      onClose={onClose}
      title={t("sortByEar.fileInto")}
      search={search}
      searchable={destinations.length > SEARCH_FROM}
      placeholder={t("sortByEar.searchCollections")}
      onSearch={setSearch}
      scrollRef={scrollRef}
      onContentSizeChange={showUnfolded}
    >
      {here.length > 0 || !needle ? (
        <View style={s.group}>
          <Text style={s.label}>{t("sortByEar.thisWorkspace")}</Text>
          <ListRows>
            {here.map(row)}
            {!needle ? (
              <ListRow
                icon="add"
                title={t("sortByEar.newCollection")}
                serifTitle={false}
                userTitle={false}
                chevron={false}
                haptic="tap"
                onPress={onNewCollection}
                testID="sort-new-collection"
              />
            ) : null}
          </ListRows>
        </View>
      ) : null}
      {elsewhere.size > 0 ? (
        <View
          style={s.group}
          onLayout={(event) => {
            groupTop.current = event.nativeEvent.layout.y;
          }}
        >
          <Text style={s.label}>{t("sortByEar.otherWorkspaces")}</Text>
          <ListRows>
            {[...elsewhere.entries()].map(([id, entries]) => {
              const { workspaceTitle, workspaceColor, workspaceAvatarKey } = entries[0]!;
              const unfolded = !!needle || openWorkspaceId === id;
              return (
                <View
                  key={id}
                  onLayout={(event) => {
                    rowTops.current[id] = event.nativeEvent.layout.y;
                  }}
                >
                  <Press
                    // haptics.ts: light → a small state flip (a fold opens).
                    haptic="light"
                    style={s.workspace}
                    onPress={() => setOpenWorkspaceId(unfolded ? null : id)}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: unfolded }}
                    accessibilityLabel={workspaceTitle}
                  >
                    <WorkspaceAvatar
                      color={workspaceColor}
                      name={workspaceTitle}
                      avatarKey={workspaceAvatarKey}
                      size={20}
                    />
                    <UserText value={workspaceTitle} style={s.workspaceTitle} numberOfLines={1}>
                      {workspaceTitle}
                    </UserText>
                    <Text style={s.count}>{entries.length}</Text>
                    <Ionicons
                      name={unfolded ? "chevron-up" : "chevron-down"}
                      size={14}
                      color={colors.textMuted}
                    />
                  </Press>
                  <AnimatedCollapse visible={unfolded}>
                    <View style={s.nested}>{entries.map(row)}</View>
                  </AnimatedCollapse>
                </View>
              );
            })}
          </ListRows>
        </View>
      ) : null}
      {needle && found.length === 0 ? <Text style={s.nothing}>{t("sortByEar.nothingFound")}</Text> : null}
    </SheetFrame>
  );
}

/** The workspace's sketches, last worked on first: the clip becomes a take in one. */
export function PickSketchSheet({
  visible,
  sketches,
  onClose,
  onPick,
}: {
  visible: boolean;
  sketches: SongIdea[];
  onClose: () => void;
  onPick: (sketchId: string) => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  useEffect(() => {
    if (visible) setSearch("");
  }, [visible]);
  const needle = search.trim().toLowerCase();
  const found = needle ? sketches.filter((sketch) => matches(needle, sketch.title)) : sketches;

  return (
    <SheetFrame
      visible={visible}
      onClose={onClose}
      title={t("sortByEar.addToSketch")}
      search={search}
      searchable={sketches.length > SEARCH_FROM}
      placeholder={t("sortByEar.searchSketches")}
      onSearch={setSearch}
    >
      <ListRows>
        {found.map((sketch) => (
          <ListRow
            key={sketch.id}
            icon={getHierarchyIconName("song")}
            title={sketch.title}
            serifTitle={!isIdeaTitleAutoNamed(sketch)}
            meta={metaLine([
              t("brand.takeCount", { count: buildClipLineages(sketch.clips).length }),
              sketch.status !== "clip" ? t(`stages.${sketch.status}`) : null,
            ]
              .filter(Boolean), META_DOT_WIDE)}
            chevron={false}
            haptic="light"
            onPress={() => onPick(sketch.id)}
          />
        ))}
      </ListRows>
      {found.length === 0 ? <Text style={s.nothing}>{t("sortByEar.nothingFound")}</Text> : null}
    </SheetFrame>
  );
}

const s = StyleSheet.create({
  title: {
    ...textTokens.headerTitle,
    fontSize: 19,
    marginBottom: spacing.md,
  },
  search: {
    marginBottom: spacing.md,
  },
  group: {
    marginBottom: spacing.xl,
  },
  label: {
    ...textTokens.sectionTitle,
    marginBottom: spacing.sm,
  },
  hereNow: {
    ...textTokens.supporting,
    fontSize: 12,
  },
  workspace: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    minHeight: 52,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderMuted,
  },
  workspaceTitle: {
    flex: 1,
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 15,
    color: colors.textPrimary,
  },
  count: {
    ...textTokens.supporting,
    fontVariant: ["tabular-nums"],
  },
  nested: {
    paddingStart: spacing.xxl,
  },
  nothing: {
    ...textTokens.supporting,
    paddingVertical: spacing.xl,
    textAlign: "center",
  },
});
