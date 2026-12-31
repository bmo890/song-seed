import { I18nManager } from "react-native";
import type { Collection, SongIdea, Workspace } from "../types";
import { getClipPlaybackDurationMs, getPlayableClipForIdea } from "./clipPresentation";
import { createHiddenDayMatcher, isIdeaInHiddenDays } from "./hiddenDayGroups";
import { getIdeaCreatedAt } from "./ideaSort";
import { writableWorkspaces } from "./workspaceVisibility";

/**
 * The Table (founder, 2026-12-29): every idea laid out at once, to sort by hand.
 *
 * The library always wins. Collections are drawn from it, in columns, and are never
 * moved by hand. What the Table remembers is its own and small: where loose ideas and
 * piles lie, which ideas are piled, a pile's label, what is folded, and the view
 * (`state/useTableStore`). A collection's place is worked out from what is folded, so
 * folding and unfolding can never leave anything somewhere else.
 *
 * Loose = nobody placed it (`placedAt`) and it still lies in the collection new work
 * lands in. An idea recorded or imported into any other collection already has a home.
 *
 * All numbers are points on the paper at zoom 1.
 */
export const CARD_W = 152;
export const CARD_H = 52;
const CARD_GAP_X = 12;
const CARD_GAP_Y = 10;
export const AREA_PAD = 12;
export const AREA_HEAD = 48;
const AREA_FOLDED_H = 64;
export const PILE_PAD = 10;
export const PILE_HEAD = 30;
const COLUMN_W = 2 * CARD_W + CARD_GAP_X + 2 * AREA_PAD;
const COLUMN_GAP = 28;
const ROW_GAP = 28;
const COLUMNS = 3;
const TABLE_W = COLUMNS * COLUMN_W + (COLUMNS - 1) * COLUMN_GAP;

/** The page fills from the edge reading starts from: in Hebrew the first collection, and
 *  the first card of every row, lies on the right. `x` is counted from that edge. Where a
 *  hand put something down is never turned around. */
const fromStart = (x: number, w: number, within: number) => (I18nManager.isRTL ? within - x - w : x);
/** On the collections, or past them towards the start edge. `reach` is areasReach's. */
const besideAreas = (x: number, w: number, reach: number) => (I18nManager.isRTL ? x + w <= TABLE_W - reach : x >= reach);
/** A collection with more ideas than this lies two columns wide. */
const WIDE_FROM = 40;
/** Collections lie open until about this many ideas are out; the rest start folded. */
export const OPEN_IDEAS = 160;
const WORKSPACE_HEAD = 56;
const HEAP_GAP = 64;
const DROP_GAP = 6;
const LAY_GAP = 24;
export const LABEL_MAX = 40;

export type TableScope =
  | { kind: "all" }
  | { kind: "workspace"; id: string }
  | { kind: "collection"; id: string };

export const scopeKey = (scope: TableScope) => (scope.kind === "all" ? "all" : `${scope.kind}:${scope.id}`);

export type TablePoint = { x: number; y: number };
export type TableRect = TablePoint & { w: number; h: number };
export type TableView = TablePoint & { z: number };
export type TablePile = { label: string; ideaIds: string[] };
export type TableMonth = TablePoint & { month: number };

/** What one view of the Table remembers. */
export type TableMemory = {
  /** Loose ideas and piles, from the heap's own corner (the heap follows the
   *  collections above it up and down). */
  places: Record<string, TablePoint>;
  /** Which column each collection was given, and how many it spans. */
  slots: Record<string, { col: number; span: 1 | 2 }>;
  folded: Record<string, boolean>;
  months: TableMonth[];
  view: TableView | null;
};

export const EMPTY_MEMORY: TableMemory = { places: {}, slots: {}, folded: {}, months: [], view: null };

export type TableIdea = { id: string; idea: SongIdea; workspaceId: string; loose: boolean };
export type TableArea = { id: string; collection: Collection; workspaceId: string; parentTitle?: string; ideaIds: string[] };

/** What the library puts on the Table. */
export type TableContents = {
  ideas: Map<string, TableIdea>;
  areas: TableArea[];
  /** Named above their collections when more than one workspace lies on the Table. */
  workspaces: { id: string; title: string }[];
  looseIds: string[];
};

/** Where a workspace's new work lands. */
export function landingCollectionId(workspace: Workspace, primaryByWorkspace: Record<string, string | null>): string | null {
  const primary = primaryByWorkspace[workspace.id];
  return primary && workspace.collections.some((c) => c.id === primary) ? primary : workspace.collections[0]?.id ?? null;
}

