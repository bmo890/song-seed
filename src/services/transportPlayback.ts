import { Platform } from "react-native";
import { activatePlaybackAudioSession } from "./audioSession";
import { persistLog } from "./persistLog";
import { cancelActiveWaveformDecode } from "./waveformAnalysis";

type TransportPlaybackStatus = {
    duration?: number;
    currentTime?: number;
};

type MaybePromise<T> = T | Promise<T>;

type TransportAudioPlayer = {
    pause: () => MaybePromise<void>;
    play: () => MaybePromise<void>;
    seekTo: (seconds: number) => MaybePromise<void>;
    /** The source it holds now is ready to be heard. */
    isLoaded?: boolean;
    replace: (source: { uri: string }) => MaybePromise<void>;
};

type ActivateAndPlayOptions = {
    onRestartFromEnd?: () => MaybePromise<void>;
    /** Asked again once the session is ready: a pause pressed meanwhile holds. */
    shouldStillPlay?: () => boolean;
    /** The place was just chosen (a swap): near the end is not a wish to start over. */
    keepPlace?: boolean;
};

type ReplacePlaybackSourceOptions = {
    seekToStart?: boolean;
    /** Asked again once the new source is ready: a pause pressed meanwhile holds. */
    shouldStillPlay?: () => boolean;
};

const SOURCE_READY_BOUND_MS = 2000;
const SOURCE_READY_POLL_MS = 15;

/**
 * iOS swaps sources about a tenth of a second after it is asked to. A play in that
 * moment reaches the clip that has just finished, which stops at its own end and
 * leaves the new one paused: a queue that never carried on (2026-12-29). So a play
 * after a swap waits for the new source. Bounded: a source that never reports ready
 * is played anyway, as before. Android queues the play itself.
 */
export async function waitForSwappedSource(player: Pick<TransportAudioPlayer, "isLoaded">) {
    if (Platform.OS !== "ios") return;
    const deadline = Date.now() + SOURCE_READY_BOUND_MS;
    while (player.isLoaded === false && Date.now() < deadline) {
        await new Promise<void>((resolve) => setTimeout(resolve, SOURCE_READY_POLL_MS));
    }
}

export function readPlaybackTimingMs(
    status: TransportPlaybackStatus,
    durationOverrideMs = 0,
    positionOverrideMs = 0
) {
    const durationMs = durationOverrideMs || Math.round((status.duration ?? 0) * 1000);
    const positionMs = positionOverrideMs || Math.round((status.currentTime ?? 0) * 1000);
    return { durationMs, positionMs };
}

export function isPlaybackNearEnd(positionMs: number, durationMs: number, thresholdMs = 250) {
    return durationMs > 0 && positionMs >= durationMs - thresholdMs;
}

export async function activateAndPlay(
    player: Pick<TransportAudioPlayer, "play" | "seekTo">,
    status: TransportPlaybackStatus,
    durationOverrideMs = 0,
    positionOverrideMs = 0,
    options: ActivateAndPlayOptions = {}
) {
    const { durationMs, positionMs } = readPlaybackTimingMs(status, durationOverrideMs, positionOverrideMs);
    const shouldRestartFromEnd = !options.keepPlace && isPlaybackNearEnd(positionMs, durationMs);

    // Playback is starting: synchronously preempt any background waveform decode
    // BEFORE the engine round-trips — an in-flight decode on the shared codec pool
    // is what made fresh clips "play a second then pause". Centralized here so every
    // play entry point (full player, inline players, region previews) is covered.
    cancelActiveWaveformDecode();
    const askedAt = Date.now();
    await activatePlaybackAudioSession();
    const waitedMs = Date.now() - askedAt;
    if (waitedMs > 700) persistLog("play.slow", `${waitedMs}ms before play`);
    if (options.shouldStillPlay && !options.shouldStillPlay()) return { restartedFromEnd: false };
    if (shouldRestartFromEnd) {
        await player.seekTo(0);
        await options.onRestartFromEnd?.();
    }
    await player.play();

    return { restartedFromEnd: shouldRestartFromEnd };
}

export async function replacePlaybackSource(
    player: TransportAudioPlayer,
    audioUri: string,
    autoPlay = false,
    options: ReplacePlaybackSourceOptions = {}
) {
    const seekToStart = options.seekToStart ?? true;

    // Same preemption as activateAndPlay: a source swap is an acute engine-load
    // window and must not share the codec with a background decode.
    cancelActiveWaveformDecode();
    await activatePlaybackAudioSession();
    await player.replace({ uri: audioUri });
    if (seekToStart) {
        await player.seekTo(0);
    }
    if (autoPlay) {
        await waitForSwappedSource(player);
        if (options.shouldStillPlay?.() ?? true) await player.play();
        return;
    }
    await player.pause();
}
