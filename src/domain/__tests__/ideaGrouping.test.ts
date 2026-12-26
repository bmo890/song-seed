import { groupIdeasBy, isIdeasGroup, timeOfDayOf } from "../ideaGrouping";

const at = (hour: number, minute = 0) => new Date(2026, 5, 10, hour, minute).getTime();

describe("timeOfDayOf", () => {
  it("names the hours the way people do", () => {
    expect(timeOfDayOf(at(22))).toBe("lateNight");
    expect(timeOfDayOf(at(2))).toBe("lateNight");
    expect(timeOfDayOf(at(4, 59))).toBe("lateNight");
    expect(timeOfDayOf(at(5))).toBe("morning");
    expect(timeOfDayOf(at(12))).toBe("afternoon");
    expect(timeOfDayOf(at(17))).toBe("evening");
    expect(timeOfDayOf(at(21, 59))).toBe("evening");
  });
});

describe("groupIdeasBy", () => {
  it("leads with the fullest group and keeps the list's order inside each", () => {
    const groups = groupIdeasBy(["a1", "b1", "b2", "c1"], (id) => id[0]!);
    expect(groups).toEqual([
      { key: "b", ideas: ["b1", "b2"] },
      { key: "a", ideas: ["a1"] },
      { key: "c", ideas: ["c1"] },
    ]);
  });
});

it("accepts only known groupings from disk", () => {
  expect(isIdeasGroup("timeOfDay")).toBe(true);
  expect(isIdeasGroup("tempo")).toBe(false);
  expect(isIdeasGroup(undefined)).toBe(false);
});
