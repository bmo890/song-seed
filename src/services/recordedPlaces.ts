import { AppState } from "react-native";
import { requireOptionalNativeModule } from "expo";
import { hasProAccess } from "../domain/entitlements";
import { placeFromAddress } from "../domain/places";
import { usePlacePrefsStore } from "../state/usePlacePrefsStore";
import { useStore } from "../state/useStore";
import type { RecordedPlace } from "../types";

/**
 * Reads where a take is being made (domain/places). One rough fix as a recording
 * starts, never before and never while nothing records. Every failure is silent: no
 * permission, no signal or no name means the take simply has no place, and recording
 * never waits for any of it.
 */
type LocationModule = typeof import("expo-location");
type Fix = { latitude: number; longitude: number; accuracyM: number | null };

/** The recorder's first moments belong to the recorder. */
const AFTER_START_MS = 1200;
const FIX_TIMEOUT_MS = 20_000;
const NAME_TIMEOUT_MS = 10_000;
/** A fix this fresh and this close says where we are without asking again. */
const RECENT_FIX = { maxAge: 10 * 60_000, requiredAccuracy: 300 };
/** Recorded offline: the name is asked for again when the app comes back, for a day. */
const KEEP_TRYING_MS = 24 * 60 * 60_000;

let locationModule: LocationModule | null | undefined;

/** Older builds carry no location code: there the feature isn't shown. */
function location(): LocationModule | null {
  if (locationModule === undefined) {
    locationModule = requireOptionalNativeModule("ExpoLocation")
      ? (require("expo-location") as LocationModule)
      : null;
  }
  return locationModule;
}

export function canKeepPlaces(): boolean {
  return location() != null;
}

export type PlacePermission = "granted" | "denied" | "blocked";

/** Asks once through the system; "blocked" = only the phone's Settings can change it. */
export async function askForPlaces(): Promise<PlacePermission> {
  const module = location();
  if (!module) return "blocked";
  const answer = await module.requestForegroundPermissionsAsync();
  return answer.granted ? "granted" : answer.canAskAgain ? "denied" : "blocked";
}

export async function placesAllowed(): Promise<boolean> {
  const module = location();
  if (!module) return false;
  return (await module.getForegroundPermissionsAsync()).granted;
}

function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise
      .catch(() => null)
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      });
  });
}

async function readFix(module: LocationModule): Promise<Fix | null> {
  const recent = await within(module.getLastKnownPositionAsync(RECENT_FIX), 2000);
  const position =
    recent ??
    (await within(
      // Never the "improve accuracy" dialog in the middle of a take.
      module.getCurrentPositionAsync({ accuracy: module.Accuracy.Balanced, mayShowUserSettingsDialog: false }),
      FIX_TIMEOUT_MS
    ));
  if (!position) return null;
  const { latitude, longitude, accuracy } = position.coords;
  return { latitude, longitude, accuracyM: accuracy };
}

/** Undefined = couldn't ask (offline); null = asked, and it has no name. */
async function nameOf(module: LocationModule, fix: Fix): Promise<RecordedPlace | null | undefined> {
  const found = await within(
    module.reverseGeocodeAsync({ latitude: fix.latitude, longitude: fix.longitude }),
    NAME_TIMEOUT_MS
  );
  return found ? placeFromAddress(found[0], fix.accuracyM) : undefined;
}

let current: { takeStartedAt: number; fix: Promise<Fix | null> } | null = null;

/** A take has started: read where, a moment later. Coming back to a take already
 *  running (the recorder was minimised, or paused) reads nothing twice. */
export function notePlaceForTake(takeStartedAt: number): void {
  if (current?.takeStartedAt === takeStartedAt) return;
  current = null;
  const module = location();
  if (!module || !usePlacePrefsStore.getState().keepPlaces || !hasProAccess("places")) return;
  const fix = (async () => {
    await new Promise((resolve) => setTimeout(resolve, AFTER_START_MS));
    if (!(await placesAllowed())) return null;
    return readFix(module);
  })().catch(() => null);
  current = { takeStartedAt, fix };
}

/** The take is saved as this clip: it gets the place it was started at, once known. */
export function keepPlaceWithClip(clipId: string): void {
  const reading = current?.fix;
  current = null;
  const module = location();
  if (!reading || !module) return;
  void reading.then((fix) => (fix ? settle(module, { clipId, fix, since: Date.now() }) : undefined));
}

// Positions wait here for a name, in memory only: they are never written down.
type Waiting = { clipId: string; fix: Fix; since: number };
let waiting: Waiting[] = [];

async function settle(module: LocationModule, item: Waiting): Promise<void> {
  const place = await nameOf(module, item.fix);
  if (place) useStore.getState().setClipPlace(item.clipId, place);
  else if (place === undefined && Date.now() - item.since < KEEP_TRYING_MS) waiting.push(item);
}

export function startPlaceNaming(): () => void {
  const subscription = AppState.addEventListener("change", (state) => {
    const module = location();
    if (state !== "active" || waiting.length === 0 || !module) return;
    const items = waiting;
    waiting = [];
    // One at a time: the phone's name service refuses bursts.
    void (async () => {
      for (const item of items) await settle(module, item);
    })();
  });
  return () => subscription.remove();
}
