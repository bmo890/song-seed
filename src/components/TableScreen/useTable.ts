import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { haptic } from "../../design/haptics";
import {
  CARD_H,
  CARD_W,
  EMPTY_MEMORY,
  layByMonth,
  layInOrder,
  layOutTable,
  lineUp,
  pileUp,
  pilesHere,
  placeNew,
  prunePiles,
  readTable,
  scopeKey,
  settle,
  spreadOut,
  unpile,
  type TableContents,
  type TableDrop,
  type TableLayout,
  type TableMemory,
  type TableOrder,
  type TablePile,
  type TablePoint,
  type TableScope,
  type TableView,
} from "../../domain/table";
import type { Revert } from "../../services/sortActions";
import { addToSketch, fileIdeas, fileIntoNewCollection, loosenIdeas, sketchFrom } from "../../services/tableActions";
import { useStore } from "../../state/useStore";
import { useTableStore } from "../../state/useTableStore";
import { toast } from "../common/toastStore";

type Laid = { piles: Record<string, TablePile>; memory: TableMemory };
type Step = {
  scope: TableScope;
  before: Laid;
  after: Laid;
  /** What it did to the library, and how to take that back. */
  act?: () => Revert | null | Promise<Revert | null>;
  revert?: Revert;
};

const STEPS_KEPT = 60;

const memoryFor = (scope: TableScope) => useTableStore.getState().memories[scopeKey(scope)] ?? EMPTY_MEMORY;

const read = (scope: TableScope): TableContents => {
  const { workspaces, primaryCollectionIdByWorkspace } = useStore.getState();
  return readTable(workspaces, scope, primaryCollectionIdByWorkspace);
};

/** Is the scope still somewhere? Its workspace or collection may be gone. */
function standing(scope: TableScope): boolean {
  if (scope.kind === "all") return true;
  return useStore
    .getState()
    .workspaces.some((workspace) =>
      scope.kind === "workspace" ? workspace.id === scope.id : workspace.collections.some((c) => c.id === scope.id)
    );
}

/**
 * The Table's state: the library read into one view, what the Table remembers about it,
 * and every change as a step that can be taken back. Layout is worked out while
 * rendering, never set from an effect, so nothing is drawn in the wrong place first.
 */
