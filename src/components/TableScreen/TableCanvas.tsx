import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { I18nManager, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { Canvas, Path, Skia } from "@shopify/react-native-skia";
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useFrameCallback,
  useSharedValue,
  withDecay,
  withTiming,
} from "react-native-reanimated";
import { useTranslation } from "react-i18next";
import { haptic } from "../../design/haptics";
import { durations } from "../../design/motion";
import { colors, radii, shadows, text } from "../../design/tokens";
import {
  CARD_H,
  CARD_W,
  anythingIn,
  dropAt,
  insideLoop,
  targetAt,
  type TableDrop,
  type TableLayout,
  type TablePoint,
  type TableRect,
  type TableTarget,
  type TableView,
} from "../../domain/table";
import { UserText } from "../../i18n";
import { currentFormatLocale } from "../../i18n/formatLocale";
import type { InlinePlayerClock } from "../../types";
import { TableAreaBox, TableSlot, TablePileBox, TableWriting, type TableDetail } from "./TablePieces";
import { createFills, type Fill } from "./tableFills";
import { TableMinimap } from "./TableMinimap";
import type { Table } from "./useTable";

/** Close enough to read titles, with the next collection showing at the edge. */
export const START_ZOOM = 0.85;
const MAX_ZOOM = 1.5;
const HOLD_MS = 300;
/** A held card near an edge pulls the paper along. */
const EDGE = 54;
const EDGE_SPEED = 0.55;
/** With something in the hand the page may go well past the paper, to put it down there. */
const ROOM_TO_PUT = { x: 0.7, y: 0.7 };

export type TableHeld = { ideaIds: string[]; pileId: string | null };

export type TableCanvasHandle = {
  fly: (rect: TableRect, zoom?: number) => void;
  zoomKey: () => void;
  /** The paper's point in the middle of the page. */
  middle: () => TablePoint;
  /** What the page shows. */
  seen: () => TableRect;
  view: () => TableView;
};

type Props = {
  table: Table;
  picked: ReadonlySet<string>;
  /** Cut: carried, not drawn. */
  away: ReadonlySet<string>;
  /** Find is on: everything else steps back. */
  found: ReadonlySet<string> | null;
  circling: boolean;
  playingId: string | null;
  isPlaying: boolean;
  clock: InlinePlayerClock;
  colorOf: (workspaceId: string) => string | undefined;
  /** Room the page's own bars take at the foot. */
  footRoom: number;
  /** The keyboard is up: the map steps aside, and touching the paper puts the keyboard away. */
  typing: boolean;
  onTouch: () => void;
  onTap: (target: TableTarget, part: "play" | "body", point: TablePoint) => void;
  onCircled: (ideaIds: string[]) => void;
  /** Held and let go without going anywhere. */
  onPick: (held: TableHeld) => void;
  onHolding: (holding: boolean) => void;
  onZoomedOut: (out: boolean) => void;
};

/** A finger resting on a limit must not flicker between two drawings: coming back takes a
 *  little less than going did. */
const detailAt = (z: number, was: TableDetail | null): TableDetail => {
  "worklet";
  if (z >= (was === "near" ? 0.52 : 0.58)) return "near";
  return z >= (was === "far" ? 0.24 : 0.21) ? "mid" : "far";
};
/** Cards filled in (or emptied) per frame, so no single frame has to do them all. */
const CARDS_A_FRAME = { near: 12, mid: 24 };
/** How far two fingers part or close before it is a pinch. */
const PINCH_SLOP = 6;

/** Where the page's edge may lie with no bare paper beside it; in the middle when all of it fits. */
const restsBetween = (seen: number, from: number, full: number): [number, number] => {
  "worklet";
  const middle = from + (full - seen) / 2;
  return seen >= full ? [middle, middle] : [from, from + full - seen];
};

