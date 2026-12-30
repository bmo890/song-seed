import AsyncStorage from "@react-native-async-storage/async-storage";
import { parseMicDelays, rememberedDelayMs, withMeasuredDelay, type MicDelays } from "../domain/micDelay";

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
