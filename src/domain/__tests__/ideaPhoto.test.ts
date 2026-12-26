import {
  centredSquare,
  fitWithin,
  ideaPhotoUris,
  photoAfterGathering,
  sanitizeIdeaPhoto,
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
