let mockAccess = false;
let mockKind = "project";
let mockPhoto: { uri: string; thumbUri: string } | undefined;
const mockUpsell = jest.fn();
const mockPick = jest.fn(async () => null);
const mockOpenSheet = jest.fn();
const mockSetCover = jest.fn(() => true);
const mockSetPhoto = jest.fn(() => true);
jest.mock("../../domain/entitlements", () => ({ hasProAccess: () => mockAccess }));
jest.mock("../../components/common/proUpsell", () => ({
  ensurePro: (feature: string) => {
    if (!mockAccess) mockUpsell(feature);
    return mockAccess;
  },
}));
jest.mock("../../components/common/AppAlert", () => ({ AppAlert: { error: jest.fn() } }));
jest.mock("../../components/common/toastStore", () => ({ toast: jest.fn() }));
jest.mock("../../design/haptics", () => ({ haptic: { success: jest.fn() } }));
jest.mock("../../design/motion", () => ({ durations: { sheetExit: 10, base: 10 } }));
jest.mock("../../domain/ideaPhoto", () => ({ ideaPhotoUris: () => [] }));
jest.mock("../../i18n/instance", () => ({ i18n: { t: (key: string) => key } }));
jest.mock("../../state/actions", () => ({ appActions: { setIdeaPhoto: mockSetPhoto, setCollectionPhoto: mockSetPhoto } }));
jest.mock("../../state/librarySelectors", () => ({ findIdeaInLibrary: () => ({ id: "a", kind: mockKind, photo: mockPhoto }) }));
jest.mock("../../domain/itemLocator", () => ({ locateCollection: () => ({ collection: { id: "c", photo: mockPhoto } }) }));
jest.mock("../../state/useIdeaPhotoStore", () => ({ useIdeaPhotoStore: { getState: () => ({ open: mockOpenSheet }) } }));
jest.mock("../../state/useStore", () => ({ useStore: { getState: () => ({ workspaces: [], setCollectionCover: mockSetCover }) } }));
jest.mock("../ideaPhotos", () => ({ pickPhotoFile: mockPick }));
jest.mock("../managedMedia", () => ({}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const actions = require("../ideaPhotoActions") as typeof import("../ideaPhotoActions");

// Photos are free (founder, 2026-12-29: `pro: false` in proCatalog). The gate stays wired,
// as with stereo, and these hold it to the table's answer: nothing opens past a "no".
describe("the photo gate obeys the Pro table", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockAccess = false;
    mockKind = "project";
    mockPhoto = undefined;
  });
  afterEach(() => jest.useRealTimers());

  it("opens the Pro page instead of the gallery without Pro", () => {
    actions.openIdeaPhoto("a");
    jest.runAllTimers();
    expect(mockUpsell).toHaveBeenCalledWith("idea-photo");
    expect(mockPick).not.toHaveBeenCalled();
  });

  it("opens the gallery with Pro", () => {
    mockAccess = true;
    actions.openIdeaPhoto("a");
    jest.runAllTimers();
    expect(mockUpsell).not.toHaveBeenCalled();
    expect(mockPick).toHaveBeenCalled();
  });

  it("shows and removes a photo that is there without Pro, and asks before a change", () => {
    mockPhoto = { uri: "p", thumbUri: "t" };
    actions.openIdeaPhoto("a");
    actions.removePhotoFromIdea("a");
    expect(mockOpenSheet).toHaveBeenCalledWith({ kind: "idea", id: "a" });
    expect(mockSetPhoto).toHaveBeenCalledWith("a", undefined);
    expect(mockUpsell).not.toHaveBeenCalled();
    expect(actions.mayChangePhoto()).toBe(false);
    jest.runAllTimers();
    expect(mockUpsell).toHaveBeenCalledWith("idea-photo");
  });

  it("gives a loose clip none, but an old one can still be seen and removed", async () => {
    mockAccess = true;
    mockKind = "clip";
    actions.openIdeaPhoto("a");
    jest.runAllTimers();
    expect(await actions.choosePhotoForIdea("a")).toBe(false);
    expect(mockPick).not.toHaveBeenCalled();
    mockPhoto = { uri: "p", thumbUri: "t" };
    actions.openIdeaPhoto("a");
    actions.removePhotoFromIdea("a");
    expect(mockOpenSheet).toHaveBeenCalledWith({ kind: "idea", id: "a" });
    expect(mockSetPhoto).toHaveBeenCalledWith("a", undefined);
  });

  it("opens a collection's cover sheet with or without a photo: it always has a cover", () => {
    actions.openCollectionCover("c");
    jest.runAllTimers();
    expect(mockOpenSheet).toHaveBeenCalledWith({ kind: "collection", id: "c" });
    expect(mockPick).not.toHaveBeenCalled();
    expect(mockUpsell).not.toHaveBeenCalled();
  });

  it("puts a built-in cover in the place of the person's photo", () => {
    actions.chooseCover("c", "glow");
    expect(mockSetCover).toHaveBeenCalledWith("c", "glow");
    expect(mockSetPhoto).not.toHaveBeenCalled();
    mockPhoto = { uri: "p", thumbUri: "t" };
    actions.chooseCover("c", "waves");
    expect(mockSetPhoto).toHaveBeenCalledWith("c", undefined);
  });
});
