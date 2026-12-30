import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { I18nManager, Modal, Platform, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type TextStyle } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import Animated, {
  runOnJS,
  useAnimatedProps,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useTranslation } from "react-i18next";
import { buildGridRulerModel } from "../../../domain/gridRuler";
import { lineUpWaveFromStored, type LineUpWave } from "../../../domain/lineUpWave";
import { clampClipOverdubStemOffsetMs } from "../../../domain/overdub";
import type { LineUpMixPart, LineUpSound } from "../../../domain/lineUpMix";
import type { LineUpMixPlan } from "../../../domain/overdub";
import { useLineUpPlayer } from "../../../hooks/useLineUpPlayer";
import type { NativeMixedRenderInput } from "../../../../modules/songnook-pitch-shift";
import { measureLineUpAudio, readLineUpAudio } from "../../../services/lineUpWaves";
import { renderSoloMixFile } from "../../../services/soloMix";
import { persistLog } from "../../../services/persistLog";
import { learnFromLineUp } from "../../../services/micDelay";
import type { RecordingGrid } from "../../../types";
import { signedNumberText } from "../../../i18n/direction";
import { colors, radii, spacing, text as textTokens } from "../../../design/tokens";
import { durations } from "../../../design/motion";
import { haptic } from "../../../design/haptics";
import { ModalDialogLayer } from "../../common/AppDialog";
import { Button } from "../../common/Button";
import { IconButton } from "../../common/IconButton";
import { InkKey, inkKeyColor } from "../../common/InkKey";
import { ModalGestureRoot } from "../../common/ModalGestureRoot";
import { Press } from "../../common/Press";
import { SegmentedControl } from "../../common/SegmentedControl";
import { Spinner } from "../../common/Spinner";
import { LineUpMap, LineUpStage, type LineUpHear, type LineUpRange, type LineUpView } from "./LineUpStage";
import type { BenchStemEntry } from "./PlayerLayersBench";

/**
 * Line up (founder, 2026-12-30): a layer placed against its song on a page of its own.
 * The strip in the layer's sheet was too small to tell what was what: here the two are
 * apart, close enough to see single notes, and Match brings any spot of the layer to any
 * spot of the song.
 *
 * It plays a light mix of its own, made in memory after each move (useLineUpPlayer), so a
 * layer can be moved as freely as the finger likes; the take's real mix is made once, when
 * the layer settles or the page closes. Audio it can't hold in memory (over 15 minutes) falls
 * back to the main transport, whose mix is rendered again after each move.
 */

/** The player's transport, as this page needs it. */
export type LineUpTransport = {
  /** 0..1 of `durationMs`, drawn by the reel: the one playhead. */
  progress: SharedValue<number>;
  durationMs: number;
  isPlaying: boolean;
  play: () => Promise<void>;
  pause: () => Promise<void>;
  seekTo: (ms: number) => Promise<void>;
};

const OPENING_SPAN_MS = 3600;
/** The real mix waits this long after the last move. */
const SETTLE_MS = 2500;
/** Android's renderer looks this far ahead for peaks, so what it makes comes out this late. */
const RENDER_LAG_MS = Platform.OS === "android" ? 5 : 0;
const STEPS = [-10, -1, 1, 10] as const;
/** The picture waits this long for the player to reach a new spot before following again. */
const ARRIVE_WITHIN_MS = 1500;
const ARRIVED_MS = 90;

type LiveTextInputProps = TextInputProps & { text?: string };
const AnimatedTextInput = Animated.createAnimatedComponent(
  TextInput as unknown as React.ComponentType<LiveTextInputProps>
);
Animated.addWhitelistedNativeProps({ text: true });

/** A line of text written from the UI thread, so a number can follow a finger. */
function LiveText({ value, style }: { value: SharedValue<string>; style: StyleProp<TextStyle> }) {
  const [first] = useState(() => value.value);
  const animatedProps = useAnimatedProps<LiveTextInputProps>(() => ({ text: value.value }));
  return (
    <AnimatedTextInput
      animatedProps={animatedProps}
      defaultValue={first}
      editable={false}
      pointerEvents="none"
      underlineColorAndroid="transparent"
      allowFontScaling={false}
      style={[styles.live, style]}
    />
  );
}