function hiddenIn(workspace: Workspace): (idea: SongIdea) => boolean {
  const ids = new Set(workspace.ideasListState?.hiddenIdeaIds ?? []);
  const days = createHiddenDayMatcher(workspace.ideasListState?.hiddenDays);
  const byCollection = new Map(
    workspace.collections.map((collection) => {
      for (const id of collection.ideasListState?.hiddenIdeaIds ?? []) ids.add(id);
      return [collection.id, createHiddenDayMatcher(collection.ideasListState?.hiddenDays)] as const;
    })
  );
  return (idea) => {
    const own = byCollection.get(idea.collectionId);
    return ids.has(idea.id) || isIdeaInHiddenDays(days, idea) || (!!own && isIdeaInHiddenDays(own, idea));
  };
}

const monthOf = (idea: SongIdea) => {
  const at = new Date(getIdeaCreatedAt(idea));
  return new Date(at.getFullYear(), at.getMonth(), 1).getTime();
};

const newestFirst = (a: SongIdea, b: SongIdea) => getIdeaCreatedAt(b) - getIdeaCreatedAt(a) || a.id.localeCompare(b.id);

export function readTable(
  workspaces: Workspace[],
  scope: TableScope,
  primaryByWorkspace: Record<string, string | null>
): TableContents {
  const ideas = new Map<string, TableIdea>();
  const areas: TableArea[] = [];
  const shown: TableContents["workspaces"] = [];
  const looseIdeas: SongIdea[] = [];
  for (const workspace of writableWorkspaces(workspaces)) {
    if (scope.kind === "workspace" && workspace.id !== scope.id) continue;
    if (scope.kind === "collection" && !workspace.collections.some((c) => c.id === scope.id)) continue;
    const landing = landingCollectionId(workspace, primaryByWorkspace);
    const byId = new Map(workspace.collections.map((c) => [c.id, c]));
    const within = (collection: Collection): boolean => {
      if (scope.kind !== "collection" || collection.id === scope.id) return true;
      const parent = collection.parentCollectionId ? byId.get(collection.parentCollectionId) : undefined;
      return !!parent && within(parent);
    };
    const collections = workspace.collections.filter(within);
    const ids = new Map<string, string[]>(collections.map((c) => [c.id, []]));
    const hidden = hiddenIn(workspace);
    for (const idea of [...workspace.ideas].sort(newestFirst)) {
      const home = ids.get(idea.collectionId);
      if (!home || idea.isDraft || hidden(idea)) continue;
      const loose = !idea.placedAt && idea.collectionId === landing;
      ideas.set(idea.id, { id: idea.id, idea, workspaceId: workspace.id, loose });
      if (loose) looseIdeas.push(idea);
      else home.push(idea.id);
    }
    // Empty collections wait at the end, so the page opens on work.
    const full = collections.filter((c) => ids.get(c.id)!.length > 0);
    const empty = collections.filter((c) => ids.get(c.id)!.length === 0);
    for (const collection of [...full, ...empty]) {
      areas.push({
        id: collection.id,
        collection,
        workspaceId: workspace.id,
        parentTitle: collection.parentCollectionId ? byId.get(collection.parentCollectionId)?.title : undefined,
        ideaIds: ids.get(collection.id)!,
      });
    }
    shown.push({ id: workspace.id, title: workspace.title });
  }
  return { ideas, areas, workspaces: shown, looseIds: looseIdeas.sort(newestFirst).map((idea) => idea.id) };
}

/** Piles as they stand here: a pile holds loose ideas only, and one idea is no pile. */
export function pilesHere(contents: TableContents, piles: Record<string, TablePile>): Map<string, string[]> {
  const loose = new Set(contents.looseIds);
  const here = new Map<string, string[]>();
  for (const [id, pile] of Object.entries(piles)) {
    const ideaIds = pile.ideaIds.filter((ideaId) => loose.has(ideaId));
    if (ideaIds.length > 1) here.set(id, ideaIds);
  }
  return here;
}

// ── Making room ──────────────────────────────────────────────────────────────

type Body = TableRect & { id: string; fixed: boolean };

/** What lies near a rectangle, without looking at everything. */
class Paper<T extends TableRect> {
  private cells = new Map<number, T[]>();
  private each(rect: TableRect, slack: number, visit: (key: number) => boolean | void): boolean {
    const x1 = Math.floor((rect.x + rect.w + slack) / 200);
    const y1 = Math.floor((rect.y + rect.h + slack) / 100);
    for (let x = Math.floor((rect.x - slack) / 200); x <= x1; x += 1) {
      for (let y = Math.floor((rect.y - slack) / 100); y <= y1; y += 1) if (visit(x * 100003 + y)) return true;
    }
    return false;
  }
  add(rect: T) {
    this.each(rect, 0, (key) => {
      const cell = this.cells.get(key);
      if (cell) cell.push(rect);
      else this.cells.set(key, [rect]);
    });
  }
  near(rect: TableRect, slack: number): Set<T> {
    const found = new Set<T>();
    this.each(rect, slack, (key) => {
      this.cells.get(key)?.forEach((entry) => found.add(entry));
    });
    return found;
  }
  /** Is anything within `slack` of it? */
  covered(rect: TableRect, slack: number): boolean {
    return this.each(rect, slack, (key) =>
      !!this.cells.get(key)?.some(
        (other) =>
          rect.x < other.x + other.w + slack &&
          other.x < rect.x + rect.w + slack &&
          rect.y < other.y + other.h + slack &&
          other.y < rect.y + rect.h + slack
      )
    );
  }
}

