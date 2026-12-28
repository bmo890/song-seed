import { CELL_GAP, firstColumnFor, fitWeeks } from "../helpers";

describe("the grid's columns", () => {
  it("always fill the width with whole weeks", () => {
    for (let width = 260; width <= 900; width += 7) {
      const { columns, stride } = fitWeeks(width, 53);
      expect(columns * stride - CELL_GAP).toBeCloseTo(width, 5);
      expect(stride).toBeGreaterThanOrEqual(20);
    }
  });

  it("open on the focused week, never past either end", () => {
    for (const rtl of [false, true]) {
      for (let week = 0; week < 53; week += 1) {
        const first = firstColumnFor(week, 16, 53, rtl);
        expect(first).toBeGreaterThanOrEqual(0);
        expect(first).toBeLessThanOrEqual(37);
        expect(week).toBeGreaterThanOrEqual(first);
        expect(week).toBeLessThan(first + 16);
      }
    }
  });
});
