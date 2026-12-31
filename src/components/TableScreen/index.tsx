import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, I18nManager, Keyboard, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { CollectionCoverById } from "../common/CollectionCover";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import Animated from "react-native-reanimated";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { dirIcon } from "../../design/directionalIcons";
import { popIn } from "../../design/motion";
import { colors, radii, shadows, spacing, text as textTokens } from "../../design/tokens";
import { getPlayableClipForIdea } from "../../domain/clipPresentation";
import {
  CARD_H,
  CARD_W,
  dropAt,
  LABEL_MAX,
  playableIds,
  scopeKey,
  type TableOrder,
  type TablePoint,
  type TableScope,
  type TableTarget,
} from "../../domain/table";
import { useMiniPlayerContext } from "../../hooks/FullPlayerProvider";
import { useKeyboardOverlap } from "../../hooks/useKeyboardOverlap";
import { UserText } from "../../i18n";
import { openSketchPage, visitCollection, type RootStackParamList } from "../../navigation";
import { letIdeaGo } from "../../services/sortActions";
import { useStore } from "../../state/useStore";
import { styles as appStyles } from "../../styles";
import { isIdeaTitleAutoNamed } from "../../utils";
import { afterOverlayCloses } from "../common/afterOverlayCloses";
import { HelpSheet } from "../common/HelpSheet";
import { IconButton } from "../common/IconButton";
import { Press } from "../common/Press";
import { SearchField } from "../common/SearchField";
import { SelectionActionSheet } from "../common/SelectionActionSheet";
import type { SelectionAction } from "../common/SelectionDock";
import { toast, toastStore } from "../common/toastStore";
import { QuickNameModal } from "../modals/QuickNameModal";
import { FileIntoSheet, PickSketchSheet } from "../SortByEarScreen/PlaceSheets";
import { ScopeSheet } from "./ScopeSheet";
import { START_ZOOM, TableCanvas, type TableCanvasHandle, type TableHeld } from "./TableCanvas";
import { useTable } from "./useTable";

type Overlay =
  | { kind: "scope" | "help" | "arrange" }
  | { kind: "card"; id: string }
  | { kind: "area"; id: string }
  | { kind: "move" | "newCollection" | "nameSketch" | "pickSketch"; ideaIds: string[] }
  | { kind: "label"; pileId: string };

const NOBODY: ReadonlySet<string> = new Set();
const PLAYER_ROOM = 64;

/**
 * The Table (founder, 2026-12-29): every idea laid out on one sheet of paper, to sort by
 * sight. Collections lie open in columns, loose ideas lie beneath. The library always
 * wins; the Table only remembers where loose things were put and what was piled up.
 */
/** How long without a key counts as done typing. */
const TYPING_PAUSE_MS = 500;