type Props = {
  visible: boolean;
  stem: BenchStemEntry;
  songAudioUri: string | null;
  songDurationMs: number;
  songPeaks?: number[];
  grid?: RecordingGrid | null;
  /** Where the layer was recorded: what "as recorded" and Reset mean. */
  recordedAtMs: number;
  transport: LineUpTransport;
  mixPlan: LineUpMixPlan | null;
  /** A new mix is on its way. */
  isRendering: boolean;
  hear: LineUpHear;
  onHear: (hear: LineUpHear) => void;
  onNudge: (stemId: string, deltaMs: number, settleMs?: number) => void;
  /** The layer is where it stays: make the real mix now. */
  onSettle: () => void;
  onClose: () => void;
};
type InnerProps = Props & { closeRef: React.RefObject<() => void> };

export function LineUpPage(props: Props) {
  // The way out hands the place back to the player, whichever way it is taken.
  const closeRef = useRef(props.onClose);
  return (
    <Modal visible={props.visible} animationType="slide" onRequestClose={() => closeRef.current()}>
      <ModalGestureRoot>
        <SafeAreaProvider>
          <LineUp {...props} closeRef={closeRef} />
        </SafeAreaProvider>
      </ModalGestureRoot>
      <ModalDialogLayer active={props.visible} />
    </Modal>
  );
}

/** The stored wave at once, the measured one as soon as it is ready. */
function useLineUpAudio(audioUri: string | null, durationMs: number, stored: number[] | undefined) {
  const [measured, setMeasured] = useState<{ uri: string; wave: LineUpWave | null; sound: LineUpSound | null } | null>(null);
  useEffect(() => {
    if (!audioUri) return;
    let gone = false;
    void readLineUpAudio(audioUri, durationMs).then((audio) => {
      if (!gone) setMeasured({ uri: audioUri, wave: audio?.wave ?? null, sound: audio?.sound ?? null });
    });
    return () => {
      gone = true;
    };
  }, [audioUri, durationMs]);
  const rough = useMemo(() => (stored ? lineUpWaveFromStored(stored, durationMs) : null), [durationMs, stored]);
  const done = !audioUri || measured?.uri === audioUri;
  const mine = measured?.uri === audioUri ? measured : null;
  return { wave: mine?.wave ?? rough, sound: mine?.sound ?? null, done, isRough: !mine?.wave };
}

/** A sound only the native mixer can make: other layers, or a tone. Null until it is. */
function useRenderedSound(inputs: NativeMixedRenderInput[] | null, durationMs: number) {
  const key = inputs ? JSON.stringify(inputs) : null;
  const [made, setMade] = useState<{ key: string; sound: LineUpSound } | null>(null);
  useEffect(() => {
    if (!key) return;
    let gone = false;
    void renderSoloMixFile(JSON.parse(key))
      .then((uri) => measureLineUpAudio(uri, durationMs, () => gone))
      .then((audio) => {
        if (!gone && audio) setMade({ key, sound: audio.sound });
      })
      .catch((error) => console.warn("[line up] backing render failed", error));
    return () => {
      gone = true;
    };
  }, [durationMs, key]);
  return key && made?.key === key ? made.sound : null;
}

