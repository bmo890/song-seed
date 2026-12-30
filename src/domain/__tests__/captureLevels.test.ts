import { levelsOverTime } from "../captureLevels";

/** 100 ms deliveries cut at 75 ms: a long point, then a short one. */
const points = (count: number, loudFromMs: number) =>
  Array.from({ length: count * 2 }, (_, i) => {
    const startMs = Math.floor(i / 2) * 100 + (i % 2) * 75;
    return { dB: startMs >= loudFromMs ? -10 : -60, amplitude: 0, samples: i % 2 ? 1200 : 3600 };
  });

describe("a take's levels once its count-in is cut", () => {
  it("puts the first note where it is, not where 75 ms points would", () => {
    // 6 s captured, 2 s count-in, the first note 1 s into what is kept.
    const levels = levelsOverTime(points(60, 3000), 75, 6000, 2000);
    const slotMs = 4000 / levels.length;
    expect(Math.abs(levels.findIndex((db) => db > -30) * slotMs - 1000)).toBeLessThan(slotMs * 1.5);
  });
  it("counts points as before when they don't say how long they are", () => {
    const plain = Array.from({ length: 10 }, (_, i) => ({ dB: -i, amplitude: 0 }));
    expect(levelsOverTime(plain, 75, 750, 150)).toEqual([-2, -3, -4, -5, -6, -7, -8, -9]);
  });
});
