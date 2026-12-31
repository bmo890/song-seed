import { META_DOT_WIDE } from "../../i18n/direction";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { colors, spacing, text as textTokens } from "../../design/tokens";
import { durations } from "../../design/motion";
import { getHierarchyIconName } from "../../domain/hierarchy";
import { PILE_COUNT, sortSummary } from "../../domain/sortByEar";
import { useKeepAwakeWhileFocused } from "../../hooks/useKeepAwakeWhileFocused";
import type { RootStackParamList } from "../../navigation";
import { useStore } from "../../state/useStore";
import { styles as appStyles } from "../../styles";
import { ClipTagPicker } from "../IdeaDetailScreen/components/ClipTagPicker";
import { QuickNameModal } from "../modals/QuickNameModal";
import { afterOverlayCloses } from "../common/afterOverlayCloses";
import { AppAlert } from "../common/AppAlert";
import { IconButton } from "../common/IconButton";
import { InkKey, inkKeyColor } from "../common/InkKey";
import { InkLink } from "../common/InkLink";
import { toast, toastStore } from "../common/toastStore";
import { FileIntoSheet, PickSketchSheet } from "./PlaceSheets";
import { SortCard, type PileRect } from "./SortCard";
import { SortPileLine, SortPiles, type SortPile } from "./SortPiles";
import { SortSummaryPage } from "./SortSummaryPage";
import { useSortSession } from "./useSortSession";

const SKETCH_PILE = "sketch";
/** Everything on the page but the wave and the air around it (measured, iPhone 17). */
const FIXED_PARTS_HEIGHT = 540;
/** Less room than this for the wave, and the piles close up. */
const TIGHT_ROOM = 60;

type Overlay = "name" | "tag" | "fileInto" | "sketch" | "newCollection" | null;

/**
 * Sort by ear (founder, 2026-12-26): the idea that is up plays, and you put it
 * somewhere. Tapping a pile does everything dragging does; the drag is the faster hand.
 */
