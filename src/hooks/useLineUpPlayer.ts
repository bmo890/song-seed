import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import { useFrameCallback, useSharedValue, type SharedValue } from "react-native-reanimated";
import type { LineUpMixPart } from "../domain/lineUpMix";
import { deleteLineUpPreview, writeLineUpPreview } from "../services/lineUpPreview";
import { persistLog } from "../services/persistLog";

const POLL_MS = 80;
const LOAD_WITHIN_MS = 3000;
/** Past this the clock was wrong, not just a little early or late. */
const JUMP_MS = 60;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Line up's own player (2026-12-30). It plays a light mix of the song and the layer, made
 * in memory after each move (domain/lineUpMix); the one before keeps sounding until the
 * new one is loaded and in place, so moving a layer never stops the music for a render.
 */
export function useLineUpPlayer({
  parts,
  lengthMs,
  startMs,
  playWhenReady,
}: {
  /** Null until the sounds are in memory. A new array is a new mix. */
  parts: LineUpMixPart[] | null;
  lengthMs: number;
  startMs: number;
  playWhenReady: boolean;
}): {
  progress: SharedValue<number>;
  durationMs: number;
  isPlaying: boolean;
  isWorking: boolean;
  /** Its first mix is in place: until then there is nothing here to play. */
  isReady: boolean;
  failed: boolean;
  play: () => Promise<void>;
  pause: () => Promise<void>;
  seekTo: (ms: number) => Promise<void>;
} {
  const progress = useSharedValue(startMs / lengthMs);
  const running = useSharedValue(false);
  const anchor = useSharedValue({ ms: startMs, at: 0 });
  const current = useRef<{ player: AudioPlayer; uri: string } | null>(null);
  const wantsPlay = useRef(playWhenReady);
  const placeMs = useRef(startMs);
  const alive = useRef(true);
  const seeking = useRef(0);
  const [isPlaying, setIsPlaying] = useState(playWhenReady);
  const [isWorking, setIsWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [isReady, setIsReady] = useState(false);

  useFrameCallback(() => {
    if (!running.value) return;
    const ms = anchor.value.ms + Date.now() - anchor.value.at;
    progress.value = Math.max(0, Math.min(1, ms / lengthMs));
  });

  const hold = useCallback(
    (ms: number) => {
      placeMs.current = ms;
      running.value = false;
      anchor.value = { ms, at: Date.now() };
      progress.value = ms / lengthMs;
    },
    [anchor, lengthMs, progress, running]
  );

  // The player says where it is a few times a second; the picture runs on between.
  const guess = useRef<{ ms: number; at: number } | null>(null);
  useEffect(() => {
    if (!isPlaying) return;
    const timer = setInterval(() => {
      const player = current.current?.player;
      if (!player || !wantsPlay.current || seeking.current > 0) return;
      const ms = player.currentTime * 1000;
      const now = Date.now();
      if (ms >= lengthMs - 60) {
        wantsPlay.current = false;
        player.pause();
        guess.current = null;
        hold(lengthMs);
        setIsPlaying(false);
        return;
      }
      if (!player.playing) return;
      if (!guess.current) {
        // Until it moves it hasn't started, whatever it says.
        if (ms <= placeMs.current + 5 || ms > placeMs.current + 1500) return;
        guess.current = { ms, at: now };
      } else {
        const expected = guess.current.ms + now - guess.current.at;
        const off = ms - expected;
        guess.current = { ms: Math.abs(off) > JUMP_MS ? ms : expected + off * 0.2, at: now };
      }
      placeMs.current = guess.current.ms;
      anchor.value = guess.current;
      running.value = true;
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [anchor, hold, isPlaying, lengthMs, running]);

  const drop = useCallback((held: { player: AudioPlayer; uri: string } | null) => {
    if (!held) return;
    try {
      held.player.pause();
      held.player.remove();
    } catch {
      // Already released.
    }
    deleteLineUpPreview(held.uri);
  }, []);

  useEffect(() => {
    if (!parts) return;
    let stale = false;
    setIsWorking(true);
    const askedAt = Date.now();
    const make = async () => {
      const uri = await writeLineUpPreview(parts, lengthMs, () => stale);
      if (!uri) return;
      const next = { uri, player: createAudioPlayer({ uri }, { updateInterval: 500 }) };
      const until = Date.now() + LOAD_WITHIN_MS;
      while (!next.player.isLoaded && Date.now() < until && !stale) await wait(10);
      if (stale || !next.player.isLoaded) {
        drop(next);
        if (!stale) throw new Error("the preview did not load");
        return;
      }
      const before = current.current;
      if (before && wantsPlay.current && guess.current) placeMs.current = before.player.currentTime * 1000;
      const at = placeMs.current;
      before?.player.pause();
      guess.current = null;
      hold(at);
      current.current = next;
      await next.player.seekTo(at / 1000);
      drop(before);
      if (alive.current) setIsReady(true);
      const tookMs = Date.now() - askedAt;
      if (tookMs > 700) persistLog("lineup.preview", `slow: ${tookMs}ms for ${Math.round(lengthMs / 1000)}s`);
      if (alive.current && current.current === next && wantsPlay.current) next.player.play();
    };
    make()
      .catch((error) => {
        persistLog("lineup.preview", `failed: ${error instanceof Error ? error.message : String(error)}`);
        if (!stale) setFailed(true);
      })
      .finally(() => {
        if (!stale) setIsWorking(false);
      });
    return () => {
      stale = true;
    };
  }, [drop, hold, lengthMs, parts]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      drop(current.current);
      current.current = null;
    };
  }, [drop]);

  const play = useCallback(async () => {
    wantsPlay.current = true;
    setIsPlaying(true);
    guess.current = null;
    current.current?.player.play();
  }, []);
  const pause = useCallback(async () => {
    wantsPlay.current = false;
    setIsPlaying(false);
    const player = current.current?.player;
    player?.pause();
    hold(guess.current && player ? player.currentTime * 1000 : placeMs.current);
    guess.current = null;
  }, [hold]);
  const seekTo = useCallback(
    async (ms: number) => {
      const to = Math.max(0, Math.min(lengthMs, ms));
      guess.current = null;
      hold(to);
      seeking.current += 1;
      try {
        await current.current?.player.seekTo(to / 1000);
      } finally {
        seeking.current -= 1;
      }
    },
    [hold, lengthMs]
  );

  return useMemo(
    () => ({ progress, durationMs: lengthMs, isPlaying, isWorking, isReady, failed, play, pause, seekTo }),
    [failed, isPlaying, isReady, isWorking, lengthMs, pause, play, progress, seekTo]
  );
}
