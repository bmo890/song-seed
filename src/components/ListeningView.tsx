import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, I18nManager, Image, Platform, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { Easing, FadeIn, FadeOut, runOnJS, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { BottomSheet } from "./common/BottomSheet";
import { useShownPhoto } from "./common/IdeaPhotoThumb";
import { PlayerFaceSwitch } from "./common/PlayerFaceSwitch";
import { Press } from "./common/Press";
import { Slider } from "./common/Slider";
import { TransportBar } from "./common/TransportBar";
import { WorkspaceArt } from "./common/WorkspaceArt";
import { QUEUE_SHEET_COLLAPSED_HEIGHT, QueuePanel } from "./QueuePanel";
import type { PlayerSheetNavigation } from "./PlayerScreen";
import { useFullPlayerControls } from "../hooks/FullPlayerProvider";
import { usePlayerSheetPosition } from "../hooks/PlayerSheetPositionProvider";
import { useNowPlayingLabels } from "../hooks/useNowPlayingLabels";
import { colors, radii, shadows, spacing, text as textTokens } from "../design/tokens";
import { durations } from "../design/motion";
import { upNextRowCount } from "../domain/listeningView";
import { QUEUE_ROW_HEIGHT } from "../domain/queueListing";
import { resolvePreviousAction } from "../domain/transportPrevious";
import { UserText } from "../i18n";
import { openIdeaInCollection, openWhatIsPlaying } from "../navigation";
import { findClipInIdea, findIdeaInLibrary } from "../state/librarySelectors";
import { useStore } from "../state/useStore";
import { fmtDuration } from "../utils";

/** Past a quarter of the way down, or a fast flick, lets the sheet go (the full player's). */
const DISMISS_FRACTION = 0.25;
const DISMISS_VELOCITY = 1200;

type ListeningViewProps = {
  navigation: PlayerSheetNavigation;
  /** The page is up and in front. */
  isActive: boolean;
  /** Some of the page can be seen: up, or rising under a finger. */
  live: boolean;
};

/**
 * The listening page (founder, 2026-12-29): the player sheet's quiet face, for a playlist
 * or a queue played to be heard. The lock screen's picture, the title, one line of time,
 * the transport and what comes next. Everything to work with is in Studio.
 *
 * It is the media dock at full size: same engine controls, same queue sheet, and the root
 * provider goes on driving the queue. It lies over the pre-mounted full player.
 */
export function ListeningView({ navigation, isActive, live }: ListeningViewProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { dragY, screenHeight, sheetTopInset } = usePlayerSheetPosition();
  const player = useFullPlayerControls();
  const current = useNowPlayingLabels();
  // The session can end while the sheet slides away: keep the last page until it is gone.
  const lastRef = useRef(current);
  if (current) lastRef.current = current;
  const playing = current ?? lastRef.current;

  const isPlaying = useStore((s) => s.playerIsPlaying);
  const queueLength = useStore((s) => s.playerQueue.length);
  const queueIndex = useStore((s) => s.playerQueueIndex);
  const [queueOpen, setQueueOpen] = useState(false);
  const rows = upNextRowCount(screenHeight - sheetTopInset, queueLength);

  useEffect(() => {
    if (!isActive) setQueueOpen(false);
  }, [isActive]);

  // A sheet, not a route: Android's back puts it down, as in the full player.
  useEffect(() => {
    if (Platform.OS !== "android" || !isActive) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      navigation.goBack();
      return true;
    });
    return () => subscription.remove();
  }, [isActive, navigation]);

  const dismissGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY(12)
        .failOffsetY(-12)
        .failOffsetX([-16, 16])
        .onUpdate((event) => {
          "worklet";
          dragY.value = Math.max(0, event.translationY);
        })
        .onEnd((event, success) => {
          "worklet";
          if (
            success &&
            (event.translationY > screenHeight * DISMISS_FRACTION || event.velocityY > DISMISS_VELOCITY)
          ) {
            runOnJS(navigation.goBack)();
            return;
          }
          dragY.value = withTiming(0, { duration: durations.gentle, easing: Easing.out(Easing.cubic) });
        }),
    [dragY, navigation, screenHeight]
  );

  const togglePlay = useCallback(() => {
    if (useStore.getState().playerIsPlaying) void player.pausePlayer();
    else void player.playPlayer();
  }, [player]);

  const previous = useCallback(() => {
    const state = useStore.getState();
    const action = resolvePreviousAction({
      positionMs: state.playerPositionMs,
      hasPreviousItem: state.playerQueueIndex > 0,
    });
    if (action === "restart") {
      void player.seekTo(0);
      return;
    }
    state.advancePlayerQueue("previous", true);
  }, [player]);

  const next = useCallback(() => useStore.getState().advancePlayerQueue("next", true), []);

  const endSession = useCallback(() => {
    // The sheet sees the session end and goes down (PlayerSheet).
    void player.closePlayer();
    useStore.getState().clearPlayerQueue();
  }, [player]);

  const toggleQueue = useCallback(() => setQueueOpen((open) => !open), []);
  const closeQueue = useCallback(() => setQueueOpen(false), []);
  const openIdeaFromQueue = useCallback(
    (ideaId: string) => {
      setQueueOpen(false);
      navigation.goBack();
      openIdeaInCollection(navigation, ideaId);
    },
    [navigation]
  );

  const openPlace = useCallback(() => {
    const ideaId = lastRef.current?.ideaId;
    if (!ideaId) return;
    navigation.goBack();
    openWhatIsPlaying(navigation, ideaId);
  }, [navigation]);

  if (!playing) return <View style={s.page} />;

  return (
    <Animated.View
      style={s.page}
      entering={FadeIn.duration(durations.base)}
      exiting={FadeOut.duration(durations.base)}
      testID="listening-view"
    >
      <GestureDetector gesture={dismissGesture}>
        <View style={[s.body, { paddingBottom: insets.bottom + FOOT_PADDING }]}>
          <Press
            // Silent: putting the page down only takes you back.
            haptic="navigate"
            style={s.grabberRow}
            onPress={navigation.goBack}
            hitSlop={{ top: 8, bottom: 10, left: 40, right: 40 }}
            accessibilityRole="button"
            accessibilityLabel={t("common.closePlayer")}
          >
            <View style={s.grabber} />
          </Press>

          <ListeningArt photoUri={playing.photoLargeUri} color={playing.workspaceColor} />

          <Press
            // Silent: it goes to the sketch, or the clip's place in its collection.
            haptic="navigate"
            style={s.words}
            onPress={openPlace}
            accessibilityRole="button"
            accessibilityLabel={t("nowPlaying.openPlace", { name: playing.subtitle || playing.title })}
            testID="playing-place"
          >
            <UserText style={playing.titleIsName ? s.titleNamed : s.titleMachine} numberOfLines={1}>
              {playing.title}
            </UserText>
            {playing.subtitle && playing.subtitle !== playing.title ? (
              <View style={s.placeRow}>
                <UserText style={s.place} numberOfLines={1}>
                  {playing.subtitle}
                </UserText>
                <Ionicons
                  name={I18nManager.isRTL ? "chevron-back" : "chevron-forward"}
                  size={13}
                  color={colors.textMuted}
                />
              </View>
            ) : null}
          </Press>

          <ListeningProgress
            // A new clip is a new line: a drag never carries over and seeks into it.
            key={playing.clipId}
            live={live}
            fallbackDurationMs={playing.durationMs}
            onSeek={player.seekTo}
          />

          {/* The full player's footer, to the point: the transport and the switch stay put
              as the faces change. */}
          <View>
          <TransportBar
            isPlaying={isPlaying}
            canGoPrevious
            canGoNext={queueIndex < queueLength - 1}
            onPrevious={previous}
            onTogglePlay={togglePlay}
            onNext={next}
            onClose={endSession}
            trailingIcon="list-outline"
            trailingActive={queueOpen}
            trailingDisabled={queueLength <= 1}
            trailingCaption={queueLength > 1 ? `${Math.min(queueIndex + 1, queueLength)}/${queueLength}` : undefined}
            onTrailingPress={toggleQueue}
          />

          {rows > 0 ? <UpNext rows={rows} /> : null}
          <PlayerFaceSwitch face="listening" />
          </View>
        </View>
      </GestureDetector>

      <BottomSheet
        visible={queueOpen}
        onClose={closeQueue}
        expandable
        collapsedHeight={QUEUE_SHEET_COLLAPSED_HEIGHT}
      >
        <QueuePanel framed={false} onOpenIdea={openIdeaFromQueue} />
      </BottomSheet>
    </Animated.View>
  );
}

