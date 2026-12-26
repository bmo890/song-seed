import type { SongIdea, Workspace } from "../../types";
import {
  describeHowYouWrite,
  finishedAtFor,
  hasEnoughForHowYouWrite,
  ideasForHowYouWrite,
  ideaStartedAt,
  roughSpan,
  wholePercents,
} from "../howYouWrite";

const DAY = 24 * 60 * 60 * 1000;
/** Local time, so the hour means the same in any time zone the tests run in. */
const at = (day: number, hour: number) => new Date(2026, 2, day, hour, 20).getTime();

function idea(id: string, createdAt: number, extra: Partial<SongIdea> = {}): SongIdea {
  return {
    id,
    title: "Porch",
    notes: "",
    status: "clip",
    completionPct: 0,
    kind: "clip",
    collectionId: "c",
    createdAt,
    lastActivityAt: createdAt,
    clips: [],
    ...extra,
  };
}
const song = (id: string, createdAt: number, extra: Partial<SongIdea> = {}) =>
  idea(id, createdAt, { kind: "project", status: "song", ...extra });
const many = (count: number, make: (index: number) => SongIdea) => Array.from({ length: count }, (_, i) => make(i));

describe("when an idea started", () => {
  it("is its first clip's time, not the sketch's", () => {
    const clip = { id: "k", title: "", notes: "", createdAt: at(1, 23), isPrimary: true };
    expect(ideaStartedAt(song("s", at(4, 9), { clips: [clip] }))).toBe(at(1, 23));
  });

  it("is unknown for an import without its own date, or with only a day", () => {
    expect(ideaStartedAt(idea("a", at(2, 9), { importedAt: at(2, 9) }))).toBeNull();
    const midnight = new Date(2026, 2, 1).getTime();
    expect(ideaStartedAt(idea("b", midnight, { importedAt: at(2, 9), sourceCreatedAt: midnight }))).toBeNull();
    expect(ideaStartedAt(idea("c", at(2, 9), { importedAt: at(2, 9), sourceCreatedAt: at(1, 22) }))).toBe(at(1, 22));
  });

  it("is not moved back by an old recording added later", () => {
    const old = { id: "k", title: "", notes: "", createdAt: at(1, 8), importedAt: at(9, 8), sourceCreatedAt: at(1, 8), isPrimary: true };
    expect(ideaStartedAt(song("s", at(4, 15), { clips: [old] }))).toBe(at(4, 15));
  });
});

describe("how you write", () => {
  it("says nothing until there is enough to say", () => {
    const few = many(11, (i) => idea(`${i}`, at(i + 1, 23)));
    expect(describeHowYouWrite(few)).toBeNull();
    expect(hasEnoughForHowYouWrite(few)).toBe(false);
    const enough = [...few, idea("12", at(12, 9))];
    expect(hasEnoughForHowYouWrite(enough)).toBe(true);
    const page = describeHowYouWrite(enough)!;
    expect(page.ideaCount).toBe(12);
    expect(page.since).toBe(at(1, 23));
    expect(page.starts[0]).toEqual({ time: "lateNight", count: 11, percent: 92 });
    expect(page).toMatchObject({ finished: null, toSong: null, returned: null });
  });

  it("names a time for finished songs only when more than half share it", () => {
    const rest = many(12, (i) => idea(`r${i}`, at(i + 1, 9)));
    const night = many(3, (i) => song(`n${i}`, at(i + 1, 23)));
    expect(describeHowYouWrite([...rest, ...night, song("m", at(5, 9))])!.finished).toEqual({ total: 4, count: 3, time: "lateNight" });
    const split = [...many(2, (i) => song(`n${i}`, at(i + 1, 23))), ...many(2, (i) => song(`m${i}`, at(i + 1, 9)))];
    expect(describeHowYouWrite([...rest, ...split])!.finished).toEqual({ total: 4, count: 0, time: null });
  });

  it("times a song only from finishes it saw happen", () => {
    const rest = many(12, (i) => idea(`r${i}`, at(i + 1, 9)));
    const undated = many(5, (i) => song(`u${i}`, at(i + 1, 9)));
    expect(describeHowYouWrite([...rest, ...undated])!.toSong).toBeNull();
    const dated = [10, 35, 300].map((days, i) => song(`d${i}`, at(1, 9), { finishedAt: at(1, 9) + days * DAY }));
    expect(describeHowYouWrite([...rest, ...dated])!.toSong).toEqual({ unit: "weeks", count: 5 });
  });

  it("counts an idea as come back to on a later day, not later that day", () => {
    const sameDay = many(10, (i) => idea(`s${i}`, at(i + 1, 9), { title: "Idea 3", lastActivityAt: at(i + 1, 20) }));
    const back = many(5, (i) => idea(`b${i}`, at(i + 1, 9), { lastActivityAt: at(i + 3, 9) }));
    expect(describeHowYouWrite([...sameDay, ...back])!.returned).toEqual({ count: 5, total: 15, mostlyNamed: true });
    // Everything is named: naming says nothing about what gets picked up again.
    const allNamed = sameDay.map((entry) => ({ ...entry, title: "Rain" }));
    expect(describeHowYouWrite([...allNamed, ...back])!.returned!.mostlyNamed).toBe(false);
  });

  it("reads only the sources Activity shows, sub-collections included", () => {
    const workspace = {
      id: "w",
      collections: [{ id: "c" }, { id: "child", parentCollectionId: "c" }, { id: "d" }],
      ideas: [idea("1", 1), idea("2", 1, { collectionId: "child" }), idea("3", 1, { collectionId: "d" }), idea("4", 1, { collectionId: "d", isDraft: true })],
    } as unknown as Workspace;
    const ids = (workspaceIds: string[], collectionIds: string[]) =>
      ideasForHowYouWrite([workspace], { workspaceIds, collectionIds }).map((entry) => entry.id);
    expect(ids([], [])).toEqual(["1", "2", "3"]);
    expect(ids([], ["c"])).toEqual(["3"]);
    expect(ids(["w"], [])).toEqual([]);
  });
});

describe("small parts", () => {
  it("stamps a finish once, and clears it when the song reopens", () => {
    expect(finishedAtFor({ status: "stem" }, "song", 5)).toBe(5);
    expect(finishedAtFor({ status: "song", finishedAt: 5 }, "song", 9)).toBe(5);
    expect(finishedAtFor({ status: "song" }, "song", 9)).toBeUndefined();
    expect(finishedAtFor({ status: "song", finishedAt: 5 }, "stem", 9)).toBeUndefined();
  });

  it("speaks of lengths the way people do", () => {
    expect(roughSpan(DAY / 4)).toEqual({ unit: "days", count: 1 });
    expect(roughSpan(13 * DAY)).toEqual({ unit: "days", count: 13 });
    expect(roughSpan(14 * DAY)).toEqual({ unit: "weeks", count: 2 });
    expect(roughSpan(90 * DAY)).toEqual({ unit: "months", count: 3 });
  });

  it("keeps the shares adding up to 100", () => {
    expect(wholePercents([1, 1, 1])).toEqual([34, 33, 33]);
    expect(wholePercents([0, 0])).toEqual([0, 0]);
  });
});