/** The nearest free paper to where a body lies. */
function nearestFree(paper: Paper<Body>, body: TableRect, slack: number, reach: number): TablePoint {
  for (let ring = 1; ring < 200; ring += 1) {
    for (let step = 0; step < 6 * ring; step += 1) {
      const angle = (step / (6 * ring)) * 2 * Math.PI;
      const x = body.x + Math.cos(angle) * ring * 24;
      const y = body.y + Math.sin(angle) * ring * 24;
      if (!(y < 0 && !besideAreas(x, body.w, reach)) && !paper.covered({ x, y, w: body.w, h: body.h }, slack)) return { x, y };
    }
  }
  return body;
}

/**
 * Push overlapping things apart by the shortest way, `gap` between them. It spreads
 * outward from what was put down (`from`), so far away nothing stirs. Fixed ones stay.
 */
function makeRoom(bodies: Body[], gap: number, reach: number, from: readonly Body[] = bodies): void {
  // Nothing loose lies on the collections: above the heap there is only the paper beside them.
  const keepOff = (body: Body) => {
    if (body.y < 0 && !besideAreas(body.x, body.w, reach)) body.y = 0;
  };
  bodies.forEach(keepOff);
  let active = new Set(from);
  for (let pass = 0; pass < 24 && active.size > 0; pass += 1) {
    const paper = new Paper<Body>();
    bodies.forEach((body) => paper.add(body));
    const moved = new Set<Body>();
    for (const a of active) {
      for (const b of paper.near(a, gap)) {
        if (a === b || (a.fixed && b.fixed)) continue;
        const overX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + gap;
        const overY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + gap;
        if (overX <= 0.5 || overY <= 0.5) continue;
        // One already pushed holds its place; the one it reaches makes way.
        const share = a.fixed ? 0 : b.fixed ? 1 : active.has(b) ? 0.5 : 0;
        const axis = overX < overY ? "x" : "y";
        const size = axis === "x" ? "w" : "h";
        const over = axis === "x" ? overX : overY;
        const way = a[axis] + a[size] / 2 <= b[axis] + b[size] / 2 ? 1 : -1;
        a[axis] -= way * over * share;
        b[axis] += way * over * (1 - share);
        if (share > 0) moved.add(a);
        if (share < 1) moved.add(b);
        if (!a.fixed) keepOff(a);
        if (!b.fixed) keepOff(b);
      }
    }
    active = moved;
  }
  if (active.size === 0) return;
  // A crowded heap can push in circles. Whatever still lies on something goes to the
  // nearest free paper, so nothing is ever covered.
  const paper = new Paper<Body>();
  for (const body of [...bodies].sort((a, b) => Number(b.fixed) - Number(a.fixed))) {
    if (!body.fixed && paper.covered(body, 2)) Object.assign(body, nearestFree(paper, body, 4, reach));
    paper.add(body);
  }
}

const pileColumns = (count: number) => (count > 12 ? 3 : 2);
export function pileSize(count: number): { w: number; h: number } {
  const cols = pileColumns(count);
  const rows = Math.ceil(count / cols);
  return {
    w: cols * (CARD_W + CARD_GAP_X) - CARD_GAP_X + 2 * PILE_PAD,
    h: PILE_HEAD + rows * (CARD_H + CARD_GAP_Y) - CARD_GAP_Y + PILE_PAD,
  };
}

/** The loose ideas and piles as bodies on the paper, from the heap's corner. */
function heapBodies(contents: TableContents, here: Map<string, string[]>, places: Record<string, TablePoint>, fixed: ReadonlySet<string>): Body[] {
  const piled = new Set([...here.values()].flat());
  const bodies: Body[] = [];
  for (const [id, ideaIds] of here) {
    const at = places[id];
    if (at) bodies.push({ id, ...at, ...pileSize(ideaIds.length), fixed: fixed.has(id) });
  }
  for (const id of contents.looseIds) {
    const at = places[id];
    if (at && !piled.has(id)) bodies.push({ id, ...at, w: CARD_W, h: CARD_H, fixed: fixed.has(id) });
  }
  return bodies;
}

/** How far the collections reach across, from the start edge. */
const areasReach = (contents: TableContents, slots: TableMemory["slots"]) =>
  contents.areas.reduce((reach, area) => {
    const slot = slots[area.id];
    return slot ? Math.max(reach, (slot.col + slot.span) * (COLUMN_W + COLUMN_GAP)) : reach;
  }, 0);

