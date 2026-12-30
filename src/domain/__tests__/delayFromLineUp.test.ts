import { delayFromLineUp } from "../micDelay";

describe("what lining a layer up by hand says about the phone", () => {
  it("learns when the ear and the measurement agree, on top of what was already assumed", () => {
    expect(delayFromLineUp({ delayMs: 0, lagMs: 52, strength: 4.4 }, 48)).toBe(48);
    expect(delayFromLineUp({ delayMs: 40, lagMs: 8, strength: 7 }, 5)).toBe(45);
  });
  it("learns nothing from a layer moved for taste, or a weak measurement", () => {
    expect(delayFromLineUp({ delayMs: 0, lagMs: 52, strength: 7 }, 300)).toBeNull();
    expect(delayFromLineUp({ delayMs: 0, lagMs: 227, strength: 3 }, 227)).toBeNull();
  });
});