function LineUp({
  stem,
  songAudioUri,
  songDurationMs,
  songPeaks,
  grid,
  recordedAtMs,
  transport: mainTransport,
  mixPlan,
  isRendering,
  hear: mainHear,
  onHear: onMainHear,
  onNudge,
  onSettle,
  onClose,
  closeRef,
}: InnerProps) {
  const { t } = useTranslation();
  // Kept as it was on opening: a new mix a hair longer would slide the whole picture.
  const [lengthMs] = useState(() => Math.max(1, mainTransport.durationMs || songDurationMs));
  const song = useLineUpAudio(songAudioUri, songDurationMs, songPeaks);
  const layer = useLineUpAudio(stem.audioUri, stem.durationMs, stem.waveformPeaks);

  const backing = useRenderedSound(mixPlan?.backing?.inputs ?? null, songDurationMs);
  const toned = useRenderedSound(mixPlan?.tonedLayer ?? null, stem.durationMs);
  const [hear, setHear] = useState<LineUpHear>(mainHear);
  // The page is ahead of the store by a render, so it counts from its own last word.
  const placedRef = useRef(stem.offsetMs);
  const [placed, setPlaced] = useState(stem.offsetMs);

  // It opens where the player is, unless the layer isn't there to be seen.
  const [opensAt] = useState(() => {
    const now = mainTransport.progress.value * lengthMs;
    const start = Math.max(0, Math.min(lengthMs, stem.offsetMs));
    if (mainTransport.isPlaying || (now > start && now < stem.offsetMs + stem.durationMs)) return now;
    return start;
  });

  const takeGainDb = mixPlan?.takeGainDb ?? 0;
  const layerGainDb = mixPlan?.layerGainDb ?? 0;
  const backingGainDb = mixPlan?.backing?.gainDb ?? 0;
  const parts = useMemo<LineUpMixPart[] | null>(() => {
    const songSound = song.sound;
    const layerSound = toned ?? layer.sound;
    if (!songSound || !layerSound) return null;
    const take = { sound: songSound, gainDb: takeGainDb, offsetMs: 0 };
    const mine = { sound: layerSound, gainDb: layerGainDb, offsetMs: toned ? placed - RENDER_LAG_MS : placed };
    if (hear === "song") return [take];
    if (hear === "layer") return [mine];
    return [backing ? { sound: backing, gainDb: backingGainDb, offsetMs: -RENDER_LAG_MS } : take, mine];
  }, [backing, backingGainDb, hear, layer.sound, layerGainDb, placed, song.sound, takeGainDb, toned]);
  const own = useLineUpPlayer({ parts, lengthMs, startMs: opensAt, playWhenReady: false });
  // No light mix to be had here: the page works on the song's own player throughout.
  const fallback = own.failed || (song.done && layer.done && !parts);
  // While the sounds are still being read, the song plays on its own player, so Play always
  // does something (founder, 2026-12-30: a minute of a key that did nothing).
  const onMain = fallback || !own.isReady;
  const transport: LineUpTransport = onMain ? mainTransport : own;
  const transportRef = useRef(transport);
  transportRef.current = transport;
  const mainRef = useRef(mainTransport);
  mainRef.current = mainTransport;
  useEffect(() => {
    if (fallback && hear !== mainHear) onMainHear(hear);
  }, [fallback, hear, mainHear, onMainHear]);

  const center = useSharedValue(opensAt);
  const span = useSharedValue(Math.min(OPENING_SPAN_MS, lengthMs * 2));
  const offset = useSharedValue(stem.offsetMs);
  const held = useSharedValue(false);
  const sliding = useSharedValue(false);
  const width = useSharedValue(0);
  const view = useMemo<LineUpView>(
    () => ({ center, span, offset, held, sliding, width }),
    [center, held, offset, sliding, span, width]
  );

  // ── Time ─────────────────────────────────────────────────────────────────
  const { progress } = transport;
  /** Where the player was sent, and since when; the picture holds there until it arrives. */
  const awaited = useSharedValue<{ ms: number; since: number } | null>(null);
  const [loop, setLoop] = useState<LineUpRange | null>(null);
  const loopStart = loop?.start ?? -1;
  const loopEnd = loop?.end ?? -1;
  const wrapping = useSharedValue(false);

  const seek = useCallback(
    (ms: number) => {
      awaited.value = { ms, since: Date.now() };
      return transportRef.current.seekTo(ms).catch(() => {});
    },
    [awaited]
  );
  // Whether to carry on when the finger lets go; a new grab makes the last one's answer stale.
  const grabRef = useRef(0);
  const carryOnRef = useRef(false);
  const handleHold = useCallback(() => {
    grabRef.current += 1;
    if (!transportRef.current.isPlaying) return;
    carryOnRef.current = true;
    void transportRef.current.pause().catch(() => {});
  }, []);
  const handleLetGo = useCallback(() => {
    const grab = grabRef.current;
    void seek(center.value).then(() => {
      if (grab !== grabRef.current || !carryOnRef.current) return;
      carryOnRef.current = false;
      void transportRef.current.play().catch(() => {});
    });
  }, [center, seek]);

  useAnimatedReaction(
    () => progress.value * lengthMs,
    (now) => {
      if (held.value) return;
      const target = awaited.value;
      if (target) {
        if (Math.abs(now - target.ms) > ARRIVED_MS && Date.now() - target.since < ARRIVE_WITHIN_MS) return;
        awaited.value = null;
      }
      center.value = now;
    },
    [lengthMs, progress]
  );
  // The song changes hands: to the page's own player when it is ready, back if that fails.
  const { isReady: ownReady } = own;
  const ownRef = useRef(own);
  ownRef.current = own;
  const heldByRef = useRef<"main" | "own">("main");
  useEffect(() => {
    const to = ownReady && !fallback ? "own" : "main";
    if (to === heldByRef.current) return;
    heldByRef.current = to;
    const [from, next] = to === "own" ? [mainRef.current, ownRef.current] : [ownRef.current, mainRef.current];
    const carryOn = from.isPlaying;
    const at = carryOn ? from.progress.value * lengthMs : center.value;
    awaited.value = { ms: at, since: Date.now() };
    void from.pause().catch(() => {});
    void next
      .seekTo(at)
      .then(() => (carryOn ? next.play() : undefined))
      .catch(() => {});
  }, [awaited, center, fallback, lengthMs, ownReady]);
  useEffect(() => {
    if (Math.abs(opensAt - transportRef.current.progress.value * lengthMs) > 1) void seek(opensAt);
    // Once, as the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Repeat: round and round the part that was on screen when it was pressed.
  const isPlaying = transport.isPlaying;
  const wrap = useCallback(() => {
    void seek(loopStart);
  }, [loopStart, seek]);
  useAnimatedReaction(
    () => center.value,
    (now) => {
      if (loopEnd < 0 || !isPlaying || held.value) return;
      if (now >= loopEnd && !wrapping.value) {
        wrapping.value = true;
        runOnJS(wrap)();
      } else if (now < loopEnd) {
        wrapping.value = false;
      }
    },
    [isPlaying, loopEnd, wrap]
  );
  const toggleRepeat = () => {
    wrapping.value = false;
    if (loop) {
      setLoop(null);
      return;
    }
    const half = span.value / 2;
    setLoop({ start: Math.max(0, center.value - half), end: Math.min(lengthMs - 20, center.value + half) });
  };

  const togglePlay = async () => {
    carryOnRef.current = false;
    grabRef.current += 1;
    if (isPlaying) {
      await transportRef.current.pause().catch(() => {});
      return;
    }
    const at = center.value;
    if (loop && (at < loop.start || at >= loop.end)) await seek(loop.start);
    else if (at >= lengthMs - 50) await seek(0);
    await transportRef.current.play().catch(() => {});
  };

  // ── Placing the layer ────────────────────────────────────────────────────
  const [past, setPast] = useState<number[]>([]);
  useEffect(() => {
    placedRef.current = stem.offsetMs;
    setPlaced(stem.offsetMs);
    if (!sliding.value) offset.value = stem.offsetMs;
  }, [offset, sliding, stem.offsetMs]);
  const moveTo = useCallback(
    (nextMs: number) => {
      const next = clampClipOverdubStemOffsetMs(nextMs, songDurationMs, stem.durationMs);
      const from = placedRef.current;
      offset.value = next;
      if (next === from) return null;
      placedRef.current = next;
      setPlaced(next);
      onNudge(stem.id, next - from, fallback ? undefined : SETTLE_MS);
      return from;
    },
    [fallback, offset, onNudge, songDurationMs, stem.durationMs, stem.id]
  );
  const place = useCallback(
    (nextMs: number) => {
      const from = moveTo(nextMs);
      if (from != null) setPast((moves) => [...moves, from]);
    },
    [moveTo]
  );
  const undo = () => {
    const last = past[past.length - 1];
    if (last == null) return;
    setPast(past.slice(0, -1));
    moveTo(last);
  };
  const leave = () => {
    if (!onMain) {
      const { isPlaying: carryOn } = own;
      const main = mainRef.current;
      void own.pause();
      void main
        .seekTo(center.value)
        .then(() => (carryOn ? main.play() : undefined))
        .catch(() => {});
    }
    // The one true answer to "how late was it": what the ear had to correct.
    persistLog(
      "record.timing",
      `line up left at ${Math.round(placedRef.current)}ms, recorded at ${Math.round(stem.recordedOffsetMs ?? stem.offsetMs)}ms`
    );
    void learnFromLineUp(stem.id, stem.recordedOffsetMs ?? stem.offsetMs, placedRef.current).catch(() => {});
    onSettle();
    onClose();
  };
  closeRef.current = leave;
  const minOffsetMs = clampClipOverdubStemOffsetMs(-1e9, songDurationMs, stem.durationMs);
  const maxOffsetMs = clampClipOverdubStemOffsetMs(1e9, songDurationMs, stem.durationMs);

  // ── Match ────────────────────────────────────────────────────────────────
  const [matching, setMatching] = useState(false);
  const [songSpot, setSongSpot] = useState<number | null>(null);
  const [layerSpot, setLayerSpot] = useState<number | null>(null);
  const endMatch = () => {
    setMatching(false);
    setSongSpot(null);
    setLayerSpot(null);
  };
  const bringTogether = () => {
    if (songSpot == null || layerSpot == null) return;
    place(songSpot - layerSpot);
    center.value = withTiming(songSpot, { duration: durations.base });
    void seek(songSpot);
    haptic.success();
    endMatch();
  };

  // ── Words that follow a finger ───────────────────────────────────────────
  const timeText = useDerivedValue(() => {
    const hundredths = Math.max(0, Math.round(center.value / 10));
    const two = (n: number) => (n < 10 ? `0${n}` : `${n}`);
    return `${Math.floor(hundredths / 6000)}:${two(Math.floor(hundredths / 100) % 60)}.${two(hundredths % 100)}`;
  });
  const rtl = I18nManager.isRTL;
  const earlier = t("lineUp.earlier", { ms: "#" });
  const later = t("lineUp.later", { ms: "#" });
  const asRecorded = t("lineUp.asRecorded");
  const placeText = useDerivedValue(() => {
    const by = Math.round(offset.value) - recordedAtMs;
    if (by === 0) return asRecorded;
    const words = (by < 0 ? earlier : later).replace("#", `${Math.abs(by)}`);
    // Live text is laid out left to right, so a Hebrew line carries its own direction.
    return rtl ? `\u2067${words}\u2069` : words;
  }, [asRecorded, earlier, later, recordedAtMs, rtl]);

  const [wide, setWide] = useState(false);
  useAnimatedReaction(
    () => span.value >= lengthMs,
    (now, before) => {
      if (now !== before) runOnJS(setWide)(now);
    },
    [lengthMs]
  );
  // With the playhead in the middle, all of the song fits only at twice its length.
  const toggleWide = () => {
    span.value = withTiming(wide ? Math.min(OPENING_SPAN_MS, lengthMs * 0.9) : lengthMs * 2, {
      duration: durations.base,
    });
  };

  const lines = useMemo(() => {
    const model = buildGridRulerModel({ grid, durationMs: lengthMs, pixelsPerMs: 1 });
    return { bars: model?.barLines.map((line) => line.ms) ?? [], beats: model?.beatTicks ?? [] };
  }, [grid, lengthMs]);

  const matchHint =
    songSpot != null && layerSpot != null
      ? t("lineUp.ready")
      : songSpot != null
        ? t("lineUp.thenLayer")
        : layerSpot != null
          ? t("lineUp.thenSong")
          : t("lineUp.tapSong");

  return (
    <SafeAreaView style={styles.page} edges={["top", "bottom"]}>
      {/* A tool's compact bar (ScreenHeader's), drawn here: the player lives outside the
          navigator, where that component can't ask what is beneath it. */}
      <View style={styles.header}>
        <View style={styles.side}>
          <IconButton icon="chevron-back" noHaptic onPress={leave} accessibilityLabel={t("common.back")} />
        </View>
        <Text style={styles.title} accessibilityRole="header" numberOfLines={1}>
          {t("lineUp.title")}
        </Text>
        <View style={[styles.side, styles.sideEnd]}>
          <IconButton
            icon="arrow-undo-outline"
            onPress={undo}
            disabled={past.length === 0}
            accessibilityLabel={t("lineUp.undo")}
          />
        </View>
      </View>

      <LineUpMap
        view={view}
        songWave={song.wave}
        layerWave={layer.wave}
        lengthMs={lengthMs}
        onHold={handleHold}
        onLetGo={handleLetGo}
        label={t("lineUp.mapA11y")}
      />
      <View style={styles.row}>
        <LiveText value={timeText} style={styles.time} />
        {(fallback && isRendering) || own.isWorking || !song.done || !layer.done ? <Spinner size="small" color={colors.primaryDeep} /> : null}
        <View style={styles.fill} />
        <InkKey
          // Haptics vocabulary: `light` — a toggle settles.
          haptic="light"
          role="switch"
          tone={loop ? "active" : "idle"}
          glyph={<Ionicons name="repeat" size={16} color={inkKeyColor(loop ? "active" : "idle")} />}
          label={t("lineUp.repeat")}
          onPress={toggleRepeat}
        />
        <InkKey
          glyph={<Ionicons name={wide ? "add" : "remove"} size={16} color={inkKeyColor("idle")} />}
          label={wide ? t("lineUp.closer") : t("lineUp.wholeSong")}
          onPress={toggleWide}
        />
      </View>

      <LineUpStage
        view={view}
        songWave={song.wave}
        layerWave={layer.wave}
        songRough={song.isRough}
        layerRough={layer.isRough}
        lengthMs={lengthMs}
        layerDurationMs={stem.durationMs}
        minOffsetMs={minOffsetMs}
        maxOffsetMs={maxOffsetMs}
        bars={lines.bars}
        beats={lines.beats}
        hear={hear}
        loop={loop}
        matching={matching}
        songSpot={songSpot}
        layerSpot={layerSpot}
        onHold={handleHold}
        onLetGo={handleLetGo}
        onSlideEnd={place}
        onPickSong={setSongSpot}
        onPickLayer={setLayerSpot}
        label={t("lineUp.stageA11y")}
      />

      {matching ? (
        <View style={styles.match}>
          <Text style={styles.hint}>{matchHint}</Text>
          <View style={styles.matchKeys}>
            <Button variant="secondary" label={t("common.cancel")} onPress={endMatch} />
            <Button
              label={t("lineUp.bring")}
              // `success` says it landed.
              hapticFeedback={false}
              disabled={songSpot == null || layerSpot == null}
              onPress={bringTogether}
            />
          </View>
        </View>
      ) : (
        <>
          <View style={styles.place}>
            <LiveText value={placeText} style={styles.placeText} />
            <Press
              feel="glyph"
              style={styles.reset}
              disabled={placed === recordedAtMs}
              onPress={() => place(recordedAtMs)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t("lineUp.resetA11y")}
            >
              <Text style={styles.resetText}>{placed === recordedAtMs ? " " : t("lineUp.reset")}</Text>
            </Press>
          </View>
          {/* Earlier on the left, later on the right, in every language. */}
          <View style={styles.steps}>
            {STEPS.map((step) => {
              const value = t("player.nudgeMs", { value: signedNumberText(step < 0 ? `−${-step}` : `+${step}`) });
              return (
                <Press
                  key={step}
                  style={styles.step}
                  onPress={() => place(placedRef.current + step)}
                  accessibilityRole="button"
                  accessibilityLabel={value}
                >
                  <Text style={styles.stepText}>{value}</Text>
                </Press>
              );
            })}
          </View>
        </>
      )}

      <View style={styles.foot}>
        <View style={styles.hear} accessibilityLabel={t("lineUp.hearA11y")}>
          <SegmentedControl
            options={[
              { key: "both", label: t("lineUp.both") },
              { key: "song", label: t("lineUp.song") },
              { key: "layer", label: t("lineUp.layer") },
            ]}
            value={hear}
            onChange={setHear}
          />
        </View>
        <View style={styles.transport}>
          <View style={styles.side} />
          <Press
            style={styles.play}
            onPress={() => void togglePlay()}
            accessibilityRole="button"
            accessibilityLabel={t(isPlaying ? "common.pause" : "common.play")}
            testID="line-up-play"
          >
            <Ionicons name={isPlaying ? "pause" : "play"} size={24} color={colors.page} />
          </Press>
          <View style={[styles.side, styles.sideEnd]}>
            {matching ? null : (
              <InkKey
                glyph={<Ionicons name="git-merge-outline" size={16} color={inkKeyColor("idle")} />}
                label={t("lineUp.match")}
                onPress={() => setMatching(true)}
              />
            )}
          </View>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  fill: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", minHeight: 44, paddingHorizontal: spacing.lg },
  title: textTokens.headerTitle,
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.lg,
    paddingHorizontal: spacing.xl,
  },
  live: { padding: 0, margin: 0, includeFontPadding: false, writingDirection: "ltr" },
  time: {
    ...textTokens.supporting,
    minWidth: 68,
    color: colors.textStrong,
    fontVariant: ["tabular-nums"],
    // Its digits run left to right; in Hebrew it still sits at the right edge. A text
    // field's left and right are not swapped the way a Text's are.
    textAlign: I18nManager.isRTL ? "right" : "left",
  },
  place: { alignItems: "center", paddingTop: spacing.md, gap: 2 },
  placeText: {
    ...textTokens.supporting,
    alignSelf: "stretch",
    textAlign: "center",
    color: colors.textStrong,
    fontVariant: ["tabular-nums"],
  },
  reset: { minHeight: 24, justifyContent: "center" },
  resetText: { ...textTokens.caption, color: colors.primaryDeep },
  steps: {
    direction: "ltr",
    flexDirection: "row",
    gap: spacing.sm,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xs,
  },
  step: {
    flex: 1,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.lg,
    backgroundColor: colors.surfaceHigh,
  },
  stepText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 13,
    color: colors.textStrong,
    fontVariant: ["tabular-nums"],
  },
  // As tall as the rows it stands in for, so the picture above never changes size.
  match: { height: 99, justifyContent: "center", gap: spacing.md, paddingHorizontal: spacing.xl },
  hint: { ...textTokens.supporting, textAlign: "center", color: colors.textStrong },
  matchKeys: { flexDirection: "row", justifyContent: "center", gap: spacing.md },
  foot: { paddingHorizontal: spacing.xl, paddingTop: spacing.md, paddingBottom: spacing.sm, gap: spacing.md },
  hear: { alignSelf: "stretch" },
  transport: { flexDirection: "row", alignItems: "center" },
  side: { flex: 1, alignItems: "flex-start" },
  sideEnd: { alignItems: "flex-end" },
  play: {
    width: 56,
    height: 56,
    borderRadius: radii.round,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primaryDeep,
  },
});