/** The memory with everything apart again; what was just put down stays where it was put. */
export function settle(
  contents: TableContents,
  piles: Record<string, TablePile>,
  memory: TableMemory,
  fixed: readonly string[] = [],
  gap = DROP_GAP
): TableMemory {
  const bodies = heapBodies(contents, pilesHere(contents, piles), memory.places, new Set(fixed));
  const put = bodies.filter((body) => body.fixed);
  makeRoom(bodies, gap, areasReach(contents, memory.slots), put.length ? put : bodies);
  const places = { ...memory.places };
  for (const body of bodies) places[body.id] = { x: Math.round(body.x), y: Math.round(body.y) };
  return { ...memory, places };
}

// ── Finding a place for what has none yet ────────────────────────────────────

const areaHeight = (count: number, span: 1 | 2, folded: boolean) =>
  folded ? AREA_FOLDED_H : AREA_HEAD + Math.max(1, Math.ceil(count / (span * 2))) * (CARD_H + CARD_GAP_Y) - CARD_GAP_Y + AREA_PAD;

const areaWidth = (span: 1 | 2) => span * COLUMN_W + (span - 1) * COLUMN_GAP;

/**
 * Give everything new a place and leave the rest alone. Returns the same memory when
 * nothing is new, and which loose ideas arrived since the Table was last laid out.
 */
export function placeNew(
  contents: TableContents,
  piles: Record<string, TablePile>,
  memory: TableMemory
): { memory: TableMemory; arrived: string[] } {
  const first = Object.keys(memory.slots).length === 0 && Object.keys(memory.places).length === 0;
  let slots = memory.slots;
  let folded = memory.folded;
  let places = memory.places;

  const unslotted = contents.areas.filter((area) => !slots[area.id]);
  if (unslotted.length > 0) {
    slots = { ...slots };
    folded = { ...folded };
    let room = OPEN_IDEAS;
    for (const area of contents.areas) if (memory.slots[area.id] && !folded[area.id]) room -= area.ideaIds.length;
    let workspaceId: string | null = null;
    let bottoms: number[] = [];
    for (const area of contents.areas) {
      if (area.workspaceId !== workspaceId) {
        workspaceId = area.workspaceId;
        bottoms = Array.from({ length: COLUMNS }, () => 0);
      }
      let slot = slots[area.id];
      if (!slot) {
        const span = area.ideaIds.length > WIDE_FROM ? 2 : 1;
        let col = 0;
        const top = (at: number) => Math.max(...bottoms.slice(at, at + span));
        for (let at = 1; at + span <= COLUMNS; at += 1) if (top(at) < top(col)) col = at;
        slot = { col, span };
        slots[area.id] = slot;
        if (area.ideaIds.length > Math.max(0, room)) folded[area.id] = true;
        else room -= area.ideaIds.length;
      }
      const height = areaHeight(area.ideaIds.length, slot.span, false) + ROW_GAP;
      const bottom = Math.max(...bottoms.slice(slot.col, slot.col + slot.span)) + height;
      for (let at = slot.col; at < slot.col + slot.span; at += 1) bottoms[at] = bottom;
    }
  }

  const here = pilesHere(contents, piles);
  const piled = new Set([...here.values()].flat());
  const lost = [...here.keys()].filter((id) => !places[id]);
  const looseNew = contents.looseIds.filter((id) => !places[id] && !piled.has(id));
  if (lost.length > 0 || looseNew.length > 0) {
    places = { ...places };
    // A pile not seen in this view before lies where its first idea lay, else with the new.
    const taken = heapBodies(contents, here, places, new Set());
    const bottom = taken.reduce((low, body) => Math.max(low, body.y + body.h), taken.length ? 0 : -LAY_GAP);
    let y = bottom + LAY_GAP;
    for (const id of lost) {
      const members = here.get(id)!;
      const from = members.map((ideaId) => places[ideaId]).find(Boolean);
      const size = pileSize(members.length);
      places[id] = from ?? { x: fromStart(0, size.w, TABLE_W), y };
      if (!from) y += size.h + LAY_GAP;
    }
    const cols = Math.max(2, Math.min(12, Math.round(Math.sqrt(looseNew.length * 0.4))));
    looseNew.forEach((id, index) => {
      places[id] = {
        x: fromStart((index % cols) * (CARD_W + 18), CARD_W, TABLE_W),
        y: y + Math.floor(index / cols) * (CARD_H + 16),
      };
    });
  }

  if (slots === memory.slots && places === memory.places) return { memory, arrived: [] };
  let next: TableMemory = { ...memory, slots, folded, places };
  if (lost.length > 0) next = settle(contents, piles, next);
  return { memory: next, arrived: first ? [] : looseNew };
}

