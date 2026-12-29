import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import {
  LABEL_MAX,
  type TableMemory,
  type TableMonth,
  type TablePile,
  type TablePoint,
  type TableScope,
  type TableView,
} from "../domain/table";

/**
 * What the Table remembers by itself (domain/table.ts): the piles, and per view where
 * things lie, what is folded and where the eye was. Everything else is the library's.
 */
export type TableState = {
  piles: Record<string, TablePile>;
  /** By `scopeKey`. */
  memories: Record<string, TableMemory>;
  lastScope: TableScope | null;
};

const STORE_NAME = "songnook-table-store";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const entriesOf = (value: unknown) => (isRecord(value) ? Object.entries(value) : []);

function pointOf(value: unknown): TablePoint | null {
  return isRecord(value) && Number.isFinite(value.x) && Number.isFinite(value.y)
    ? { x: Number(value.x), y: Number(value.y) }
    : null;
}

function memoryOf(value: unknown): TableMemory {
  const from = isRecord(value) ? value : {};
  const viewAt = pointOf(from.view);
  const zoom = isRecord(from.view) ? Number(from.view.z) : NaN;
  const view: TableView | null = viewAt && zoom > 0 ? { ...viewAt, z: zoom } : null;
  return {
    places: Object.fromEntries(
      entriesOf(from.places).flatMap(([id, at]) => {
        const point = pointOf(at);
        return point ? [[id, point] as const] : [];
      })
    ),
    slots: Object.fromEntries(
      entriesOf(from.slots).flatMap(([id, slot]) =>
        isRecord(slot) && (slot.span === 1 || slot.span === 2) && Number.isInteger(slot.col) && Number(slot.col) >= 0 && Number(slot.col) + slot.span <= 3
          ? [[id, { col: Number(slot.col), span: slot.span as 1 | 2 }] as const]
          : []
      )
    ),
    folded: Object.fromEntries(entriesOf(from.folded).filter(([, folded]) => folded === true)) as Record<string, boolean>,
    months: (Array.isArray(from.months) ? from.months : []).flatMap((entry): TableMonth[] => {
      const at = pointOf(entry);
      return at && Number.isFinite(entry.month) ? [{ ...at, month: Number(entry.month) }] : [];
    }),
    view,
  };
}

function scopeOf(value: unknown): TableScope | null {
  if (!isRecord(value)) return null;
  if (value.kind === "all") return { kind: "all" };
  return (value.kind === "workspace" || value.kind === "collection") && typeof value.id === "string"
    ? { kind: value.kind, id: value.id }
    : null;
}

export function sanitizeTableState(state: unknown): TableState {
  const from = isRecord(state) ? state : {};
  return {
    piles: Object.fromEntries(
      entriesOf(from.piles).flatMap(([id, pile]) => {
        if (!isRecord(pile) || !Array.isArray(pile.ideaIds)) return [];
        const ideaIds = [...new Set(pile.ideaIds.filter((entry): entry is string => typeof entry === "string"))];
        const label = typeof pile.label === "string" ? pile.label.slice(0, LABEL_MAX) : "";
        return ideaIds.length > 1 ? [[id, { label, ideaIds }] as const] : [];
      })
    ),
    memories: Object.fromEntries(entriesOf(from.memories).map(([key, memory]) => [key, memoryOf(memory)])),
    lastScope: scopeOf(from.lastScope),
  };
}

export const useTableStore = create<TableState>()(
  persist(
    (): TableState => ({ piles: {}, memories: {}, lastScope: null }),
    {
      name: STORE_NAME,
      version: 1,
      storage: createJSONStorage(() => AsyncStorage),
      merge: (persisted, current) => ({ ...current, ...sanitizeTableState(persisted) }),
    }
  )
);
