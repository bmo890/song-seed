import AsyncStorage from "@react-native-async-storage/async-storage";
import { delayFromLineUp, parseMicDelays, rememberedDelayMs, withMeasuredDelay, type MicDelays } from "../domain/micDelay";
import { persistLog } from "./persistLog";

/** This phone's own: never in a backup, a share or an archive. */
const KEY = "songnook.micDelay";
let delays: MicDelays | null = null;

async function load(): Promise<MicDelays> {
  if (!delays) {
    const stored = parseMicDelays(await AsyncStorage.getItem(KEY).catch(() => null));
    delays ??= stored;
  }
  return delays;
}

export async function getMicDelayMs(route: string | null): Promise<number> {
  return rememberedDelayMs(await load(), route);
}

export async function rememberMicDelay(route: string | null, ms: number): Promise<void> {
  const before = await load();
  delays = withMeasuredDelay(delays ?? before, route, ms);
  if (delays !== before) await AsyncStorage.setItem(KEY, JSON.stringify(delays)).catch(() => {});
}

/** Headphone layers placed since the app opened: what was assumed and what was measured. */
const placed = new Map<string, { route: string | null; delayMs: number; lagMs: number; strength: number }>();

export function notePlacedLayer(
  stemId: string,
  facts: { route: string | null; delayMs: number; lagMs: number; strength: number }
) {
  placed.set(stemId, facts);
}

/** Line up was left: if the ear bore the measurement out, the next layer starts from there. */
export async function learnFromLineUp(stemId: string, recordedMs: number, leftMs: number): Promise<void> {
  const facts = placed.get(stemId);
  if (!facts) return;
  const delayMs = delayFromLineUp(facts, recordedMs - leftMs);
  if (delayMs == null) return;
  placed.delete(stemId);
  await rememberMicDelay(facts.route, delayMs);
  persistLog("record.timing", `mic delay learned from line up: ${delayMs}ms (${facts.route ?? "no route"})`);
}