export function SortByEarScreen() {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const { params } = useRoute<RouteProp<RootStackParamList, "SortByEar">>();
  const { workspaceId, collectionId = null } = params;
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  useKeepAwakeWhileFocused("sort-by-ear");

  const sort = useSortSession(workspaceId, collectionId);
  const { session, idea, clip } = sort;
  const workspaces = useStore((state) => state.workspaces);
  const customTags = useStore((state) => state.globalCustomClipTags);
  const workspace = workspaces.find((candidate) => candidate.id === workspaceId) ?? null;
  const total = session.queue.length;
  const position = session.steps.length;
  const finished = session.endedAt != null || total === 0;

  // Reading a card in place ends with that card.
  const [openIdeaId, setOpenIdeaId] = useState<string | null>(null);
  const open = !!idea && openIdeaId === idea.id;
  useEffect(() => {
    if (!open) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      setOpenIdeaId(null);
      return true;
    });
    return () => back.remove();
  }, [open]);

  const [overlay, setOverlay] = useState<Overlay>(null);
  const closeOverlay = useCallback(() => setOverlay(null), []);
  const [draft, setDraft] = useState("");

  // ── Piles ──────────────────────────────────────────────────────────────────
  const sketches = useMemo(
    () =>
      (workspace?.ideas ?? [])
        .filter((candidate) => candidate.kind === "project" && !candidate.isDraft)
        .sort((a, b) => b.lastActivityAt - a.lastActivityAt),
    [workspace?.ideas]
  );
  const takesSketchPile = idea?.kind === "clip" && sketches.length > 0;
  const piles = useMemo<SortPile[]>(() => {
    const shown = sort.piles.slice(0, takesSketchPile ? PILE_COUNT - 1 : PILE_COUNT).flatMap((id): SortPile[] => {
      const home = workspaces.find((candidate) => candidate.collections.some((entry) => entry.id === id));
      const collection = home?.collections.find((entry) => entry.id === id);
      if (!home || !collection) return [];
      const here = idea?.collectionId === id;
      const count = home.ideas.filter((entry) => entry.collectionId === id).length;
      return [
        {
          id,
          icon: "folder-outline",
          collectionId: id,
          title: collection.title,
          meta: here
            ? t("sortByEar.hereNow")
            : home.id === workspaceId
              ? String(count)
              : t("sortByEar.inWorkspace", { workspace: home.title }),
          dropMeta: here ? t("sortByEar.dropToKeep") : t("sortByEar.dropToMove"),
          userTitle: true,
        },
      ];
    });
    if (takesSketchPile) {
      shown.push({
        id: SKETCH_PILE,
        icon: getHierarchyIconName("song"),
        title: t("sortByEar.aSketch"),
        meta: t("sortByEar.pickOne"),
        dropMeta: t("sortByEar.pickOne"),
        userTitle: false,
      });
    }
    return shown;
  }, [idea?.collectionId, sort.piles, t, takesSketchPile, workspaceId, workspaces]);

  const { file } = sort;
  const placeOn = useCallback(
    (pileId: string): boolean | Promise<boolean> => {
      if (pileId === SKETCH_PILE) {
        setOverlay("sketch");
        return false;
      }
      const home = useStore
        .getState()
        .workspaces.find((candidate) => candidate.collections.some((entry) => entry.id === pileId));
      return home ? file({ workspaceId: home.id, collectionId: pileId }) : false;
    },
    [file]
  );

  // ── Dragging onto them ─────────────────────────────────────────────────────
  const pileRefs = useRef(new Map<string, View>());
  const pileRects = useSharedValue<PileRect[]>([]);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const measurePiles = useCallback(() => {
    const rects: PileRect[] = [];
    pileRefs.current.forEach((view, id) =>
      view.measureInWindow((x, y, width, rectHeight) => {
        rects.push({ id, x, y, width, height: rectHeight });
        pileRects.value = [...rects];
      })
    );
  }, [pileRects]);

  // An Undo that lands on the piles would take the next idea's tap: it sits above them.
  // Either half may be laid out first.
  const layout = useRef({ table: 0, pilesTop: 0 });
  const keepToastsOffPiles = useCallback((part: Partial<typeof layout.current>) => {
    const { table, pilesTop } = (layout.current = { ...layout.current, ...part });
    if (table > 0 && pilesTop > 0) toastStore.setPageClearance(table - pilesTop + spacing.sm);
  }, []);
  useEffect(() => {
    if (finished) toastStore.setPageClearance(undefined);
    return () => toastStore.setPageClearance(undefined);
  }, [finished]);

  // ── Progress ───────────────────────────────────────────────────────────────
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withTiming(total > 0 ? position / total : 1, { duration: durations.gentle });
  }, [position, progress, total]);
  const progressStyle = useAnimatedStyle(() => ({ width: `${progress.value * 100}%` }));

  const leave = () => navigation.goBack();
  const confirmUndoAll = () =>
    AppAlert.destructive(
      t("sortByEar.undoSessionTitle"),
      t("sortByEar.undoSessionBody", { count: position }),
      () => {
        void sort.takeBackAll().then((done) => {
          if (!done) return;
          toast(t("sortByEar.sessionUndone"), "arrow-undo-outline");
          leave();
        });
      },
      { confirmLabel: t("sortByEar.undoAll"), cancelLabel: t("sortByEar.keep"), icon: "arrow-undo-outline" }
    );

  // The wave takes two thirds of what the fixed parts leave; on the smallest phones
  // the piles close up too, so Shelf and Let go never fall off the page.
  const room = height - insets.top - insets.bottom - FIXED_PARTS_HEIGHT;
  const waveHeight = Math.round(Math.min(170, Math.max(44, (room * 2) / 3)));

  return (
    <SafeAreaView style={appStyles.screen} edges={["top", "bottom"]}>
      <View style={s.bar}>
        <IconButton icon="close" tone="strong" onPress={leave} accessibilityLabel={t("common.close")} testID="sort-close" />
        <Text style={s.barTitle} numberOfLines={1} accessibilityRole="header">
          {t("sortByEar.sorting")}
          {finished ? null : (
            <Text style={s.barCount}>{`${META_DOT_WIDE}${t("sortByEar.position", { index: position + 1, count: total })}`}</Text>
          )}
        </Text>
        <View style={position === 0 ? s.asleep : null}>
          <IconButton
            icon="arrow-undo-outline"
            tone="strong"
            disabled={position === 0}
            onPress={() => void sort.takeBack()}
            accessibilityLabel={t("sortByEar.undoLast")}
            testID="sort-undo"
          />
        </View>
      </View>
      <View style={s.track}>
        <Animated.View style={[s.trackDone, progressStyle]} />
      </View>

      {finished ? (
        <SortSummaryPage summary={sortSummary(session)} onDone={leave} onUndoAll={confirmUndoAll} />
      ) : idea && clip ? (
        <View
          style={s.table}
          onLayout={(event) => keepToastsOffPiles({ table: event.nativeEvent.layout.height })}
        >
          <SortCard
            key={idea.id}
            idea={idea}
            clip={clip}
            collectionTitle={workspace?.collections.find((entry) => entry.id === idea.collectionId)?.title ?? ""}
            clock={sort.clock}
            waveHeight={waveHeight}
            open={open}
            onToggleOpen={() => setOpenIdeaId(open ? null : idea.id)}
            onTogglePlay={sort.togglePlay}
            onScrubStart={sort.scrubStart}
            onScrubTo={sort.scrubTo}
            onScrubCancel={sort.scrubCancel}
            pileRects={pileRects}
            onLift={measurePiles}
            onHover={setHoveredId}
            onDrop={placeOn}
          />

          <View style={s.keys}>
            <InkKey
              glyph={<Ionicons name="create-outline" size={18} color={inkKeyColor("idle")} />}
              label={t("sortByEar.name")}
              onPress={() => {
                setDraft(idea.title);
                setOverlay("name");
              }}
              testID="sort-name"
            />
            <InkKey
              glyph={<Ionicons name="pricetag-outline" size={17} color={inkKeyColor("idle")} />}
              label={t("sortByEar.tag")}
              onPress={() => setOverlay("tag")}
              testID="sort-tag"
            />
            <InkKey
              glyph={<Ionicons name="play-skip-forward-outline" size={17} color={inkKeyColor("idle")} />}
              label={t("sortByEar.skip")}
              onPress={() => void sort.skip()}
              testID="sort-skip"
            />
          </View>

          {open ? null : <View style={s.air} />}

          <View style={s.pilesHead} onLayout={(event) => keepToastsOffPiles({ pilesTop: event.nativeEvent.layout.y })}>
            <Text style={s.label} numberOfLines={1}>
              {t("sortByEar.fileInto")}
              {workspace ? `${META_DOT_WIDE}${workspace.title}` : ""}
            </Text>
            <Text style={s.hint}>{t(open ? "sortByEar.tapToFile" : "sortByEar.dragOrTap")}</Text>
          </View>
          {open ? (
            <SortPileLine
              piles={piles}
              allLabel={t("sortByEar.all")}
              onPress={placeOn}
              onAll={() => setOverlay("fileInto")}
            />
          ) : (
            <>
              <SortPiles piles={piles} hoveredId={hoveredId} onPress={placeOn} pileRefs={pileRefs} tight={room < TIGHT_ROOM} />
              <View style={s.allLink}>
                <InkLink
                  label={t("sortByEar.allCollections")}
                  onPress={() => setOverlay("fileInto")}
                  testID="sort-all-collections"
                />
              </View>
            </>
          )}

          <View style={s.setAside}>
            <InkKey
              glyph={<Ionicons name="file-tray-outline" size={18} color={inkKeyColor("idle")} />}
              label={t("sortByEar.shelf")}
              haptic="light"
              onPress={() => void sort.shelve()}
              style={s.setAsideKey}
              testID="sort-shelf"
            />
            <InkKey
              glyph={<Ionicons name="trash-outline" size={17} color={inkKeyColor("danger")} />}
              label={t("sortByEar.letGo")}
              tone="danger"
              onPress={() => void sort.letGo()}
              style={s.setAsideKey}
              testID="sort-let-go"
            />
          </View>
        </View>
      ) : null}

      <QuickNameModal
        visible={overlay === "name"}
        title={t("sortByEar.nameTitle")}
        draftValue={draft}
        placeholderValue={idea?.title}
        onChangeDraft={setDraft}
        onCancel={closeOverlay}
        onSave={() => {
          if (idea && draft.trim() && draft.trim() !== idea.title) useStore.getState().renameIdea(idea.id, draft);
          closeOverlay();
        }}
        helperText=""
        disableSaveWhenEmpty
      />
      <QuickNameModal
        visible={overlay === "newCollection"}
        title={t("sortByEar.newCollection")}
        draftValue={draft}
        onChangeDraft={setDraft}
        onCancel={closeOverlay}
        onSave={() => {
          const created = useStore.getState().addCollection(workspaceId, draft.trim());
          closeOverlay();
          if (created) void file({ workspaceId, collectionId: created });
        }}
        helperText=""
        disableSaveWhenEmpty
      />
      {idea && clip ? (
        <ClipTagPicker
          visible={overlay === "tag"}
          clips={[clip]}
          idea={idea}
          globalCustomTags={customTags}
          onClose={closeOverlay}
          fromOutside
        />
      ) : null}
      <FileIntoSheet
        visible={overlay === "fileInto"}
        workspaceId={workspaceId}
        currentCollectionId={idea?.collectionId ?? null}
        onClose={closeOverlay}
        onPick={(target) => {
          closeOverlay();
          void file(target);
        }}
        onNewCollection={() => {
          closeOverlay();
          setDraft("");
          void afterOverlayCloses().then(() => setOverlay("newCollection"));
        }}
      />
      <PickSketchSheet
        visible={overlay === "sketch"}
        sketches={sketches}
        onClose={closeOverlay}
        onPick={(sketchId) => {
          closeOverlay();
          void sort.addToSketch(sketchId);
        }}
      />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    minHeight: 46,
  },
  barTitle: {
    flex: 1,
    textAlign: "center",
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 14,
    color: colors.textSecondary,
  },
  barCount: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    color: colors.textPrimary,
    fontVariant: ["tabular-nums"],
  },
  asleep: {
    opacity: 0,
  },
  track: {
    height: 2,
    backgroundColor: colors.surfaceHigh,
  },
  trackDone: {
    height: 2,
    backgroundColor: colors.primary,
  },
  table: {
    flex: 1,
    paddingTop: spacing.lg,
  },
  keys: {
    flexDirection: "row",
    justifyContent: "space-around",
    marginTop: spacing.xs,
  },
  air: {
    flex: 1,
  },
  pilesHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
    marginTop: spacing.md,
    marginBottom: spacing.sm,
  },
  label: {
    ...textTokens.sectionTitle,
    flexShrink: 1,
  },
  hint: {
    ...textTokens.supporting,
    fontSize: 12,
  },
  allLink: {
    alignItems: "center",
    marginTop: spacing.xs,
  },
  setAside: {
    flexDirection: "row",
    marginTop: spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderMuted,
  },
  setAsideKey: {
    flex: 1,
    justifyContent: "center",
    minHeight: 52,
  },
});
