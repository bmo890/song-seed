import { upNextRowCount, viewForNewQueue } from "../listeningView";

describe("upNextRowCount", () => {
  it("shows fewer rows on a short phone, and none for a single clip", () => {
    expect(upNextRowCount(790, 12)).toBe(3);
    expect(upNextRowCount(700, 12)).toBe(2);
    expect(upNextRowCount(640, 12)).toBe(1);
    expect(upNextRowCount(790, 3)).toBe(2);
    expect(upNextRowCount(790, 1)).toBe(0);
    expect(upNextRowCount(790, 0)).toBe(0);
  });
});

describe("viewForNewQueue", () => {
  it("opens several clips in the view last used, and one clip in the tools", () => {
    expect(viewForNewQueue(4, "listening")).toBe("listening");
    expect(viewForNewQueue(4, "tools")).toBe("tools");
    expect(viewForNewQueue(1, "listening")).toBe("tools");
  });
});