export function useTable(firstScope: TableScope) {
  const { t } = useTranslation();
  const [scope, setScope] = useState<TableScope>(firstScope);
  const key = scopeKey(scope);
  const workspaces = useStore((state) => state.workspaces);
  const primary = useStore((state) => state.primaryCollectionIdByWorkspace);
  const piles = useTableStore((state) => state.piles);
  const stored = useTableStore((state) => state.memories[key]) ?? EMPTY_MEMORY;

  const contents = useMemo(() => readTable(workspaces, scope, primary), [workspaces, scope, primary]);
  const { memory, arrived } = useMemo(() => placeNew(contents, piles, stored), [contents, piles, stored]);
  const layout = useMemo(() => layOutTable(contents, piles, memory), [contents, piles, memory]);

  // New arrivals stay named until they have been looked at.
  const [fresh, setFresh] = useState<string[]>([]);
  useEffect(() => {
    if (memory === stored) return;
    useTableStore.setState((state) => ({ memories: { ...state.memories, [key]: memory } }));
    if (arrived.length > 0) setFresh((known) => [...new Set([...known, ...arrived])]);
  }, [arrived, key, memory, stored]);

  // Piles keep only loose ideas; what was placed or deleted while the Table was away is let go.
  useEffect(() => {
    const loose = new Set(read({ kind: "all" }).looseIds);
    useTableStore.setState((state) => {
      const kept = prunePiles(state.piles, (id) => loose.has(id));
      return kept === state.piles ? state : { piles: kept };
    });
  }, []);

  const [history, setHistory] = useState<{ done: Step[]; undone: Step[] }>({ done: [], undone: [] });
  const historyRef = useRef(history);
  const remember = (next: typeof history) => {
    historyRef.current = next;
    setHistory(next);
  };
  const busy = useRef(false);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;

  const put = (at: TableScope, laid: Laid) =>
    useTableStore.setState((state) => ({
      piles: laid.piles,
      memories: {
        ...state.memories,
        // The eye stays where it is: only things go back.
        [scopeKey(at)]: { ...laid.memory, view: state.memories[scopeKey(at)]?.view ?? laid.memory.view },
      },
    }));

  /** One change: to the library (`act`), then to what the Table remembers. */
  const change = useCallback(
    async (
      lay: (laid: Laid, contents: TableContents) => Laid | null,
      act?: Step["act"]
    ): Promise<boolean> => {
      if (busy.current) return false;
      busy.current = true;
      const at = scopeRef.current;
      const before: Laid = { piles: useTableStore.getState().piles, memory: placeNew(read(at), useTableStore.getState().piles, memoryFor(at)).memory };
      try {
        // Not awaited when it answers at once, so the library and the paper change in one frame.
        const answer = act?.();
        const revert = answer instanceof Promise ? await answer : answer;
        if (act && !revert) {
          haptic.error();
          toast(t("sortByEar.failed"), "alert-circle-outline");
          return false;
        }
        const after = lay(before, read(at));
        if (!after) return false;
        put(at, after);
        const done = [...historyRef.current.done, { scope: at, before, after, act, revert: revert ?? undefined }];
        remember({ done: done.slice(-STEPS_KEPT), undone: [] });
        return true;
      } catch (error) {
        console.warn("[Table] change failed", error);
        haptic.error();
        toast(t("sortByEar.failed"), "alert-circle-outline");
        return false;
      } finally {
        busy.current = false;
      }
    },
    [t]
  );

  const step = useCallback(
    async (way: "undo" | "redo") => {
      const { done, undone } = historyRef.current;
      const from = way === "undo" ? done : undone;
      const last = from[from.length - 1];
      if (!last || busy.current) return;
      busy.current = true;
      try {
        let moved = last;
        if (way === "undo") {
          const answer = last.revert?.();
          if (answer instanceof Promise) await answer;
        } else if (last.act) {
          const answer = last.act();
          moved = { ...last, revert: (answer instanceof Promise ? await answer : answer) ?? undefined };
        }
        put(last.scope, way === "undo" ? last.before : last.after);
        const rest = from.slice(0, -1);
        remember(way === "undo" ? { done: rest, undone: [...undone, moved] } : { done: [...done, moved], undone: rest });
        if (scopeKey(last.scope) !== scopeKey(scopeRef.current) && standing(last.scope)) setScope(last.scope);
        haptic.light();
      } catch (error) {
        console.warn("[Table] step failed", error);
        haptic.error();
        toast(t("sortByEar.undoFailed"), "alert-circle-outline");
      } finally {
        busy.current = false;
      }
    },
    [t]
  );

  // ── What can be done ───────────────────────────────────────────────────────
  const file = useCallback(
    (ideaIds: string[], workspaceId: string, collectionId: string) =>
      change(
        (laid) => ({ ...laid, piles: unpile(laid.piles, ideaIds) }),
        () => fileIdeas(ideaIds, workspaceId, collectionId)
      ),
    [change]
  );

  const fileIntoNew = useCallback(
    (ideaIds: string[], workspaceId: string, title: string) =>
      change(
        (laid) => ({ ...laid, piles: unpile(laid.piles, ideaIds) }),
        () => fileIntoNewCollection(ideaIds, workspaceId, title)?.revert ?? null
      ),
    [change]
  );

  /** Loose where they were let go: `at` gives each one's place on the paper. */
  const layDown = useCallback(
    (ideaIds: string[], pileId: string | null, from: TableLayout, by: TablePoint, loosen: boolean) =>
      change(
        (laid, now) => {
          const places = { ...laid.memory.places };
          const drop = (id: string, at: TablePoint | undefined) => {
            if (at) places[id] = { x: Math.round(at.x + by.x - from.heap.x), y: Math.round(at.y + by.y - from.heap.y) };
          };
          if (pileId) drop(pileId, from.piles.find((box) => box.id === pileId));
          else ideaIds.forEach((id) => drop(id, from.cards.get(id)));
          const nextPiles = pileId ? laid.piles : unpile(laid.piles, ideaIds);
          const memory = { ...laid.memory, places };
          return { piles: nextPiles, memory: settle(now, nextPiles, memory, pileId ? [pileId] : ideaIds) };
        },
        loosen ? () => loosenIdeas(ideaIds) : undefined
      ),
    [change]
  );

  /** What was carried (cut), put down around a point in tidy rows. */
  const layAt = useCallback(
    (ideaIds: string[], pileId: string | null, point: TablePoint) =>
      change(
        (laid, now) => {
          const x = point.x - layout.heap.x;
          const y = point.y - layout.heap.y;
          const places = { ...laid.memory.places };
          const wide = Math.min(4, Math.ceil(Math.sqrt(ideaIds.length)));
          if (pileId) places[pileId] = { x: Math.round(x - CARD_W / 2), y: Math.round(y - CARD_H / 2) };
          else
            ideaIds.forEach((id, index) => {
              places[id] = {
                x: Math.round(x + ((index % wide) - wide / 2) * (CARD_W + 12)),
                y: Math.round(y - CARD_H / 2 + Math.floor(index / wide) * (CARD_H + 12)),
              };
            });
          const nextPiles = pileId ? laid.piles : unpile(laid.piles, ideaIds);
          return { piles: nextPiles, memory: settle(now, nextPiles, { ...laid.memory, places }, pileId ? [pileId] : ideaIds) };
        },
        ideaIds.some((id) => !contents.ideas.get(id)?.loose) ? () => loosenIdeas(ideaIds) : undefined
      ),
    [change, contents, layout]
  );

  /** On a pile, on a loose idea, or on each other. */
  const pile = useCallback(
    (ideaIds: string[], onto?: { pileId: string } | { withId: string }) => {
      const placed = ideaIds.filter((id) => !contents.ideas.get(id)?.loose);
      const pileId = onto && "pileId" in onto ? onto.pileId : `pile-${Date.now()}`;
      return change(
        (laid, now) => {
          const members = onto && "withId" in onto ? [onto.withId, ...ideaIds] : ideaIds;
          const nextPiles = pileUp(laid.piles, pileId, members);
          const at = laid.memory.places[pileId] ?? laid.memory.places[members[0]!];
          const places = at ? { ...laid.memory.places, [pileId]: at } : laid.memory.places;
          const placedNow = placeNew(now, nextPiles, { ...laid.memory, places }).memory;
          return { piles: nextPiles, memory: settle(now, nextPiles, placedNow, [pileId]) };
        },
        placed.length > 0 ? () => loosenIdeas(placed) : undefined
      );
    },
    [change, contents]
  );

  const takeApart = useCallback(
    (pileId: string) =>
      change((laid, now) => {
        const ideaIds = pilesHere(now, laid.piles).get(pileId) ?? [];
        const places = { ...laid.memory.places };
        for (const id of ideaIds) {
          const at = layout.cards.get(id);
          if (at) places[id] = { x: at.x - layout.heap.x, y: at.y - layout.heap.y };
        }
        const nextPiles = unpile(laid.piles, laid.piles[pileId]?.ideaIds ?? []);
        return { piles: nextPiles, memory: settle(now, nextPiles, { ...laid.memory, places }) };
      }),
    [change, layout]
  );

  const label = useCallback(
    (pileId: string, words: string) =>
      change((laid) =>
        laid.piles[pileId] && laid.piles[pileId].label !== words
          ? { ...laid, piles: { ...laid.piles, [pileId]: { ...laid.piles[pileId], label: words } } }
          : null
      ),
    [change]
  );

  const makeSketch = useCallback(
    (ideaIds: string[], title: string) => {
      const sketchId = `idea-${Date.now()}`;
      const at = layout.piles.find((box) => box.ideaIds.includes(ideaIds[0]!)) ?? layout.cards.get(ideaIds[0]!);
      return change(
        (laid, now) => {
          const nextPiles = unpile(laid.piles, ideaIds);
          const loose = now.ideas.get(sketchId)?.loose;
          const places =
            at && loose
              ? { ...laid.memory.places, [sketchId]: { x: at.x - layout.heap.x, y: at.y - layout.heap.y } }
              : laid.memory.places;
          return { piles: nextPiles, memory: settle(now, nextPiles, { ...laid.memory, places }, [sketchId]) };
        },
        () => sketchFrom(ideaIds, sketchId, title)
      );
    },
    [change, layout]
  );

  const joinSketch = useCallback(
    (ideaIds: string[], sketchId: string) =>
      change(
        (laid) => ({ ...laid, piles: unpile(laid.piles, ideaIds) }),
        () => addToSketch(ideaIds, sketchId)
      ),
    [change]
  );

  const fold = useCallback(
    (areaIds: string[], folded: boolean) =>
      change((laid) => ({
        ...laid,
        memory: {
          ...laid.memory,
          folded: { ...laid.memory.folded, ...Object.fromEntries(areaIds.map((id) => [id, folded])) },
        },
      })),
    [change]
  );

  const spread = useCallback(
    (ids: Set<string>) =>
      change((laid, now) => {
        const memory = spreadOut(now, laid.piles, laid.memory, ids);
        return memory ? { ...laid, memory } : null;
      }),
    [change]
  );
  const tidy = useCallback(
    (ids: Set<string>) => change((laid, now) => ({ ...laid, memory: lineUp(now, laid.piles, laid.memory, ids) })),
    [change]
  );
  const arrange = useCallback(
    (by: TableOrder | "month") =>
      change((laid, now) => ({
        ...laid,
        memory:
          by === "month" ? layByMonth(now, laid.piles, laid.memory) : layInOrder(now, laid.piles, laid.memory, by),
      })),
    [change]
  );

  /** What letting go did, from what `dropAt` said it would. */
  const letGo = useCallback(
    (drop: TableDrop, ideaIds: string[], pileId: string | null, from: TableLayout, by: TablePoint): Promise<boolean> => {
      if (drop.kind === "file") {
        const area = contents.areas.find((entry) => entry.id === drop.areaId);
        return area ? file(ideaIds, area.workspaceId, area.id) : Promise.resolve(false);
      }
      if (drop.kind === "join") return pile(ideaIds, { pileId: drop.pileId });
      if (drop.kind === "pile") return pile(ideaIds, { withId: drop.withId });
      if (drop.kind === "nothing") return Promise.resolve(false);
      return layDown(ideaIds, pileId, from, by, drop.kind === "loosen");
    },
    [contents, file, layDown, pile]
  );

  const open = useCallback((next: TableScope) => {
    setFresh([]);
    setScope(next);
    useTableStore.setState({ lastScope: next });
  }, []);

  const keepView = useCallback((at: string, view: TableView) => {
    useTableStore.setState((state) => {
      const known = state.memories[at];
      return known ? { memories: { ...state.memories, [at]: { ...known, view } } } : state;
    });
  }, []);

  return {
    scope,
    scopeKey: key,
    open,
    contents,
    piles,
    memory,
    layout,
    fresh: useMemo(() => fresh.filter((id) => contents.ideas.get(id)?.loose), [contents, fresh]),
    seenFresh: useCallback(() => setFresh([]), []),
    keepView,
    canUndo: history.done.length > 0,
    canRedo: history.undone.length > 0,
    undo: useCallback(() => step("undo"), [step]),
    redo: useCallback(() => step("redo"), [step]),
    file,
    fileIntoNew,
    loosen: useCallback(
      (ideaIds: string[]) => change((laid) => laid, () => loosenIdeas(ideaIds)),
      [change]
    ),
    /** Anything else done to the library that has its own way back. */
    act: useCallback((act: () => Revert | null) => change((laid) => laid, act), [change]),
    layAt,
    pile,
    takeApart,
    label,
    makeSketch,
    joinSketch,
    fold,
    spread,
    tidy,
    arrange,
    letGo,
  };
}

export type Table = ReturnType<typeof useTable>;