// ── The page ─────────────────────────────────────────────────────────────────

export type AreaBox = TableRect & { area: TableArea; folded: boolean };
export type PileBox = TableRect & { id: string; ideaIds: string[] };
export type TableLayout = {
  areas: AreaBox[];
  piles: PileBox[];
  /** Every idea that shows (one in a folded collection does not). */
  cards: Map<string, TablePoint & { areaId?: string; pileId?: string }>;
  workspaceTitles: (TablePoint & { id: string; title: string })[];
  months: TableMonth[];
  /** Where loose places are counted from. */
  heap: TablePoint;
  /** The edge the page fills from: left in English, right in Hebrew. */
  startX: number;
  bounds: TableRect;
};

/** Where everything is. Only the library, the memory and the piles decide. */
export function layOutTable(contents: TableContents, piles: Record<string, TablePile>, memory: TableMemory): TableLayout {
  const cards: TableLayout["cards"] = new Map();
  const areas: AreaBox[] = [];
  const workspaceTitles: TableLayout["workspaceTitles"] = [];
  const named = contents.workspaces.length > 1;
  let top = 0;
  for (const workspace of contents.workspaces) {
    if (named) {
      workspaceTitles.push({ id: workspace.id, title: workspace.title, x: fromStart(0, 0, TABLE_W), y: top });
      top += WORKSPACE_HEAD;
    }
    const bottoms = Array.from({ length: COLUMNS }, () => top);
    for (const area of contents.areas) {
      if (area.workspaceId !== workspace.id) continue;
      const slot = memory.slots[area.id] ?? { col: 0, span: 1 as const };
      const folded = !!memory.folded[area.id];
      const x = fromStart(slot.col * (COLUMN_W + COLUMN_GAP), areaWidth(slot.span), TABLE_W);
      const y = Math.max(...bottoms.slice(slot.col, slot.col + slot.span));
      const h = areaHeight(area.ideaIds.length, slot.span, folded);
      areas.push({ area, folded, x, y, w: areaWidth(slot.span), h });
      if (!folded) {
        const cols = slot.span * 2;
        const step = (areaWidth(slot.span) - 2 * AREA_PAD - CARD_W) / (cols - 1);
        area.ideaIds.forEach((id, index) => {
          cards.set(id, {
            areaId: area.id,
            x: x + fromStart(AREA_PAD + (index % cols) * step, CARD_W, areaWidth(slot.span)),
            y: y + AREA_HEAD + Math.floor(index / cols) * (CARD_H + CARD_GAP_Y),
          });
        });
      }
      for (let at = slot.col; at < slot.col + slot.span; at += 1) bottoms[at] = y + h + ROW_GAP;
    }
    top = Math.max(...bottoms);
    if (named) top += ROW_GAP;
  }

  const heap = { x: 0, y: top > 0 ? top - ROW_GAP + HEAP_GAP : 0 };
  const here = pilesHere(contents, piles);
  const pileBoxes: PileBox[] = [];
  const piled = new Set<string>();
  for (const [id, ideaIds] of here) {
    const at = memory.places[id];
    if (!at) continue;
    const box = { id, ideaIds, x: heap.x + at.x, y: heap.y + at.y, ...pileSize(ideaIds.length) };
    pileBoxes.push(box);
    const cols = pileColumns(ideaIds.length);
    ideaIds.forEach((ideaId, index) => {
      piled.add(ideaId);
      cards.set(ideaId, {
        pileId: id,
        x: box.x + fromStart(PILE_PAD + (index % cols) * (CARD_W + CARD_GAP_X), CARD_W, box.w),
        y: box.y + PILE_HEAD + Math.floor(index / cols) * (CARD_H + CARD_GAP_Y),
      });
    });
  }
  for (const id of contents.looseIds) {
    const at = memory.places[id];
    if (at && !piled.has(id)) cards.set(id, { x: heap.x + at.x, y: heap.y + at.y });
  }

  // A month whose ideas have all found a place takes its name with it.
  const monthsLeft = new Set(
    memory.months.length ? contents.looseIds.filter((id) => !piled.has(id)).map((id) => monthOf(contents.ideas.get(id)!.idea)) : []
  );

  let right = fromStart(0, 0, TABLE_W);
  let bottom = 0;
  let left = right;
  let up = 0;
  const reach = (rect: TableRect) => {
    left = Math.min(left, rect.x);
    up = Math.min(up, rect.y);
    right = Math.max(right, rect.x + rect.w);
    bottom = Math.max(bottom, rect.y + rect.h);
  };
  areas.forEach(reach);
  pileBoxes.forEach(reach);
  cards.forEach((card) => reach({ x: card.x, y: card.y, w: CARD_W, h: CARD_H }));
  return {
    areas,
    piles: pileBoxes,
    cards,
    workspaceTitles,
    months: memory.months.filter(({ month }) => monthsLeft.has(month)).map((month) => ({ ...month, x: heap.x + month.x, y: heap.y + month.y })),
    heap,
    startX: fromStart(0, 0, TABLE_W),
    bounds: { x: left, y: up, w: right - left, h: bottom - up },
  };
}

