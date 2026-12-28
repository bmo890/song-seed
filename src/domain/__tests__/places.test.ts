import type { ClipVersion, SongIdea, Workspace } from "../../types";
import { describePlaces, ideaPlace, normalizeRecordedPlace, placeFromAddress, placeKey, placeLabel, withoutPlaces } from "../places";

const clip = (id: string, createdAt: number, extra: Partial<ClipVersion> = {}): ClipVersion => ({
  id, title: id, notes: "", createdAt, isPrimary: false, ...extra,
});
const idea = (id: string, clips: ClipVersion[], extra: Partial<SongIdea> = {}): SongIdea => ({
  id, title: id, notes: "", status: "seed", completionPct: 0, kind: "clip", collectionId: "c1", clips, createdAt: clips[0]?.createdAt ?? 0, lastActivityAt: 0, ...extra,
});
const workspace = (ideas: SongIdea[], extra: Partial<Workspace> = {}) =>
  ({ id: "w1", title: "W", collections: [{ id: "c1", title: "Riffs" }], ideas, ...extra }) as unknown as Workspace;

const florentin = { area: "Florentin", city: "Tel Aviv" };

describe("naming a place", () => {
  const address = { district: "Florentin", city: "Tel Aviv", subregion: "Center", region: "Tel Aviv District" };
  it("keeps the neighbourhood only when the fix is sure of it", () => {
    expect(placeFromAddress(address, 60)).toEqual(florentin);
    expect(placeFromAddress(address, 2000)).toEqual({ city: "Tel Aviv" });
    expect(placeFromAddress(address, null)).toEqual({ city: "Tel Aviv" });
  });
  it("falls back to wider names, and to nothing", () => {
    expect(placeFromAddress({ district: null, city: null, region: "Galilee" }, 20)).toEqual({ city: "Galilee" });
    expect(placeFromAddress({ city: "  " }, 20)).toBeNull();
    expect(placeFromAddress(undefined, 20)).toBeNull();
  });
  it("stores names and never a position, whatever it is handed", () => {
    expect(normalizeRecordedPlace({ ...florentin, latitude: 32.05, longitude: 34.77 })).toEqual(florentin);
    expect(normalizeRecordedPlace({ area: 4, city: "" })).toBeUndefined();
    expect(normalizeRecordedPlace("Haifa")).toBeUndefined();
    expect(normalizeRecordedPlace({ area: "Haifa", city: "Haifa" })).toEqual({ city: "Haifa" });
  });
  it("reads as a name", () => {
    expect(placeLabel(florentin)).toBe("Florentin, Tel Aviv");
    expect(placeLabel({ city: "Haifa" })).toBe("Haifa");
    expect(placeKey(florentin)).toBe(placeKey({ area: "florentin", city: "Tel aviv" }));
  });
});

describe("where ideas happened", () => {
  it("is where the first placed take was made", () => {
    const sketch = idea("s", [clip("late", 30, { place: { city: "Haifa" } }), clip("early", 10, { place: florentin }), clip("first", 5)]);
    expect(ideaPlace(sketch)).toEqual(florentin);
  });
  it("lists the fullest place first, newest ideas first, and the rest apart", () => {
    const { places, withoutPlace } = describePlaces([
      workspace([
        idea("a", [clip("a", 10, { place: florentin })]),
        idea("h", [clip("h", 90, { place: { city: "Haifa" } })]),
        idea("b", [clip("b", 20, { place: florentin })]),
        idea("n", [clip("n", 40)]),
        idea("empty", [], { kind: "project" }),
        idea("draft", [clip("d", 50, { place: florentin })], { isDraft: true }),
      ]),
      workspace([idea("x", [clip("x", 1, { place: florentin })])], { id: "w2", isArchived: true }),
    ]);
    expect(places.map((group) => [placeLabel(group.place), group.ideas.map((item) => item.idea.id)])).toEqual([
      ["Florentin, Tel Aviv", ["b", "a"]],
      ["Haifa", ["h"]],
    ]);
    expect(places[0]!.ideas[0]!.collectionTitle).toBe("Riffs");
    expect(withoutPlace.map((item) => item.idea.id)).toEqual(["n"]);
  });
  it("forgets a place and nothing else", () => {
    const placed = idea("a", [clip("a", 10, { place: florentin, notes: "keep" })]);
    const forgotten = withoutPlaces(placed);
    expect(forgotten.clips[0]).toEqual(clip("a", 10, { notes: "keep" }));
    expect(withoutPlaces(forgotten)).toBe(forgotten);
  });
});
