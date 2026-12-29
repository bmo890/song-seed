import {
  artForIdea,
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
  const collections = [
    { id: "album", photo: cover, cover: "waves" },
    { id: "plain", cover: "glow" },
  ];
  const sketch = (collectionId: string) => ({ kind: "project" as const, collectionId });

  it("is the sketch's own photo first", () => {
    expect(artForIdea({ ...sketch("album"), photo: photo("own") }, collections)).toEqual({
      photo: photo("own"),
      coverOf: null,
    });
  });

  it("is never a loose clip's own photo: a clip wears only its play key", () => {
    expect(shownPhotoOf({ kind: "clip", photo: photo("own") })).toBeUndefined();
    expect(shownPhotoOf({ kind: "project", photo: photo("own") })).toEqual(photo("own"));
    expect(artForIdea({ kind: "clip", photo: photo("own"), collectionId: "album" }, collections)?.photo).toBe(cover);
  });

  it("else what its collection wears: the person's own cover, or the built-in one", () => {
    expect(artForIdea(sketch("album"), collections)).toEqual({ photo: cover, coverOf: "album" });
    expect(artForIdea(sketch("plain"), collections)).toEqual({ builtIn: "glow", coverOf: "plain" });
  });

  it("is nothing without a collection, so the workspace art shows", () => {
    expect(artForIdea(sketch("gone"), collections)).toBeUndefined();
  });
});