// ── What lies under a finger ─────────────────────────────────────────────────

export type TableTarget =
  | { kind: "card"; id: string }
  | { kind: "pile"; id: string }
  | { kind: "area"; id: string; head: boolean; fold: boolean }
  | { kind: "paper" };

const holds = (rect: TableRect, p: TablePoint, slack = 0) =>
  p.x >= rect.x - slack && p.x <= rect.x + rect.w + slack && p.y >= rect.y - slack && p.y <= rect.y + rect.h + slack;

/** Whether anything at all lies in this part of the Table. */
export function anythingIn(layout: TableLayout, part: TableRect): boolean {
  const lies = (x: number, y: number, w: number, h: number) =>
    x < part.x + part.w && x + w > part.x && y < part.y + part.h && y + h > part.y;
  if (layout.areas.some((box) => lies(box.x, box.y, box.w, box.h))) return true;
  if (layout.piles.some((box) => lies(box.x, box.y, box.w, box.h))) return true;
  for (const card of layout.cards.values()) if (lies(card.x, card.y, CARD_W, CARD_H)) return true;
  return false;
}

export function targetAt(layout: TableLayout, point: TablePoint, skip: ReadonlySet<string> = new Set()): TableTarget {
  let found: TableTarget | null = null;
  // The last one drawn lies on top.
  layout.cards.forEach((card, id) => {
    if (!skip.has(id) && holds({ x: card.x, y: card.y, w: CARD_W, h: CARD_H }, point, 3)) found = { kind: "card", id };
  });
  if (found) return found;
  const pile = layout.piles.find((box) => !skip.has(box.id) && holds(box, point));
  if (pile) return { kind: "pile", id: pile.id };
  const area = layout.areas.find((box) => holds(box, point));
  if (area) {
    const head = area.folded || point.y < area.y + AREA_HEAD;
    return { kind: "area", id: area.area.id, head, fold: head && fromStart(point.x - area.x, 0, area.w) > area.w - 52 };
  }
  return { kind: "paper" };
}

/** What letting go here would do to the ideas in hand. */
export type TableDrop =
  | { kind: "file"; areaId: string }
  | { kind: "join"; pileId: string }
  | { kind: "pile"; withId: string }
  | { kind: "lay" }
  /** Already in a collection: back to loose. */
  | { kind: "loosen" }
  | { kind: "nothing" };

export function dropAt(
  layout: TableLayout,
  contents: TableContents,
  heldIds: ReadonlySet<string>,
  heldPileId: string | null,
  point: TablePoint
): TableDrop {
  const skip = new Set(heldIds);
  if (heldPileId) skip.add(heldPileId);
  const target = targetAt(layout, point, skip);
  const placed = [...heldIds].filter((id) => !contents.ideas.get(id)?.loose);
  const areaId = target.kind === "area" ? target.id : target.kind === "card" ? layout.cards.get(target.id)?.areaId : undefined;
  if (areaId) {
    const own = layout.areas.find((box) => box.area.id === areaId)?.area.ideaIds ?? [];
    return [...heldIds].every((id) => own.includes(id)) ? { kind: "nothing" } : { kind: "file", areaId };
  }
  const pileId = target.kind === "pile" ? target.id : target.kind === "card" ? layout.cards.get(target.id)?.pileId : undefined;
  if (pileId) {
    const own = layout.piles.find((box) => box.id === pileId)?.ideaIds ?? [];
    return [...heldIds].every((id) => own.includes(id)) ? { kind: "nothing" } : { kind: "join", pileId };
  }
  if (target.kind === "card") return { kind: "pile", withId: target.id };
  // Between the collections there is no paper to lie on: a loose idea goes back.
  const right = layout.areas.reduce((far, box) => Math.max(far, box.x + box.w), 0);
  if (point.y < layout.heap.y - HEAP_GAP / 2 && point.x < right) return { kind: "nothing" };
  return placed.length > 0 ? { kind: "loosen" } : { kind: "lay" };
}

/** Ideas whose middle lies inside a drawn loop. */
export function insideLoop(layout: TableLayout, loop: readonly TablePoint[]): string[] {
  const inside: string[] = [];
  layout.cards.forEach((card, id) => {
    const x = card.x + CARD_W / 2;
    const y = card.y + CARD_H / 2;
    let within = false;
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i, i += 1) {
      const a = loop[i]!;
      const b = loop[j]!;
      if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) within = !within;
    }
    if (within) inside.push(id);
  });
  return inside;
}

