const mockStore = new Map<string, string>();
jest.mock("../freeMonthClock", () => ({
  readDurable: async (key: string) => mockStore.get(key) ?? null,
  writeDurable: async (key: string, value: string) => {
    mockStore.set(key, value);
  },
}));

const T = 1_800_000_000_000;
const MIN = 60_000;

beforeEach(() => jest.useFakeTimers({ now: T }));
afterEach(() => jest.useRealTimers());

describe("a Pro page's one free try", () => {
  beforeEach(() => {
    mockStore.clear();
    jest.resetModules();
  });

  it("opens for one sitting, each page on its own", () => {
    const tries = require("../pageTries");
    expect(tries.pageTryOpen("table", T)).toBe(true);
    expect(tries.spendPageTry("table", T)).toBe(true);
    expect(tries.spendPageTry("table", T + MIN)).toBe(false);
    expect(tries.pageTryOpen("table", T + 29 * MIN)).toBe(true);
    expect(tries.pageTryOpen("table", T + 30 * MIN)).toBe(false);
    expect(tries.pageTryOpen("sort-by-ear", T + 30 * MIN)).toBe(true);
  });

  it("stays spent after a relaunch, and when the clock is set back", async () => {
    require("../pageTries").spendPageTry("sort-by-ear", T);
    await Promise.resolve();
    jest.resetModules();
    const again = require("../pageTries");
    await again.loadPageTries();
    expect(again.pageTryOpen("sort-by-ear", T + 60 * MIN)).toBe(false);
    expect(again.pageTryOpen("sort-by-ear", T - 60 * MIN)).toBe(false);
    expect(again.pageTryOpen("table", T)).toBe(true);
  });

  it("only knows its own pages, and reads nonsense as a try unspent", async () => {
    mockStore.set("songnook.pageTries", "not json");
    const tries = require("../pageTries");
    await tries.loadPageTries();
    expect(tries.pageTryOpen("table", T)).toBe(true);
    expect(tries.isTryPage("places")).toBe(false);
  });
});
