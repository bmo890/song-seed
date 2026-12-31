import { I18nManager } from "react-native";
import type { SongIdea, Workspace } from "../../types";
import {
  CARD_H,
  CARD_W,
  anythingIn,
  EMPTY_MEMORY,
  dropAt,
  insideLoop,
  layByMonth,
  layInOrder,
  layOutTable,
  lineUp,
  pileUp,
  pilesHere,
  placeNew,
  prunePiles,
  readTable,
  settle,
  spreadOut,
  targetAt,
  unpile,
  type TableContents,
  type TableLayout,
  type TableMemory,
  type TablePile,
  type TableRect,
} from "../table";

const rtl = () => I18nManager.isRTL;
const DAY = 86400000;
const T0 = new Date(2026, 5, 15).getTime();

const idea = (id: string, collectionId: string, n: number, placed = false): SongIdea =>
  ({
    id,
    title: id,
    notes: "",
    status: "clip",
    completionPct: 0,
    kind: "clip",
    collectionId,
    createdAt: T0 - n * DAY,
    lastActivityAt: T0,
    ...(placed ? { placedAt: T0 } : null),
    clips: [{ id: `${id}-c`, title: id, notes: "", createdAt: T0 - n * DAY, isPrimary: true, audioUri: "file:///a.m4a", durationMs: 9000 }],
  }) as SongIdea;

const workspace = (id: string, collections: Record<string, number>, loose: number): Workspace =>
  ({
    id,
    title: id,
    ideasListState: { hiddenIdeaIds: [], hiddenDays: [] },
    collections: Object.keys(collections).map((c) => ({
      id: `${id}/${c}`,
      title: c,
      workspaceId: id,
      parentCollectionId: null,
      createdAt: T0,
      updatedAt: T0,
      ideasListState: { hiddenIdeaIds: [], hiddenDays: [] },
    })),
    ideas: [
      ...Object.entries(collections).flatMap(([c, count]) =>
        Array.from({ length: count }, (_, i) => idea(`${id}/${c}/${i}`, `${id}/${c}`, i, true))
      ),
      ...Array.from({ length: loose }, (_, i) => idea(`${id}/loose/${i}`, `${id}/${Object.keys(collections)[0]}`, i * 3)),
    ],
  }) as unknown as Workspace;

const ALL = { kind: "all" } as const;
const read = (workspaces: Workspace[]) => readTable(workspaces, ALL, {});

const crosses = (a: TableRect, b: TableRect) =>
  a.x + a.w > b.x + 0.5 && b.x + b.w > a.x + 0.5 && a.y + a.h > b.y + 0.5 && b.y + b.h > a.y + 0.5;

/** Collections, piles and loose cards that lie on each other. */
function overlaps(layout: TableLayout): string[] {
  const things: (TableRect & { id: string })[] = [
    ...layout.areas.map((box) => ({ ...box, id: box.area.id })),
    ...layout.piles,
    ...[...layout.cards].filter(([, c]) => !c.areaId && !c.pileId).map(([id, c]) => ({ id, x: c.x, y: c.y, w: CARD_W, h: CARD_H })),
  ];
  const bad: string[] = [];
  things.forEach((a, i) => things.slice(i + 1).forEach((b) => crosses(a, b) && bad.push(`${a.id} × ${b.id}`)));
  return bad;
}

let seed = 5;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

const libraries: [string, Workspace[]][] = [
  ["small", [workspace("w", { Ideas: 3, Demos: 5, Old: 0 }, 9)]],
  ["busy", [workspace("w", { Ideas: 12, Demos: 60, Riffs: 23, Words: 7, Old: 0 }, 75), workspace("band", { Set: 18, Covers: 4 }, 12)]],
  ["huge", [workspace("w", { Ideas: 40, Demos: 120, Riffs: 80, Words: 30, A: 9, B: 14, C: 2 }, 200)]],
];

const start = (contents: TableContents, piles: Record<string, TablePile> = {}) => placeNew(contents, piles, EMPTY_MEMORY).memory;