/** The picture takes the room the rest of the page leaves, as a square. */
const ListeningArt = memo(function ListeningArt({
  photoUri,
  color,
}: {
  photoUri: string | null;
  color: string | null;
}) {
  const [size, setSize] = useState(0);
  const photo = useShownPhoto(photoUri);
  return (
    <View
      style={s.artArea}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setSize(Math.floor(Math.min(width, height)));
      }}
    >
      {size > 0 ? (
        <View style={[s.artShadow, { width: size, height: size }]}>
          <View style={s.artClip}>
            {/* Keyed on the picture: tracks of one album share it and nothing moves;
                a different one fades over the last. */}
            <Animated.View
              key={photo.shown ?? color ?? "songnook"}
              style={StyleSheet.absoluteFill}
              entering={FadeIn.duration(durations.slow)}
              exiting={FadeOut.duration(durations.slow)}
            >
              {photo.shown ? (
                <Image
                  source={{ uri: photo.shown }}
                  style={s.artImage}
                  resizeMode="cover"
                  onError={photo.onMissing}
                  accessibilityIgnoresInvertColors
                />
              ) : (
                <WorkspaceArt color={color} size={size} />
              )}
            </Animated.View>
          </View>
        </View>
      ) : null}
    </View>
  );
});

/** Its own leaf: the position ticks many times a second and only this line follows it. */
const ListeningProgress = memo(function ListeningProgress({
  live,
  fallbackDurationMs,
  onSeek,
}: {
  live: boolean;
  fallbackDurationMs: number;
  onSeek: (positionMs: number) => Promise<unknown> | void;
}) {
  const { t } = useTranslation();
  const positionMs = useStore((state) => (live ? state.playerPositionMs : 0));
  const engineDurationMs = useStore((state) => (live ? state.playerDurationMs : 0));
  const durationMs = Math.max(1, engineDurationMs || fallbackDurationMs);
  // Where the finger holds it, until the engine has got there.
  const [heldMs, setHeldMs] = useState<number | null>(null);
  const holdRef = useRef(0);
  const shownMs = Math.min(durationMs, heldMs ?? positionMs);

  return (
    // Time runs left to right in every language.
    <View style={s.progress}>
      <Slider
        value={shownMs}
        minimumValue={0}
        maximumValue={durationMs}
        detent={1000}
        mirrors={false}
        onSlidingStart={() => {
          holdRef.current += 1;
        }}
        onValueChange={setHeldMs}
        onSlidingComplete={(ms) => {
          const hold = holdRef.current;
          setHeldMs(ms);
          void Promise.resolve(onSeek(ms))
            .catch(() => undefined)
            .then(() => {
              // Picked up again meanwhile: the newer hold clears itself.
              if (holdRef.current === hold) setHeldMs(null);
            });
        }}
        accessibilityLabel={t("nowPlaying.position")}
        testID="listening-progress"
      />
      <View style={s.times}>
        <Text style={s.time}>{fmtDuration(shownMs)}</Text>
        <Text style={s.time}>{fmtDuration(durationMs)}</Text>
      </View>
    </View>
  );
});

