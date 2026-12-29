import { useEffect, useMemo } from "react";
import { beginUiActivity, endUiActivity } from "../services/interactionGate";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { PlayerScreen, type PlayerSheetNavigation } from "./PlayerScreen";
import { ListeningView } from "./ListeningView";
import { useStore } from "../state/useStore";
import { usePlayerViewPrefsStore } from "../state/usePlayerViewPrefsStore";
import { usePlayerSheetPosition } from "../hooks/PlayerSheetPositionProvider";
import { colors, radii } from "../design/tokens";
import { haptic } from "../design/haptics";
import { AUDIO_TAKING_ROUTES, shouldObscurePlayerSheet } from "./playerSheetVisibility";
import { ReelStageVisibleContext } from "./visualizers/reelStage";
import { useTranslation } from "react-i18next";

const OPEN_DURATION = 300;
const CLOSE_DURATION = 240;

type PlayerSheetProps = {
  activeRouteName: string;
  isDrawerOpen: boolean;
  /** Root-navigator navigate, provided by App (the sheet lives outside any
   *  navigator, like the dock). */
  navigateRoot: (routeName: string, params?: object) => void;
};

/**
 * The full player as a root-level SHEET — a sibling of the media dock.
 *
 * It is PRE-MOUNTED (docked off the bottom) the whole time a playback session is
 * active, so a swipe-up reveals it instantly instead of waiting for this heavy
 * tree to mount mid-drag. `isPlayerScreenMounted` now means "expanded" (the
 * sheet is up and owns playback); presence in the tree is driven by whether
 * there's an active queue. Vertical position is the shared `dragY` (0 = fully
 * open, screenHeight = docked) — shared with the dock so drag-up (dock) and
 * drag-down (header) move one value.
 *
 * It has two faces (2026-12-29): the full player, and the listening page laid over it.
 * While the listening page is up the full player behaves exactly as it does docked.
 */
