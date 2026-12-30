import React, { useEffect, useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { Canvas, Circle, DashPathEffect, Group, Path, Rect, RoundedRect, Skia } from "@shopify/react-native-skia";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import {
  cancelAnimation,
  runOnJS,
  useDerivedValue,
  useSharedValue,
  withDecay,
  type SharedValue,
} from "react-native-reanimated";
import { lineUpPeak, nearestNoteStart, type LineUpWave } from "../../../domain/lineUpWave";
import { colors } from "../../../design/tokens";
import { haptic } from "../../../design/haptics";
import { useHeldScrubGesture } from "../../common/useHeldScrubGesture";

/**
 * The picture of the Line up page (founder, 2026-12-30): the song above a line, the layer
 * below it, both running under a playhead that stands in the middle as it does on the reel.
 * The half you touch decides what moves: the upper one runs the time, the lower one slides
 * the layer. Two fingers zoom about the playhead. Everything here is drawn and moved on the
 * UI thread; React hears only what was decided.
 */

/** From a few drum hits to the whole song. */
const CLOSEST_SPAN_MS = 300;
const BAR = 3;
const PITCH = 4;
const DRAG_SLOP = 5;
/** A lift slower than this (points per ms) stops where it is. */
const FLICK = 0.15;
/** Marker heads sit this far from the outer edges. */
const HEAD = 46;
const HEAD_RADIUS = 11;
const MAP_PAD = 20;
const MAP_SONG = 24;
const MAP_LAYER = 16;
const MAP_LINE = 30;
export const LINE_UP_MAP_HEIGHT = 56;

export type LineUpHear = "both" | "song" | "layer";
export type LineUpRange = { start: number; end: number };

/** What the page and its picture share, all in ms on the song's own time. */
export type LineUpView = {
  /** Under the playhead. */
  center: SharedValue<number>;
  /** How much time the screen holds. */
  span: SharedValue<number>;
  /** Where the layer starts. */
  offset: SharedValue<number>;
  /** A finger or a flick is running the time. */
  held: SharedValue<boolean>;
  /** A finger is moving the layer. */
  sliding: SharedValue<boolean>;
  width: SharedValue<number>;
};

type Drag = {
  kind: "time" | "layer" | "pin" | "zoom";
  below: boolean;
  id: number;
  x: number;
  center: number;
  offset: number;
  at: number;
  moved: boolean;
  velocity: number;
  lastX: number;
  lastAt: number;
  detent: number;
  second: number;
  apart: number;
  span: number;
};

type Props = {
  view: LineUpView;
  /** The stored wave, too coarse to place anything by: drawn faint until the real one is in. */
  songRough: boolean;
  layerRough: boolean;
  songWave: LineUpWave | null;
  layerWave: LineUpWave | null;
  lengthMs: number;
  layerDurationMs: number;
  minOffsetMs: number;
  maxOffsetMs: number;
  /** Beat lines of a take recorded to the click; empty without one. */
  bars: readonly number[];
  beats: readonly number[];
  hear: LineUpHear;
  loop: LineUpRange | null;
  matching: boolean;
  /** The spot picked in the song (song time) and in the layer (layer time). */
  songSpot: number | null;
  layerSpot: number | null;
  onHold: () => void;
  onLetGo: () => void;
  onSlideEnd: (offsetMs: number) => void;
  onPickSong: (ms: number) => void;
  onPickLayer: (ms: number) => void;
  label: string;
};

const between = (value: number, low: number, high: number) => {
  "worklet";
  return Math.max(low, Math.min(high, value));
};

function wavePath(
  wave: LineUpWave | null,
  way: "up" | "down",
  from: number,
  spanMs: number,
  width: number,
  middle: number
) {
  "worklet";
  const path = Skia.Path.Make();
  if (!wave || width <= 0 || middle <= 0) return path;
  const msPerPx = spanMs / width;
  const barMs = msPerPx * PITCH;
  const tall = Math.max(20, middle - 34);
  // Bars keep their place in the audio, so the wave slides instead of shimmering.
  const last = Math.min(from + spanMs, wave.durationMs);
  for (let bar = Math.floor(Math.max(from, 0) / barMs); bar * barMs < last; bar += 1) {
    const at = bar * barMs;
    const loud = lineUpPeak(wave, at, at + barMs) * tall;
    if (loud < 0.5) continue;
    path.addRect(Skia.XYWHRect((at - from) / msPerPx, way === "up" ? middle - 1 - loud : middle + 1, BAR, loud));
  }
  return path;
}

function linePath(lines: readonly number[], room: number, from: number, spanMs: number, width: number, height: number) {
  "worklet";
  const path = Skia.Path.Make();
  if (lines.length === 0 || width <= 0) return path;
  const pxPerMs = width / spanMs;
  const apart = ((lines[lines.length - 1] - lines[0]) / Math.max(1, lines.length - 1)) * pxPerMs;
  let every = 1;
  while (apart > 0 && apart * every < room) every *= 2;
  for (let i = 0; i < lines.length; i += every) {
    const x = (lines[i] - from) * pxPerMs;
    if (x < 0) continue;
    if (x > width) break;
    path.addRect(Skia.XYWHRect(x, 0, 1, height));
  }
  return path;
}

export function LineUpStage({
  view,
  songRough,
  layerRough,
  songWave,
  layerWave,
  lengthMs,
  layerDurationMs,
  minOffsetMs,
  maxOffsetMs,
  bars,
  beats,
  hear,
  loop,
  matching,
  songSpot,
  layerSpot,
  onHold,
  onLetGo,
  onSlideEnd,
  onPickSong,
  onPickLayer,
  label,
}: Props) {
  const { center, span, offset, held, sliding, width } = view;
  const height = useSharedValue(0);
  // In shared values, not closures: a wave is copied to the UI thread once, when it lands.
  const song = useSharedValue(songWave);
  const layer = useSharedValue(layerWave);
  useEffect(() => {
    song.value = songWave;
  }, [song, songWave]);
  useEffect(() => {
    layer.value = layerWave;
  }, [layer, layerWave]);
  const barLines = useSharedValue(bars);
  const beatLines = useSharedValue(beats);
  useEffect(() => {
    barLines.value = bars;
    beatLines.value = beats;
  }, [barLines, bars, beatLines, beats]);
  // While a marker is dragged it lives here; React learns the spot when the finger lifts.
  const songPin = useSharedValue<number | null>(songSpot);
  const layerPin = useSharedValue<number | null>(layerSpot);
  useEffect(() => {
    songPin.value = songSpot;
    layerPin.value = layerSpot;
  }, [layerPin, layerSpot, songPin, songSpot]);
  const drag = useSharedValue<Drag | null>(null);

  const gesture = useMemo(() => {
    const xOf = (ms: number) => {
      "worklet";
      return ((ms - center.value) / span.value + 0.5) * width.value;
    };
    const timeAt = (x: number) => {
      "worklet";
      return center.value + (x / Math.max(1, width.value) - 0.5) * span.value;
    };
    // Each lets go of what it held, the same way whether a finger lifts or another lands.
    const settle = (state: Drag, tapX: number | null) => {
      "worklet";
      if (state.kind === "layer") {
        sliding.value = false;
        if (state.moved) {
          offset.value = Math.round(offset.value);
          runOnJS(haptic.light)();
          runOnJS(onSlideEnd)(offset.value);
        }
      } else if (state.kind === "pin" && state.moved) {
        runOnJS(haptic.light)();
        if (state.below) runOnJS(onPickLayer)(layerPin.value ?? 0);
        else runOnJS(onPickSong)(songPin.value ?? 0);
      }
      if (tapX == null || state.moved || !matching || state.kind === "zoom") return;
      const reach = (10 / Math.max(1, width.value)) * span.value;
      const at = timeAt(tapX);
      if (state.below) {
        const inLayer = at - offset.value;
        if (inLayer < -reach * 2 || inLayer > layerDurationMs + reach * 2) return;
        const spot = layer.value ? nearestNoteStart(layer.value, inLayer, reach) : inLayer;
        runOnJS(haptic.tap)();
        runOnJS(onPickLayer)(between(spot, 0, layerDurationMs));
      } else {
        const spot = song.value ? nearestNoteStart(song.value, at, reach) : at;
        runOnJS(haptic.tap)();
        runOnJS(onPickSong)(between(spot, 0, lengthMs));
      }
    };
    const letTimeGo = (velocity: number) => {
      "worklet";
      const stop = () => {
        "worklet";
        held.value = false;
        runOnJS(onLetGo)();
      };
      if (Math.abs(velocity) < FLICK) {
        runOnJS(haptic.light)();
        stop();
        return;
      }
      center.value = withDecay(
        { velocity: (-velocity * 1000 * span.value) / Math.max(1, width.value), clamp: [0, lengthMs] },
        (finished) => {
          "worklet";
          // Cut short: a new touch has it now, and will let it go itself.
          if (finished) stop();
        }
      );
    };

    return Gesture.Manual()
      .onTouchesDown((event, manager) => {
        "worklet";
        cancelAnimation(center);
        cancelAnimation(span);
        const current = drag.value;
        const [a, b] = event.allTouches;
        if (event.numberOfTouches >= 2 && a && b) {
          if (current?.kind === "zoom") return;
          if (current) settle(current, null);
          drag.value = {
            kind: "zoom", below: false, id: a.id, second: b.id, moved: true, x: 0, at: 0, detent: 0,
            center: center.value, offset: offset.value, velocity: 0, lastX: 0, lastAt: 0,
            apart: Math.max(24, Math.hypot(a.x - b.x, a.y - b.y)), span: span.value,
          };
          manager.activate();
          return;
        }
        if (!a) return;
        const below = a.y > height.value / 2;
        const pin = below ? layerPin.value : songPin.value;
        const pinX = pin == null ? null : xOf(below ? pin + offset.value : pin);
        const onPin = matching && pinX != null && Math.abs(pinX - a.x) < 24;
        drag.value = {
          kind: onPin ? "pin" : below && !matching ? "layer" : "time",
          below, id: a.id, second: -1, x: a.x, center: center.value, offset: offset.value, at: pin ?? 0,
          moved: false, velocity: 0, lastX: a.x, lastAt: Date.now(), detent: 0, apart: 0, span: span.value,
        };
        manager.activate();
      })
      .onTouchesMove((event) => {
        "worklet";
        const state = drag.value;
        if (!state) return;
        if (state.kind === "zoom") {
          const a = event.allTouches.find((touch) => touch.id === state.id);
          const b = event.allTouches.find((touch) => touch.id === state.second);
          if (!a || !b) return;
          const apart = Math.max(24, Math.hypot(a.x - b.x, a.y - b.y));
          span.value = between((state.span * state.apart) / apart, CLOSEST_SPAN_MS, lengthMs * 2);
          return;
        }
        const touch = event.allTouches.find((one) => one.id === state.id);
        if (!touch) return;
        const now = Date.now();
        if (!state.moved) {
          if (Math.abs(touch.x - state.x) < DRAG_SLOP) return;
          runOnJS(haptic.grab)();
          if (state.kind === "layer") sliding.value = true;
          if (state.kind === "time" && !held.value) {
            held.value = true;
            runOnJS(onHold)();
          }
          drag.value = { ...state, moved: true, x: touch.x, lastX: touch.x, lastAt: now, center: center.value };
          return;
        }
        const byMs = ((touch.x - state.x) / Math.max(1, width.value)) * span.value;
        let detent = state.detent;
        if (state.kind === "layer") {
          offset.value = between(state.offset + byMs, minOffsetMs, maxOffsetMs);
          // A tenth of a second per click; ten milliseconds once that is wide enough to feel.
          const step = span.value < 900 ? 10 : 100;
          detent = Math.floor((offset.value - state.offset) / step);
        } else if (state.kind === "pin") {
          if (state.below) layerPin.value = between(state.at + byMs, 0, layerDurationMs);
          else songPin.value = between(state.at + byMs, 0, lengthMs);
        } else {
          center.value = between(state.center - byMs, 0, lengthMs);
          detent = Math.floor(center.value / 1000) - Math.floor(state.center / 1000);
        }
        if (detent !== state.detent) runOnJS(haptic.tick)();
        const since = Math.max(1, now - state.lastAt);
        drag.value = {
          ...state,
          detent,
          velocity: 0.6 * state.velocity + 0.4 * ((touch.x - state.lastX) / since),
          lastX: touch.x,
          lastAt: now,
        };
      })
      .onTouchesUp((event, manager) => {
        "worklet";
        const state = drag.value;
        const lifted = state
          ? event.changedTouches.find((touch) => touch.id === state.id || touch.id === state.second)
          : undefined;
        if (state && lifted) {
          // The first finger up ends a zoom, there and then.
          drag.value = null;
          settle(state, lifted.x);
          if (state.kind === "time" && state.moved) letTimeGo(Date.now() - state.lastAt < 80 ? state.velocity : 0);
          else if (held.value) letTimeGo(0);
        } else if (!state && held.value && event.numberOfTouches === 0) {
          letTimeGo(0);
        }
        if (event.numberOfTouches === 0) manager.end();
      })
      .onTouchesCancelled((_event, manager) => {
        "worklet";
        const state = drag.value;
        drag.value = null;
        if (state) settle(state, null);
        if (held.value) letTimeGo(0);
        manager.end();
      });
  }, [
    center, drag, height, held, layer, layerDurationMs, layerPin, lengthMs, matching, maxOffsetMs, minOffsetMs,
    offset, onHold, onLetGo, onPickLayer, onPickSong, onSlideEnd, sliding, song, songPin, span, width,
  ]);

  // ── The picture ──────────────────────────────────────────────────────────
  const middle = useDerivedValue(() => height.value / 2);
  // Every shared value is read right here, not inside a helper: the animation system only
  // follows what a derived value names itself.
  const songPath = useDerivedValue(() =>
    wavePath(song.value, "up", center.value - span.value / 2, span.value, width.value, height.value / 2)
  );
  const layerPath = useDerivedValue(() =>
    wavePath(
      layer.value,
      "down",
      center.value - span.value / 2 - offset.value,
      span.value,
      width.value,
      height.value / 2
    )
  );
  const barPath = useDerivedValue(() =>
    linePath(barLines.value, 16, center.value - span.value / 2, span.value, width.value, height.value)
  );
  const beatPath = useDerivedValue(() => {
    const lines = beatLines.value;
    const pxPerMs = width.value / span.value;
    const apart = lines.length > 1 ? ((lines[lines.length - 1] - lines[0]) / (lines.length - 1)) * pxPerMs : 0;
    // Beats come out only where they have room; a long song's stay out of the way.
    return linePath(apart > 14 ? lines : [], 14, center.value - span.value / 2, span.value, width.value, height.value);
  });
  const playheadX = useDerivedValue(() => width.value / 2 - 1);
  const layerStartX = useDerivedValue(() => ((offset.value - center.value) / span.value + 0.5) * width.value);

  // Repeat: what lies outside the repeated part steps back.
  const loopStart = loop?.start ?? 0;
  const loopEnd = loop?.end ?? 0;
  const loopLeft = useDerivedValue(
    () => between(((loopStart - center.value) / span.value + 0.5) * width.value, 0, width.value),
    [loopStart]
  );
  const loopRight = useDerivedValue(
    () => between(((loopEnd - center.value) / span.value + 0.5) * width.value, 0, width.value),
    [loopEnd]
  );
  const loopAfter = useDerivedValue(() => width.value - loopRight.value);
  const loopRightLine = useDerivedValue(() => loopRight.value - 2);

  // Match: a line and a head per spot, and the way the layer will go.
  const songPinX = useDerivedValue(() =>
    songPin.value == null ? -100 : ((songPin.value - center.value) / span.value + 0.5) * width.value
  );
  const layerPinX = useDerivedValue(() =>
    layerPin.value == null ? -100 : ((layerPin.value + offset.value - center.value) / span.value + 0.5) * width.value
  );
  const pinLines = useDerivedValue(() => {
    const path = Skia.Path.Make();
    if (songPin.value != null) path.addRect(Skia.XYWHRect(songPinX.value - 1, HEAD, 2, middle.value - HEAD));
    if (layerPin.value != null) path.addRect(Skia.XYWHRect(layerPinX.value - 1, middle.value, 2, middle.value - HEAD));
    return path;
  });
  const arrowY = useDerivedValue(() => middle.value + 14);
  const arrow = useDerivedValue(() => {
    const path = Skia.Path.Make();
    if (songPin.value == null || layerPin.value == null || Math.abs(songPinX.value - layerPinX.value) < 4) return path;
    path.moveTo(layerPinX.value, arrowY.value);
    path.lineTo(songPinX.value, arrowY.value);
    return path;
  });
  const arrowHead = useDerivedValue(() => {
    const path = Skia.Path.Make();
    const apart = songPinX.value - layerPinX.value;
    if (songPin.value == null || layerPin.value == null || Math.abs(apart) < 4) return path;
    const back = songPinX.value - Math.sign(apart) * 8;
    path.moveTo(back, arrowY.value - 6);
    path.lineTo(songPinX.value, arrowY.value);
    path.lineTo(back, arrowY.value + 6);
    return path;
  });
  const lowerHead = useDerivedValue(() => height.value - HEAD);

  return (
    <GestureDetector gesture={gesture}>
      <View
        style={styles.stage}
        accessible
        accessibilityLabel={label}
        onLayout={(event) => {
          width.value = event.nativeEvent.layout.width;
          height.value = event.nativeEvent.layout.height;
        }}
      >
        <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
          <Rect x={0} y={middle} width={width} height={middle} color={colors.surfaceContainer} />
          <Path path={beatPath} color={colors.borderSubtle} />
          <Path path={barPath} color={colors.borderMuted} />
          <Path path={songPath} color={colors.textStrong} opacity={songRough ? 0.12 : hear === "layer" ? 0.25 : 0.75} />
          <Path path={layerPath} color={colors.primary} opacity={layerRough ? 0.15 : hear === "song" ? 0.3 : 1} />
          <Rect x={0} y={middle} width={width} height={1} color={colors.textMuted} />
          <Rect x={layerStartX} y={middle} width={1.5} height={middle} color={colors.primaryDeep} />
          {loop ? (
            <Group>
              <Rect x={0} y={0} width={loopLeft} height={height} color={colors.page} opacity={0.72} />
              <Rect x={loopRight} y={0} width={loopAfter} height={height} color={colors.page} opacity={0.72} />
              <Rect x={loopLeft} y={0} width={2} height={height} color={colors.primaryDeep} />
              <Rect x={loopRightLine} y={0} width={2} height={height} color={colors.primaryDeep} />
            </Group>
          ) : null}
          {matching ? (
            <Group color={colors.primaryDeep}>
              <Path path={pinLines} />
              <Circle cx={songPinX} cy={HEAD} r={HEAD_RADIUS} />
              <Circle cx={layerPinX} cy={lowerHead} r={HEAD_RADIUS} />
              <Path path={arrow} style="stroke" strokeWidth={2}>
                <DashPathEffect intervals={[4, 4]} />
              </Path>
              <Path path={arrowHead} style="stroke" strokeWidth={2} strokeCap="round" />
            </Group>
          ) : null}
          <Rect x={playheadX} y={0} width={2} height={height} color={colors.playhead} />
        </Canvas>
      </View>
    </GestureDetector>
  );
}

/** The whole song in one line, and where the screen is in it. A drag runs the time. */
export function LineUpMap({
  view,
  songWave,
  layerWave,
  lengthMs,
  onHold,
  onLetGo,
  label,
}: Pick<Props, "view" | "songWave" | "layerWave" | "lengthMs" | "onHold" | "onLetGo" | "label">) {
  const { center, span, offset, held } = view;
  const [width, setWidth] = React.useState(0);
  const inner = Math.max(0, width - MAP_PAD * 2);
  const line = useSharedValue(0);
  const seconds = useSharedValue(lengthMs / 1000);
  useEffect(() => {
    seconds.value = lengthMs / 1000;
  }, [lengthMs, seconds]);

  const songPath = useMemo(() => mapPath(songWave, lengthMs, inner, MAP_SONG, "up"), [inner, lengthMs, songWave]);
  const layerPath = useMemo(() => mapPath(layerWave, lengthMs, inner, MAP_LAYER, "down"), [inner, layerWave, lengthMs]);
  const layerMove = useDerivedValue(() => [{ translateX: MAP_PAD + (offset.value / lengthMs) * inner }], [inner, lengthMs]);
  const frameX = useDerivedValue(() => {
    const wide = Math.max(8, (Math.min(span.value, lengthMs) / lengthMs) * inner);
    return MAP_PAD + between(((center.value - span.value / 2) / lengthMs) * inner, 0, Math.max(0, inner - wide));
  }, [inner, lengthMs]);
  const frameWidth = useDerivedValue(() => {
    const from = between((center.value - span.value / 2) / lengthMs, 0, 1) * inner;
    const to = between((center.value + span.value / 2) / lengthMs, 0, 1) * inner;
    return Math.max(8, to - from);
  }, [inner, lengthMs]);
  const headX = useDerivedValue(() => MAP_PAD + (center.value / lengthMs) * inner - 0.75, [inner, lengthMs]);

  const letGo = React.useCallback(() => {
    held.value = false;
    onLetGo();
  }, [held, onLetGo]);
  const gesture = useHeldScrubGesture({
    width: line,
    detents: seconds,
    onTrack: (fraction) => {
      "worklet";
      cancelAnimation(center);
      held.value = true;
      center.value = fraction * lengthMs;
    },
    onGrab: onHold,
    onCommit: letGo,
    onCancel: letGo,
  });

  return (
    <View
      style={styles.map}
      onLayout={(event) => {
        setWidth(event.nativeEvent.layout.width);
        line.value = Math.max(0, event.nativeEvent.layout.width - MAP_PAD * 2);
      }}
    >
      <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
        <Group transform={[{ translateX: MAP_PAD }]}>
          <Path path={songPath} color={colors.textMuted} />
        </Group>
        <Group clip={Skia.XYWHRect(MAP_PAD, 0, inner, LINE_UP_MAP_HEIGHT)}>
          <Group transform={layerMove}>
            <Path path={layerPath} color={colors.primary} />
          </Group>
        </Group>
        <RoundedRect x={frameX} y={2} width={frameWidth} height={50} r={5} color={colors.primary} opacity={0.12} />
        <RoundedRect x={frameX} y={2} width={frameWidth} height={50} r={5} color={colors.primaryDeep} style="stroke" strokeWidth={1.5} />
        <Rect x={headX} y={4} width={1.5} height={46} color={colors.playhead} />
      </Canvas>
      <GestureDetector gesture={gesture}>
        <View style={styles.mapTouch} accessible accessibilityLabel={label} />
      </GestureDetector>
    </View>
  );
}

function mapPath(wave: LineUpWave | null, lengthMs: number, width: number, tall: number, way: "up" | "down") {
  const path = Skia.Path.Make();
  if (!wave || width <= 0 || lengthMs <= 0) return path;
  const pxPerMs = width / lengthMs;
  for (let x = 0; x < wave.durationMs * pxPerMs; x += 3) {
    const loud = lineUpPeak(wave, x / pxPerMs, (x + 3) / pxPerMs) * tall;
    path.addRect(Skia.XYWHRect(x, way === "up" ? MAP_LINE - loud : MAP_LINE + 2, 2, loud));
  }
  return path;
}

const styles = StyleSheet.create({
  // Time runs left to right in every language, like the reel.
  stage: { flex: 1, minHeight: 140, direction: "ltr", overflow: "hidden" },
  map: { height: LINE_UP_MAP_HEIGHT, direction: "ltr" },
  mapTouch: { position: "absolute", left: MAP_PAD, right: MAP_PAD, top: 0, bottom: 0 },
});