export function TableScreen() {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  // Typing in Find: the page ends where the keyboard starts, so all of the Table can still
  // be looked over (founder, 2026-12-30). What floats on it waits: there is little room.
  const page = useRef<View>(null);
  const keyboard = useKeyboardOverlap(page);
  const { params } = useRoute<RouteProp<RootStackParamList, "Table">>();
  const table = useTable(params.scope);
  const { contents, layout, piles, memory } = table;
  const canvas = useRef<TableCanvasHandle>(null);
  const workspaces = useStore((state) => state.workspaces);

  // The one page that turns with the phone (founder, 2026-12-30). The player opened over it
  // stands upright like everywhere else.
  const window = useWindowDimensions();
  const sideways = window.width > window.height;
  const underPlayer = useStore((state) => state.isPlayerScreenMounted || state.isListeningOpen);
  useEffect(() => {
    navigation.setOptions({ orientation: underPlayer ? "portrait_up" : "default" });
  }, [navigation, underPlayer]);

  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [draft, setDraft] = useState("");
  const close = useCallback(() => setOverlay(null), []);
  /** A sheet that opens another waits for its own to be gone. */
  const then = useCallback((next: Overlay, words = "") => {
    setOverlay(null);
    setDraft(words);
    void afterOverlayCloses().then(() => setOverlay(next));
  }, []);

  const [pickedIds, setPickedIds] = useState<ReadonlySet<string>>(NOBODY);
  const [carried, setCarried] = useState<TableHeld | null>(null);
  const [circling, setCircling] = useState(false);
  const [holding, setHolding] = useState(false);
  const [zoomedOut, setZoomedOut] = useState(false);
  const [search, setSearch] = useState<string | null>(null);
  const [foundAt, setFoundAt] = useState(0);

  // What is gone from the library (or from this view) cannot stay picked.
  const picked = useMemo(() => new Set([...pickedIds].filter((id) => contents.ideas.has(id))), [pickedIds, contents]);
  const chosen = useMemo(() => [...picked], [picked]);
  const away = useMemo(() => (carried ? new Set(carried.ideaIds) : NOBODY), [carried]);
  const letAllGo = useCallback(() => {
    setPickedIds(NOBODY);
    setCarried(null);
    setCircling(false);
  }, []);

  const busy = circling || carried != null || picked.size > 0 || search != null;
  useEffect(() => {
    if (!busy) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      if (circling || carried || picked.size > 0) letAllGo();
      else setSearch(null);
      return true;
    });
    return () => back.remove();
  }, [busy, carried, circling, letAllGo, picked.size]);

  // ── Playing ────────────────────────────────────────────────────────────────
  const player = useMiniPlayerContext();
  const target = useStore((state) => state.inlineTarget);
  const isPlaying = useStore((state) => state.inlineIsPlaying);
  const playingId = target && contents.ideas.has(target.ideaId) ? target.ideaId : null;
  const playing = playingId ? contents.ideas.get(playingId)!.idea : null;
  const [queue, setQueue] = useState<string[]>([]);

  const start = useCallback(
    (id: string) => {
      const idea = contents.ideas.get(id)?.idea;
      const clip = idea ? getPlayableClipForIdea(idea) : null;
      if (clip) void player.toggleInlinePlayback(id, clip);
    },
    [contents, player]
  );
  const play = useCallback(
    (ids: readonly string[]) => {
      const [first, ...rest] = playableIds(contents, ids);
      if (!first) return;
      setQueue(rest);
      start(first);
    },
    [contents, start]
  );
  const next = useCallback(() => {
    const [first, ...rest] = queue;
    if (!first) return;
    setQueue(rest);
    start(first);
  }, [queue, start]);
  // One ended by itself (closing it empties the queue first): the next one goes on.
  const wasPlaying = useRef<string | null>(null);
  const targetId = target?.ideaId ?? null;
  useEffect(() => {
    if (wasPlaying.current && !targetId && queue.length > 0) next();
    wasPlaying.current = targetId;
  }, [next, queue.length, targetId]);
  const stop = useCallback(() => {
    setQueue([]);
    wasPlaying.current = null;
    void player.resetInlinePlayer();
  }, [player]);

  const typing = search != null && keyboard > 0;
  const footRoom = playing ? PLAYER_ROOM : 0;
  useEffect(() => {
    toastStore.setPageClearance((sideways ? 8 : 72) + insets.bottom + footRoom);
    return () => toastStore.setPageClearance(undefined);
  }, [footRoom, insets.bottom, sideways]);

  /** Bring an idea into view; inside a folded collection, that collection. */
  const flyToIdea = useCallback(
    (id: string) => {
      const card = layout.cards.get(id);
      if (card) {
        const zoom = Math.max(0.85, canvas.current?.view().z ?? 0.85);
        canvas.current?.fly({ x: card.x, y: card.y, w: CARD_W, h: CARD_H }, zoom);
        return;
      }
      const area = layout.areas.find((box) => box.area.ideaIds.includes(id));
      if (area) canvas.current?.fly(area, 0.85);
    },
    [layout]
  );

  // ── Find ───────────────────────────────────────────────────────────────────
  const needle = search?.trim().toLowerCase() ?? "";
  const foundIds = useMemo(() => {
    if (!needle) return null;
    return [...contents.ideas.values()]
      .filter(({ idea }) => idea.title.toLowerCase().includes(needle) || idea.notes.toLowerCase().includes(needle))
      .map(({ id }) => id);
  }, [contents, needle]);
  const found = useMemo(() => (foundIds ? new Set(foundIds) : null), [foundIds]);
  // A pause in typing brings the first match into view (founder, 2026-12-30). A hand on the
  // page, or a step to another match, comes first.
  const toFirst = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stayPut = () => {
    if (toFirst.current) clearTimeout(toFirst.current);
    toFirst.current = null;
  };
  const goToFound = (index: number) => {
    stayPut();
    if (!foundIds?.length) return;
    const at = index % foundIds.length;
    setFoundAt(at);
    flyToIdea(foundIds[at]!);
  };
  const goToFoundNow = useRef(goToFound);
  goToFoundNow.current = goToFound;
  useEffect(() => {
    if (!search?.trim()) return;
    toFirst.current = setTimeout(() => goToFoundNow.current(0), TYPING_PAUSE_MS);
    return stayPut;
  }, [search]);

  // ── Doing things ───────────────────────────────────────────────────────────
  const collectionTitle = (id: string) =>
    useStore
      .getState()
      .workspaces.flatMap((workspace) => workspace.collections)
      .find((collection) => collection.id === id)?.title ?? "";

  const move = async (ideaIds: string[], to: { workspaceId: string; collectionId: string }) => {
    if (await table.file(ideaIds, to.workspaceId, to.collectionId)) {
      letAllGo();
      toast(t("sortByEar.filedIn", { place: collectionTitle(to.collectionId) }), "checkmark-circle-outline");
    }
  };

  const clipsIn = (ids: readonly string[]) => ids.filter((id) => contents.ideas.get(id)?.idea.kind === "clip");
  const sketchesIn = (ids: readonly string[]) => ids.filter((id) => contents.ideas.get(id)?.idea.kind === "project");
  const wholePile = layout.piles.find(
    (box) => box.ideaIds.length === picked.size && box.ideaIds.every((id) => picked.has(id))
  );

  const joinSketch = async (ideaIds: string[], sketchId: string) => {
    if (await table.joinSketch(ideaIds, sketchId)) {
      letAllGo();
      const title = useStore
        .getState()
        .workspaces.flatMap((workspace) => workspace.ideas)
        .find((idea) => idea.id === sketchId)?.title;
      toast(t("sortByEar.filedIn", { place: title ?? "" }), "checkmark-circle-outline");
    }
  };

  /** Clips become a sketch; with one sketch among them, they become its takes. */
  const sketch = () => {
    const clips = clipsIn(chosen);
    const [only] = sketchesIn(chosen);
    if (only) {
      void joinSketch(clips, only);
      return;
    }
    const named = clips.map((id) => contents.ideas.get(id)!.idea).find((idea) => !isIdeaTitleAutoNamed(idea));
    setDraft((wholePile && piles[wholePile.id]?.label) || named?.title || "");
    setOverlay({ kind: "nameSketch", ideaIds: clips });
  };

  const onTap = (tapped: TableTarget, part: "play" | "body", point: TablePoint) => {
    if (carried) {
      const drop = dropAt(layout, contents, away, carried.pileId, point);
      const { ideaIds, pileId } = carried;
      setCarried(null);
      if (drop.kind === "file") {
        const area = contents.areas.find((entry) => entry.id === drop.areaId)!;
        void move(ideaIds, { workspaceId: area.workspaceId, collectionId: area.id });
      } else if (drop.kind === "join") void table.pile(ideaIds, { pileId: drop.pileId });
      else if (drop.kind === "pile") void table.pile(ideaIds, { withId: drop.withId });
      else if (drop.kind !== "nothing") void table.layAt(ideaIds, pileId, point);
      return;
    }
    // From far away a tap comes closer: nothing is big enough to mean.
    if ((canvas.current?.view().z ?? 1) < 0.24) {
      canvas.current?.fly({ x: point.x - 1, y: point.y - 1, w: 2, h: 2 }, 0.85);
      return;
    }
    if (tapped.kind === "card") {
      if (picked.size > 0) toggle([tapped.id]);
      else if (part === "play") {
        if (playingId !== tapped.id) setQueue([]);
        start(tapped.id);
      } else setOverlay({ kind: "card", id: tapped.id });
    } else if (tapped.kind === "pile") {
      toggle(layout.piles.find((box) => box.id === tapped.id)?.ideaIds ?? []);
    } else if (tapped.kind === "area") {
      const box = layout.areas.find((entry) => entry.area.id === tapped.id);
      if (!box) return;
      if (tapped.fold || box.folded) void table.fold([tapped.id], !box.folded);
      else if (tapped.head) setOverlay({ kind: "area", id: tapped.id });
    } else if (picked.size > 0) setPickedIds(NOBODY);
  };

  const toggle = (ids: readonly string[]) =>
    setPickedIds((now) => {
      const nextIds = new Set(now);
      const all = ids.every((id) => nextIds.has(id));
      ids.forEach((id) => (all ? nextIds.delete(id) : nextIds.add(id)));
      return nextIds;
    });

  /** Just the loose things on screen, or what is picked. */
  const inReach = (): Set<string> => {
    if (picked.size > 0) return new Set([...picked, ...layout.piles.filter((box) => box.ideaIds.every((id) => picked.has(id))).map((box) => box.id)]);
    const eye = canvas.current?.seen();
    if (!eye) return new Set();
    const seen = (x: number, y: number, w: number, h: number) =>
      x < eye.x + eye.w && x + w > eye.x && y < eye.y + eye.h && y + h > eye.y;
    const ids = new Set<string>();
    layout.cards.forEach((card, id) => {
      if (!card.areaId && !card.pileId && seen(card.x, card.y, CARD_W, CARD_H)) ids.add(id);
    });
    layout.piles.forEach((box) => seen(box.x, box.y, box.w, box.h) && ids.add(box.id));
    return ids;
  };

  const anyOpen = layout.areas.some((box) => !box.folded && box.area.ideaIds.length > 0);
  const tools: SelectionAction[] = [
    { key: "circle", icon: "ellipse-outline", label: t("table.circle"), onPress: () => setCircling(true) },
    {
      key: "spread",
      icon: "expand-outline",
      label: t("table.spread"),
      disabled: contents.looseIds.length < 2,
      onPress: () => void table.spread(inReach()),
    },
    {
      key: "tidy",
      icon: "grid-outline",
      label: t("table.cleanUp"),
      disabled: contents.looseIds.length < 2,
      onPress: () => setOverlay({ kind: "arrange" }),
    },
    {
      key: "fold",
      icon: anyOpen ? "chevron-collapse-outline" : "chevron-expand-outline",
      label: t(anyOpen ? "table.foldAll" : "table.openAll"),
      disabled: contents.areas.length === 0,
      onPress: () => void table.fold(contents.areas.map((area) => area.id), anyOpen),
    },
    { key: "find", icon: "search-outline", label: t("table.find"), onPress: () => { setFoundAt(0); setSearch(""); } },
  ];

  const onPicked: SelectionAction[] = [
    { key: "play", icon: "play-outline", label: t("common.play"), disabled: playableIds(contents, chosen).length === 0, onPress: () => play(chosen) },
    {
      key: "sketch",
      icon: "duplicate-outline",
      label: t("table.sketch"),
      disabled: clipsIn(chosen).length === 0 || sketchesIn(chosen).length > 1,
      onPress: sketch,
    },
    { key: "move", icon: "folder-open-outline", label: t("table.move"), onPress: () => setOverlay({ kind: "move", ideaIds: chosen }) },
    ...(wholePile
      ? [
          {
            key: "label",
            icon: "text-outline" as const,
            label: t("table.label"),
            onPress: () => {
              setDraft(piles[wholePile.id]?.label ?? "");
              setOverlay({ kind: "label", pileId: wholePile.id });
            },
          },
          {
            key: "apart",
            icon: "git-branch-outline" as const,
            label: t("table.takeApart"),
            onPress: () => void table.takeApart(wholePile.id).then((done) => done && setPickedIds(NOBODY)),
          },
        ]
      : [
          {
            key: "pile",
            icon: "layers-outline" as const,
            label: t("table.pileUp"),
            disabled: picked.size < 2,
            onPress: () => void table.pile(chosen),
          },
        ]),
    {
      key: "cut",
      icon: "cut-outline",
      label: t("table.cut"),
      onPress: () => {
        setCarried({ ideaIds: chosen, pileId: wholePile?.id ?? null });
        setPickedIds(NOBODY);
      },
    },
  ];

  // ── The sheets ─────────────────────────────────────────────────────────────
  const cardId = overlay?.kind === "card" ? overlay.id : null;
  const card = cardId ? contents.ideas.get(cardId) : undefined;
  const cardActions: SelectionAction[] = card
    ? [
        { key: "play", icon: "play-outline", label: t("common.play"), disabled: !getPlayableClipForIdea(card.idea), onPress: () => play([card.id]) },
        ...(card.idea.kind === "clip"
          ? [
              {
                key: "sketch",
                icon: "duplicate-outline" as const,
                label: t("sortByEar.addToSketch"),
                opens: true,
                onPress: () => then({ kind: "pickSketch", ideaIds: [card.id] }),
              },
            ]
          : []),
        { key: "move", icon: "folder-open-outline", label: t("table.move"), opens: true, onPress: () => then({ kind: "move", ideaIds: [card.id] }) },
        ...(card.loose
          ? []
          : [{ key: "out", icon: "exit-outline" as const, label: t("table.takeOut"), onPress: () => void table.loosen([card.id]) }]),
        {
          key: "open",
          icon: "open-outline",
          label: t("table.open"),
          opens: true,
          onPress: () => {
            if (card.idea.kind === "project") openSketchPage(navigation, { ideaId: card.id });
            else {
              const clip = getPlayableClipForIdea(card.idea);
              if (clip) useStore.getState().setPlayerQueueForScreen([{ ideaId: card.id, clipId: clip.id }], 0);
            }
          },
        },
        {
          key: "go",
          icon: "trash-outline",
          label: t("sortByEar.letGo"),
          tone: "danger",
          onPress: () => {
            if (playingId === card.id) stop();
            void table.act(() => letIdeaGo(card.id));
          },
        },
      ]
    : [];

  /** Loose ideas laid out again, seen from their first one. */
  const arrange = (by: TableOrder | "month") =>
    void table.arrange(by).then((done) => {
      if (done) canvas.current?.fly({ x: I18nManager.isRTL ? layout.startX + 18 - 380 : layout.startX - 18, y: layout.heap.y - 16, w: 380, h: 480 }, START_ZOOM);
    });
  const arrangeActions: SelectionAction[] = [
    { key: "lineUp", icon: "grid-outline", label: t("table.lineUp"), onPress: () => void table.tidy(inReach()) },
    { key: "month", icon: "calendar-outline", label: t("table.byMonth"), onPress: () => arrange("month") },
    { key: "name", icon: "text-outline", label: t("table.byName"), onPress: () => arrange("name") },
    { key: "length", icon: "time-outline", label: t("table.byLength"), onPress: () => arrange("length") },
  ];

  const area = overlay?.kind === "area" ? contents.areas.find((entry) => entry.id === overlay.id) : undefined;
  const areaActions: SelectionAction[] = area
    ? [
        { key: "play", icon: "play-outline", label: t("collection.playAll"), disabled: playableIds(contents, area.ideaIds).length === 0, onPress: () => play(area.ideaIds) },
        { key: "pick", icon: "checkmark-done-outline", label: t("table.pickAll"), disabled: area.ideaIds.length === 0, onPress: () => setPickedIds(new Set(area.ideaIds)) },
        { key: "only", icon: "scan-outline", label: t("table.onlyThis"), disabled: scopeKey(table.scope) === `collection:${area.id}`, onPress: () => openScope({ kind: "collection", id: area.id }) },
        { key: "open", icon: "open-outline", label: t("table.open"), opens: true, onPress: () => visitCollection(navigation, { collectionId: area.id, workspaceId: area.workspaceId }) },
      ]
    : [];

  const openScope = (scope: TableScope) => {
    letAllGo();
    setSearch(null);
    table.open(scope);
  };

  const scopeTitle =
    table.scope.kind === "all"
      ? t("table.allWorkspaces")
      : table.scope.kind === "workspace"
        ? workspaces.find((workspace) => scopeKey(table.scope) === `workspace:${workspace.id}`)?.title ?? t("table.title")
        : collectionTitle(table.scope.id) || t("table.title");
  const homeWorkspaceId =
    (overlay && "ideaIds" in overlay ? contents.ideas.get(overlay.ideaIds[0]!)?.workspaceId : undefined) ??
    contents.workspaces[0]?.id ??
    workspaces[0]!.id;
  const sketches = useMemo(
    () =>
      (workspaces.find((workspace) => workspace.id === homeWorkspaceId)?.ideas ?? [])
        .filter((idea) => idea.kind === "project" && !idea.isDraft)
        .sort((a, b) => b.lastActivityAt - a.lastActivityAt),
    [homeWorkspaceId, workspaces]
  );
  const colorOf = useCallback((id: string) => workspaces.find((workspace) => workspace.id === id)?.color, [workspaces]);
  const count = carried?.ideaIds.length ?? picked.size;
  const hint = carried ? t("table.tapToPut") : circling ? t("table.drawCircle") : null;
  const foot = picked.size > 0 && !carried ? onPicked : tools;

  return (
    <View ref={page} style={s.main} collapsable={false}>
    <SafeAreaView style={[appStyles.screen, sideways ? s.pageSideways : null]} edges={sideways ? ["top", "left", "right"] : ["top"]}>
      <View style={[s.main, typing ? { paddingBottom: keyboard } : null]}>
      <View style={[s.bar, sideways ? s.barSideways : null]}>
        {count > 0 || circling ? (
          <>
            <IconButton icon="close" accessibilityLabel={t(carried ? "table.putBack" : "common.cancelSelection")} onPress={letAllGo} testID="table-clear" />
            <Text style={s.barPicked} numberOfLines={1}>
              {circling ? t("table.circle") : t(carried ? "table.carried" : "table.picked", { count })}
            </Text>
          </>
        ) : (
          <>
            <IconButton icon="chevron-back" noHaptic accessibilityLabel={t("common.back")} onPress={() => navigation.goBack()} testID="table-back" />
            <View style={[s.titles, sideways ? s.titlesSideways : null]}>
              <Press
                haptic="tap"
                feel="glyph"
                style={s.scope}
                accessibilityRole="button"
                accessibilityLabel={`${t("table.title")}, ${scopeTitle}`}
                onPress={() => setOverlay({ kind: "scope" })}
                testID="table-scope"
              >
                {table.scope.kind === "collection" ? <CollectionCoverById id={table.scope.id} size={28} /> : null}
                {/* Never cut short (founder, 2026-12-29): a second line, and smaller type for a long name. */}
                <UserText value={scopeTitle} style={[s.scopeTitle, scopeTitle.length > 44 ? s.scopeTitleLong : null]}>
                  {scopeTitle}
                </UserText>
                <Ionicons name="chevron-down" size={15} color={colors.textSecondary} />
              </Press>
              <View style={s.under}>
                <Text style={s.sub} numberOfLines={1}>
                  {contents.looseIds.length > 0 ? t("table.toSort", { count: contents.looseIds.length }) : t("sortByEar.nothingWaiting")}
                </Text>
                {table.fresh.length > 0 ? (
                  <Press
                    haptic="tap"
                    feel="glyph"
                    hitSlop={12}
                    onPress={() => {
                      flyToIdea(table.fresh[0]!);
                      table.seenFresh();
                    }}
                    testID="table-new"
                  >
                    <Text style={[s.sub, s.fresh]}>{t("table.new", { count: table.fresh.length })}</Text>
                  </Press>
                ) : null}
              </View>
            </View>
          </>
        )}
        <IconButton icon="help-circle-outline" accessibilityLabel={t("table.help")} onPress={() => setOverlay({ kind: "help" })} testID="table-help" />
      </View>

      {search != null ? (
        <Animated.View entering={popIn} style={s.find}>
          <SearchField
            value={search}
            placeholder={t("table.findIdea")}
            autoFocus
            onChangeText={(value) => {
              setSearch(value);
              setFoundAt(0);
            }}
            containerStyle={s.findField}
            testID="table-find"
          />
          {foundIds ? (
            <Text style={s.sub}>{foundIds.length ? t("sortByEar.position", { index: foundAt + 1, count: foundIds.length }) : "0"}</Text>
          ) : null}
          <IconButton icon="locate-outline" accessibilityLabel={t("table.show")} disabled={!foundIds?.length} onPress={() => goToFound(foundAt)} testID="table-found-show" />
          <IconButton icon={dirIcon("chevron-forward")} noMirror accessibilityLabel={t("common.next")} disabled={(foundIds?.length ?? 0) < 2} onPress={() => goToFound(foundAt + 1)} />
          <IconButton icon="close" accessibilityLabel={t("common.close")} onPress={() => setSearch(null)} />
        </Animated.View>
      ) : null}

      <View style={s.paper}>
        <TableCanvas
          ref={canvas}
          table={table}
          picked={picked}
          away={away}
          found={found}
          circling={circling}
          playingId={playingId}
          isPlaying={isPlaying}
          clock={player.clock}
          colorOf={colorOf}
          footRoom={footRoom}
          typing={typing}
          onTouch={() => {
            stayPut();
            if (typing) Keyboard.dismiss();
          }}
          onTap={onTap}
          onCircled={(ids) => {
            setCircling(false);
            setPickedIds(new Set(ids));
          }}
          onPick={(held) => toggle(held.ideaIds)}
          onHolding={setHolding}
          onZoomedOut={setZoomedOut}
        />
        {hint ? (
          <Animated.View entering={popIn} style={s.hintWrap} pointerEvents="none">
            <Text style={s.hint}>{hint}</Text>
          </Animated.View>
        ) : null}
        {!holding && !typing ? (
          <View style={[s.steps, { bottom: footRoom + 14 }]}>
            <IconButton icon="arrow-undo-outline" tone="strong" accessibilityLabel={t("table.undo")} disabled={!table.canUndo} noHaptic onPress={() => void table.undo()} testID="table-undo" />
            <IconButton icon="arrow-redo-outline" tone="strong" accessibilityLabel={t("table.redo")} disabled={!table.canRedo} noHaptic onPress={() => void table.redo()} testID="table-redo" />
          </View>
        ) : null}
        {!holding && !typing ? (
          <View style={[s.zoom, { bottom: footRoom + 14 }]}>
            <IconButton
              icon={zoomedOut ? "add" : "remove"}
              tone="strong"
              accessibilityLabel={t(zoomedOut ? "table.zoomIn" : "table.zoomOut")}
              onPress={() => canvas.current?.zoomKey()}
              testID="table-zoom"
            />
          </View>
        ) : null}
        {playing ? (
          <Animated.View entering={popIn} style={s.player}>
            <IconButton
              icon={isPlaying ? "pause" : "play"}
              tone="strong"
              noMirror
              accessibilityLabel={t(isPlaying ? "common.pause" : "common.play")}
              onPress={() => start(playing.id)}
              testID="table-player-toggle"
            />
            <UserText value={playing.title} style={s.playerTitle} numberOfLines={1}>
              {playing.title}
            </UserText>
            <IconButton icon="locate-outline" accessibilityLabel={t("table.show")} onPress={() => flyToIdea(playing.id)} testID="table-player-show" />
            {queue.length > 0 ? <IconButton icon="play-skip-forward-outline" noMirror accessibilityLabel={t("common.next")} onPress={next} /> : null}
            <IconButton icon="close" accessibilityLabel={t("common.closePlayer")} onPress={stop} testID="table-player-close" />
          </Animated.View>
        ) : null}
      </View>

      </View>

      {typing && !sideways ? null : <View style={sideways ? [s.rail, { paddingBottom: insets.bottom }] : [s.foot, { paddingBottom: Math.max(insets.bottom, 6) }]}>
        {foot.map((action) => (
          <Press
            key={action.key}
            haptic="tap"
            feel="glyph"
            style={[s.tool, sideways ? s.toolSideways : null, action.disabled || ((carried || circling) && action.key !== "find") ? s.asleep : null]}
            disabled={action.disabled || !!carried || circling}
            onPress={action.onPress}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            testID={`table-tool-${action.key}`}
          >
            <Ionicons name={action.icon} size={20} color={colors.textStrong} />
            <Text style={s.toolWord} numberOfLines={1}>
              {action.label}
            </Text>
          </Press>
        ))}
      </View>}

      <ScopeSheet
        visible={overlay?.kind === "scope"}
        scope={table.scope}
        onClose={close}
        onPick={(scope) => {
          close();
          openScope(scope);
        }}
      />
      <HelpSheet
        visible={overlay?.kind === "help"}
        onClose={close}
        thesis={t("table.helpThesis")}
        lead={t("table.helpLead")}
        items={[
          { icon: "hand-left-outline", description: t("table.helpHold") },
          { icon: "folder-open-outline", description: t("table.helpFile") },
          { icon: "layers-outline", description: t("table.helpPile") },
          { icon: "checkmark-done-outline", description: t("table.helpPick") },
        ]}
      />
      <SelectionActionSheet
        visible={!!card}
        title={card?.idea.title}
        subtitle={card?.idea.notes.trim().split("\n")[0] || undefined}
        actions={cardActions}
        onClose={close}
      />
      <SelectionActionSheet
        visible={overlay?.kind === "arrange"}
        title={t("table.cleanUp")}
        titleContext={t("table.toSort", { count: contents.looseIds.length })}
        actions={arrangeActions}
        onClose={close}
      />
      <SelectionActionSheet
        visible={!!area}
        title={area?.collection.title}
        titleContext={area ? t("table.piledUp", { count: area.ideaIds.length }) : undefined}
        actions={areaActions}
        onClose={close}
      />
      <FileIntoSheet
        visible={overlay?.kind === "move"}
        workspaceId={homeWorkspaceId}
        currentCollectionId={null}
        onClose={close}
        onPick={(to) => {
          const ideaIds = overlay?.kind === "move" ? overlay.ideaIds : [];
          close();
          void move(ideaIds, to);
        }}
        onNewCollection={() => overlay?.kind === "move" && then({ kind: "newCollection", ideaIds: overlay.ideaIds })}
      />
      <PickSketchSheet
        visible={overlay?.kind === "pickSketch"}
        sketches={sketches}
        onClose={close}
        onPick={(sketchId) => {
          const ideaIds = overlay?.kind === "pickSketch" ? overlay.ideaIds : [];
          close();
          void joinSketch(ideaIds, sketchId);
        }}
      />
      <QuickNameModal
        visible={overlay?.kind === "nameSketch" || overlay?.kind === "newCollection"}
        title={t(overlay?.kind === "newCollection" ? "sortByEar.newCollection" : "table.nameSketch")}
        draftValue={draft}
        onChangeDraft={setDraft}
        onCancel={close}
        onSave={() => {
          const title = draft.trim();
          const at = overlay;
          close();
          if (at?.kind === "nameSketch") {
            void table.makeSketch(at.ideaIds, title).then((done) => done && letAllGo());
          } else if (at?.kind === "newCollection") {
            void table.fileIntoNew(at.ideaIds, homeWorkspaceId, title).then((done) => {
              if (!done) return;
              letAllGo();
              toast(t("sortByEar.filedIn", { place: title }), "checkmark-circle-outline");
            });
          }
        }}
        helperText=""
        disableSaveWhenEmpty
      />
      <QuickNameModal
        visible={overlay?.kind === "label"}
        title={t("table.labelTitle")}
        placeholderValue={t("table.labelPlaceholder")}
        draftValue={draft}
        onChangeDraft={(value) => setDraft(value.slice(0, LABEL_MAX))}
        onCancel={close}
        onSave={() => {
          if (overlay?.kind === "label") void table.label(overlay.pileId, draft.trim());
          close();
        }}
        helperText=""
      />
    </SafeAreaView>
    </View>
  );
}

