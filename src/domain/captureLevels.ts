type CapturePoint = { dB: number; amplitude: number; samples?: number };

const levelOf = (point: CapturePoint) =>
  Number.isFinite(point.dB) ? point.dB : point.amplitude > 0 ? 20 * Math.log10(point.amplitude) : -60;

/**
 * The levels of a finished take, evenly spaced over what was kept of it.
 *
 * The recorder's points are not all as long as asked: each delivery ends in a short one, so
 * counting them as 75 ms each left up to half of a cut count-in in the picture and drew
 * everything after it late (2026-12-30). Each says how many samples it holds; that places it.
 */
export function levelsOverTime(
  points: readonly CapturePoint[],
  segmentMs: number,
  rawDurationMs: number,
  headMs: number
): number[] {
  let total = 0;
  for (const point of points) total += point.samples && point.samples > 0 ? point.samples : NaN;
  if (!(total > 0) || !(rawDurationMs > headMs)) {
    return points.slice(headMs > 0 ? Math.round(headMs / segmentMs) : 0).map(levelOf);
  }
  const msPerSample = rawDurationMs / total;
  const count = Math.max(1, Math.round((rawDurationMs - headMs) / segmentMs));
  const slotMs = (rawDurationMs - headMs) / count;
  const energy = new Array<number>(count).fill(0);
  const covered = new Array<number>(count).fill(0);
  let at = -headMs;
  for (const point of points) {
    const end = at + (point.samples ?? 0) * msPerSample;
    const power = Math.pow(10, levelOf(point) / 10);
    for (let slot = Math.max(0, Math.floor(at / slotMs)); slot < count && slot * slotMs < end; slot += 1) {
      const shared = Math.min(end, (slot + 1) * slotMs) - Math.max(at, slot * slotMs);
      if (shared <= 0) continue;
      energy[slot] += power * shared;
      covered[slot] += shared;
    }
    at = end;
  }
  return energy.map((sum, slot) => (covered[slot] > 0 && sum > 0 ? 10 * Math.log10(sum / covered[slot]) : -60));
}
