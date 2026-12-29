jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock")
);
jest.mock("../state/useStore", () => ({ useStore: { getState: () => ({ workspaces: [] }) } }));
jest.mock("../i18n/instance", () => ({ i18n: { t: (key: string) => key } }));
jest.mock("../services/freeMonthClock", () => ({ readDurable: async () => null, writeDurable: async () => undefined }));
const mockToast = jest.fn();
jest.mock("../components/common/toastStore", () => ({ toast: (message: string) => mockToast(message) }));

const T = 1_800_000_000_000;

describe("Table sort and Sort by ear without Pro", () => {
  beforeEach(() => {
    jest.resetModules();
    mockToast.mockClear();
    jest.useFakeTimers({ now: T });
  });
  afterEach(() => jest.useRealTimers());

  it("open once, say so once, and then the Pro page answers", () => {
    const { ensureProOrTry } = require("../components/common/proUpsell");
    expect(ensureProOrTry("table")).toBe(true);
    expect(ensureProOrTry("table")).toBe(true);
    expect(mockToast.mock.calls).toEqual([["pro.freeTry"]]);
    jest.setSystemTime(T + 31 * 60_000);
    expect(ensureProOrTry("table")).toBe(false);
    expect(ensureProOrTry("sort-by-ear")).toBe(true);
  });

  it("spend nothing in the free month or with Pro", () => {
    const { ensureProOrTry } = require("../components/common/proUpsell");
    const { setPurchaseFreeAccess } = require("../domain/entitlements");
    setPurchaseFreeAccess({ freeMonthEndsAt: T + 60 * 60_000, founding: false });
    expect(ensureProOrTry("table")).toBe(true);
    expect(mockToast).not.toHaveBeenCalled();
    jest.setSystemTime(T + 2 * 60 * 60_000);
    // The month is over: the try is still there.
    expect(ensureProOrTry("table")).toBe(true);
    expect(mockToast).toHaveBeenCalledTimes(1);
  });
});
