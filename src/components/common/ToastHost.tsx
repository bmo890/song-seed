import React, { useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Animated, PanResponder, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { colors, radii, shadows } from "../../design/tokens";
import { durations, springs } from "../../design/motion";
import { toastStore, type ToastConfig } from "./toastStore";

const DEFAULT_DURATION_MS = 2000;
/** With a tap-through action, linger long enough to actually hit it. */
const ACTION_DURATION_MS = 4000;
/** Clearance above the media dock (which floats at the bottom edge). */
const DOCK_CLEARANCE = 92;
/** A flick this far sideways or down sends the toast away. */
const SWIPE_AWAY_PX = 56;
/** After a drag that let go short of dismissing, the toast lingers this long. */
const AFTER_DRAG_MS = 1500;

/**
 * Renders the app's single quiet-confirmation toast. Mounted once in App.tsx,
 * above the media dock but below AppDialogHost — a toast must never obscure a
 * decision. Slides up ~8px + fades in, auto-dismisses, announces itself to
 * screen readers. A swipe sideways or down sends it away (2026-10-26).
 */
export function ToastHost() {
  const insets = useSafeAreaInsets();
  const [active, setActive] = useState<(ToastConfig & { id: number }) | null>(null);
  const anim = useRef(new Animated.Value(0)).current;
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The finger's drag, JS-driven, on its own wrapper: the fade above is native-driven
  // and the two must not share a view.
  const drag = useRef(new Animated.ValueXY()).current;

  const swipe = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 6 || g.dy > 6,
        onPanResponderGrant: () => {
          if (hideTimer.current) {
            clearTimeout(hideTimer.current);
            hideTimer.current = null;
          }
        },
        onPanResponderMove: (_, g) => drag.setValue({ x: g.dx, y: Math.max(0, g.dy) }),
        onPanResponderRelease: (_, g) => {
          if (Math.abs(g.dx) > SWIPE_AWAY_PX || g.dy > SWIPE_AWAY_PX / 2 || Math.abs(g.vx) > 0.8) {
            const sideways = Math.abs(g.dx) >= g.dy;
            Animated.timing(drag, {
              toValue: sideways ? { x: Math.sign(g.dx || 1) * 400, y: 0 } : { x: 0, y: 120 },
              duration: durations.fast,
              useNativeDriver: false,
            }).start(() => toastStore.dismiss());
            return;
          }
          Animated.spring(drag, { toValue: { x: 0, y: 0 }, ...springs.settle, useNativeDriver: false }).start();
          hideTimer.current = setTimeout(() => toastStore.dismiss(), AFTER_DRAG_MS);
        },
        onPanResponderTerminate: () => {
          Animated.spring(drag, { toValue: { x: 0, y: 0 }, ...springs.settle, useNativeDriver: false }).start();
        },
      }),
    [drag]
  );

  useEffect(() => {
    const unsubscribe = toastStore.subscribe((toast) => {
      if (hideTimer.current) {
        clearTimeout(hideTimer.current);
        hideTimer.current = null;
      }
      if (!toast) {
        // Guard on `finished`: setValue(0) on a replacement interrupts this and fires the
        // callback with finished:false — clearing then would drop the incoming toast.
        Animated.timing(anim, { toValue: 0, duration: durations.fast, useNativeDriver: true }).start(
          ({ finished }) => {
            if (finished) setActive(null);
          }
        );
        return;
      }
      setActive(toast);
      drag.setValue({ x: 0, y: 0 });
      AccessibilityInfo.announceForAccessibility?.(toast.message);
      anim.setValue(0);
      Animated.timing(anim, { toValue: 1, duration: durations.base, useNativeDriver: true }).start();
      hideTimer.current = setTimeout(() => {
        Animated.timing(anim, { toValue: 0, duration: durations.gentle, useNativeDriver: true }).start(
          ({ finished }) => {
            if (!finished) return;
            setActive(null);
            // Clear the module-level current toast so a later re-subscribe (e.g. host
            // remount) doesn't replay this stale one on its initial subscribe() call.
            toastStore.clear();
          }
        );
      }, toast.durationMs ?? (toast.action ? ACTION_DURATION_MS : DEFAULT_DURATION_MS));
    });
    return () => {
      unsubscribe();
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [anim, drag]);

  if (!active) return null;

  // "box-none": the pill takes touches (its swipe, its action) while the empty
  // space around it stays tap-through.
  return (
    <View pointerEvents="box-none" style={[s.wrap, { bottom: insets.bottom + (active.clearance ?? DOCK_CLEARANCE) }]}>
      <Animated.View
        style={[s.dragWrap, { transform: drag.getTranslateTransform() }]}
        {...swipe.panHandlers}
      >
        <Animated.View
          style={[
            s.pill,
            {
              opacity: anim,
              transform: [
                { translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) },
              ],
            },
          ]}
          accessibilityLiveRegion="polite"
        >
          {active.icon ? (
            <Ionicons name={active.icon} size={15} color={colors.primaryDeep} />
          ) : null}
          <Text style={s.text} numberOfLines={2}>
            {active.message}
          </Text>
          {active.action ? (
            <Pressable
              onPress={() => {
                const { onPress } = active.action!;
                toastStore.dismiss();
                onPress();
              }}
              hitSlop={10}
              accessibilityRole="button"
              style={({ pressed }) => [s.actionBtn, pressed ? { opacity: 0.6 } : null]}
            >
              <Text style={s.actionText}>{active.action.label}</Text>
            </Pressable>
          ) : null}
        </Animated.View>
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
    // Above the media dock (50) and the player sheet (40) — siblings that both
    // declare a zIndex. Without one of its own the toast painted behind them, so
    // every confirmation raised while the player was open went unseen.
    zIndex: 60,
  },
  dragWrap: {
    maxWidth: "82%",
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: radii.round,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    ...shadows.card,
  },
  text: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 13,
    color: colors.textStrong,
    flexShrink: 1,
  },
  actionBtn: {
    // The hairline sits between the words and the action in both directions.
    borderStartWidth: 1,
    borderStartColor: colors.borderSubtle,
    paddingStart: 10,
    marginStart: 2,
  },
  actionText: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 13,
    color: colors.primaryDeep,
  },
});