describe("what lies on the Table", () => {
  it("is loose only where new work lands and nobody placed it", () => {
    const w = workspace("w", { Ideas: 1, Demos: 0 }, 2);
    w.ideas.push(idea("recorded-in-demos", "w/Demos", 1));
    const contents = read([w]);
    expect(contents.looseIds).toEqual(["w/loose/0", "w/loose/1"]);
    expect(contents.areas.find((area) => area.id === "w/Demos")?.ideaIds).toEqual(["recorded-in-demos"]);
  });

  it("follows the chosen collection for new work, and leaves drafts and hidden ideas out", () => {
    const w = workspace("w", { Ideas: 0, Demos: 0 }, 2);
    w.ideas.push(idea("new", "w/Demos", 1), { ...idea("draft", "w/Demos", 1), isDraft: true }, idea("hidden", "w/Demos", 1));
    w.collections[1]!.ideasListState.hiddenIdeaIds = ["hidden"];
    const contents = readTable([w], ALL, { w: "w/Demos" });
    expect(contents.looseIds).toEqual(["new"]);
    expect([...contents.ideas.keys()].sort()).toEqual(["new", "w/loose/0", "w/loose/1"]);
  });

  it("shows one collection with the ones inside it", () => {
    const w = workspace("w", { Ideas: 2, Demos: 3, Inner: 1 }, 0);
    w.collections[2]!.parentCollectionId = "w/Demos";
    expect(readTable([w], { kind: "collection", id: "w/Demos" }, {}).areas.map((a) => a.id)).toEqual(["w/Demos", "w/Inner"]);
  });

  it("puts empty collections last", () => {
    expect(read([workspace("w", { Ideas: 0, Demos: 2 }, 3)]).areas.map((a) => a.id)).toEqual(["w/Demos", "w/Ideas"]);
  });
});

describe.each(libraries)("a %s library", (_name, workspaces) => {
  const contents = read(workspaces);

  it("lies apart from the start, with a good bunch open", () => {
    const layout = layOutTable(contents, {}, start(contents));
    expect(overlaps(layout)).toEqual([]);
    const open = layout.areas.filter((box) => !box.folded);
    expect(open.length).toBeGreaterThan(0);
    expect(open.reduce((sum, box) => sum + box.area.ideaIds.length, 0)).toBeLessThanOrEqual(160);
  });

  it("comes back exactly after any folding, and nothing moves sideways", () => {
    const memory = start(contents);
    const before = layOutTable(contents, {}, memory);
    const xs = new Map(before.areas.map((box) => [box.area.id, box.x]));
    let now = memory;
    for (let i = 0; i < 60; i += 1) {
      const area = contents.areas[Math.floor(random() * contents.areas.length)]!;
      now = { ...now, folded: { ...now.folded, [area.id]: !now.folded[area.id] } };
      const layout = layOutTable(contents, {}, now);
      expect(overlaps(layout)).toEqual([]);
      for (const box of layout.areas) expect(box.x).toBe(xs.get(box.area.id));
    }
    expect(layOutTable(contents, {}, { ...now, folded: memory.folded })).toEqual(before);
  });

  it("makes room for whatever is put down, and leaves that where it was put", () => {
    let memory = start(contents);
    for (let i = 0; i < 12; i += 1) {
      const id = contents.looseIds[Math.floor(random() * contents.looseIds.length)]!;
      const at = { x: Math.round(random() * 500), y: Math.round(random() * 300) };
      memory = settle(contents, {}, { ...memory, places: { ...memory.places, [id]: at } }, [id]);
      expect(memory.places[id]).toEqual(at);
      expect(overlaps(layOutTable(contents, {}, memory))).toEqual([]);
    }
  });

  it("stays apart through piling, spreading, lining up and months", () => {
    const [a, b, c] = contents.looseIds as [string, string, string];
    const piles = pileUp({}, "p", [a, b, c]);
    let memory = placeNew(contents, piles, start(contents)).memory;
    const all = new Set([...contents.looseIds, "p"]);
    expect(overlaps(layOutTable(contents, piles, memory))).toEqual([]);
    const spread = spreadOut(contents, piles, memory, all);
    if (spread) memory = spread;
    expect(overlaps(layOutTable(contents, piles, memory))).toEqual([]);
    memory = lineUp(contents, piles, memory, all);
    expect(overlaps(layOutTable(contents, piles, memory))).toEqual([]);
    memory = layByMonth(contents, piles, memory);
    const layout = layOutTable(contents, piles, memory);
    expect(overlaps(layout)).toEqual([]);
    expect(layout.months.length).toBeGreaterThan(0);
  });

  it("lays loose ideas out by name, over nothing else", () => {
    const contents = read([workspace("w", { Ideas: 2, Demos: 4 }, 30)]);
    const memory = layInOrder(contents, {}, start(contents), "name");
    const layout = layOutTable(contents, {}, memory);
    expect(overlaps(layout)).toEqual([]);
    expect(layout.months).toEqual([]);
    const reading = [...contents.looseIds].sort(
      (a, b) => memory.places[a]!.y - memory.places[b]!.y || (memory.places[a]!.x - memory.places[b]!.x) * (rtl() ? -1 : 1)
    );
    expect(reading).toEqual([...contents.looseIds].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })));
  });
});

