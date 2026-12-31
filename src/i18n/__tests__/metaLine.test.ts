import { getDayMonth } from "../../domain/dateNames";

const RLM = "\u200F";

function load(isRTL: boolean): typeof import("../direction") {
  let loaded!: typeof import("../direction");
  jest.isolateModules(() => {
    (require("react-native").I18nManager as { isRTL: boolean }).isRTL = isRTL;
    loaded = require("../direction");
  });
  return loaded;
}

describe("a meta line", () => {
  it("is plain in a left-to-right language", () => {
    expect(load(false).metaLine(["v3", "Aug 12"])).toBe("v3 · Aug 12");
  });

  it("holds the order of its parts in Hebrew", () => {
    expect(load(true).metaLine(["v3", "12 באוג׳"])).toBe(`${RLM}\u2068v3\u2069${RLM} · ${RLM}\u206812 באוג׳\u2069`);
  });

  it("stays empty when there is nothing to say", () => {
    expect(load(true).metaLine([])).toBe("");
  });
});

describe("a day and its month", () => {
  it.each(["en-US", "he-IL", "es-ES", "de-DE", "pt-BR"])("reads as %s writes it, on any day", (locale) => {
    for (const day of [1, 5, 15, 31]) {
      const date = new Date(2026, 7, day);
      expect(getDayMonth(locale, date)).toBe(date.toLocaleDateString(locale, { month: "short", day: "numeric" }));
    }
  });
});