// ── Piles ────────────────────────────────────────────────────────────────────

const clean = (piles: Record<string, TablePile>) =>
  Object.fromEntries(Object.entries(piles).filter(([, pile]) => pile.ideaIds.length > 1));

/** Ideas out of every pile they are in. A pile left with one is no pile. */
export function unpile(piles: Record<string, TablePile>, ideaIds: readonly string[]): Record<string, TablePile> {
  const out = new Set(ideaIds);
  return clean(
    Object.fromEntries(
      Object.entries(piles).map(([id, pile]) => [
        id,
        pile.ideaIds.some((ideaId) => out.has(ideaId)) ? { ...pile, ideaIds: pile.ideaIds.filter((ideaId) => !out.has(ideaId)) } : pile,
      ])
    )
  );
}

/** Ideas onto a pile, a new one or one there already. A label comes along when the
 *  pile has none of its own. */
export function pileUp(piles: Record<string, TablePile>, pileId: string, ideaIds: readonly string[]): Record<string, TablePile> {
  const moving = new Set(ideaIds);
  const broughtLabel = Object.entries(piles).find(
    ([id, pile]) => id !== pileId && pile.label && pile.ideaIds.every((ideaId) => moving.has(ideaId))
  )?.[1].label;
  const own = piles[pileId];
  const kept = (own?.ideaIds ?? []).filter((id) => !moving.has(id));
  const { [pileId]: _own, ...others } = piles;
  return {
    ...unpile(others, ideaIds),
    [pileId]: { label: own?.label || broughtLabel || "", ideaIds: [...kept, ...ideaIds] },
  };
}

/** Only what still names something: ideas gone from the library or placed leave their piles. */
export function prunePiles(piles: Record<string, TablePile>, isLoose: (ideaId: string) => boolean): Record<string, TablePile> {
  if (Object.values(piles).every((pile) => pile.ideaIds.length > 1 && pile.ideaIds.every(isLoose))) return piles;
  return clean(Object.fromEntries(Object.entries(piles).map(([id, pile]) => [id, { ...pile, ideaIds: pile.ideaIds.filter(isLoose) }])));
}

// ── Tidying the heap ─────────────────────────────────────────────────────────

/** More paper between things that lie close, one step more each time. Null when they
 *  are already as far apart as this goes. */
export function spreadOut(
  contents: TableContents,
  piles: Record<string, TablePile>,
  memory: TableMemory,
  ids: ReadonlySet<string>
): TableMemory | null {
  const here = pilesHere(contents, piles);
  const all = heapBodies(contents, here, memory.places, new Set());
  const mine = all.filter((body) => ids.has(body.id));
  const reach = areasReach(contents, memory.slots);
  const closer = (gap: number) =>
    mine.some((a, i) =>
      mine.some(
        (b, j) =>
          j > i &&
          Math.abs(a.x + a.w / 2 - b.x - b.w / 2) < (a.w + b.w) / 2 + gap - 1 &&
          Math.abs(a.y + a.h / 2 - b.y - b.h / 2) < (a.h + b.h) / 2 + gap - 1
      )
    );
  const gap = [16, 32, 52, 78].find(closer);
  if (!gap) return null;
  makeRoom(mine, gap, reach);
  const places = { ...memory.places };
  for (const body of mine) places[body.id] = { x: Math.round(body.x), y: Math.round(body.y) };
  return settle(contents, piles, { ...memory, places, months: [] }, mine.map((body) => body.id));
}

/** Each thing to the nearest free place on a grid, so it stays about where it was. */
export function lineUp(
  contents: TableContents,
  piles: Record<string, TablePile>,
  memory: TableMemory,
  ids: ReadonlySet<string>
): TableMemory {
  const stepX = CARD_W + 18;
  const stepY = CARD_H + 16;
  const settled = settle(contents, piles, { ...memory, months: [] });
  const all = heapBodies(contents, pilesHere(contents, piles), settled.places, new Set());
  const reach = areasReach(contents, memory.slots);
  const isPile = (body: Body) => body.h !== CARD_H || body.w !== CARD_W;
  const taken = new Paper<TableRect>();
  all.forEach((body) => (!ids.has(body.id) || isPile(body)) && taken.add(body));
  const places = { ...settled.places };
  const free = (x: number, y: number) =>
    !(y < 0 && !besideAreas(x, CARD_W, reach)) && !taken.covered({ x, y, w: CARD_W, h: CARD_H }, 8);
  const mine = all.filter((body) => ids.has(body.id) && !isPile(body)).sort((a, b) => a.y - b.y || a.x - b.x);
  for (const body of mine) {
    const col = Math.round(body.x / stepX);
    const row = Math.round(body.y / stepY);
    let best: TablePoint | null = null;
    let bestAway = Infinity;
    for (let ring = 0; ring < 40 && (!best || ring < 3); ring += 1) {
      for (let i = -ring; i <= ring; i += 1) {
        for (let j = -ring; j <= ring; j += 1) {
          if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
          const x = (col + i) * stepX;
          const y = (row + j) * stepY;
          const away = Math.hypot(x - body.x, (y - body.y) * 1.4);
          if (away < bestAway && free(x, y)) {
            best = { x, y };
            bestAway = away;
          }
        }
      }
    }
    const at = best ?? { x: body.x, y: body.y };
    places[body.id] = at;
    taken.add({ ...at, w: CARD_W, h: CARD_H });
  }
  return { ...settled, places };
}