const touching = (a: TableRect, b: TableRect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

const dropKey = (drop: TableDrop | null) => (drop ? JSON.stringify(drop) : "");

export const TableCanvas = forwardRef<TableCanvasHandle, Props>(function TableCanvas(
  {
    table,
    picked,
    away,
    found,
    circling,
    playingId,
    isPlaying,
    clock,
    colorOf,
    footRoom,
    typing,
    onTouch,
    onTap,
    onCircled,
    onPick,
    onHolding,
    onZoomedOut,
  },
  ref
) {
  const { t } = useTranslation();
  const { contents, layout, piles, memory, scopeKey, keepView } = table;

  // ── The view: the paper's point at the page's corner, and the zoom ─────────
  const [size, setSize] = useState({ w: 0, h: 0 });
  const w = useSharedValue(0);
  const h = useSharedValue(0);
  const vx = useSharedValue(0);
  const vy = useSharedValue(0);
  const z = useSharedValue(START_ZOOM);
  const bounds = useSharedValue<TableRect>(layout.bounds);
  useEffect(() => {
    bounds.value = layout.bounds;
  }, [bounds, layout.bounds]);

  const fitZoom = useDerivedValue(() => {
    const paper = bounds.value;
    if (!w.value || !h.value) return 0.1;
    return Math.max(0.05, Math.min(START_ZOOM, w.value / (paper.w + 60), (h.value - 40) / (paper.h + 60)));
  });

  /** How much of the page is bare past the paper's edge right now, across and down. */
  const bareNow = () => {
    "worklet";
    const paper = bounds.value;
    const past = (at: number, seen: number, from: number, full: number) => {
      const [low, high] = restsBetween(seen, from, full);
      return Math.max(0, low - at, at - high) / seen;
    };
    return {
      x: past(vx.value, w.value / z.value, paper.x, paper.w),
      y: past(vy.value, h.value / z.value, paper.y, paper.h),
    };
  };

  /** Some of the paper always shows, and it draws to the middle once it fits the page. A view that
   *  is already further out (`bare`) is left there: nothing jumps back. */
  const keepOnPaper = (x: number, y: number, zoom: number, bare: TablePoint) => {
    "worklet";
    const paper = bounds.value;
    const keep = (at: number, seen: number, from: number, full: number, already: number) => {
      const slack = seen * Math.max(already, 0.1 + 0.4 * Math.max(0, Math.min(1, full / seen - 1)));
      const [low, high] = restsBetween(seen, from, full);
      return Math.min(high + slack, Math.max(low - slack, at));
    };
    return {
      x: keep(x, w.value / zoom, paper.x, paper.w, bare.x),
      y: keep(y, h.value / zoom, paper.y, paper.h, bare.y),
    };
  };

  const flyTo = useCallback(
    (view: TableView, animated = true) => {
      cancelAnimation(vx);
      cancelAnimation(vy);
      cancelAnimation(z);
      if (!animated) {
        vx.value = view.x;
        vy.value = view.y;
        z.value = view.z;
        return;
      }
      vx.value = withTiming(view.x, { duration: durations.slow });
      vy.value = withTiming(view.y, { duration: durations.slow });
      z.value = withTiming(view.z, { duration: durations.slow });
    },
    [vx, vy, z]
  );

  // Each view of the Table opens where it was left, set before the first thing is drawn.
  const [shownKey, setShownKey] = useState<string | null>(null);
  const ready = size.w > 0;
  useEffect(() => {
    if (!ready || shownKey === scopeKey) return;
    // At the corner reading starts from.
    const x = I18nManager.isRTL ? layout.bounds.x + layout.bounds.w + 18 - size.w / START_ZOOM : layout.bounds.x - 18;
    // Where it was left, unless nothing lies there any more: the page turns around with
    // the language, and a remembered spot could open on blank paper (2026-12-31).
    const left = memory.view;
    const stillThere =
      left && anythingIn(layout, { x: left.x, y: left.y, w: size.w / left.z, h: size.h / left.z });
    flyTo(left && stillThere ? left : { x, y: layout.bounds.y - 16, z: START_ZOOM }, false);
    setShownKey(scopeKey);
  }, [flyTo, layout, memory.view, ready, scopeKey, shownKey, size.h, size.w]);

  const saveView = useCallback(() => {
    if (shownKey) keepView(shownKey, { x: vx.value, y: vy.value, z: z.value });
  }, [keepView, shownKey, vx, vy, z]);
  const saveViewRef = useRef(saveView);
  saveViewRef.current = saveView;
  useEffect(() => () => saveViewRef.current(), [shownKey]);

  // ── What is near enough to draw ────────────────────────────────────────────
  const [detail, setDetail] = useState<TableDetail>("near");
  const detailShared = useSharedValue<TableDetail>("near");
  const [drawn, setDrawn] = useState<TableRect | null>(null);
  const drawnShared = useSharedValue<TableRect | null>(null);
  useAnimatedReaction(
    () => ({ x: vx.value, y: vy.value, wide: w.value / z.value, tall: h.value / z.value }),
    (seen) => {
      if (!w.value) return;
      const has = drawnShared.value;
      const inside =
        has &&
        seen.x >= has.x &&
        seen.y >= has.y &&
        seen.x + seen.wide <= has.x + has.w &&
        seen.y + seen.tall <= has.y + has.h &&
        has.w < seen.wide * 3;
      if (inside) return;
      const next = { x: seen.x - seen.wide * 0.4, y: seen.y - seen.tall * 0.4, w: seen.wide * 1.8, h: seen.tall * 1.8 };
      drawnShared.value = next;
      runOnJS(setDrawn)(next);
    }
  );
  useAnimatedReaction(
    () => z.value,
    (zoom) => {
      const next = detailAt(zoom, detailShared.value);
      if (next === detailShared.value) return;
      detailShared.value = next;
      runOnJS(setDetail)(next);
    }
  );
  useAnimatedReaction(
    () => z.value <= fitZoom.value * 1.15,
    (now, was) => {
      if (now !== was) runOnJS(onZoomedOut)(now);
    }
  );

  // Every card is always there as a plain shape. Only those near the page are filled in, a
  // few a frame from the middle out, so moving the view never waits for them.
  const [fills] = useState(createFills);
  useEffect(() => {
    if (!drawn || shownKey !== scopeKey) return;
    const wanted = new Map<string, number>();
    if (detail !== "far") {
      const midX = drawn.x + drawn.w / 2;
      const midY = drawn.y + drawn.h / 2;
      layout.cards.forEach((card, id) => {
        if (touching({ x: card.x, y: card.y, w: CARD_W, h: CARD_H }, drawn))
          wanted.set(id, Math.hypot(card.x + CARD_W / 2 - midX, card.y + CARD_H / 2 - midY));
      });
    }
    const fill = detail === "far" ? null : detail;
    const todo = [...wanted]
      .filter(([id]) => fills.get(id) !== fill)
      .sort((a, b) => a[1] - b[1])
      .map(([id]) => id);
    const gone = fills.ids().filter((id) => !wanted.has(id));
    if (todo.length + gone.length === 0) return;
    const some = CARDS_A_FRAME[fill ?? "mid"];
    const step = () => {
      // What comes into view first; what left it is let go after.
      const next: [string, Fill | null][] = todo.splice(0, some).map((id) => [id, fill]);
      gone.splice(0, some - next.length).forEach((id) => next.push([id, null]));
      fills.set(next);
      if (todo.length + gone.length > 0) frame = requestAnimationFrame(step);
    };
    let frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [detail, drawn, fills, layout, scopeKey, shownKey]);

  // ── The hand ───────────────────────────────────────────────────────────────
  const [held, setHeld] = useState<TableHeld | null>(null);
  const heldRef = useRef<TableHeld | null>(null);
  const [drop, setDrop] = useState<TableDrop | null>(null);
  const dropRef = useRef<TableDrop | null>(null);
  const holding = useSharedValue(false);
  const fx = useSharedValue(0);
  const fy = useSharedValue(0);
  const fromX = useSharedValue(0);
  const fromY = useSharedValue(0);
  const travelled = useSharedValue(false);
  const holdTouch = useSharedValue(-1);
  /** Held on bare paper: the finger moves the view, as it would without the wait. */
  const onPaper = useSharedValue(false);
  // What is held stays under the finger whatever the view does beneath it.
  const dx = useDerivedValue(() => vx.value + fx.value / z.value - fromX.value);
  const dy = useDerivedValue(() => vy.value + fy.value / z.value - fromY.value);
  const hand = useMemo(() => ({ dx, dy }), [dx, dy]);

  const latest = { layout, contents, picked, onTap, onPick, onHolding, onCircled, table, away };
  const now = useRef(latest);
  now.current = latest;

  const pickUp = useCallback((x: number, y: number) => {
    const { layout: at, picked: chosen, away: gone } = now.current;
    const target = targetAt(at, { x, y }, gone);
    let next: TableHeld | null = null;
    if (target.kind === "card") {
      const pileId = at.cards.get(target.id)?.pileId;
      const ideaIds = chosen.has(target.id) ? [...at.cards.keys()].filter((id) => chosen.has(id)) : [target.id];
      const whole = pileId ? at.piles.find((box) => box.id === pileId) : undefined;
      next = {
        ideaIds,
        pileId: whole && whole.ideaIds.length === ideaIds.length && whole.ideaIds.every((id) => ideaIds.includes(id)) ? whole.id : null,
      };
    } else if (target.kind === "pile") {
      next = { ideaIds: at.piles.find((box) => box.id === target.id)!.ideaIds, pileId: target.id };
    }
    heldRef.current = next;
    dropRef.current = null;
    setDrop(null);
    setHeld(next);
    if (!next) {
      onPaper.value = true;
      return;
    }
    // haptics.ts: grab → picking something up.
    haptic.grab();
    now.current.onHolding(true);
  }, [onPaper]);

  const hover = useCallback((x: number, y: number) => {
    const hold = heldRef.current;
    if (!hold) return;
    const next = dropAt(now.current.layout, now.current.contents, new Set(hold.ideaIds), hold.pileId, { x, y });
    if (dropKey(next) === dropKey(dropRef.current)) return;
    const landed = next.kind === "file" || next.kind === "join" || next.kind === "pile";
    // haptics.ts: tick → a detent crossed: another place would take it now.
    if (landed) haptic.tick();
    dropRef.current = next;
    setDrop(next);
  }, []);

  const release = useCallback((x: number, y: number, byX: number, byY: number, went: boolean) => {
    const hold = heldRef.current;
    heldRef.current = null;
    if (!hold) return;
    const { layout: at, contents: on, table: ours } = now.current;
    if (went) {
      const next = dropAt(at, on, new Set(hold.ideaIds), hold.pileId, { x, y });
      // The library and the paper change in this same turn, so the card goes from the
      // hand straight to its new place.
      void ours.letGo(next, hold.ideaIds, hold.pileId, at, { x: byX, y: byY });
      // haptics.ts: light → a dragged thing set down.
      haptic.light();
    } else {
      now.current.onPick(hold);
    }
    setHeld(null);
    setDrop(null);
    now.current.onHolding(false);
  }, []);

  const tapAt = useCallback((x: number, y: number) => {
    const { layout: at, away: gone } = now.current;
    const target = targetAt(at, { x, y }, gone);
    const card = target.kind === "card" ? at.cards.get(target.id) : undefined;
    now.current.onTap(target, card && x < card.x + 44 ? "play" : "body", { x, y });
  }, []);

  useAnimatedReaction(
    () => (holding.value && travelled.value ? `${Math.round((vx.value + fx.value / z.value) / 5)}:${Math.round((vy.value + fy.value / z.value) / 5)}` : ""),
    (at, was) => {
      if (at && at !== was) runOnJS(hover)(vx.value + fx.value / z.value, vy.value + fy.value / z.value);
    }
  );

  const pull = useFrameCallback((frame) => {
    if (!holding.value || !travelled.value) return;
    const step = Math.min(32, frame.timeSincePreviousFrame ?? 16) * EDGE_SPEED;
    const toward = (at: number, full: number) => (at < EDGE ? (at - EDGE) / EDGE : at > full - EDGE ? (at - full + EDGE) / EDGE : 0);
    const mx = Math.max(-1, Math.min(1, toward(fx.value, w.value)));
    const my = Math.max(-1, Math.min(1, toward(fy.value, h.value)));
    if (!mx && !my) return;
    const next = keepOnPaper(vx.value + (mx * step) / z.value, vy.value + (my * step) / z.value, z.value, ROOM_TO_PUT);
    vx.value = next.x;
    vy.value = next.y;
  }, false);
  useEffect(() => pull.setActive(held != null), [held, pull]);

  const zoomAbout = (px: number, py: number, to: number) => {
    "worklet";
    const wx = vx.value + px / z.value;
    const wy = vy.value + py / z.value;
    const next = keepOnPaper(wx - px / to, wy - py / to, to, ROOM_TO_PUT);
    vx.value = withTiming(next.x, { duration: durations.gentle });
    vy.value = withTiming(next.y, { duration: durations.gentle });
    z.value = withTiming(to, { duration: durations.gentle });
  };

  const lastPan = useSharedValue({ x: 0, y: 0 });
  /** The two fingers of a pinch, by touch id. */
  const fingers = useSharedValue<{ a: number; b: number } | null>(null);
  /** Where the pinch took hold: the paper's point between the fingers, and how far apart they were. */
  const pinch = useSharedValue<{ z: number; wx: number; wy: number; apart: number; bare: TablePoint } | null>(null);
  /** Fingers' first distance, until they have moved enough to mean it. */
  const apartAtFirst = useSharedValue(0);
  /** Two fingers have been down since the page was last let go: nothing else counts until then. */
  const twoFingers = useSharedValue(false);
  const loop = useSharedValue<number[]>([]);

  const circleDone = useCallback((points: number[]) => {
    const path: TablePoint[] = [];
    for (let i = 0; i + 1 < points.length; i += 2) path.push({ x: points[i]!, y: points[i + 1]! });
    const skip = now.current.away;
    now.current.onCircled(path.length > 5 ? insideLoop(now.current.layout, path).filter((id) => !skip.has(id)) : []);
  }, []);

  const gesture = useMemo(() => {
    const look = Gesture.Pan()
      .maxPointers(1)
      .minDistance(6)
      .enabled(!circling)
      .onStart(() => {
        cancelAnimation(vx);
        cancelAnimation(vy);
        lastPan.value = { x: 0, y: 0 };
      })
      .onUpdate((event) => {
        if (twoFingers.value) return;
        const next = keepOnPaper(
          vx.value - (event.translationX - lastPan.value.x) / z.value,
          vy.value - (event.translationY - lastPan.value.y) / z.value,
          z.value,
          bareNow()
        );
        lastPan.value = { x: event.translationX, y: event.translationY };
        vx.value = next.x;
        vy.value = next.y;
      })
      .onEnd((event, finished) => {
        if (!finished || twoFingers.value) return;
        const bare = bareNow();
        const low = keepOnPaper(-1e9, -1e9, z.value, bare);
        const high = keepOnPaper(1e9, 1e9, z.value, bare);
        vx.value = withDecay({ velocity: -event.velocityX / z.value, clamp: [low.x, high.x] });
        vy.value = withDecay({ velocity: -event.velocityY / z.value, clamp: [low.y, high.y] });
      });

    // The pinch follows the two fingers themselves. The system's own pinch goes on after one
    // finger lifts, from wherever the other one is, and threw the page about on release.
    const zoom = Gesture.Manual()
      .onTouchesDown((event) => {
        if (event.numberOfTouches < 2) {
          twoFingers.value = false;
          return;
        }
        twoFingers.value = true;
        if (fingers.value) return;
        const [a, b] = event.allTouches;
        if (!a || !b) return;
        // Holding a card, the other finger is on the Zoom out key.
        const other = a.id === holdTouch.value ? b : a;
        if (holding.value && other.x > w.value - 120 && other.y > h.value - 190) return;
        cancelAnimation(vx);
        cancelAnimation(vy);
        cancelAnimation(z);
        fingers.value = { a: a.id, b: b.id };
        apartAtFirst.value = Math.hypot(a.x - b.x, a.y - b.y);
        pinch.value = null;
      })
      .onTouchesMove((event, manager) => {
        const two = fingers.value;
        if (!two) return;
        const a = event.allTouches.find((touch) => touch.id === two.a);
        const b = event.allTouches.find((touch) => touch.id === two.b);
        if (!a || !b) return;
        const x = (a.x + b.x) / 2;
        const y = (a.y + b.y) / 2;
        const apart = Math.max(24, Math.hypot(a.x - b.x, a.y - b.y));
        const from = pinch.value;
        if (!from) {
          if (Math.abs(apart - apartAtFirst.value) < PINCH_SLOP) return;
          pinch.value = { z: z.value, wx: vx.value + x / z.value, wy: vy.value + y / z.value, apart, bare: bareNow() };
          manager.activate();
          return;
        }
        const least = Math.min(from.z, fitZoom.value * 0.8);
        const to = Math.min(MAX_ZOOM, Math.max(least, (from.z * apart) / from.apart));
        const next = keepOnPaper(from.wx - x / to, from.wy - y / to, to, holding.value ? ROOM_TO_PUT : from.bare);
        z.value = to;
        vx.value = next.x;
        vy.value = next.y;
      })
      .onTouchesUp((event, manager) => {
        const two = fingers.value;
        // The first finger up ends it, there and then.
        if (two && event.changedTouches.some((touch) => touch.id === two.a || touch.id === two.b)) {
          fingers.value = null;
          pinch.value = null;
        }
        if (event.numberOfTouches === 0) manager.end();
      })
      .onTouchesCancelled((_event, manager) => {
        fingers.value = null;
        pinch.value = null;
        manager.end();
      })
      .onFinalize(() => {
        fingers.value = null;
        pinch.value = null;
      });

    const hold = Gesture.Pan()
      .activateAfterLongPress(HOLD_MS)
      .enabled(!circling)
      .onTouchesDown((event, manager) => {
        if (!holding.value) {
          // Two fingers before anything is held: a pinch, never a hold.
          if (event.numberOfTouches > 1) {
            manager.fail();
            return;
          }
          // The first finger down is the one that holds.
          const first = event.allTouches[0];
          if (first && holdTouch.value === -1) {
            holdTouch.value = first.id;
            fx.value = first.x;
            fy.value = first.y;
          }
          return;
        }
        // A second finger on the Zoom out key, while the first still holds a card.
        const second = event.changedTouches[0];
        if (second && second.x > w.value - 120 && second.y > h.value - 190) {
          zoomAbout(fx.value, fy.value, Math.max(fitZoom.value, z.value * 0.55));
          travelled.value = true;
        }
      })
      .onTouchesMove((event) => {
        if (!holding.value) return;
        for (const touch of event.allTouches) {
          if (touch.id !== holdTouch.value) continue;
          if (onPaper.value && !twoFingers.value) {
            const next = keepOnPaper(
              vx.value - (touch.x - fx.value) / z.value,
              vy.value - (touch.y - fy.value) / z.value,
              z.value,
              bareNow()
            );
            vx.value = next.x;
            vy.value = next.y;
          }
          if (Math.hypot(touch.x - fx.value, touch.y - fy.value) > 0.5) {
            fx.value = touch.x;
            fy.value = touch.y;
          }
          if (Math.hypot(touch.x - lastPan.value.x, touch.y - lastPan.value.y) > 8) travelled.value = true;
        }
      })
      .onStart((event) => {
        cancelAnimation(vx);
        cancelAnimation(vy);
        if (holdTouch.value === -1) {
          fx.value = event.x;
          fy.value = event.y;
        }
        lastPan.value = { x: fx.value, y: fy.value };
        fromX.value = vx.value + fx.value / z.value;
        fromY.value = vy.value + fy.value / z.value;
        travelled.value = false;
        onPaper.value = false;
        holding.value = true;
        runOnJS(pickUp)(fromX.value, fromY.value);
      })
      .onFinalize(() => {
        holdTouch.value = -1;
        if (!holding.value) return;
        holding.value = false;
        runOnJS(release)(
          vx.value + fx.value / z.value,
          vy.value + fy.value / z.value,
          dx.value,
          dy.value,
          travelled.value
        );
      });

    const tap = Gesture.Tap()
      .maxDuration(HOLD_MS - 20)
      .maxDistance(12)
      .enabled(!circling)
      .onEnd((event) => {
        // A quick pinch is also a short touch.
        if (twoFingers.value) return;
        runOnJS(tapAt)(vx.value + event.x / z.value, vy.value + event.y / z.value);
      });

    const circle = Gesture.Pan()
      .maxPointers(1)
      .minDistance(2)
      .enabled(circling)
      .onStart((event) => {
        loop.value = [vx.value + event.x / z.value, vy.value + event.y / z.value];
      })
      .onUpdate((event) => {
        loop.value = [...loop.value, vx.value + event.x / z.value, vy.value + event.y / z.value];
      })
      .onFinalize(() => {
        if (loop.value.length === 0) return;
        runOnJS(circleDone)(loop.value);
        loop.value = [];
      });

    return Gesture.Simultaneous(zoom, Gesture.Race(circle, hold, look, tap));
  }, [circling, circleDone, pickUp, release, tapAt]); // eslint-disable-line react-hooks/exhaustive-deps -- shared values are stable

  const world = useAnimatedStyle(() => ({
    transform: [{ translateX: -vx.value * z.value }, { translateY: -vy.value * z.value }, { scale: z.value }],
  }));
  const drawnLoop = useDerivedValue(() => {
    const path = Skia.Path.Make();
    const points = loop.value;
    for (let i = 0; i + 1 < points.length; i += 2) {
      const x = (points[i]! - vx.value) * z.value;
      const y = (points[i + 1]! - vy.value) * z.value;
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
    if (points.length > 6) path.close();
    return path;
  });
  const wordsAt = useAnimatedStyle(() => ({
    transform: [{ translateX: Math.max(100, Math.min(w.value - 100, fx.value)) - 150 }, { translateY: Math.max(4, fy.value - 84) }],
  }));

  useImperativeHandle(
    ref,
    () => ({
      fly: (rect, zoom) => {
        const to = zoom ?? Math.max(fitZoom.value, Math.min(1, (size.w - 40) / rect.w, (size.h - footRoom - 60) / rect.h));
        flyTo({ x: rect.x + rect.w / 2 - size.w / 2 / to, y: rect.y + rect.h / 2 - (size.h - footRoom) / 2 / to, z: to });
      },
      zoomKey: () => {
        if (z.value <= fitZoom.value * 1.15) {
          const midX = vx.value + size.w / 2 / z.value;
          const midY = vy.value + size.h / 2 / z.value;
          flyTo({ x: midX - size.w / 2 / START_ZOOM, y: midY - size.h / 2 / START_ZOOM, z: START_ZOOM });
          return;
        }
        const paper = layout.bounds;
        const to = fitZoom.value;
        flyTo({ x: paper.x + paper.w / 2 - size.w / 2 / to, y: paper.y + paper.h / 2 - size.h / 2 / to, z: to });
      },
      middle: () => ({ x: vx.value + size.w / 2 / z.value, y: vy.value + (size.h - footRoom) / 2 / z.value }),
      seen: () => ({ x: vx.value, y: vy.value, w: size.w / z.value, h: size.h / z.value }),
      view: () => ({ x: vx.value, y: vy.value, z: z.value }),
    }),
    [fitZoom, flyTo, footRoom, layout.bounds, size, vx, vy, z]
  );

  // ── Drawing ────────────────────────────────────────────────────────────────
  const heldIds = useMemo(() => new Set(held?.ideaIds ?? []), [held]);
  const activate = useCallback((id: string) => {
    const card = now.current.layout.cards.get(id);
    if (card) now.current.onTap({ kind: "card", id }, "body", { x: card.x, y: card.y });
  }, []);
  const near = (rect: TableRect) => !drawn || touching(rect, drawn);
  const targetArea = drop?.kind === "file" ? drop.areaId : null;
  const targetPile = drop?.kind === "join" ? drop.pileId : null;
  const targetCard = drop?.kind === "pile" ? drop.withId : null;

  const cards = [];
  if (shownKey === scopeKey) {
    for (const [id, at] of layout.cards) {
      if (away.has(id)) continue;
      const isHeld = heldIds.has(id);
      const entry = contents.ideas.get(id)!;
      cards.push(
        <TableSlot
          key={id}
          fills={fills}
          id={id}
          idea={entry.idea}
          x={at.x}
          y={at.y}
          hand={isHeld ? hand : null}
          heldDetail={isHeld ? detail : null}
          picked={picked.has(id)}
          target={targetCard === id}
          areaCard={!!at.areaId}
          dimmed={!!found && !found.has(id)}
          playing={playingId === id ? (isPlaying ? "on" : "paused") : null}
          clock={playingId === id ? clock : null}
          workspaceColor={colorOf(entry.workspaceId)}
          onActivate={activate}
        />
      );
    }
  }

  const single = held && held.ideaIds.length === 1 ? contents.ideas.get(held.ideaIds[0]!)?.idea.title : null;
  const from = held ? contents.areas.filter((area) => held.ideaIds.some((id) => area.ideaIds.includes(id))) : [];
  const words = !held
    ? null
    : drop?.kind === "file"
      ? t("table.moveTo", { place: contents.areas.find((area) => area.id === drop.areaId)?.collection.title ?? "" })
      : drop?.kind === "join"
        ? piles[drop.pileId]?.label
          ? t("table.addTo", { place: piles[drop.pileId]!.label })
          : t("table.addToPile")
        : drop?.kind === "pile"
          ? t("table.dropToPile")
          : drop?.kind === "loosen"
            ? t("table.takeOutOf", { place: from[0]?.collection.title ?? "" })
            : single ?? t("table.picked", { count: held.ideaIds.length });
  const acting = !!drop && drop.kind !== "lay" && drop.kind !== "nothing";

  return (
    <View
      style={s.page}
      onTouchStart={onTouch}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        if (w.value && Math.abs(w.value - width) > 1) {
          // The phone was turned: what was in the middle stays there, short of showing bare
          // paper past the edge.
          const paper = bounds.value;
          const settle = (at: number, was: number, is: number, from: number, full: number) => {
            const [low, high] = restsBetween(is / z.value, from, full);
            return Math.min(high + 18, Math.max(low - 18, at + (was - is) / 2 / z.value));
          };
          vx.value = settle(vx.value, w.value, width, paper.x, paper.w);
          vy.value = settle(vy.value, h.value, height, paper.y, paper.h);
        }
        w.value = width;
        h.value = height;
        setSize({ w: width, h: height });
      }}
    >
      <GestureDetector gesture={gesture}>
        <View style={s.fill} collapsable={false} testID="table-paper">
          <Animated.View style={[s.world, world]} pointerEvents="none">
            {shownKey === scopeKey ? (
              <>
                {layout.workspaceTitles.map((title) => (
                  <TableWriting key={title.id} kind="workspace" x={title.x} y={title.y} words={title.title} detail={detail} />
                ))}
                {layout.areas.map((box) =>
                  near(box) ? (
                    <TableAreaBox
                      key={box.area.id}
                      box={box}
                      hidden={heldIds.size ? box.area.ideaIds.filter((id) => heldIds.has(id)).length : 0}
                      detail={detail}
                      target={targetArea === box.area.id}
                    />
                  ) : null
                )}
                {layout.months.map((month) => (
                  <TableWriting
                    key={month.month}
                    kind="month"
                    x={month.x}
                    y={month.y}
                    words={new Date(month.month).toLocaleDateString(currentFormatLocale(), { month: "long", year: "numeric" })}
                    detail={detail}
                  />
                ))}
                {layout.piles.map((box) =>
                  box.ideaIds.every((id) => away.has(id)) || (!near(box) && held?.pileId !== box.id) ? null : (
                    <TablePileBox
                      key={box.id}
                      box={box}
                      label={piles[box.id]?.label ?? ""}
                      hand={held?.pileId === box.id ? hand : null}
                      detail={detail}
                      picked={box.ideaIds.every((id) => picked.has(id))}
                      target={targetPile === box.id}
                    />
                  )
                )}
              </>
            ) : null}
            {cards}
          </Animated.View>
          {circling ? (
            <Canvas style={s.fillOver} pointerEvents="none">
              <Path path={drawnLoop} color={colors.primarySurface} opacity={0.6} />
              <Path path={drawnLoop} color={colors.primary} style="stroke" strokeWidth={2} strokeJoin="round" strokeCap="round" />
            </Canvas>
          ) : null}
        </View>
      </GestureDetector>

      {held && words ? (
        <Animated.View style={[s.wordsWrap, wordsAt]} pointerEvents="none">
          <View style={[s.words, acting ? s.wordsActing : null]}>
            <UserText value={words} style={[s.wordsText, acting ? s.wordsTextActing : null]} numberOfLines={1}>
              {words}
            </UserText>
          </View>
        </Animated.View>
      ) : null}
      {held ? (
        <View style={s.zoomHint} pointerEvents="none">
          <Text style={s.wordsText}>{t("table.zoomOut")}</Text>
        </View>
      ) : typing ? null : (
        <TableMinimap layout={layout} vx={vx} vy={vy} z={z} w={w} h={h} bottom={footRoom + 14} onMoved={saveView} />
      )}
    </View>
  );
});

const s = StyleSheet.create({
  page: { flex: 1, overflow: "hidden", direction: "ltr" },
  fill: { flex: 1 },
  fillOver: { ...StyleSheet.absoluteFillObject },
  world: { position: "absolute", left: 0, top: 0, width: 1, height: 1 },
  wordsWrap: { position: "absolute", left: 0, top: 0, width: 300, alignItems: "center" },
  words: {
    maxWidth: 280,
    minHeight: 34,
    justifyContent: "center",
    paddingHorizontal: 14,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
    ...shadows.control,
  },
  wordsActing: { backgroundColor: colors.primarySurface },
  wordsText: { ...text.caption, fontSize: 13, color: colors.textStrong },
  wordsTextActing: { color: colors.primaryDeep },
  zoomHint: {
    position: "absolute",
    right: 14,
    bottom: 100,
    width: 96,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
    ...shadows.control,
  },
});