export function PlayerSheet({ activeRouteName, isDrawerOpen, navigateRoot }: PlayerSheetProps) {
  const { t } = useTranslation();
  const toolsOpen = useStore((s) => s.isPlayerScreenMounted);
  const listeningOpen = useStore((s) => s.isListeningOpen);
  const lastView = usePlayerViewPrefsStore((s) => s.lastView);
  const expanded = toolsOpen || listeningOpen;
  // Docked, the sheet already wears the face a swipe-up would open.
  const showsListening = listeningOpen || (!toolsOpen && lastView === "listening");
  const hasSession = useStore((s) => !!s.playerTarget && s.playerQueue.length > 0);
  const present = expanded || hasSession;
  const { dragY, dockedY, openedByDrag, inMotion, setInMotion, sheetTopInset } =
    usePlayerSheetPosition();

  // A selection toolbar lifts the media dock off the screen bottom to sit above it.
  // The DOCKED sheet cannot follow: it's a full-height view whose top hides behind the
  // dock: moving it up doesn't shorten it, so its body still covers the toolbar (and
  // its own header pokes out below the dock). Since a docked sheet is 100% invisible by
  // design, hide it outright while a toolbar is up — nothing is lost, and the toolbar
  // is revealed. `inMotion` (set at drag START, unlike `expanded` which only flips when
  // the drag ENDS) keeps the swipe-up from the dock fully visible.
  const selectionBarActive = useStore((s) => s.activeSelectionDockHeight > 0);
  const obscured = shouldObscurePlayerSheet({
    activeRouteName,
    isDrawerOpen,
    selectionBarActive,
    expanded,
    inMotion,
  });
  const isActive = expanded && !obscured;

  // The reel inside only runs its frame loop while some of the sheet shows: risen
  // above its docked rest (open, opening or mid-drag) and not hidden under an
  // editing route or the drawer. Read on the UI thread — see reelStage.ts.
  const reelCovered = obscured || showsListening;
  const obscuredValue = useSharedValue(reelCovered);
  useEffect(() => {
    obscuredValue.value = reelCovered;
  }, [reelCovered, obscuredValue]);
  const reelStageVisible = useDerivedValue(
    () => !obscuredValue.value && dragY.value < dockedY.value - 1
  );

  // Expanding: slide up from wherever the sheet is (docked, or mid-drag). Skipped
  // when a dock drag-up already drove dragY there (openedByDrag).
  useEffect(() => {
    if (!expanded) return;
    if (openedByDrag.value) {
      openedByDrag.value = false;
      return;
    }
    setInMotion(true);
    dragY.value = withTiming(0, { duration: OPEN_DURATION }, (finished) => {
      if (finished) {
        // The sheet just landed fully expanded: sheet settle = light (haptics
        // vocabulary). It used to be grab — the heaviest verb, landing a beat after
        // the tap that opened it, which reads as a buzz from nowhere.
        runOnJS(haptic.light)();
        runOnJS(setInMotion)(false);
      }
    });
  }, [dragY, expanded, openedByDrag, setInMotion]);

  // The sheet's slide is the one animation that runs while the whole list beneath
  // is on screen; background writes wait for it.
  useEffect(() => {
    if (!inMotion) return;
    beginUiActivity("player-sheet");
    return () => endUiActivity("player-sheet");
  }, [inMotion]);

  const sheetNavigation = useMemo<PlayerSheetNavigation>(() => {
    // Plain JS callbacks so the withTiming worklet only ever calls runOnJS(these),
    // never touches the store from the UI thread.
    const collapse = () => {
      const state = useStore.getState();
      state.setPlayerScreenMounted(false);
      state.setListeningOpen(false);
    };
    const clearMotion = () => setInMotion(false);
    return {
      // Collapse animates the sheet down to docked, THEN clears the expanded
      // flag. If the session is still alive it stays docked (dock reappears); if
      // it was ended (audition/✕) the queue is already cleared, so clearing the
      // flag unmounts. One smooth exit for chevron, hardware back, and drag.
      goBack: () => {
        setInMotion(true);
        // Settle at the docked offset (behind the dock's top), not off the bottom,
        // so the next swipe-up lifts straight out from there.
        dragY.value = withTiming(dockedY.value, { duration: CLOSE_DURATION }, (finished) => {
          if (finished) {
            // No settle buzz on the way down: the chevron or drag that started the
            // close already gave its feedback, and navigation is silent.
            runOnJS(collapse)();
            runOnJS(clearMotion)();
          }
        });
      },
      canGoBack: () => true,
      navigate: (routeName, params) => navigateRoot(routeName, params),
    };
  }, [dragY, dockedY, navigateRoot, setInMotion]);

  // A session that ends under the listening page (its ✕, the queue emptied, the clip
  // deleted) leaves nothing to show: the sheet goes down the way it always does.
  useEffect(() => {
    if (listeningOpen && !hasSession) sheetNavigation.goBack();
  }, [hasSession, listeningOpen, sheetNavigation]);

  const translateStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: dragY.value }],
  }));
  // The page underneath dims as the card rises and clears as it docks — the
  // "this is laid over where you were" cue that a full-bleed sheet never gave.
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(dragY.value, [0, Math.max(1, dockedY.value)], [SCRIM_OPACITY, 0], Extrapolation.CLAMP),
  }));

  return (
    // zIndex BELOW the media dock (50): the sheet rests behind the dock and lifts
    // out from its top edge, so a swipe-up reveals it immediately. When fully
    // expanded the dock is unmounted, so nothing sits over the player.
    <View style={sheetStyles.host} pointerEvents={isActive ? "auto" : "none"}>
      {/* Not rendered while obscured: the scrim's opacity is animated, and an
          animated opacity always wins over a static 0 on Fabric, so "hidden"
          would still dim the editing route underneath (2026-09-10). */}
      {present && !obscured ? (
        <Animated.View
          style={[sheetStyles.scrim, scrimStyle]}
          pointerEvents={isActive ? "auto" : "none"}
        >
          {/* The sliver of page above the card: tapping it closes, like any sheet. */}
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={sheetNavigation.goBack}
            accessibilityRole="button"
            accessibilityLabel={t("common.closePlayer")}
          />
        </Animated.View>
      ) : null}
      {present ? (
        <Animated.View
          style={[
            sheetStyles.sheet,
            { top: sheetTopInset },
            translateStyle,
            // Keep mounted but invisible while an editing route or the drawer
            // sits on top — state and audio survive; it reappears on return.
            obscured ? sheetStyles.sheetHidden : null,
          ]}
        >
          <ReelStageVisibleContext.Provider value={reelStageVisible}>
            <PlayerScreen
              navigation={sheetNavigation}
              isActive={toolsOpen && !obscured}
              audioYielded={AUDIO_TAKING_ROUTES.has(activeRouteName)}
              dragY={dragY}
              sheetInMotion={inMotion}
            />
          </ReelStageVisibleContext.Provider>
          {showsListening ? (
            <ListeningView
              navigation={sheetNavigation}
              isActive={listeningOpen && !obscured}
              live={!obscured && (listeningOpen || inMotion)}
            />
          ) : null}
        </Animated.View>
      ) : null}
    </View>
  );
}

const SCRIM_OPACITY = 0.32;

const sheetStyles = StyleSheet.create({
  host: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 40,
  },
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.textPrimary,
  },
  // A card, not a page: rounded top, a whisper of shadow, the page peeking above.
  sheet: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.page,
    borderTopLeftRadius: radii.drawer,
    borderTopRightRadius: radii.drawer,
    overflow: "hidden",
    shadowColor: colors.textPrimary,
    shadowOpacity: 0.08,
    shadowOffset: { width: 0, height: -6 },
    shadowRadius: 18,
    elevation: 8,
  },
  sheetHidden: {
    opacity: 0,
  },
});
