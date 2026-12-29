import { existsSync } from "fs";
import { join } from "path";
import { COLLECTION_COVERS, coverAfter, coverNameOf, isCollectionCover, nextCover, withCovers, type CollectionCoverName } from "../collectionCovers";

describe("built-in covers", () => {
  it("each have a large and a small file", () => {
    for (const name of COLLECTION_COVERS) {
      expect(existsSync(join(__dirname, `../../../assets/covers/${name}.jpg`))).toBe(true);
      expect(existsSync(join(__dirname, `../../../assets/covers/${name}-s.jpg`))).toBe(true);
    }
  });

  it("do not repeat in a workspace until all are used", () => {
    const used: string[] = [];
    for (let i = 0; i < COLLECTION_COVERS.length; i += 1) used.push(nextCover(used, "ws-1"));
    expect(new Set(used).size).toBe(COLLECTION_COVERS.length);
    expect(used).toContain(nextCover(used, "ws-1"));
  });

  it("another goes through every one and comes round", () => {
    let name: CollectionCoverName = COLLECTION_COVERS[0]!;
    const seen = new Set<string>();
    for (let i = 0; i < COLLECTION_COVERS.length; i += 1) seen.add((name = coverAfter(name)));
    expect(seen.size).toBe(COLLECTION_COVERS.length);
    expect(name).toBe(COLLECTION_COVERS[0]);
  });

  it("go to collections from before, and never change one already there", () => {
    const before = [{ id: "a" }, { id: "b", cover: "glow" }, { id: "c", cover: "retired" }];
    const after = withCovers(before, "ws-1");
    expect(after[1]).toBe(before[1]);
    expect(after.every((collection) => isCollectionCover(collection.cover))).toBe(true);
    expect(new Set(after.map((collection) => collection.cover)).size).toBe(3);
    // Settled: the next launch changes nothing.
    expect(withCovers(after, "ws-1")).toBe(after);
  });

  it("without a stored name the same collection still shows the same one", () => {
    expect(coverNameOf({ id: "x" })).toBe(coverNameOf({ id: "x", cover: "retired" }));
  });
});