const s = StyleSheet.create({
  main: { flex: 1 },
  /** Lying on its side the phone is short: the tools stand at the end, the bar is one line. */
  pageSideways: { flexDirection: "row" },
  barSideways: { minHeight: 44, paddingBottom: 0 },
  titlesSideways: { flexDirection: "row", alignItems: "center", gap: spacing.lg },
  rail: {
    width: 76,
    marginStart: spacing.lg,
    marginEnd: -spacing.lg,
    borderStartWidth: StyleSheet.hairlineWidth,
    borderStartColor: colors.borderMuted,
    justifyContent: "center",
  },
  toolSideways: { maxHeight: 64, minHeight: 44, paddingTop: 0 },
  bar: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 50, paddingBottom: 6 },
  barPicked: { flex: 1, fontFamily: "PlusJakartaSans_600SemiBold", fontSize: 15, color: colors.textPrimary, fontVariant: ["tabular-nums"] },
  titles: { flex: 1, minWidth: 0 },
  scope: { flexDirection: "row", alignItems: "center", gap: spacing.sm, alignSelf: "flex-start", maxWidth: "100%" },
  scopeTitle: { flexShrink: 1, fontFamily: "Lora_600SemiBold", fontSize: 18, lineHeight: 24, color: colors.textPrimary },
  scopeTitleLong: { fontSize: 15, lineHeight: 20 },
  under: { flexDirection: "row", gap: 10 },
  sub: { ...textTokens.caption, color: colors.textSecondary, fontVariant: ["tabular-nums"] },
  fresh: { color: colors.primaryDeep, fontFamily: "PlusJakartaSans_600SemiBold" },
  find: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingBottom: spacing.sm },
  findField: { flex: 1 },
  paper: { flex: 1, marginHorizontal: -spacing.lg },
  hintWrap: { position: "absolute", top: 10, left: 0, right: 0, alignItems: "center" },
  hint: {
    ...textTokens.caption,
    fontSize: 13,
    color: colors.primaryDeep,
    backgroundColor: colors.primarySurface,
    borderRadius: radii.lg,
    overflow: "hidden",
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  steps: {
    position: "absolute",
    left: 14,
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 24,
    paddingHorizontal: 14,
    borderRadius: radii.round,
    backgroundColor: colors.surface,
    ...shadows.control,
  },
  zoom: {
    position: "absolute",
    right: 108,
    width: 44,
    height: 44,
    borderRadius: radii.round,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surface,
    ...shadows.control,
  },
  player: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: 8,
    height: PLAYER_ROOM - 12,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.lg,
    paddingHorizontal: 14,
    borderRadius: radii.xl,
    backgroundColor: colors.surface,
    ...shadows.control,
  },
  playerTitle: { flex: 1, fontFamily: "PlusJakartaSans_600SemiBold", fontSize: 14, color: colors.textPrimary },
  foot: {
    flexDirection: "row",
    marginHorizontal: -spacing.lg,
    paddingHorizontal: 6,
    backgroundColor: colors.page,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderMuted,
  },
  tool: { flex: 1, alignItems: "center", justifyContent: "center", gap: 3, minHeight: 52, paddingTop: 6 },
  toolWord: { fontFamily: "PlusJakartaSans_500Medium", fontSize: 11, color: colors.textSecondary },
  asleep: { opacity: 0.35 },
});