/** The next few of the queue. The room is kept as the queue runs out, so the picture
 *  above never changes size between tracks. */
const UpNext = memo(function UpNext({ rows }: { rows: number }) {
  const { t } = useTranslation();
  const titles = useStore(
    useShallow((state) =>
      state.playerQueue
        .slice(state.playerQueueIndex + 1, state.playerQueueIndex + 1 + rows)
        .map((item) => {
          const idea = findIdeaInLibrary(state.workspaces, item.ideaId);
          return findClipInIdea(idea, item.clipId)?.title || idea?.title || "";
        })
    )
  );
  const firstIndex = useStore((state) => state.playerQueueIndex + 1);

  const jumpTo = (index: number) => {
    const state = useStore.getState();
    state.setPlayerQueue(state.playerQueue, index, true);
  };

  return (
    <View style={{ marginTop: spacing.md, minHeight: UP_NEXT_LABEL_HEIGHT + rows * QUEUE_ROW_HEIGHT }}>
      {titles.length > 0 ? <Text style={s.upNextLabel}>{t("nowPlaying.upNext")}</Text> : null}
      {titles.map((title, offset) => (
        <Press
          // Haptics (Press default): `tap` — the queue panel's row does the same.
          key={firstIndex + offset}
          style={s.upNextRow}
          onPress={() => jumpTo(firstIndex + offset)}
          accessibilityRole="button"
          accessibilityLabel={title || t("common.untitled")}
        >
          <UserText style={s.upNextTitle} numberOfLines={1}>
            {title || t("common.untitled")}
          </UserText>
        </Press>
      ))}
    </View>
  );
});

const UP_NEXT_LABEL_HEIGHT = 20;
/** `transportFooterZone`'s own, under the full player's transport. */
const FOOT_PADDING = 10;

const s = StyleSheet.create({
  page: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.page,
  },
  body: {
    flex: 1,
    paddingHorizontal: spacing.xxl,
    gap: spacing.md,
  },
  grabberRow: {
    alignItems: "center",
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
  },
  grabber: {
    width: 40,
    height: 5,
    borderRadius: radii.round,
    backgroundColor: colors.textMuted,
  },
  artArea: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  artShadow: {
    ...shadows.card,
    borderRadius: radii.xl,
    backgroundColor: colors.surfaceContainer,
  },
  artClip: {
    flex: 1,
    borderRadius: radii.xl,
    overflow: "hidden",
  },
  artImage: {
    width: "100%",
    height: "100%",
  },
  words: {
    alignItems: "center",
    gap: spacing.xs,
  },
  titleNamed: {
    ...textTokens.headerTitle,
    textAlign: "center",
  },
  // A timestamp or a recorder's filename is not a name: quiet Jakarta, never the serif.
  titleMachine: {
    ...textTokens.body,
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 18,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  placeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  place: {
    ...textTokens.supporting,
    textAlign: "center",
    flexShrink: 1,
  },
  progress: {
    direction: "ltr",
  },
  times: {
    flexDirection: "row",
    justifyContent: "space-between",
  },
  time: {
    ...textTokens.caption,
    fontVariant: ["tabular-nums"],
  },
  upNextLabel: {
    ...textTokens.annotation,
    height: UP_NEXT_LABEL_HEIGHT,
  },
  upNextRow: {
    height: QUEUE_ROW_HEIGHT,
    justifyContent: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  upNextTitle: {
    ...textTokens.body,
  },
});