/** Loose ideas in blocks by the month they were made, newest first, under everything
 *  else. The names are writing on the paper: nothing in the library changes. */
export function layByMonth(contents: TableContents, piles: Record<string, TablePile>, memory: TableMemory): TableMemory {
  const here = pilesHere(contents, piles);
  const piled = new Set([...here.values()].flat());
  const groups = new Map<number, string[]>();
  for (const id of contents.looseIds) {
    if (piled.has(id)) continue;
    const month = monthOf(contents.ideas.get(id)!.idea);
    groups.set(month, [...(groups.get(month) ?? []), id]);
  }
  const places = { ...memory.places };
  const months: TableMonth[] = [];
  let y = 0;
  for (const [id, ideaIds] of here) {
    const size = pileSize(ideaIds.length);
    places[id] = { x: fromStart(0, size.w, TABLE_W), y };
    y += size.h + LAY_GAP;
  }
  // Newest first, across like a page; a full month is wide rather than endless.
  const stepX = CARD_W + CARD_GAP_X;
  const stepY = CARD_H + CARD_GAP_Y;
  const wide = (count: number) => Math.max(2, Math.min(12, Math.round(Math.sqrt(count * 0.4))));
  const sorted = [...groups].sort((left, right) => right[0] - left[0]);
  const width = Math.max(6 * stepX + 64, ...sorted.map(([, ids]) => wide(ids.length) * stepX));
  let x = 0;
  let rowHeight = 0;
  for (const [month, ids] of sorted) {
    const cols = wide(ids.length);
    if (x > 0 && x + cols * stepX > width) {
      x = 0;
      y += rowHeight + 32;
      rowHeight = 0;
    }
    months.push({ month, x: fromStart(x, 0, TABLE_W), y });
    ids.forEach((id, index) => {
      places[id] = { x: fromStart(x + (index % cols) * stepX, CARD_W, TABLE_W), y: y + PILE_HEAD + Math.floor(index / cols) * stepY };
    });
    rowHeight = Math.max(rowHeight, PILE_HEAD + Math.ceil(ids.length / cols) * stepY);
    x += cols * stepX + 32;
  }
  return { ...memory, places, months };
}

export type TableOrder = "name" | "length";

/** Every loose idea in one block, read like a page: by name, or longest first. Piles keep
 *  together above it. */
export function layInOrder(
  contents: TableContents,
  piles: Record<string, TablePile>,
  memory: TableMemory,
  order: TableOrder
): TableMemory {
  const here = pilesHere(contents, piles);
  const piled = new Set([...here.values()].flat());
  const loose = contents.looseIds.filter((id) => !piled.has(id)).map((id) => contents.ideas.get(id)!.idea);
  const lengths = new Map(
    loose.map((idea) => {
      const clip = getPlayableClipForIdea(idea);
      return [idea.id, clip ? getClipPlaybackDurationMs(clip) ?? 0 : 0];
    })
  );
  const byName = (a: SongIdea, b: SongIdea) =>
    a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" }) || newestFirst(a, b);
  loose.sort(order === "name" ? byName : (a, b) => lengths.get(b.id)! - lengths.get(a.id)! || byName(a, b));

  const places = { ...memory.places };
  let y = 0;
  for (const [id, ideaIds] of here) {
    const size = pileSize(ideaIds.length);
    places[id] = { x: fromStart(0, size.w, TABLE_W), y };
    y += size.h + LAY_GAP;
  }
  const cols = Math.max(2, Math.min(6, Math.round(Math.sqrt(loose.length * 0.4))));
  loose.forEach((idea, index) => {
    places[idea.id] = {
      x: fromStart((index % cols) * (CARD_W + CARD_GAP_X), CARD_W, TABLE_W),
      y: y + Math.floor(index / cols) * (CARD_H + CARD_GAP_Y),
    };
  });
  return { ...memory, places, months: [] };
}

/** Which of these play, in reading order. */
export const playableIds = (contents: TableContents, ids: readonly string[]) =>
  ids.filter((id) => {
    const found = contents.ideas.get(id);
    return !!found && getPlayableClipForIdea(found.idea) != null;
  });
