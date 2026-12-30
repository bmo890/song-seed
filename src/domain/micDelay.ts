/**
 * How late this phone hears the singer: the part of a layer's lateness no phone reports
 * (founder, 2026-12-30: headphone layers late, "in unknown" in every log). When a layer has
 * the song in it, layerSelfAlignment measures it; on headphones there is nothing to measure,
 * so what was measured before, on the same kind of output, is used instead.
 */
export type MicDelays = Record<string, number[]>;

const KEEP = 5;
/** Outside this it was a bad match or a different fault, not a microphone. */
const MIN_MS = -40;
const MAX_MS = 200;

/** A Bluetooth headset has its own calibration, and its delay changes with every connection. */
const remembers = (route: string | null): route is string =>
  !!route && route !== "unknown" && !/bluetooth/i.test(route);

export function withMeasuredDelay(delays: MicDelays, route: string | null, ms: number): MicDelays {
  if (!remembers(route) || !Number.isFinite(ms) || ms < MIN_MS || ms > MAX_MS) return delays;
  return { ...delays, [route]: [...(delays[route] ?? []), Math.round(ms)].slice(-KEEP) };
}

/** The middle of the last few measurements; 0 when there are none. */
export function rememberedDelayMs(delays: MicDelays, route: string | null): number {
  if (!remembers(route)) return 0;
  const sorted = [...(delays[route] ?? [])].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : 0;
}

export function parseMicDelays(raw: string | null): MicDelays {
  if (!raw) return {};
  try {
    const stored: unknown = JSON.parse(raw);
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
    let delays: MicDelays = {};
    for (const [route, list] of Object.entries(stored)) {
      if (!Array.isArray(list)) continue;
      for (const ms of list) if (typeof ms === "number") delays = withMeasuredDelay(delays, route, ms);
    }
    return delays;
  } catch {
    return {};
  }
}
