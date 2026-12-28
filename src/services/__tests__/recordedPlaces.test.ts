const mockLocation = {
  Accuracy: { Balanced: 3 },
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getLastKnownPositionAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  reverseGeocodeAsync: jest.fn(),
};
const mockSetClipPlace = jest.fn();
const mockPrefs = { keepPlaces: true };
let mockPro = true;
let mockOnAppState: (state: string) => void = () => {};

jest.mock("expo", () => ({ requireOptionalNativeModule: () => ({}) }));
jest.mock("expo-location", () => mockLocation);
jest.mock("react-native", () => ({
  AppState: { addEventListener: (_: string, listener: (state: string) => void) => ((mockOnAppState = listener), { remove: jest.fn() }) },
}));
jest.mock("../../domain/entitlements", () => ({ hasProAccess: () => mockPro }));
jest.mock("../../state/usePlacePrefsStore", () => ({ usePlacePrefsStore: { getState: () => mockPrefs } }));
jest.mock("../../state/useStore", () => ({ useStore: { getState: () => ({ setClipPlace: mockSetClipPlace }) } }));

import { keepPlaceWithClip, notePlaceForTake, startPlaceNaming } from "../recordedPlaces";

const position = { coords: { latitude: 32.05, longitude: 34.77, accuracy: 40 } };
const address = [{ district: "Florentin", city: "Tel Aviv" }];
let take = 1;

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockPrefs.keepPlaces = true;
  mockPro = true;
  mockLocation.getForegroundPermissionsAsync.mockResolvedValue({ granted: true });
  mockLocation.getLastKnownPositionAsync.mockResolvedValue(null);
  mockLocation.getCurrentPositionAsync.mockResolvedValue(position);
  mockLocation.reverseGeocodeAsync.mockResolvedValue(address);
});
afterEach(() => jest.useRealTimers());

const settle = () => jest.advanceTimersByTimeAsync(40_000);

it("gives the saved clip the name of where it was started", async () => {
  notePlaceForTake(take++);
  expect(mockLocation.getCurrentPositionAsync).not.toHaveBeenCalled();
  keepPlaceWithClip("clip-1");
  await settle();
  expect(mockSetClipPlace).toHaveBeenCalledWith("clip-1", { area: "Florentin", city: "Tel Aviv" });
});

it("reads one fix per take, however often the recorder comes back", async () => {
  const id = take++;
  notePlaceForTake(id);
  await settle();
  notePlaceForTake(id);
  await settle();
  expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
});

it("never asks where you are when off, without Pro, or without permission", async () => {
  mockPrefs.keepPlaces = false;
  notePlaceForTake(take++);
  keepPlaceWithClip("clip-off");
  mockPrefs.keepPlaces = true;
  mockPro = false;
  notePlaceForTake(take++);
  keepPlaceWithClip("clip-free");
  await settle();
  expect(mockLocation.getForegroundPermissionsAsync).not.toHaveBeenCalled();
  mockPro = true;
  mockLocation.getForegroundPermissionsAsync.mockResolvedValue({ granted: false });
  notePlaceForTake(take++);
  keepPlaceWithClip("clip-denied");
  await settle();
  expect(mockLocation.getCurrentPositionAsync).not.toHaveBeenCalled();
  expect(mockLocation.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(mockSetClipPlace).not.toHaveBeenCalled();
});

it("lets a take go without a place when the phone can't find itself", async () => {
  mockLocation.getCurrentPositionAsync.mockRejectedValue(new Error("location off"));
  notePlaceForTake(take++);
  keepPlaceWithClip("clip-lost");
  await settle();
  expect(mockSetClipPlace).not.toHaveBeenCalled();
});

it("asks for the name again on return when it was recorded offline", async () => {
  const stop = startPlaceNaming();
  mockLocation.reverseGeocodeAsync.mockRejectedValueOnce(new Error("offline"));
  notePlaceForTake(take++);
  keepPlaceWithClip("clip-offline");
  await settle();
  expect(mockSetClipPlace).not.toHaveBeenCalled();
  mockOnAppState("active");
  await settle();
  expect(mockSetClipPlace).toHaveBeenCalledWith("clip-offline", { area: "Florentin", city: "Tel Aviv" });
  mockOnAppState("active");
  await settle();
  expect(mockSetClipPlace).toHaveBeenCalledTimes(1);
  stop();
});