describe("the memory", () => {
  it("leaves everything alone when something new arrives, and says what arrived", () => {
    const w = workspace("w", { Ideas: 2, Demos: 4 }, 6);
    const memory = start(read([w]));
    const later = { ...w, ideas: [idea("just-now", "w/Ideas", 0), ...w.ideas] };
    const { memory: next, arrived } = placeNew(read([later]), {}, memory);
    expect(arrived).toEqual(["just-now"]);
    for (const [id, at] of Object.entries(memory.places)) expect(next.places[id]).toEqual(at);
    expect(overlaps(layOutTable(read([later]), {}, next))).toEqual([]);
    expect(placeNew(read([later]), {}, next).memory).toBe(next);
  });

  it("keeps a collection in its column when it grows", () => {
    const w = workspace("w", { Ideas: 2, Demos: 4, Riffs: 9 }, 6);
    const memory = start(read([w]));
    const grown = { ...w, ideas: w.ideas.map((entry) => ({ ...entry, collectionId: "w/Demos", placedAt: T0 })) };
    expect(placeNew(read([grown]), {}, memory).memory.slots).toBe(memory.slots);
  });
});

describe("piles", () => {
  const contents = read([workspace("w", { Ideas: 2, Demos: 2 }, 5)]);
  const [a, b, c, d] = contents.looseIds as [string, string, string, string];

  it("let an idea go when the library placed it elsewhere", () => {
    const piles = pileUp({}, "p", [a, b, c]);
    const placed = { ...contents, looseIds: contents.looseIds.filter((id) => id !== a) };
    expect(pilesHere(placed, piles).get("p")).toEqual([b, c]);
    expect(prunePiles(piles, (id) => id !== a && id !== b)).toEqual({});
  });

  it("carry a label along, never over another's own", () => {
    const labelled = { p: { label: "Same key?", ideaIds: [a, b] }, q: { label: "", ideaIds: [c, d] } };
    expect(pileUp(labelled, "q", [a, b])).toEqual({ q: { label: "Same key?", ideaIds: [c, d, a, b] } });
    expect(pileUp({ ...labelled, q: { label: "Fast", ideaIds: [c, d] } }, "q", [a, b]).q!.label).toBe("Fast");
  });

  it("are gone when one idea is left", () => {
    expect(unpile({ p: { label: "x", ideaIds: [a, b] } }, [a])).toEqual({});
  });
});

describe("under the finger", () => {
  const contents = read([workspace("w", { Ideas: 2, Demos: 2 }, 5)]);
  const memory = start(contents);
  const layout = layOutTable(contents, {}, memory);
  const middle = (id: string) => {
    const at = layout.cards.get(id)!;
    return { x: at.x + CARD_W / 2, y: at.y + CARD_H / 2 };
  };
  const [a, b] = contents.looseIds as [string, string];
  const area = layout.areas[0]!;

  it("finds cards before what they lie on", () => {
    expect(targetAt(layout, middle(a))).toEqual({ kind: "card", id: a });
    expect(targetAt(layout, { x: area.x + area.w / 2, y: area.y + 10 })).toEqual({ kind: "area", id: area.area.id, head: true, fold: false });
    expect(targetAt(layout, { x: rtl() ? area.x + 10 : area.x + area.w - 10, y: area.y + 10 })).toMatchObject({ fold: true });
  });

  it("knows what letting go does", () => {
    const held = new Set([a]);
    expect(dropAt(layout, contents, held, null, middle(b))).toEqual({ kind: "pile", withId: b });
    expect(dropAt(layout, contents, held, null, { x: area.x + area.w / 2, y: area.y + 10 })).toEqual({ kind: "file", areaId: area.area.id });
    expect(dropAt(layout, contents, held, null, { x: 5, y: layout.bounds.y + layout.bounds.h + 200 })).toEqual({ kind: "lay" });
    const placed = area.area.ideaIds[0]!;
    expect(dropAt(layout, contents, new Set([placed]), null, middle(area.area.ideaIds[1]!))).toEqual({ kind: "nothing" });
    expect(dropAt(layout, contents, new Set([placed]), null, { x: 5, y: layout.bounds.y + layout.bounds.h + 200 })).toEqual({ kind: "loosen" });
  });

  it("knows a blank stretch of paper from one with something on it", () => {
    expect(anythingIn(layout, layout.bounds)).toBe(true);
    expect(anythingIn(layout, { x: layout.bounds.x + layout.bounds.w + 50, y: layout.bounds.y, w: 400, h: 700 })).toBe(false);
  });

  it("picks what a loop goes around", () => {
    const at = middle(a);
    expect(
      insideLoop(layout, [
        { x: at.x - 20, y: at.y - 20 },
        { x: at.x + 20, y: at.y - 20 },
        { x: at.x + 20, y: at.y + 20 },
        { x: at.x - 20, y: at.y + 20 },
      ])
    ).toEqual([a]);
  });
});
