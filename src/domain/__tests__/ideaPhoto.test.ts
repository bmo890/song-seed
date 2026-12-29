import {
  artForIdea,
  artPhotoForIdea,
  centredSquare,
  fitWithin,
  ideaPhotoUris,
  photoAfterGathering,
  sanitizeIdeaPhoto,
  shownPhotoOf,
} from "../ideaPhoto";

const photo = (name: string) => ({ uri: `file:///${name}.jpg`, thumbUri: `file:///${name}-small.jpg`, addedAt: 1 });

describe("an idea's photo", () => {
  it("is read back whole, or not at all", () => {
    expect(sanitizeIdeaPhoto(photo("a"))).toEqual(photo("a"));
    expect(sanitizeIdeaPhoto(undefined)).toBeUndefined();
    expect(sanitizeIdeaPhoto("file:///a.jpg")).toBeUndefined();
    expect(sanitizeIdeaPhoto({ uri: "", thumbUri: "x" })).toBeUndefined();
  });

  it("without its small copy still shows, from the large one", () => {
    expect(sanitizeIdeaPhoto({ uri: "file:///a.jpg", addedAt: "yesterday" })).toEqual({
      uri: "file:///a.jpg",
      thumbUri: "file:///a.jpg",
      addedAt: 0,
    });
    expect(ideaPhotoUris({ photo: { uri: "a", thumbUri: "a", addedAt: 0 } })).toEqual(["a"]);
  });

  it("a sketch keeps its own; without one it takes the first clip's", () => {
    expect(photoAfterGathering(photo("own"), [{ photo: photo("b") }])).toEqual(photo("own"));
    expect(photoAfterGathering(undefined, [{}, { photo: photo("b") }, { photo: photo("c") }])).toEqual(photo("b"));
    expect(photoAfterGathering(undefined, [{}])).toBeUndefined();
  });

  it("is cropped from the middle, straight, and never enlarged", () => {
    expect(centredSquare(4000, 3000)).toEqual({ x: 500, y: 0, width: 3000, height: 3000 });
    expect(centredSquare(3000, 4000)).toEqual({ x: 0, y: 500, width: 3000, height: 3000 });
    expect(fitWithin(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(640, 480, 1600)).toEqual({ width: 640, height: 480 });
    expect(fitWithin(9000, 2, 1600)).toEqual({ width: 1600, height: 1 });
  });
});

describe("the art that stands for an idea", () => {
  const cover = photo("cover");
  const parentCover = photo("parent");
  const collections = [
    { id: "top", parentCollectionId: null, photo: parentCover },
    { id: "album", parentCollectionId: "top", photo: cover },
    { id: "bare", parentCollectionId: "top" },
    { id: "loose", parentCollectionId: null },
  ];

  it("is the idea's own photo first", () => {
    expect(artPhotoForIdea({ kind: "project", photo: photo("own"), collectionId: "album" }, collections)).toEqual(photo("own"));
  });

  it("is never a loose clip's own photo: a clip wears only its play key", () => {
    expect(shownPhotoOf({ kind: "clip", photo: photo("own") })).toBeUndefined();
    expect(shownPhotoOf({ kind: "project", photo: photo("own") })).toEqual(photo("own"));
    expect(artPhotoForIdea({ kind: "clip", photo: photo("own"), collectionId: "album" }, collections)).toBe(cover);
  });

  it("else its collection's cover", () => {
    expect(artPhotoForIdea({ kind: "project", collectionId: "album" }, collections)).toBe(cover);
  });

  it("says whose picture it is, so a tap opens the right one", () => {
    expect(artForIdea({ kind: "project", photo: photo("own"), collectionId: "album" }, collections)?.coverOf).toBeNull();
    expect(artForIdea({ kind: "project", collectionId: "bare" }, collections)?.coverOf).toBe("top");
  });

  it("else the nearest cover up the parents", () => {
    expect(artPhotoForIdea({ kind: "project", collectionId: "bare" }, collections)).toBe(parentCover);
  });

  it("else nothing, so the workspace art shows", () => {
    expect(artPhotoForIdea({ kind: "project", collectionId: "loose" }, collections)).toBeUndefined();
    expect(artPhotoForIdea({ kind: "project", collectionId: "gone" }, collections)).toBeUndefined();
  });

  it("never loops on a broken parent chain", () => {
    const looped = [
      { id: "a", parentCollectionId: "b" },
      { id: "b", parentCollectionId: "a" },
    ];
    expect(artPhotoForIdea({ kind: "project", collectionId: "a" }, looped)).toBeUndefined();
  });
});
