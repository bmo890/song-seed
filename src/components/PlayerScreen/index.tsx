import { metaLine } from "../../i18n/direction";
import { findWorkspaceOfIdea } from "../../state/librarySelectors";
import { artForIdea } from "../../domain/ideaPhoto";
import { artUris } from "../../design/covers";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createLivePositionEstimator } from "../../domain/transportPosition";
import { BackHandler, Dimensions, Platform, Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import type { ClipKeptPractice, ClipSection, PracticeMarker } from "../../types";
import { styles } from "../../styles";
import { colors } from "../../design/tokens";
import { useFullPlayerContext } from "../../hooks/FullPlayerProvider";
import { fmtDuration, formatClipDate } from "../../utils";
import { TransportLayout, type TransportLayoutHandle } from "../common/TransportLayout";
import { useTransportScrubbing } from "../../hooks/useTransportScrubbing";
import { usePlayerTransportClock } from "./hooks/usePlayerTransportClock";
import { usePlaybackClick } from "../../hooks/usePlaybackClick";
import { resolvePreviousAction } from "../../domain/transportPrevious";
import { wasLyricsEditedSinceTake } from "../../domain/lyrics";
import { usePracticeLoopController } from "./hooks/usePracticeLoopController";
import { usePlayerSpeedControls } from "./hooks/usePlayerSpeedControls";
import { useStepUpLoop } from "./hooks/useStepUpLoop";
import { usePerClipPractice } from "./hooks/usePerClipPractice";
import { sameKeptPractice, toggleKeptPart } from "../../domain/keptPractice";
import { parseToneFlags } from "../../domain/overdub";
import { clickRateBounds } from "../../domain/stepUpLoop";
import { haptic } from "../../design/haptics";
import { toast, toastStore } from "../common/toastStore";
import { actionIcons } from "../common/actionIcons";
import { usePlayerPins } from "./hooks/usePlayerPins";
import { useIsReadOnlyIdea } from "../../hooks/useReadOnly";
import { isIdeaReadOnly } from "../../domain/itemLocator";
import { usePlayerSections } from "./hooks/usePlayerSections";
import { useUndoHistory } from "../common/useUndoHistory";
import { useClipAnalysis } from "./hooks/useClipAnalysis";
import { usePlayerScreenData } from "./hooks/usePlayerScreenData";
import { usePlayerScreenLifecycle } from "./hooks/usePlayerScreenLifecycle";
import { usePlayerPracticePitchTransport } from "./hooks/usePlayerPracticePitchTransport";
import { usePlayerScreenUi } from "./hooks/usePlayerScreenUi";
import { appActions } from "../../state/actions";
import { saveClipTextEdits } from "../../state/clipTextEdits";
import { layerAffordances } from "../../domain/layerAffordances";
import { useStore } from "../../state/useStore";
import { PlayerFaceSwitch } from "../common/PlayerFaceSwitch";
import { openCollectionCover, openIdeaPhoto } from "../../services/ideaPhotoActions";
import { isPlaybackNearEnd } from "../../services/transportPlayback";
import { PlayerTimeline } from "./components/PlayerTimeline";
import { PlayerHeaderSection } from "./components/PlayerHeaderSection";
import { PlayerFooterSection } from "./components/PlayerFooterSection";
import { PlayerPracticeDrawers } from "./components/PlayerPracticeDrawers";
import { PlayerSupportSections, type NotesTarget } from "./components/PlayerSupportSections";
import { PlayerLayersBench, openCombineChooser, type LayerSheetHandle } from "./components/PlayerLayersBench";
import type { LineUpHear } from "./components/LineUpStage";
import { MAX_LAYERS_PER_TAKE, buildLineUpMixPlan, buildSoloMixInputs, TAKE_SOLO_ID } from "../../domain/overdub";
import { releaseSoloMixFiles, renderSoloMixFile } from "../../services/soloMix";
import { useLayerPrefsStore } from "../../state/useLayerPrefsStore";
import { usePracticePrefsStore } from "../../state/usePracticePrefsStore";
import { speedBaseBpm } from "../../domain/tempoSpeed";
import { looksMachineNamed } from "../../domain/titleNaming";
import { HelpSheet } from "../common/HelpSheet";
import { HelpButton } from "../common/HelpButton";
import { LayerLanesFoot } from "../common/OverdubLayerLanes";
import { OVERDUB_HELP } from "../common/helpContent";
import { PlayerArtifactReader, FollowSpeedControl } from "./components/PlayerArtifactReader";
import { lyricChordSummary, selectAnySketch } from "./components/PlayerArtifactDoors";
import { buildLyricPreview } from "../../domain/pagePreview";
import type { ListeningBelow } from "../../domain/reelLanes";
import { InkKey, inkKeyColor } from "../common/InkKey";
import { MarksToggle } from "./components/MarksToggle";
import { ReadingSheet, ReadingSizeLine, readingKeyLabel } from "../common/ReadingSheet";
import { linesFromText } from "../common/SongReading";
import { useChartPrefsStore, useReadingChordShift } from "../../state/useChartPrefsStore";
import { playbackChordShift, transposeChordSheet, transposeLyricsLines } from "../../domain/transpose";
import { Press } from "../common/Press";
import { PinDetailModal } from "./components/PinDetailModal";
import { PlayerLyricsWriter } from "./components/PlayerLyricsWriter";
import { playerScreenStyles } from "./styles";
import { getVisibleTimelineRange } from "./helpers";
import { openIdeaInCollection, openSketchPage, openWhatIsPlaying } from "../../navigation";
import { AppAlert } from "../common/AppAlert";
import { getClipOverdubStemCount, getClipPlaybackDurationMs } from "../../domain/clipPresentation";
import { canAddOverdubLayer, FREE_OVERDUB_LAYERS, isPracticeToolPro, isTowardOriginal, type PracticeTool } from "../../domain/proGating";
import { useProLocked } from "../common/ProMark";
import { hasProAccess } from "../../domain/entitlements";
import { ensureProFor, openProUpsell, countProUse } from "../common/proUpsell";
import { useTranslation } from "react-i18next";
import { resolveSectionEdit, sectionDisplayLabel } from "../../domain/playerSections";
import { durations } from "../../design/motion";
import { userFacingMessage } from "../../i18n/userFacingError";

const PRACTICE_SPEED_PRESETS = [0.5, 0.75, 1, 1.25, 1.5] as const;
const PRACTICE_SPEED_MIN = 0.5;
const PRACTICE_SPEED_MAX = 1.5;
/** How long Tools settle before the Keep switch writes them to the take. */
const KEEP_SETTLE_MS = 700;
/** How much song plays before a layer comes in when its sheet plays it. */
const LAYER_RUN_UP_MS = 2000;

// Stable empty arrays so hiding reel markers doesn't churn the memoized timeline.
const EMPTY_MARKERS: PracticeMarker[] = [];
const EMPTY_SECTIONS: ClipSection[] = [];

// Release past a quarter of the way down (px) collapses the sheet; a deliberate
// fast flick (px/s) collapses it from anywhere.
const SHEET_DISMISS_DISTANCE = Dimensions.get("window").height * 0.25;
const SHEET_DISMISS_VELOCITY = 1200;

/** Full view's stand-in for the reel: a hairline thread above the transport
 *  carrying playback position, driven off the transport clock's shared values
 *  so it rides the UI thread like the tape does. It scrubs, too — drag previews
 *  along the thread and commits the seek on release; a tap jumps straight
 *  there. The visible line stays 2px; the touchable row around it does not. */
function ProgressThread({
  sharedCurrentTimeMs,
  sharedDurationMs,
  onSeek,
}: {
  sharedCurrentTimeMs: SharedValue<number>;
  sharedDurationMs: SharedValue<number>;
  onSeek: (timeMs: number) => void;
}) {
  const trackWidth = useSharedValue(0);
  const scrubbing = useSharedValue(false);
  const scrubX = useSharedValue(0);

  const commitAt = useCallback(
    (fraction: number) => {
      const duration = sharedDurationMs.value;
      if (duration > 0) onSeek(Math.max(0, Math.min(duration, fraction * duration)));
    },
    [onSeek, sharedDurationMs]
  );

  const gesture = React.useMemo(() => {
    const clampX = (x: number, width: number) => {
      "worklet";
      return Math.max(0, Math.min(width, x));
    };
    const pan = Gesture.Pan()
      .onStart((e) => {
        scrubbing.value = true;
        scrubX.value = clampX(e.x, trackWidth.value);
      })
      .onChange((e) => {
        scrubX.value = clampX(e.x, trackWidth.value);
      })
      .onEnd(() => {
        const width = trackWidth.value;
        if (width > 0) runOnJS(commitAt)(scrubX.value / width);
      })
      .onFinalize(() => {
        scrubbing.value = false;
      });
    const tap = Gesture.Tap().onEnd((e) => {
      const width = trackWidth.value;
      if (width > 0) runOnJS(commitAt)(clampX(e.x, width) / width);
    });
    return Gesture.Race(pan, tap);
  }, [commitAt, scrubX, scrubbing, trackWidth]);

  const fillStyle = useAnimatedStyle(() => {
    const width = trackWidth.value;
    if (scrubbing.value && width > 0) {
      return { width: `${(scrubX.value / width) * 100}%` };
    }
    const duration = sharedDurationMs.value;
    const pct = duration > 0 ? Math.min(100, (sharedCurrentTimeMs.value / duration) * 100) : 0;
    return { width: `${pct}%` };
  });

  return (
    <GestureDetector gesture={gesture}>
      <View
        style={playerScreenStyles.progressThreadRow}
        onLayout={(e) => {
          trackWidth.value = e.nativeEvent.layout.width;
        }}
      >
        <View style={playerScreenStyles.progressThreadTrack}>
          <Animated.View style={[playerScreenStyles.progressThreadFill, fillStyle]} />
        </View>
      </View>
    </GestureDetector>
  );
}

/** Minimal navigation surface the player needs, provided by PlayerSheet: the
 *  player is a root-level sheet (not a route), so "goBack" means "collapse the
 *  sheet" and "navigate" reaches the root navigator for Editor/Recording/etc. */
export type PlayerSheetNavigation = {
  goBack: () => void;
  canGoBack: () => boolean;
  navigate: (routeName: string, params?: object) => void;
};

/**
 * Memoized: the sheet renders this with a stable navigation object, a shared
 * value and two booleans, so a root re-render (navigation, drawer toggle) no
 * longer re-runs the player's hooks while it is docked. Its own updates come
 * from its store subscriptions and the full-player context.
 */
export const PlayerScreen = React.memo(PlayerScreenInner);

function PlayerScreenInner({
  navigation,
  isActive,
  audioYielded = false,
  dragY,
  sheetInMotion,
}: {
  navigation: PlayerSheetNavigation;
  isActive: boolean;
  /** A screen on top that takes the audio itself (recorder, editor): the
   *  pitch/sound engine hands its transport back while it is up. */
  audioYielded?: boolean;
  /** Sheet vertical offset owned by PlayerSheet (0 = open). The header drag
   *  gesture writes to it so the whole sheet tracks the thumb. */
  dragY: SharedValue<number>;
  /** True while the sheet's open/close animation runs — freezes this subtree. */
  sheetInMotion: boolean;
}) {
  const { t } = useTranslation();
  const isFocused = isActive;

  const ui = usePlayerScreenUi();
  const draggingMarkerId = useSharedValue("");
  const draggingMarkerX = useSharedValue(0);
  const timelineAudioProgress = useSharedValue(0);
  const pauseVisualHoldMs = useSharedValue(-1);
  const pauseVisualHoldToken = useSharedValue(0);
  const setPauseDisplayPositionRef = React.useRef<((positionMs: number) => void) | null>(null);
  const [pinPreview, setPinPreview] = useState<{ id: string; atMs: number } | null>(null);
  const [sectionPreview, setSectionPreview] = useState<{
    id: string;
    startMs?: number;
    endMs?: number;
  } | null>(null);
  const [helpTopic, setHelpTopic] = useState<"overdub" | null>(null);

  const fullPlayer = useFullPlayerContext();
  const {
    playerTarget: activePlayerTarget,
    playerPosition,
    positionChannel,
    playerDuration,
    playbackRate,
    isPlayerPlaying,
    finishedPlaybackToken,
    finishedPlaybackClipId,
    engineOpNonce,
    currentPlaybackSourceUri,
    openPlayer,
    syncPlayerSource,
    closePlayer,
    pausePlayer,
    playPlayer,
    seekTo,
    updateLockScreenMetadata,
    setPlaybackRate,
  } = fullPlayer;
  const data = usePlayerScreenData({
    playerDuration,
    currentPlaybackSourceUri,
    isPlaying: isPlayerPlaying,
  });
  const playerIdea = data.playerIdea;
  // The picture that stands for what plays, as on Now playing and the dock: a take
  // wears its sketch's photo, else its collection's cover.
  const playerCollections = useStore((s) =>
    playerIdea ? findWorkspaceOfIdea(s.workspaces, playerIdea.id)?.collections : undefined
  );
  const playerArt = playerIdea ? artForIdea(playerIdea, playerCollections ?? []) : undefined;
  const playerClip = data.playerClip;
  // Opened with an intent (the sketch's Lyrics tab: "Write along") —
  // land straight in the writer once the sketch is the target, then clear it so
  // the next plain open starts at the reel (2026-10-03).
  const playerOpenIntent = useStore((s) => s.playerOpenIntent);
  const openWriting = ui.openWriting;
  useEffect(() => {
    if (playerOpenIntent !== "write") return;
    if (!playerIdea) return;
    useStore.getState().setPlayerOpenIntent(null);
    // A parcel's (until Keep) or an archived sketch's words are read, not written.
    if (playerIdea.kind === "project" && !isIdeaReadOnly(useStore.getState().workspaces, playerIdea.id)) openWriting();
  }, [playerOpenIntent, playerIdea, openWriting]);
  const resolvedDisplayDuration = data.displayDuration;
  const isMixUpdating = data.isOverdubPreviewRendering;
  // The Sound drawer's click summary — the take's whole grid, tempo changes included.
  const clickDetail = useMemo(() => {
    const grid = playerClip?.recordingGrid;
    if (!grid) return null;
    const segments = grid.tempoMap?.segments;
    if (segments && segments.length > 1) {
      const first = segments[0];
      const last = segments[segments.length - 1];
      // The arrow points along time, so the line reads left to right in Hebrew too.
      return `\u200E${Math.round(first.bpm)} · ${first.meterId} → ${Math.round(last.bpm)} · ${last.meterId}`;
    }
    return `${Math.round(grid.bpm)} bpm · ${grid.meterId}`;
  }, [playerClip?.recordingGrid]);
  // Speed counted in BPM (2026-10-31): only a take whose grid the click trusts has a
  // tempo to count from; anywhere else the dial reads as a rate whatever was chosen.
  const speedTempoBpm = useMemo(() => speedBaseBpm(playerClip?.recordingGrid ?? null), [playerClip?.recordingGrid]);
  const speedUnit = usePracticePrefsStore((state) => state.speedUnit);
  const setSpeedUnit = usePracticePrefsStore((state) => state.setSpeedUnit);
  const speedBpmBase = speedTempoBpm != null && speedUnit === "bpm" ? speedTempoBpm : null;
  // The take's page (settled lyrics-versioning rules): a stamped take reads the
  // version it was sung from; "Show latest" flips forward for this open.
  const [lyricsShowLatest, setLyricsShowLatest] = useState(false);
  useEffect(() => setLyricsShowLatest(false), [playerClip?.id]);
  const clipStampDiffers =
    !!playerClip?.lyricsVersionId &&
    !data.clipLyrics.stampMissing &&
    data.clipLyrics.total > 0 &&
    data.clipLyrics.index !== data.clipLyrics.total;
  const readingStampedLyrics = clipStampDiffers && !lyricsShowLatest;
  // Soft honesty mark: the page this take was sung from has been edited since
  // the tape rolled (in-place edits don't fork — they leave this trace).
  const lyricsEditedSinceTake =
    !!playerClip?.lyricsVersionId &&
    !data.clipLyrics.stampMissing &&
    wasLyricsEditedSinceTake(data.clipLyrics.version, playerClip?.createdAt);
  const displayedLyricsVersion = readingStampedLyrics
    ? data.clipLyrics.version
    : data.latestLyricsVersion;
  const displayedLyricsText = readingStampedLyrics ? data.clipLyricsText : data.latestLyricsText;
  // When the displayed lyric version has chords, give the panel the structured
  // lines so it renders a chord chart (chords above lyrics) while playing.
  const lyricsChordLines = useMemo(() => {
    const lines = displayedLyricsVersion?.document.lines ?? [];
    return lines.some((line) => line.chords.length > 0) ? lines : undefined;
  }, [displayedLyricsVersion]);
  // ---- Reading ladder (settled 2026-08-06) ----
  // reading = an artifact holds the page (slim reel); fullView = the reel leaves
  // and a hairline thread above the transport carries position instead.
  const isReading = ui.mode === "player" && ui.readingArtifact !== null;
  const isWriting = isReading && ui.readingArtifact === "lyrics" && ui.lyricsWriting;
  const isFullView = isReading && !isWriting && ui.readingAltitude === "full";
  const chordSheet = playerIdea?.kind === "project" ? playerIdea.chordSheet ?? null : null;
  // How the song reads (shared with the songbook reader and setlist pages):
  // one remembered size and chords on/off, and this song's key and capo,
  // applied to what is drawn, never to the song itself.
  const readingZoom = useChartPrefsStore((st) => st.readingZoom);
  const chordsHidden = useChartPrefsStore((st) => st.chordsHidden);
  const readingShift = useReadingChordShift(playerIdea?.id);
  const readingKeyText = readingKeyLabel(t, readingShift.capo);
  // A pitched playback adds its own, temporary shift on top (2026-10-20): none
  // while the capo carries it, the pitch itself once the capo is off.
  const playAlongWithCapo = useChartPrefsStore((st) => st.playAlongWithCapo);
  const playbackShift = playbackChordShift(ui.pitchShiftSemitones, playAlongWithCapo).shift;
  const totalReadingShift = (readingShift.shift + playbackShift) % 12;
  const readingLyricLines = useMemo(() => {
    if (!lyricsChordLines) return linesFromText(displayedLyricsText);
    return totalReadingShift ? transposeLyricsLines(lyricsChordLines, totalReadingShift) : lyricsChordLines;
  }, [displayedLyricsText, lyricsChordLines, totalReadingShift]);
  const readingChordSheet = useMemo(
    () => (chordSheet && totalReadingShift ? transposeChordSheet(chordSheet, totalReadingShift) : chordSheet),
    [chordSheet, totalReadingShift]
  );
  const hasChart = useMemo(
    () =>
      !!chordSheet &&
      chordSheet.sections.some((section) =>
        section.kind === "text" ? !!section.text?.trim() : section.measures.length > 0
      ),
    [chordSheet]
  );
  // The top of the lyric page, as the listening page's Lyrics tile prints it.
  const lyricsPreview = useMemo(() => buildLyricPreview(displayedLyricsText), [displayedLyricsText]);
  const doorChordSummary = useMemo(() => lyricChordSummary(lyricsChordLines), [lyricsChordLines]);
  // Whispered version meta — the IDENTITY of the page on display ("v2 of 4"),
  // not a tally. Never a second-precision timestamp.
  const lyricsMeta = useMemo(() => {
    const updatedAt = displayedLyricsVersion?.updatedAt;
    if (!updatedAt) return null;
    const total = data.clipLyrics.total || 1;
    const index = readingStampedLyrics ? data.clipLyrics.index : total;
    const identity = total > 1 ? t("player.versionOf", { index, total }) : "v1";
    return metaLine([identity, formatClipDate(updatedAt)]);
  }, [displayedLyricsVersion?.updatedAt, data.clipLyrics.total, data.clipLyrics.index, readingStampedLyrics, t]);
  // What sits above the transport on the listening page, so the reel can take
  // exactly the room that is left (domain/reelLanes).
  // The recording's own note, written from the Notes page. It lives on the clip (a
  // take keeps it when the clip grows into a sketch), in the idea's own workspace.
  // The page saves to the take it was OPENED on (it holds the ids), not the one
  // playing at Save (12a A-H2); a clip idea's own notes move with it (12c C-H1).
  const notesIdeaId = playerIdea?.id ?? null;
  const notesClipId = playerClip?.id ?? null;
  const saveClipNotes = useCallback((target: NotesTarget, notes: string) => {
    saveClipTextEdits(target.ideaId, target.clipId, { notes });
  }, []);
  // The page body between title and transport, as laid out: the listening reel
  // takes its top half (domain/reelLanes listeningReelHeightForBody).
  const [bodyHeight, setBodyHeight] = useState(0);
  const anySketch = useStore(selectAnySketch);
  const listeningBelow = useMemo<ListeningBelow>(() => {
    const pages: ListeningBelow["pages"] =
      playerIdea?.kind === "project"
        ? (data.hasProjectLyrics && lyricsPreview.length > 0) || hasChart
          ? "tiles"
          : "slots"
        : playerIdea?.kind === "clip"
          ? anySketch
            ? "slots"
            : "tiles"
          : "none";
    // The note is a page in the row now, not a margin line under the toolbar.
    return { pages, note: false };
  }, [anySketch, data.clipNotes, data.hasProjectLyrics, hasChart, lyricsPreview, playerIdea?.kind]);
  // Marker visibility only matters when the clip has marks to show or hide.
  const hasMarks = data.practiceMarkers.length > 0 || data.sections.length > 0;
  // While a pin is dragged/nudged we override its position locally so the reel moves live,
  // without writing the whole library snapshot to SQLite on every tick.
  const previewedMarkers = useMemo(() => {
    if (!pinPreview) return data.practiceMarkers;
    return data.practiceMarkers.map((marker) =>
      marker.id === pinPreview.id ? { ...marker, atMs: pinPreview.atMs } : marker
    );
  }, [data.practiceMarkers, pinPreview]);
  // Same live-override trick for a section boundary while its slider is dragged.
  // The preview runs through the same resolver the commit uses, so dragging an
  // end into the next section visibly pushes that section instead of sliding
  // under it with no sign of movement (founder, 2026-10-11).
  const previewedSections = useMemo(() => {
    if (!sectionPreview) return data.sections;
    return resolveSectionEdit(
      data.sections,
      sectionPreview.id,
      {
        ...(sectionPreview.startMs != null ? { startMs: sectionPreview.startMs } : null),
        ...(sectionPreview.endMs != null ? { endMs: sectionPreview.endMs } : null),
      },
      resolvedDisplayDuration || 0
    );
  }, [data.sections, sectionPreview, resolvedDisplayDuration]);
  // The layers under the reel: one named row each, in recording order, on the
  // take's timeline. The lanes are the layer list (2026-10-22).
  const overdubLayerLanes = useMemo(
    () =>
      data.overdubStemEntries.map((stem) => ({
        id: stem.id,
        title: stem.title,
        offsetMs: stem.offsetMs,
        durationMs: stem.durationMs,
        isMuted: stem.isMuted,
        peaks: stem.waveformPeaks,
        readsAsName: !looksMachineNamed(stem.title),
      })),
    [data.overdubStemEntries]
  );
  const layerLanesCollapsed = useLayerPrefsStore((state) => state.lanesCollapsed);
  const toggleLayerLanes = useCallback(() => {
    haptic.tap(); // Vocabulary: tap = a control toggles.
    const prefs = useLayerPrefsStore.getState();
    prefs.setLanesCollapsed(!prefs.lanesCollapsed);
  }, []);
  // The lanes under the reel ARE the layer list (founder, 2026-10-22). A lane opens
  // its layer's sheet; Solo and Mute sit on its name line. The sheet and the merge
  // picker live in PlayerLayersBench, driven through this.
  const layerSheetRef = useRef<LayerSheetHandle>(null);
  const openLayerSheet = useCallback((laneId: string) => layerSheetRef.current?.openLayer(laneId), []);

  // ── Solo (founder, 2026-10-22) ────────────────────────────────────────────
  // A switch per layer, any number at once. While any is on, the main transport plays
  // only the soloed layers (the take and the rest silent), in time with the reel: one
  // player, one playhead. Not saved: a new clip, or leaving the full player, ends it.
  const [soloedLayerIds, setSoloedLayerIds] = useState<string[]>([]);
  // While the Line up page is open it says what is heard (2026-12-30); the switches keep
  // their own state underneath and come straight back when it closes.
  const [lineUp, setLineUp] = useState<{ stemId: string; hear: LineUpHear } | null>(null);
  const [soloScope, setSoloScope] = useState<string | null>(playerClip?.id ?? null);
  const nextSoloScope = isFocused ? playerClip?.id ?? null : null;
  if (soloScope !== nextSoloScope) {
    setSoloScope(nextSoloScope);
    if (soloedLayerIds.length > 0) setSoloedLayerIds([]);
    if (lineUp) setLineUp(null);
  }
  const toggleSoloLayer = useCallback((laneId: string) => {
    setSoloedLayerIds((current) =>
      current.includes(laneId) ? current.filter((id) => id !== laneId) : [...current, laneId]
    );
  }, []);
  const heardAloneIds = useMemo(() => {
    if (!lineUp) return soloedLayerIds;
    if (lineUp.hear === "song") return [TAKE_SOLO_ID];
    if (lineUp.hear === "layer") return [lineUp.stemId];
    // Both is the mix itself, unless the layer is muted in it.
    const muted = playerClip?.overdub?.stems.find((stem) => stem.id === lineUp.stemId)?.isMuted;
    return muted ? [TAKE_SOLO_ID, lineUp.stemId] : [];
  }, [lineUp, playerClip, soloedLayerIds]);
  const lineUpStemId = lineUp?.stemId;
  const lineUpMixPlan = useMemo(
    () => (playerClip && lineUpStemId ? buildLineUpMixPlan(playerClip, lineUpStemId) : null),
    [lineUpStemId, playerClip]
  );
  const soloInputs = useMemo(
    () => (playerClip && heardAloneIds.length > 0 ? buildSoloMixInputs(playerClip, heardAloneIds) : null),
    [heardAloneIds, playerClip]
  );
  const soloKey = soloInputs ? JSON.stringify(soloInputs) : null;
  const soloClipId = playerClip?.id ?? null;
  const [soloMix, setSoloMix] = useState<{ key: string; uri: string; clipId: string | null } | null>(null);
  const soloInputsRef = useRef(soloInputs);
  soloInputsRef.current = soloInputs;
  useEffect(() => {
    const inputs = soloInputsRef.current;
    if (!soloKey || !inputs) {
      // The next solo must not begin with this one.
      setSoloMix(null);
      return;
    }
    let live = true;
    // A short settle so a run of nudges or quick taps renders once.
    const timer = setTimeout(() => {
      renderSoloMixFile(inputs)
        .then((uri) => {
          if (live) setSoloMix({ key: soloKey, uri, clipId: soloClipId });
        })
        .catch((error) => {
          if (!live) return;
          console.warn("[solo] render failed", error);
          haptic.error(); // Vocabulary: failures fire error.
          setSoloedLayerIds([]);
          setLineUp((current) => (current ? { ...current, hear: "both" } : current));
        });
    }, 150);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [soloClipId, soloKey]);
  useEffect(() => releaseSoloMixFiles, []);
  // Until a new set's file is ready the previous one keeps sounding (as a mute does);
  // with nothing soloed the clip's own mix comes straight back.
  const soloMixUri = soloKey && soloMix?.clipId === soloClipId ? soloMix.uri : null;
  const soloPending = !!soloKey && soloMix?.key !== soloKey;
  const playbackClip = useMemo(
    () =>
      soloMixUri && playerClip
        ? {
            ...playerClip,
            overdub: playerClip.overdub
              ? {
                  ...playerClip.overdub,
                  renderedMixUri: soloMixUri,
                  renderedMixDurationMs: getClipPlaybackDurationMs(playerClip),
                }
              : playerClip.overdub,
          }
        : null,
    [soloMixUri, playerClip]
  );
  const enginePlaybackUri = soloMixUri ?? data.playbackAudioUri;
  const pauseFullPlayerAtVisiblePosition = useCallback(async () => {
    const durationMs = resolvedDisplayDuration || playerDuration;
    const visualProgress = timelineAudioProgress.value;
    const visualPositionMs = Math.max(
      0,
      Math.min(durationMs || 0, visualProgress * (durationMs || 0))
    );
    const pauseCorrectionDeltaMs = Math.abs(visualPositionMs - playerPosition);
    const shouldCorrectNativePause =
      durationMs > 0 &&
      visualProgress > 0 &&
      Number.isFinite(visualPositionMs) &&
      pauseCorrectionDeltaMs > 12 &&
      pauseCorrectionDeltaMs <= 250;

    if (shouldCorrectNativePause) {
      pauseVisualHoldMs.value = visualPositionMs;
      pauseVisualHoldToken.value += 1;
      setPauseDisplayPositionRef.current?.(visualPositionMs);
    }

    await pausePlayer();

    if (shouldCorrectNativePause) {
      await seekTo(visualPositionMs);
    }
  }, [
    pausePlayer,
    pauseVisualHoldMs,
    pauseVisualHoldToken,
    playerDuration,
    playerPosition,
    resolvedDisplayDuration,
    seekTo,
    timelineAudioProgress,
  ]);
  // Mirrors playbackClick.wantsEngine (declared below, it reads this transport's clock).
  const [clickWantsEngine, setClickWantsEngine] = useState(false);
  const practicePitchTransport = usePlayerPracticePitchTransport({
    mode: ui.mode,
    isFocused,
    // Docked, or under the drawer or a lyric editor, the clip keeps sounding as
    // set (2026-10-21: it used to snap back to its original pitch and tone).
    engaged: !audioYielded,
    sourceInSync: activePlayerTarget?.clipId === playerClip?.id,
    clip: playerClip
      ? {
          id: playerClip.id,
          audioUri: enginePlaybackUri,
        }
      : null,
    pitchShiftSemitones: ui.pitchShiftSemitones,
    // Live level and tone apply to the raw take only. A take with layers plays its
    // rendered mix, which already carries the root's settings in the bake.
    sound:
      playerClip && data.playbackAudioUri === (playerClip.audioUri ?? null)
        ? data.overdubRootSettings
        : null,
    clickWantsEngine,
    playerShouldAutoplay: data.playerShouldAutoplay,
    fullPlayerPosition: playerPosition,
    fullPlayerDuration: resolvedDisplayDuration,
    fullPlayerPlaybackRate: playbackRate,
    fullPlayerIsPlaying: isPlayerPlaying,
    pauseFullPlayer: pauseFullPlayerAtVisiblePosition,
    playFullPlayer: playPlayer,
    seekFullPlayerTo: seekTo,
    setFullPlayerPlaybackRate: setPlaybackRate,
    setFullPlayerMuted: fullPlayer.setMuted,
    getFullPlayerIsBuffering: fullPlayer.getIsBuffering,
  });
  // Stale-position invariant: until the engine's loaded target matches the on-screen
  // clip (the source swap hasn't completed — or failed silently), whatever position the
  // full player reports belongs to the PREVIOUS clip. Show the new clip at 0:00 rather
  // than adopting it. Practice mode is exempt: it owns its own native transport whose
  // position is per-clip by construction.
  const engineMatchesScreenClip = activePlayerTarget?.clipId === playerClip?.id;
  const effectivePlayerPosition =
    practicePitchTransport.isOwningNativeTransport || engineMatchesScreenClip
      ? practicePitchTransport.effectivePositionMs
      : 0;
  // Ref mirror of the scrub position so callbacks (record-a-layer punch-in) can read it
  // at call time without re-creating on every playback tick.
  const playerPositionMsRef = React.useRef(0);
  playerPositionMsRef.current = effectivePlayerPosition;
  // The playhead AS DRAWN. The reel's own shared progress is what the musician
  // is looking at; the React position above can lag it (a seek made while paused,
  // or before the engine has loaded this clip, moves the reel but not that
  // number). "Record a layer at the playhead" must mean the one on screen
  // (founder, 2026-10-13: it punched in at 0:00 after a paused scrub).
  const effectivePlayerDurationRef = React.useRef(0);
  const getVisiblePlayheadMs = useCallback(() => {
    const durationMs = effectivePlayerDurationRef.current;
    const drawn = timelineAudioProgress.value;
    if (durationMs > 0 && Number.isFinite(drawn) && drawn > 0) {
      return Math.round(Math.max(0, Math.min(1, drawn)) * durationMs);
    }
    return playerPositionMsRef.current;
  }, [timelineAudioProgress]);
  const effectivePlayerDuration =
    practicePitchTransport.effectiveDurationMs || resolvedDisplayDuration;
  effectivePlayerDurationRef.current = effectivePlayerDuration;
  const effectivePlaybackRate = practicePitchTransport.effectivePlaybackRate;
  const effectiveIsPlaying = practicePitchTransport.effectiveIsPlaying;
  // The playhead as of now, off the engine's raw reports: the rendered position above
  // commits about once a second, and a click phased from it lands anywhere in the bar.
  const livePosition = useMemo(createLivePositionEstimator, []);
  const liveChannelDrivenRef = useRef(false);
  // The take's own beat grid, clicking along with playback (and counting in). Reads
  // the position lazily at sync moments — never re-renders on the transport clock.
  const playbackClick = usePlaybackClick({
    grid: playerClip?.recordingGrid ?? null,
    isPlaying: effectiveIsPlaying,
    playbackRate: effectivePlaybackRate,
    getPositionMs: () =>
      (liveChannelDrivenRef.current ? livePosition.read(Date.now()) : null) ?? playerPositionMsRef.current,
    describePositionSource: () =>
      !liveChannelDrivenRef.current
        ? "rendered"
        : livePosition.read(Date.now()) == null
          ? "rendered(no reports)"
          : "live",
    inStream: {
      supported:
        practicePitchTransport.capabilities.supportsPlayAlongClick && practicePitchTransport.isPitchShiftAvailable,
      owns: practicePitchTransport.isNativeClockActive,
      sourceUri: enginePlaybackUri ?? null,
      haptics: practicePitchTransport.capabilities.supportsPlayAlongHaptic,
    },
  });
  useEffect(() => {
    setClickWantsEngine(playbackClick.wantsEngine);
  }, [playbackClick.wantsEngine]);
  // What a take keeps with it (the Keep switches, one per drawer), read when
  // this session meets the clip for the first time. A drawer not kept opens
  // neutral.
  const latestClipRef = useRef(playerClip);
  latestClipRef.current = playerClip;
  const keptFor = useCallback((clipId: string) => {
    const kept = latestClipRef.current?.id === clipId ? latestClipRef.current.keptPractice : undefined;
    return kept
      ? {
          pitchSemitones: kept.sound?.pitchSemitones ?? 0,
          playbackRate: kept.sound?.playbackRate ?? 1,
          clickEnabled: kept.sound?.clickEnabled ?? false,
          countIn: kept.loop?.countIn ?? "off",
        }
      : undefined;
  }, []);
  const keptLoopFor = useCallback((clipId: string) => {
    const loop = latestClipRef.current?.id === clipId ? latestClipRef.current.keptPractice?.loop?.region : undefined;
    return loop ? { start: loop.startMs, end: loop.endMs } : undefined;
  }, []);
  const playbackClickLevel = useStore((s) => s.playbackClickLevel);
  const setPlaybackClickLevel = useStore((s) => s.setPlaybackClickLevel);
  const playbackClickHaptic = useStore((s) => s.playbackClickHaptic);
  const setPlaybackClickHaptic = useStore((s) => s.setPlaybackClickHaptic);
  const metronomeClickVoice = useStore((s) => s.metronomeClickVoice);
  const setMetronomeClickVoice = useStore((s) => s.setMetronomeClickVoice);
  // The reel takes position straight off the engine, with no render in between — a React
  // commit landing mid-animation is what pulled its overlays off the tape. The channel is
  // only allowed to drive when the full player genuinely owns the transport AND the engine
  // is loaded with the clip on screen; otherwise position still arrives as a prop, which is
  // what keeps the stale-position invariant above honest.
  // While the pitch engine plays the clip its reports take the same channel, so
  // pitched playback renders once a second like plain playback (2026-10-21).
  const nativeClockActive = practicePitchTransport.isNativeClockActive;
  const channelDriven =
    nativeClockActive || (engineMatchesScreenClip && !practicePitchTransport.isOwningNativeTransport);
  const clockPositionChannel = nativeClockActive ? practicePitchTransport.positionChannel : positionChannel;
  liveChannelDrivenRef.current = channelDriven;
  useEffect(
    () => clockPositionChannel.subscribe((report) => livePosition.report(report, Date.now())),
    [clockPositionChannel, livePosition]
  );
  const transportClock = usePlayerTransportClock({
    positionMs: effectivePlayerPosition,
    durationMs: effectivePlayerDuration,
    isPlaying: effectiveIsPlaying,
    playbackRate: effectivePlaybackRate,
    resetKey: playerClip?.id ?? null,
    resetPositionMs: 0,
    positionChannel: clockPositionChannel,
    channelDriven,
  });
  setPauseDisplayPositionRef.current = transportClock.setDisplayPositionMs;
  const hasPreviousTrack = data.playerQueueIndex > 0;
  const hasNextTrack = data.playerQueueIndex >= 0 && data.playerQueueIndex < data.playerQueue.length - 1;
  const transportScrub = useTransportScrubbing({
    isPlaying: effectiveIsPlaying,
    durationMs: effectivePlayerDuration,
    pause: practicePitchTransport.pause,
    play: practicePitchTransport.play,
    seekTo: practicePitchTransport.seekTo,
  });
  const { beginScrub, endScrub, cancelScrub } = transportScrub;
  const {
    playbackSpeed,
    speedPanelVisible,
    setSpeedPanelVisible,
    handleSpeedSlideStart,
    handleSpeedSliding,
    handleSpeedSlideEnd,
    handleSpeedTap,
  } = usePlayerSpeedControls({
    minSpeed: PRACTICE_SPEED_MIN,
    maxSpeed: PRACTICE_SPEED_MAX,
    playbackRate: effectivePlaybackRate,
    setPlaybackRate: practicePitchTransport.setPlaybackRate,
  });
  const visiblePracticeRange = useMemo(
    () =>
      getVisibleTimelineRange(
        effectivePlayerDuration,
        effectivePlayerPosition,
        ui.practiceZoomMultiple
      ),
    [effectivePlayerDuration, effectivePlayerPosition, ui.practiceZoomMultiple]
  );
  // The loop wrap has to be timed against a position that is actually current. The
  // channel carries the engine's own ticks (~20Hz) with no render in between, where
  // the `playerPosition` prop only commits at ~5Hz by design.
  const freshPositionMsRef = useRef<number | null>(null);
  useEffect(() => {
    if (!channelDriven) {
      freshPositionMsRef.current = null;
      return;
    }
    return clockPositionChannel.subscribe((report) => {
      freshPositionMsRef.current = report.positionMs;
    });
  }, [channelDriven, clockPositionChannel]);
  const getFreshPositionMs = useCallback(() => freshPositionMsRef.current, []);
  // The step-up hook needs the controller's loop state, and the controller needs the
  // step-up pass counter — the cycle callback goes through a ref to break the tie.
  const stepUpLoopCycleRef = useRef<() => void>(() => {});
  const handleStepUpLoopCycle = useCallback(() => stepUpLoopCycleRef.current(), []);
  const {
    practiceLoopEnabled,
    practiceLoopRange,
    practiceLoopSelection,
    hasValidPracticeLoop,
    isPinDragging,
    setPracticeLoopRange,
    cancelPendingPracticeSeek,
    handleLoopAwareSeek,
    handlePracticeLoopToggle,
    handleTransportToggle,
    handlePinDragStateChange,
    resetPracticeLoopRange,
    movePracticeLoopToPlayhead,
  } = usePracticeLoopController({
    clipId: playerClip?.id,
    // Line up has its own Repeat; two loops would fight over the playhead.
    loopSurfaceActive: (ui.mode === "practice" || isWriting) && !lineUp,
    durationMs: effectivePlayerDuration,
    playerPosition: effectivePlayerPosition,
    isPlayerPlaying: effectiveIsPlaying,
    playbackRate: effectivePlaybackRate,
    isScrubbing: transportScrub.isScrubbing,
    seekTo: practicePitchTransport.seekTo,
    playPlayer: practicePitchTransport.play,
    pausePlayer: practicePitchTransport.pause,
    onDisplaySeek: transportClock.setDisplayPositionMs,
    getFreshPositionMs,
    keptLoopFor,
    onLoopCycle: handleStepUpLoopCycle,
    visibleWindowStartMs: visiblePracticeRange.start,
    visibleWindowEndMs: visiblePracticeRange.end,
  });
  // Step up: the loop's speed ladder. While the click is sounding, its supported
  // range fences the climb so the ladder can't carry the click into silence.
  const stepUpClickBounds = useMemo(
    () =>
      playbackClick.enabled && playbackClick.isAvailable
        ? clickRateBounds(playerClip?.recordingGrid ?? null)
        : null,
    [playbackClick.enabled, playbackClick.isAvailable, playerClip?.recordingGrid]
  );
  const stepUpSpeedBounds = useMemo(
    () => ({ minRate: PRACTICE_SPEED_MIN, maxRate: PRACTICE_SPEED_MAX }),
    []
  );
  // A finished drill stops the transport: the plan had a defined end, and looping on
  // at full speed reads as the tool having forgotten it was counting. The toast says
  // why the music stopped — silence alone would look like a fault.
  const handleStepUpComplete = useCallback(() => {
    void practicePitchTransport.pause();
    // Haptics: `success` — a completion the user waited for, always paired with a toast.
    haptic.success();
    toast(t("player.stepUpFinished"), "checkmark-circle-outline");
  }, [practicePitchTransport, t]);
  const stepUp = useStepUpLoop({
    clipId: playerClip?.id,
    isPracticeLoopActive: ui.mode === "practice" && practiceLoopEnabled,
    speedBounds: stepUpSpeedBounds,
    clickBounds: stepUpClickBounds,
    playbackRate: effectivePlaybackRate,
    setPlaybackRate: practicePitchTransport.setPlaybackRate,
    onDrillComplete: handleStepUpComplete,
  });
  stepUpLoopCycleRef.current = stepUp.handleLoopCycle;
  // Speed, pitch, click and count-in belong to the clip they were set on. Sits
  // after the step-up hook so its clip-change effect runs after the drill has
  // ended: the clip being left remembers the speed the musician set, not the
  // drill's rung, and the arriving clip's own speed is the last write.
  usePerClipPractice({
    keptFor,
    clipId: playerClip?.id,
    current: {
      pitchSemitones: ui.pitchShiftSemitones,
      playbackRate: stepUp.preDrillRate ?? effectivePlaybackRate,
      clickEnabled: playbackClick.enabled,
      countIn: ui.countInOption,
    },
    apply: (settings) => {
      if (ui.pitchShiftSemitones !== settings.pitchSemitones) ui.setPitchShiftSemitones(settings.pitchSemitones);
      if (Math.abs(effectivePlaybackRate - settings.playbackRate) > 0.001) {
        void practicePitchTransport.setPlaybackRate(settings.playbackRate);
      }
      if (playbackClick.enabled !== settings.clickEnabled) playbackClick.setEnabled(settings.clickEnabled);
      if (ui.countInOption !== settings.countIn) ui.setCountInOption(settings.countIn);
    },
  });
  const handleTransportToggleWithDisplaySync = useCallback(async () => {
    const loopControllerWillSeek =
      (ui.mode === "practice" || isWriting) && practiceLoopEnabled && hasValidPracticeLoop;
    const shouldDisplayRestart =
      !effectiveIsPlaying &&
      !loopControllerWillSeek &&
      !practicePitchTransport.isOwningNativeTransport &&
      isPlaybackNearEnd(effectivePlayerPosition, effectivePlayerDuration);

    if (shouldDisplayRestart) {
      transportClock.setDisplayPositionMs(0);
    }

    await handleTransportToggle();
  }, [
    effectiveIsPlaying,
    effectivePlayerDuration,
    effectivePlayerPosition,
    handleTransportToggle,
    hasValidPracticeLoop,
    isWriting,
    practiceLoopEnabled,
    practicePitchTransport.isOwningNativeTransport,
    transportClock,
    ui.mode,
  ]);
  // Undo/redo over the marks edited in the Tools drawer (sections + pins share
  // one history — an undo steps back whichever changed last). Snapshots are the
  // STORE's own values, never the lyrics-derived fallback markers or the
  // normalized view, so a restore writes back exactly what was there before.
  const marksSnapshot = useMemo(
    () => ({
      sections: playerClip?.sections ?? [],
      markers: playerClip?.practiceMarkers ?? [],
    }),
    [playerClip?.sections, playerClip?.practiceMarkers]
  );
  const marksSnapshotRef = useRef(marksSnapshot);
  marksSnapshotRef.current = marksSnapshot;
  const restoreMarks = useCallback(
    (value: { sections: ClipSection[]; markers: PracticeMarker[] }) => {
      if (!playerIdea?.id || !playerClip?.id) return;
      const state = useStore.getState();
      state.setClipSections(playerIdea.id, playerClip.id, value.sections);
      state.setClipPracticeMarkers(playerIdea.id, playerClip.id, value.markers);
    },
    [playerIdea?.id, playerClip?.id]
  );
  const marksHistory = useUndoHistory(marksSnapshot, restoreMarks);
  const recordMarksChange = useCallback(
    () => marksHistory.record(marksSnapshotRef.current),
    [marksHistory.record] // eslint-disable-line react-hooks/exhaustive-deps
  );
  // A different clip is a different history.
  const clearMarksHistory = marksHistory.clear;
  useEffect(() => {
    clearMarksHistory();
  }, [clearMarksHistory, playerClip?.id]);
  // Reading follows the SKETCH's artifacts: switching takes within one sketch
  // keeps the page open (same words), but landing on a different idea closes it —
  // otherwise a loose clip inherits the previous clip's empty reading surface.
  const closeReading = ui.closeReading;
  const readingIdeaRef = useRef<string | null>(null);
  useEffect(() => {
    const ideaId = playerIdea?.id ?? null;
    if (readingIdeaRef.current !== null && readingIdeaRef.current !== ideaId) {
      closeReading();
    }
    readingIdeaRef.current = ideaId;
  }, [closeReading, playerIdea?.id]);

  const {
    pinActionsTarget,
    pinActionsOwner,
    pinActionsVisible,
    setPinActionsTarget,
    setPinActionsVisible,
    handleAddPin,
    handleRepositionMarker,
    handlePinActions,
    handleEditPin,
    handleDeletePinId,
    expandedPinId,
    pinNoteDraft,
    setPinNoteDraft,
    togglePinExpanded,
    commitPinNote,
  } = usePlayerPins({
    playerIdeaId: playerIdea?.id,
    playerClipId: playerClip?.id,
    practiceMarkers: data.practiceMarkers,
    displayDuration: effectivePlayerDuration,
    playerPosition: effectivePlayerPosition,
    onBeforeChange: recordMarksChange,
  });
  const sectionsApi = usePlayerSections({
    playerIdeaId: playerIdea?.id,
    playerClipId: playerClip?.id,
    sections: data.sections,
    displayDuration: effectivePlayerDuration,
    playerPosition: effectivePlayerPosition,
    onBeforeChange: recordMarksChange,
  });
  const clipAnalysis = useClipAnalysis({
    playerIdeaId: playerIdea?.id,
    playerClipId: playerClip?.id,
    audioUri: data.playbackAudioUri,
    durationMs: effectivePlayerDuration,
  });
  // A layer's sheet plays through the main transport: the song a little before the
  // layer comes in, so you hear it arrive (2026-10-22: the sheet's own players fought
  // the reel for the playhead).
  const stemEntriesRef = useRef(data.overdubStemEntries);
  stemEntriesRef.current = data.overdubStemEntries;
  const playFromLayer = useCallback(
    async (stemId: string) => {
      const stem = stemEntriesRef.current.find((entry) => entry.id === stemId);
      if (!stem) return;
      await practicePitchTransport.seekTo(Math.max(0, stem.offsetMs - LAYER_RUN_UP_MS));
      await practicePitchTransport.play();
    },
    [practicePitchTransport]
  );
  const { seekTo: transportSeekTo } = practicePitchTransport;
  const { setDisplayPositionMs } = transportClock;
  const seekForLineUp = useCallback(
    async (ms: number) => {
      setDisplayPositionMs(ms);
      await transportSeekTo(ms);
    },
    [setDisplayPositionMs, transportSeekTo]
  );
  // Repeat (playlist-style): replay the clip from the top when it finishes.
  const replayClip = useCallback(async () => {
    await practicePitchTransport.seekTo(0);
    await practicePitchTransport.play();
  }, [practicePitchTransport]);
  // One object per id/title change: a fresh literal per render re-ran the
  // lifecycle's open/sync effects and recreated its handlers every second.
  const lifecycleIdeaId = playerIdea?.id;
  const lifecycleIdeaTitle = playerIdea?.title;
  const lifecycleIdea = useMemo(
    () => (lifecycleIdeaId ? { id: lifecycleIdeaId, title: lifecycleIdeaTitle ?? "" } : null),
    [lifecycleIdeaId, lifecycleIdeaTitle]
  );
  const lifecycle = usePlayerScreenLifecycle({
    navigation,
    isFocused,
    playerIdea: lifecycleIdea,
    playerClip,
    playbackAudioUri: enginePlaybackUri,
    playbackClip,
    currentPlaybackSourceUri,
    activeWorkspaceId: data.activeWorkspaceId,
    activePlayerTargetClipId: activePlayerTarget?.clipId,
    engineOpNonce,
    playerPosition,
    playerDuration,
    displayDuration: resolvedDisplayDuration,
    isPlayerPlaying: effectiveIsPlaying,
    finishedPlaybackToken: practicePitchTransport.isOwningNativeTransport
      ? practicePitchTransport.finishedPlaybackToken
      : finishedPlaybackToken,
    finishedPlaybackClipId: practicePitchTransport.isOwningNativeTransport
      ? practicePitchTransport.finishedPlaybackClipId
      : finishedPlaybackClipId,
    hasNextTrack,
    repeatEnabled: ui.repeatEnabled,
    replayClip,
    playerQueue: data.playerQueue,
    playerToggleRequestToken: data.playerToggleRequestToken,
    playerCloseRequestToken: data.playerCloseRequestToken,
    mode: ui.mode,
    suppressAutoplayOnOpen: practicePitchTransport.shouldSuppressSourceAutoplay,
    speedPanelVisible,
    openPlayer,
    syncPlayerSource,
    closePlayer,
    pausePlayer: practicePitchTransport.pause,
    updateLockScreenMetadata,
    beginScrub,
    endScrub,
    cancelScrub,
    cancelPendingPracticeSeek,
    handleTransportToggle: handleTransportToggleWithDisplaySync,
    setSpeedPanelVisible,
    prepareTransportForClose: practicePitchTransport.prepareForPlayerClose,
  });

  const countInBars = ui.countInOption === "1b" ? 1 : ui.countInOption === "2b" ? 2 : 0;
  // `lifecycle` and `playbackClick` are rebuilt every render; reading them through
  // refs keeps the transport callbacks below identity-stable, which is what lets
  // PlayerTimeline's memo hold across the once-a-second status commit (2026-09-24).
  // The refs are assigned in render, so a callback always sees the current objects.
  const lifecycleRef = useRef(lifecycle);
  lifecycleRef.current = lifecycle;
  const playbackClickRef = useRef(playbackClick);
  playbackClickRef.current = playbackClick;
  // Start playback behind a bar count-in (none → plain start). Shared by the
  // transport button and the Marks drawer's play-from glyph.
  const startPlaybackBehindCountIn = useCallback((bars: number) => {
    const togglePlay = () => lifecycleRef.current.handleTogglePlayPress();
    if (bars <= 0) {
      togglePlay();
      return;
    }
    void playbackClickRef.current
      .playWithCountIn(bars, togglePlay)
      .then((ran) => {
        if (!ran) {
          togglePlay();
        }
      })
      .catch(() => {
        // A failed count-in must never eat the play press — start playback plain.
        togglePlay();
      });
  }, []);

  // Count-in intercepts only a play START; pausing (and tapping during the count-in
  // itself) never counts. Falls through to a plain toggle whenever it can't run.
  const handleTogglePlayWithCountIn = useCallback(() => {
    const click = playbackClickRef.current;
    if (click.isCountingIn) {
      click.cancelCountIn();
      return;
    }
    // "3s" is a run-up of the SONG itself: back the playhead up three seconds and
    // play, so the musician hears where they are — the count-in a gridless take
    // deserves, and the one that works for punching into a loop.
    if (ui.countInOption === "3s" && !effectiveIsPlaying) {
      void (async () => {
        // Position at press time, read from the ref the readout keeps current.
        await handleLoopAwareSeek(Math.max(0, playerPositionMsRef.current - 3000));
        lifecycleRef.current.handleTogglePlayPress();
      })();
      return;
    }
    if (effectiveIsPlaying) {
      lifecycleRef.current.handleTogglePlayPress();
      return;
    }
    startPlaybackBehindCountIn(countInBars);
  }, [countInBars, effectiveIsPlaying, handleLoopAwareSeek, startPlaybackBehindCountIn, ui.countInOption]);

  // Committed position jumps re-phase the click immediately (drift checks are the
  // backstop, not the mechanism).
  const handleSeekWithClick = useCallback(
    async (timeMs: number) => {
      await handleLoopAwareSeek(timeMs);
      playbackClickRef.current.notifySeek(timeMs);
    },
    [handleLoopAwareSeek]
  );

  // The Marks drawer's row play glyph: cue the mark, then roll. The loop-aware seek
  // flags a manual jump, so the transport resumes from the mark rather than snapping
  // to the loop start, and a mark outside the loop simply re-arms it. While already
  // playing this is just the jump; otherwise the count-in choice applies exactly as
  // it does to the transport button (the 3s run-up backs up from the mark).
  const handlePlayFromMark = useCallback(
    async (ms: number) => {
      if (playbackClick.isCountingIn) playbackClick.cancelCountIn();
      if (effectiveIsPlaying) {
        await handleSeekWithClick(ms);
        return;
      }
      if (ui.countInOption === "3s") {
        await handleSeekWithClick(Math.max(0, ms - 3000));
        lifecycle.handleTogglePlayPress();
        return;
      }
      await handleSeekWithClick(ms);
      startPlaybackBehindCountIn(countInBars);
    },
    [
      countInBars,
      effectiveIsPlaying,
      handleSeekWithClick,
      lifecycle,
      playbackClick,
      startPlaybackBehindCountIn,
      ui.countInOption,
    ]
  );

  // As a sheet (not a route) there's nothing for the system back to pop —
  // intercept Android hardware/gesture back and collapse instead.
  const minimizePlayerRef = React.useRef(lifecycle.minimizePlayer);
  minimizePlayerRef.current = lifecycle.minimizePlayer;
  useEffect(() => {
    if (Platform.OS !== "android" || !isActive) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      minimizePlayerRef.current();
      return true;
    });
    return () => subscription.remove();
  }, [isActive]);

  // Prev restarts the take before it leaves it — the convention every player people
  // already know uses, and until now only the lock screen had it. Seeking through
  // handleSeekWithClick keeps the playback click in step with the jump.
  const handlePreviousPress = useCallback(() => {
    const action = resolvePreviousAction({
      positionMs: playerPositionMsRef.current,
      hasPreviousItem: hasPreviousTrack,
    });
    if (action === "restart") {
      void handleSeekWithClick(0);
      return;
    }
    // Through the ref: `lifecycle` is a fresh object every render, and it gave
    // the footer a new handler (and a render) on every readout tick.
    lifecycleRef.current.handlePreviousTrack();
  }, [handleSeekWithClick, hasPreviousTrack]);

  // Stable JS entry point for the gesture worklet (reads the live ref at call time).
  const runMinimize = useCallback(() => minimizePlayerRef.current(), []);

  // While the sheet is in motion the player's React subtree is FROZEN (see the
  // cached-element return below): the audio status hook re-renders this screen
  // at 20Hz during playback, and those commits visibly step/stutter against the
  // smooth UI-thread translate. Freezing drops commits to zero for the duration
  // of the gesture; shared-value-driven visuals (the reel) keep animating.
  const [sheetDragActive, setSheetDragActive] = useState(false);
  const dismissedInGesture = useSharedValue(false);
  const frozenTreeRef = useRef<React.ReactElement | null>(null);
  const cachedClipIdRef = useRef<string | null>(null);

  // Drag-to-dismiss: the whole sheet tracks the thumb via dragY. Released past a
  // distance/velocity threshold it hands off to minimizePlayer (which animates the
  // rest of the way + applies the audition rule); otherwise it springs back to
  // fully open. Vertical + downward only, so it never contests horizontal scrub or
  // upward flicks. One instance per region — the header and the footer — because
  // a gesture object binds to a single detector; the reel keeps its own gestures
  // (2026-09-07: a card you can only drag from its top edge reads as a page).
  const buildDismissGesture = () =>
    Gesture.Pan()
      .activeOffsetY(12)
      .failOffsetY(-12)
      .failOffsetX([-16, 16])
      .onStart(() => {
        "worklet";
        dismissedInGesture.value = false;
        runOnJS(setSheetDragActive)(true);
      })
      .onUpdate((event) => {
        "worklet";
        dragY.value = Math.max(0, event.translationY);
      })
      .onEnd((event) => {
        "worklet";
        if (event.translationY > SHEET_DISMISS_DISTANCE || event.velocityY > SHEET_DISMISS_VELOCITY) {
          // Stay frozen through the exit animation — the sheet unmounts anyway.
          dismissedInGesture.value = true;
          runOnJS(runMinimize)();
        }
      })
      .onFinalize(() => {
        "worklet";
        if (dismissedInGesture.value) {
          // The collapse animation (goBack → inMotion) owns the freeze from here.
          // Clear the drag flag NOW: the sheet stays mounted while docked, so a
          // lingering true would freeze the player forever (stale pause icon…).
          runOnJS(setSheetDragActive)(false);
          return;
        }
        // Plain decelerating slide back to open — no spring overshoot, which
        // read as an unstable bounce. Stay frozen until it lands so the return
        // animation doesn't stutter against playback commits.
        dragY.value = withTiming(
          0,
          { duration: durations.gentle, easing: Easing.out(Easing.cubic) },
          (finished) => {
            if (finished) runOnJS(setSheetDragActive)(false);
          }
        );
      });
  // Built once: `useRef(build())` evaluated the builder (three Pan gestures, four
  // worklets each) on every render and threw the result away.
  const [dismissGesture] = useState(() => buildDismissGesture());
  const [footerDismissGesture] = useState(() => buildDismissGesture());
  // The whole body wrapper in plain player mode. Inside the body ScrollView, so
  // when the content is taller than the viewport the native scroll takes the
  // touch and this pan is cancelled — it only dismisses when there is nothing to
  // scroll. Off in reading/practice/layers modes, which own their vertical gestures.
  const [bodyDismissGesture] = useState(() => buildDismissGesture());
  bodyDismissGesture.enabled(ui.mode === "player" && !isReading);

  // One element per layer count: an inline `<LayerLanesFoot …/>` was a new
  // element every commit, which defeated PlayerTimeline's memo and re-rendered
  // the whole reel on each once-a-second status commit.
  const startLayerMerge = useCallback(() => layerSheetRef.current?.startMerge(), []);
  const openLayerCombine = useCallback(() => layerSheetRef.current?.openCombine(), []);
  const layerCount = data.overdubStemEntries.length;
  // The Pro mark shows where the gate would stop this person (common/ProMark): on
  // Layer once the take holds its free layer, and on speed, pitch and Step up.
  const layerPro = useProLocked("overdub-layers", { atLimit: layerCount >= FREE_OVERDUB_LAYERS });
  const practicePro = useProLocked("practice-suite", { ideaId: playerIdea?.id });
  const layerLanesFooter = useMemo(
    () => <LayerLanesFoot layerCount={layerCount} onMerge={startLayerMerge} onCombine={openLayerCombine} />,
    [layerCount, openLayerCombine, startLayerMerge]
  );

  const handleLoopRangeChange = useCallback(
    (start: number, end: number) => setPracticeLoopRange({ start, end }),
    [setPracticeLoopRange]
  );
  const handleLoopSection = useCallback(
    (section: ClipSection) => {
      setPracticeLoopRange({ start: section.startMs, end: section.endMs });
      if (!practiceLoopEnabled) handlePracticeLoopToggle();
    },
    [setPracticeLoopRange, practiceLoopEnabled, handlePracticeLoopToggle]
  );
  const handleRequestAddPin = useCallback(() => handleAddPin(""), [handleAddPin]);
  // The body's scroll handle — the Marks drawer asks it to bring a new mark into view.
  const transportRef = useRef<TransportLayoutHandle>(null);
  const handleRevealRow = useCallback((node: View) => transportRef.current?.reveal(node), []);
  const handleMergeStems = useCallback(
    async (stemIds: string[], title: string) => {
      if (!playerIdea || !playerClip) return;
      try {
        await appActions.mergeClipOverdubStems(playerIdea.id, playerClip.id, stemIds, title);
        // Haptics vocabulary: success — a meaningful completion.
        haptic.success();
        toast(t("player.mergedToast"), "checkmark-outline");
      } catch (error) {
        console.warn("Layer merge failed", error);
        AppAlert.error(t("player.mergeFailed"), userFacingMessage(error, ""));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [playerIdea, playerClip]
  );
  // Combine is defined further down; the eight-layer limit reaches it through this.
  const handleSaveAsOneClipRef = useRef<(mode: "copy" | "replace") => Promise<void>>(async () => {});
  // Decision B: a parcel's take (until Keep) or an archived one plays, reads and
  // sends; the player offers no recording, sketching or writing on it.
  const playerReadOnly = useIsReadOnlyIdea(playerIdea?.id);
  // Layers there: Solo (listening) only; nothing that saves onto the layer.
  const layerKit = useMemo(() => layerAffordances(playerReadOnly), [playerReadOnly]);
  const handleAddOverdub = useCallback(async () => {
    if (!playerIdea || !playerClip) return;
    // First overdub layer is free; stacking more is Pro. Existing multi-layer clips stay
    // fully playable/editable — only ADDING a new layer past the free one is gated.
    const layerCount = getClipOverdubStemCount(playerClip);
    // Eight is the most a take carries: Combine folds them in, and layering goes on.
    if (layerCount >= MAX_LAYERS_PER_TAKE) {
      AppAlert.custom(t("player.layerLimitTitle"), t("player.layerLimitBody"), [
        {
          label: t("player.combine"),
          icon: "albums-outline",
          onPress: () =>
            openCombineChooser(t, (mode) => {
              ui.setMode("player");
              void handleSaveAsOneClipRef.current(mode);
            }),
        },
        { label: t("common.cancel"), style: "cancel" },
      ]);
      return;
    }
    if (!canAddOverdubLayer(layerCount, hasProAccess("overdub-layers"))) {
      openProUpsell("overdub-layers");
      return;
    }
    countProUse("overdub-layers");
    try {
      // The song stops where it is, and the layer starts there (founder,
      // 2026-10-22). It used to keep playing under the recorder while the punch
      // stayed at the moment Layer was pressed, so the take landed wherever the
      // song had been, not where it was. Scrubbed to the chorus = punch in at the
      // chorus (bar-snapped in the action); at the top = classic full layer.
      if (practicePitchTransport.effectiveIsPlaying) await practicePitchTransport.pause();
      await appActions.startClipOverdubRecording(playerIdea.id, playerClip.id, {
        punchInMs: getVisiblePlayheadMs(),
      });
      navigation.navigate("Recording" as never);
    } catch (error) {
      const message =
        userFacingMessage(error, t("player.layerStartFailed"));
      AppAlert.info(t("player.layerUnavailable"), message);
    }
  }, [getVisiblePlayheadMs, navigation, playerClip, playerIdea, practicePitchTransport]);
  const playerIdeaIdRef = useRef(playerIdea?.id ?? "");
  playerIdeaIdRef.current = playerIdea?.id ?? "";
  // Practice tools are Pro (per-tool configurable via PRACTICE_TOOLS_PRO in
  // domain/proCatalog.ts — flip one entry to make that tool free, no call-site change). Returns true if the tap may proceed;
  // otherwise opens the upsell. Opening practice mode and viewing existing pins/sections/
  // analysis stays FREE — only USING a gated tool is gated.
  const guardPracticeTool = useCallback((tool: PracticeTool): boolean => {
    // A clip that came in a received parcel practises for everyone.
    if (isPracticeToolPro(tool) && !ensureProFor("practice-suite", playerIdeaIdRef.current)) return false;
    return true;
  }, []);
  // Speed is Pro, but a step back toward 1× never is: a speed kept from a Pro month
  // can always be walked back (proGating isTowardOriginal).
  const playbackSpeedRef = useRef(1);
  playbackSpeedRef.current = playbackSpeed;
  const speedDragAllowedRef = useRef(false);
  const guardSpeedStep = useCallback(
    (next: number): boolean => isTowardOriginal(playbackSpeedRef.current, next, 1) || guardPracticeTool("speed"),
    [guardPracticeTool]
  );
  // Writing bar: quick loop scopes without opening Tools — the sections the take
  // already has, or the whole take. Fine-tuning stays on the reel's own handles.
  const handleLoopScopePick = useCallback(() => {
    if (!guardPracticeTool("loop")) return;
    AppAlert.custom(t("player.loopWhat"), "", [
      ...data.sections.slice(0, 5).map((section) => ({
        label: sectionDisplayLabel(section),
        onPress: () => handleLoopSection(section),
      })),
      {
        label: t("player.wholeTake"),
        onPress: () => {
          setPracticeLoopRange({ start: 0, end: effectivePlayerDuration });
          if (!practiceLoopEnabled) handlePracticeLoopToggle();
        },
      },
      { label: t("common.cancel"), style: "cancel" as const },
    ]);
  }, [
    data.sections,
    effectivePlayerDuration,
    guardPracticeTool,
    handleLoopSection,
    handlePracticeLoopToggle,
    practiceLoopEnabled,
    setPracticeLoopRange,
    t,
  ]);
  // The new-version escape while writing: fork the words, or start clean.
  const handleNewLyricVersionWhileWriting = useCallback(() => {
    if (!playerIdea) return;
    AppAlert.custom(t("player.newVersionTitle"), t("player.newVersionBody"), [
      {
        label: t("player.newVersionFromCurrent"),
        onPress: () => {
          appActions.saveProjectLyricsAsNewVersion(playerIdea.id, data.latestLyricsText);
          ui.bumpWritingSession();
        },
      },
      {
        label: t("player.newVersionBlank"),
        onPress: () => {
          appActions.saveProjectLyricsAsNewVersion(playerIdea.id, "");
          ui.bumpWritingSession();
        },
      },
      { label: t("common.cancel"), style: "cancel" as const },
    ]);
  }, [data.latestLyricsText, playerIdea, t, ui]);
  // Stable for the memoized queue panel: the player re-renders on the playback
  // clock, and an inline arrow here re-ran every queue row each time.
  const queueOpenIdeaRef = useRef({ minimizePlayer: lifecycle.minimizePlayer, navigation });
  queueOpenIdeaRef.current = { minimizePlayer: lifecycle.minimizePlayer, navigation };
  // Stable handlers for the memoized footer, shelf and support sections: the
  // root renders once a second for the readout, and inline arrows here made
  // those subtrees (five bottom sheets among them) render with it.
  const { setRepeatEnabled, setQueueExpanded, openReading } = ui;
  const toggleRepeat = useCallback(() => setRepeatEnabled((value) => !value), [setRepeatEnabled]);
  const toggleQueueExpanded = useCallback(() => setQueueExpanded((value) => !value), [setQueueExpanded]);
  const openLyricsReading = useCallback(() => openReading("lyrics"), [openReading]);
  const openChartReading = useCallback(() => openReading("chart"), [openReading]);
  const openChartBuilder = useCallback(() => {
    const { minimizePlayer, navigation: nav } = queueOpenIdeaRef.current;
    minimizePlayer();
    // Straight into the chart's editor: the pencil and the empty Chart key both
    // mean "work on it", and the reader is what the player already shows.
    const ideaId = playerIdeaIdRef.current;
    if (!ideaId) return;
    openSketchPage(nav, { ideaId, initialSongTab: "chart", chartEditToken: Date.now() });
  }, []);
  const openPlace = useCallback(() => {
    const { minimizePlayer, navigation: nav } = queueOpenIdeaRef.current;
    const ideaId = playerIdeaIdRef.current;
    if (!ideaId) return;
    minimizePlayer();
    openWhatIsPlaying(nav, ideaId);
  }, []);
  const handleQueueOpenIdea = useCallback((ideaId: string) => {
    const { minimizePlayer, navigation: nav } = queueOpenIdeaRef.current;
    minimizePlayer();
    // Same "view in collection" jump as the dock queue: land on the
    // clip's home collection with its card highlighted.
    openIdeaInCollection(nav, ideaId);
  }, []);

  const handleSaveAsOneClip = useCallback(
    async (mode: "copy" | "replace") => {
      if (!playerIdea || !playerClip) return;
      if (effectiveIsPlaying) {
        await practicePitchTransport.pause();
      }
      try {
        await appActions.saveCombinedClipAsNewClip(playerIdea.id, playerClip.id, {
          removeOriginalAfterExport: mode === "replace",
        });
        if (navigation.canGoBack()) {
          navigation.goBack();
          return;
        }
        AppAlert.info(
          t("player.savedOne"),
          mode === "replace"
            ? t("player.flattenedTake")
            : t("player.flattenedCopy")
        );
      } catch (error) {
        const message = userFacingMessage(error, t("player.flattenFailed"));
        AppAlert.error(t("player.saveFailed"), message);
      }
    },
    [effectiveIsPlaying, navigation, playerClip, playerIdea, practicePitchTransport]
  );
  handleSaveAsOneClipRef.current = handleSaveAsOneClip;
  // EQ › Save (founder, 2026-11-23: "its supposed to be just 'save', then user has option
  // of saving new copy or overwriting current copy"). The chooser IS the confirmation,
  // each row spelling its outcome, as Combine's does.
  //   New clip      the level and tone baked into a NEW clip (marks, sections and grid
  //                 carried over: same timeline; speed, pitch and the loop are practice
  //                 settings and are not), and this take back to flat. The toast's View
  //                 jumps to it, highlighted, the way "view in collection" does.
  //   Replace clip  baked into THIS take, which is then flat: that is how it sounds now.
  const saveSoundIdeaId = playerIdea?.id;
  const saveSoundClipId = playerClip?.id;
  const saveSoundClipTitle = playerClip?.title;
  const saveSoundSettings = data.overdubRootSettings;
  const [savingSound, setSavingSound] = useState(false);
  const runSaveSound = useCallback(
    async (mode: "copy" | "replace") => {
      if (!saveSoundIdeaId || !saveSoundClipId) return;
      setSavingSound(true);
      try {
        if (effectiveIsPlaying) await practicePitchTransport.pause();
        if (mode === "replace") {
          await appActions.bakeClipSoundIntoClip(saveSoundIdeaId, saveSoundClipId);
          toast(t("player.eqReplaced"), "checkmark-outline");
          return;
        }
        const saved = await appActions.saveCombinedClipAsNewClip(saveSoundIdeaId, saveSoundClipId, {
          // A copy of a copy keeps one "EQ", not a tail of them.
          title: /(^| )EQ$/.test(saveSoundClipTitle ?? "") ? saveSoundClipTitle : `${saveSoundClipTitle ?? ""} EQ`.trim(),
        });
        if (saveSoundSettings && saveSoundSettings.gainDb !== 0) {
          await appActions.adjustClipOverdubRootGain(saveSoundIdeaId, saveSoundClipId, -saveSoundSettings.gainDb);
        }
        for (const flag of parseToneFlags(saveSoundSettings?.tonePreset)) {
          await appActions.toggleClipOverdubRootToneFlag(saveSoundIdeaId, saveSoundClipId, flag);
        }
        toastStore.show({
          message: t("player.eqCopySaved"),
          icon: "checkmark-outline",
          action: { label: t("player.eqViewCopy"), onPress: () => handleQueueOpenIdea(saved.ideaId) },
        });
      } catch (error) {
        // Haptics vocabulary: error, a failure the person meets.
        haptic.error();
        AppAlert.error(t("player.saveFailed"), userFacingMessage(error, t("player.eqSaveFailed")));
      } finally {
        setSavingSound(false);
      }
    },
    [
      effectiveIsPlaying,
      handleQueueOpenIdea,
      practicePitchTransport,
      saveSoundClipId,
      saveSoundClipTitle,
      saveSoundIdeaId,
      saveSoundSettings,
      t,
    ]
  );
  const handleSaveSound = useCallback(() => {
    AppAlert.custom(t("player.eqSaveTitle"), t("player.eqSaveBody"), [
      {
        label: t("player.saveCopy"),
        description: t("player.eqSaveCopyDesc"),
        icon: actionIcons.copy,
        onPress: () => void runSaveSound("copy"),
      },
      {
        label: t("player.eqReplace"),
        description: t("player.eqReplaceDesc"),
        icon: actionIcons.convert,
        style: "destructive",
        onPress: () => void runSaveSound("replace"),
      },
      { label: t("common.cancel"), style: "cancel" },
    ]);
  }, [runSaveSound, t]);
  // A take with layers has Combine for this (it bakes the layers too).
  const offersSoundCopy = !!playerClip && !(playerClip.overdub?.stems?.length);
  // Every layer-mix control shares one shape: guard on a loaded clip, fire the action
  // with (ideaId, clipId, ...args), and surface failures as a "Layer update failed"
  // alert — preferring the action's own error message over the control-specific fallback.
  // Keyed on the ids, not the objects: every write to the idea (a lyrics autosave
  // while writing against the tape) gave these new identities, which reached the
  // memoized reel through the lane-drag handler and re-rendered it.
  const layerIdeaId = playerIdea?.id;
  const layerClipId = playerClip?.id;
  const layerHandlers = useMemo(() => {
    const wrap =
      <A extends unknown[]>(
        action: (ideaId: string, clipId: string, ...args: A) => Promise<unknown>,
        fallbackMessage: string
      ) =>
      (...args: A) => {
        if (!layerIdeaId || !layerClipId) return;
        void action(layerIdeaId, layerClipId, ...args).catch((error) => {
          const message = userFacingMessage(error, fallbackMessage);
          AppAlert.error(t("player.layerUpdateFailed"), message);
        });
      };
    return {
      renameStem: wrap(appActions.renameClipOverdubStem, t("player.renameLayerFailed")),
      adjustRootGain: wrap(appActions.adjustClipOverdubRootGain, t("player.rootGainFailed")),
      toggleRootToneFlag: wrap(appActions.toggleClipOverdubRootToneFlag, t("player.rootToneFailed")),
      adjustStemGain: wrap(appActions.adjustClipOverdubStemGain, t("player.layerGainFailed")),
      settleMix: wrap(appActions.settleClipOverdubMix, t("player.layerTimingFailed")),
      nudgeStem: wrap(appActions.nudgeClipOverdubStem, t("player.layerTimingFailed")),
      toggleStemMute: wrap(appActions.toggleClipOverdubStemMute, t("player.layerMuteFailed")),
      toggleStemToneFlag: wrap(appActions.toggleClipOverdubStemToneFlag, t("player.layerToneFailed")),
      removeStem: wrap(appActions.removeClipOverdubStem, t("player.removeLayerFailed")),
    };
  }, [layerClipId, layerIdeaId, t]);
  const {
    renameStem: handleRenameStem,
    adjustRootGain: handleAdjustRootGain,
    toggleRootToneFlag: handleToggleRootToneFlag,
    adjustStemGain: handleAdjustStemGain,
    settleMix,
    nudgeStem: handleNudgeStem,
    toggleStemMute: handleToggleStemMute,
    toggleStemToneFlag: handleToggleStemToneFlag,
    removeStem: handleRemoveStem,
  } = layerHandlers;

  // Keep (founder, 2026-10-24): one switch per drawer, so the pitch can stay
  // while the loop goes. On, the take keeps that drawer's setup and opens with
  // it next time; changes follow it while it is on. Off, that drawer is for
  // this session only (the take forgets it).
  const keptStored = playerClip?.keptPractice;
  const keepOn = useMemo(
    () => ({ sound: !!keptStored?.sound, loop: !!keptStored?.loop }),
    [keptStored]
  );
  const partsNow = useMemo(
    () => ({
      sound: {
        pitchSemitones: ui.pitchShiftSemitones,
        // A step-up drill moves the speed every pass; what is kept is the speed
        // the musician set, not wherever the drill happens to be.
        playbackRate: stepUp.stepUpEnabled
          ? keptStored?.sound?.playbackRate ?? 1
          : Math.round(effectivePlaybackRate * 100) / 100,
        clickEnabled: playbackClick.enabled,
      },
      loop: {
        countIn: ui.countInOption,
        ...(practiceLoopEnabled && practiceLoopRange.end > practiceLoopRange.start
          ? { region: { startMs: Math.round(practiceLoopRange.start), endMs: Math.round(practiceLoopRange.end) } }
          : {}),
      },
    }),
    [
      effectivePlaybackRate,
      keptStored?.sound?.playbackRate,
      playbackClick.enabled,
      practiceLoopEnabled,
      practiceLoopRange.end,
      practiceLoopRange.start,
      stepUp.stepUpEnabled,
      ui.countInOption,
      ui.pitchShiftSemitones,
    ]
  );
  const keptNow = useMemo<ClipKeptPractice | undefined>(() => {
    if (!keepOn.sound && !keepOn.loop) return undefined;
    return {
      ...(keepOn.sound ? { sound: partsNow.sound } : {}),
      ...(keepOn.loop ? { loop: partsNow.loop } : {}),
    };
  }, [keepOn.loop, keepOn.sound, partsNow]);
  const keepIdeaId = playerIdea?.id;
  const keepClipId = playerClip?.id;
  // Settled before it is written: a clip switch passes through a frame or two
  // that still carries the previous clip's values, and a slider settles once.
  useEffect(() => {
    if (!keptNow || !keepIdeaId || !keepClipId) return;
    if (sameKeptPractice(keptStored, keptNow)) return;
    const timer = setTimeout(() => {
      useStore.getState().setClipKeptPractice(keepIdeaId, keepClipId, keptNow);
    }, KEEP_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [keepClipId, keepIdeaId, keptNow, keptStored]);
  const handleToggleKeep = useCallback(
    (part: "sound" | "loop") => {
      if (!keepIdeaId || !keepClipId) return;
      useStore.getState().setClipKeptPractice(keepIdeaId, keepClipId, toggleKeptPart(keptStored, part, partsNow));
    },
    [keepClipId, keepIdeaId, keptStored, partsNow]
  );
  // Reset all: every tool back to where an untouched take starts, the take's
  // own level and tone included.
  const rootSound = data.overdubRootSettings;
  const handleResetAllTools = useCallback(async () => {
    if (stepUp.stepUpEnabled) stepUp.toggleStepUp();
    if (practiceLoopEnabled) handlePracticeLoopToggle();
    if (ui.pitchShiftSemitones !== 0) ui.setPitchShiftSemitones(0);
    if (Math.abs(effectivePlaybackRate - 1) > 0.001) void practicePitchTransport.setPlaybackRate(1);
    if (playbackClick.enabled) playbackClick.setEnabled(false);
    if (ui.countInOption !== "off") ui.setCountInOption("off");
    if (rootSound && rootSound.gainDb !== 0) await handleAdjustRootGain(-rootSound.gainDb);
    for (const flag of parseToneFlags(rootSound?.tonePreset)) await handleToggleRootToneFlag(flag);
  }, [
    effectivePlaybackRate,
    handleAdjustRootGain,
    handlePracticeLoopToggle,
    handleToggleRootToneFlag,
    playbackClick,
    practiceLoopEnabled,
    practicePitchTransport,
    rootSound,
    stepUp,
    ui,
  ]);

  // The reading sheet: capo and chords. The text size is on the page itself.
  const [readingSheetOpen, setReadingSheetOpen] = useState(false);

  if (!playerIdea || !playerClip) {
    // The clip can vanish mid-collapse (an audition ends → queue clears while the
    // sheet is still sliding off). Keep showing the last good frame instead of
    // flashing "Loading" as it exits; fall back to the loader only on a genuine
    // cold open with nothing cached yet.
    if (frozenTreeRef.current) return frozenTreeRef.current;
    return (
      <SafeAreaView style={styles.screen} edges={["left", "right", "bottom"]}>
        <Text style={styles.subtitle}>{t("player.loading")}</Text>
      </SafeAreaView>
    );
  }

  const practiceRangeLabel =
    practiceLoopRange.end > practiceLoopRange.start
      ? `${fmtDuration(practiceLoopRange.start)} → ${fmtDuration(practiceLoopRange.end)}`
      : t("player.noLoop");
  // NOTE: the transport is deliberately NOT locked while a layer mix re-renders. The
  // previous rendered mix stays loaded and playable; when the new render publishes, the
  // lifecycle's source-sync hot-swaps it at the current position. Locking here made every
  // 25ms nudge freeze playback for the length of a full-clip render.

  const renderedTree = (
    // The card already sits below the status bar (PlayerSheet's top inset), so
    // no top safe-area padding here — it would open a blank band under the grabber.
    <SafeAreaView style={[styles.screen, playerScreenStyles.screen]} edges={["left", "right", "bottom"]}>
      <TransportLayout
        ref={transportRef}
        scrollable={!isReading}
        footerDivider={!isFullView}
        onBodyHeight={setBodyHeight}
        header={
          <PlayerHeaderSection
            clipTitle={playerClip.title}
            placeTitle={
              playerIdea.kind === "project"
                ? playerIdea.title
                : playerCollections?.find((collection) => collection.id === playerIdea.collectionId)?.title
            }
            createdAt={playerClip.createdAt}
            photoUri={artUris(playerArt)?.thumbUri}
            photoIsCover={!!playerArt?.coverOf}
            onOpenPhoto={() =>
              playerArt?.coverOf ? openCollectionCover(playerArt.coverOf) : openIdeaPhoto(playerIdea.id)
            }
            sharedProgress={timelineAudioProgress}
            sharedDurationMs={transportClock.sharedDurationMs}
            displayDuration={effectivePlayerDuration}
            collapsed={ui.mode !== "player" || isReading}
            dragGesture={dismissGesture}
            onDismiss={runMinimize}
            onOverflow={lifecycle.handleOverflowMenu}
            onOpenPlace={openPlace}
          />
        }
        stickyTop={
          <View style={playerScreenStyles.stickyReel}>
            {/* When the page header is collapsed (practice / reading) it no longer
                shows the timing, so surface a compact playhead / length row above the reel. */}
            {ui.mode !== "player" || isReading ? (
              <View style={playerScreenStyles.reelTimingRow}>
                <Text style={playerScreenStyles.reelTimingText}>
                  {fmtDuration(effectivePlayerPosition)}{" "}
                  / {fmtDuration(effectivePlayerDuration)}
                </Text>
              </View>
            ) : null}
            {!isFullView ? (
            <View style={playerScreenStyles.waveformSection}>
              <View style={playerScreenStyles.waveformShell}>
                <PlayerTimeline
                  mode={ui.mode}
                  readingSlim={isReading}
                  waveformPeaks={data.waveformPeaks}
                  waveformPending={data.waveformPending}
                  waveformAnalyzing={lifecycle.isAnalyzingWaveform}
                  waveformResolving={data.waveformResolving}
                  durationMs={effectivePlayerDuration}
                  resetKey={playerClip.id}
                  isPlayerPlaying={effectiveIsPlaying}
                  playbackRate={effectivePlaybackRate}
                  isScrubbing={transportScrub.isScrubbing}
                  transportClock={transportClock}
                  sharedAudioProgress={timelineAudioProgress}
                  sharedPauseHoldMs={pauseVisualHoldMs}
                  sharedPauseHoldToken={pauseVisualHoldToken}
                  practiceLoopEnabled={practiceLoopEnabled}
                  practiceLoopSelection={practiceLoopSelection}
                  practiceMarkers={ui.markersVisible ? previewedMarkers : EMPTY_MARKERS}
                  sections={ui.markersVisible ? previewedSections : EMPTY_SECTIONS}
                  recordingGrid={playerClip.recordingGrid ?? null}
                  loopActive={practiceLoopEnabled && (ui.mode === "practice" || isWriting)}
                  overdubLayerLanes={overdubLayerLanes}
                  // A lane is its layer's door to its sheet, with Tools open too.
                  onOpenLayerLane={
                    data.hasClipOverdubs && layerKit.openSheet ? openLayerSheet : undefined
                  }
                  layerLanesCollapsed={layerLanesCollapsed}
                  onToggleLayerLanes={toggleLayerLanes}
                  soloedLayerIds={soloedLayerIds}
                  onSoloLayer={toggleSoloLayer}
                  onToggleLayerMute={layerKit.mute ? handleToggleStemMute : undefined}
                  isMixUpdating={isMixUpdating || soloPending}
                  layerLanesFooter={layerKit.mergeAndCombine ? layerLanesFooter : undefined}
                  draggingMarkerId={draggingMarkerId}
                  draggingMarkerX={draggingMarkerX}
                  onLoopRangeChange={handleLoopRangeChange}
                  onSeek={handleSeekWithClick}
                  onTogglePlay={handleTogglePlayWithCountIn}
                  onScrubStateChange={lifecycle.handleScrubStateChange}
                  onRepositionMarker={handleRepositionMarker}
                  listeningBelow={listeningBelow}
                  bodyHeight={bodyHeight}
                  onMoveSection={sectionsApi.handleMoveSection}
                  onRequestPinActions={handlePinActions}
                  onRequestAddPin={handleRequestAddPin}
                  onPinDragStateChange={handlePinDragStateChange}
                  practiceZoomMultiple={ui.practiceZoomMultiple}
                  onPracticeZoomMultipleChange={ui.setPracticeZoomMultiple}
                />
              </View>
            </View>
            ) : null}

            {/* Reel stays pinned above the scrollable content. While reading, the row
                becomes the artifact's bar: name/close, then follow · speed · Aa · full view. */}
            <View style={playerScreenStyles.reelToolbar}>
              {isReading ? (
                <>
                  <View style={playerScreenStyles.reelToolbarLeft}>
                  <Pressable
                    style={({ pressed }) => [
                      playerScreenStyles.reelExpandButton,
                      pressed ? playerScreenStyles.overflowButtonPressed : null,
                    ]}
                    // One press folds the surface, reading or writing (founder,
                    // 2026-10-13: leaving the writer took two — the first only
                    // dropped to a reader nobody had opened). The writer commits
                    // its pending words as it unmounts.
                    onPress={ui.closeReading}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel={t("player.closeReading")}
                  >
                    <Ionicons name="chevron-up" size={14} color={colors.textStrong} />
                    <Text style={playerScreenStyles.reelExpandText}>
                      {ui.readingArtifact === "chart" ? t("screens.chart") : t("common.lyrics")}
                    </Text>
                  </Pressable>
                  {/* Same reel, only thinner — so the same toggle, glyph only.
                      Full view has no reel, so it would govern nothing there. */}
                  {hasMarks && !isFullView ? (
                    <MarksToggle
                      compact
                      visible={ui.markersVisible}
                      onToggle={() => ui.setMarkersVisible((value) => !value)}
                    />
                  ) : null}
                  </View>
                  {isWriting ? (
                    <View style={playerScreenStyles.readingToolbarRight}>
                      {/* Loop: the writer's companion — keep a part going while words come. */}
                      <Pressable
                        style={({ pressed }) => [
                          playerScreenStyles.readingChip,
                          practiceLoopEnabled ? playerScreenStyles.readingChipActive : null,
                          pressed ? playerScreenStyles.overflowButtonPressed : null,
                        ]}
                        onPress={() => {
                          if (guardPracticeTool("loop")) handlePracticeLoopToggle();
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected: practiceLoopEnabled }}
                        accessibilityLabel={t("player.loop")}
                      >
                        <Ionicons
                          name="repeat"
                          size={14}
                          color={practiceLoopEnabled ? colors.primaryDeep : colors.textStrong}
                        />
                        <Text
                          style={[
                            playerScreenStyles.readingChipText,
                            practiceLoopEnabled ? playerScreenStyles.readingChipTextActive : null,
                          ]}
                        >
                          {t("player.loop")}
                        </Text>
                      </Pressable>
                      {data.sections.length > 0 ? (
                        <Pressable
                          style={({ pressed }) => [
                            playerScreenStyles.readingIconButton,
                            pressed ? playerScreenStyles.overflowButtonPressed : null,
                          ]}
                          onPress={handleLoopScopePick}
                          hitSlop={6}
                          accessibilityRole="button"
                          accessibilityLabel={t("player.loopWhat")}
                        >
                          <Ionicons name="albums-outline" size={15} color={colors.textStrong} />
                        </Pressable>
                      ) : null}
                      <Pressable
                        style={({ pressed }) => [
                          playerScreenStyles.readingIconButton,
                          pressed ? playerScreenStyles.overflowButtonPressed : null,
                        ]}
                        onPress={handleNewLyricVersionWhileWriting}
                        hitSlop={6}
                        accessibilityRole="button"
                        accessibilityLabel={t("player.newVersionTitle")}
                      >
                        <Ionicons name="duplicate-outline" size={15} color={colors.textStrong} />
                      </Pressable>
                      {/* Transport lives here while the keyboard buries the footer. */}
                      <Pressable
                        style={({ pressed }) => [
                          playerScreenStyles.readingIconButton,
                          pressed ? playerScreenStyles.overflowButtonPressed : null,
                        ]}
                        onPress={handleTogglePlayWithCountIn}
                        hitSlop={6}
                        accessibilityRole="button"
                        accessibilityLabel={effectiveIsPlaying ? t("common.pause") : t("common.play")}
                      >
                        <Ionicons
                          name={effectiveIsPlaying ? "pause" : "play"}
                          size={15}
                          color={colors.primaryDeep}
                        />
                      </Pressable>
                    </View>
                  ) : (
                  <View style={playerScreenStyles.readingToolbarRight}>
                    {/* Follow: only offered where it can act. */}
                    <Pressable
                      style={({ pressed }) => [
                        playerScreenStyles.readingChip,
                        ui.followEnabled ? playerScreenStyles.readingChipActive : null,
                        pressed ? playerScreenStyles.overflowButtonPressed : null,
                      ]}
                      onPress={() => ui.setFollowEnabled(!ui.followEnabled)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: ui.followEnabled }}
                      accessibilityLabel={t("player.followA11y")}
                    >
                      <Ionicons
                        name={ui.followEnabled ? "musical-notes" : "musical-notes-outline"}
                        size={14}
                        color={ui.followEnabled ? colors.primaryDeep : colors.textStrong}
                      />
                      <Text
                        style={[
                          playerScreenStyles.readingChipText,
                          ui.followEnabled ? playerScreenStyles.readingChipTextActive : null,
                        ]}
                      >
                        {t("player.follow")}
                      </Text>
                    </Pressable>
                    {ui.followEnabled ? (
                      <FollowSpeedControl
                        speed={playbackSpeed}
                        presets={PRACTICE_SPEED_PRESETS}
                        min={PRACTICE_SPEED_MIN}
                        max={PRACTICE_SPEED_MAX}
                        bpmBase={speedBpmBase}
                        onSelect={(value) => {
                          if (guardSpeedStep(value)) handleSpeedTap(value);
                        }}
                      />
                    ) : !!lyricsChordLines || hasChart ? (
                      // Opens the reading sheet's capo and chords (the size is a line on
                      // the page). It says the capo in force, so it shows on stage.
                      <Press
                        feel="glyph"
                        // haptics.ts: tap → a control acted (a sheet opens).
                        haptic="tap"
                        style={playerScreenStyles.readingAaButton}
                        onPress={() => setReadingSheetOpen(true)}
                        hitSlop={6}
                        accessibilityRole="button"
                        accessibilityLabel={t("reading.sheetA11y")}
                      >
                        <Text style={readingKeyText ? playerScreenStyles.readingAaKey : playerScreenStyles.reelExpandText}>
                          {readingKeyText ?? t("player.chords")}
                        </Text>
                      </Press>
                    ) : null}
                    {playerIdea.kind === "project" && !playerReadOnly ? (
                      // Read → notice a line → fix it. Lyrics are written here,
                      // against the same tape; a chart is built in the sketch's
                      // chart editor, so its pencil goes there.
                      <Press
                        feel="glyph"
                        style={playerScreenStyles.readingIconButton}
                        onPress={ui.readingArtifact === "chart" ? openChartBuilder : ui.openWriting}
                        hitSlop={6}
                        accessibilityRole="button"
                        accessibilityLabel={
                          ui.readingArtifact === "chart" ? t("player.editChart") : t("player.editLyrics")
                        }
                        testID="player-edit-artifact"
                      >
                        <Ionicons name="create-outline" size={15} color={colors.textStrong} />
                      </Press>
                    ) : null}
                    <Pressable
                      style={({ pressed }) => [
                        playerScreenStyles.readingIconButton,
                        pressed ? playerScreenStyles.overflowButtonPressed : null,
                      ]}
                      onPress={() =>
                        ui.setReadingAltitude(isFullView ? "reading" : "full")
                      }
                      hitSlop={6}
                      accessibilityRole="button"
                      accessibilityState={{ expanded: isFullView }}
                      accessibilityLabel={isFullView ? t("player.exitFullView") : t("player.fullView")}
                    >
                      <Ionicons
                        name={isFullView ? "contract-outline" : "expand-outline"}
                        size={15}
                        color={colors.textStrong}
                      />
                    </Pressable>
                  </View>
                  )}
                </>
              ) : (
                <>
                  {/* "Marks" only earns a place when the clip has marks to hide;
                      the same width on and off, so toggling never re-flows the
                      row. The empty stand-in keeps Tools on the trailing edge. */}
                  {!hasMarks ? <View /> : null}
                  {hasMarks ? (
                    <MarksToggle
                      visible={ui.markersVisible}
                      onToggle={() => ui.setMarkersVisible((value) => !value)}
                    />
                  ) : null}
                  <View style={playerScreenStyles.reelToolbarRight}>
                    {/* Record a layer at the playhead. It was a full row above the
                        Tools tabs; here it costs the drawers nothing and sits by
                        the tape it records onto. Only while Tools is open. */}
                    {/* Record a layer at the playhead: always beside Tools
                        (2026-10-17), it was hidden behind Tools before. */}
                    {/* Nothing records into a parcel (until Keep) or an archive. */}
                    {playerReadOnly ? null : (
                      <InkKey
                        // Haptics (Press default): `tap` — an acknowledged press;
                        // the recorder it opens fires its own record haptics.
                        label={t("player.layerKey")}
                        pro={layerPro}
                        glyph={<View style={playerScreenStyles.layerKeyDot} />}
                        onPress={() => void handleAddOverdub()}
                        accessibilityLabel={t("player.recordLayerAtPlayhead")}
                      />
                    )}
                    <InkKey
                      // Haptics vocabulary: `light` — the drawers open or close.
                      haptic="light"
                      tone={ui.mode === "practice" ? "active" : "idle"}
                      opens
                      label={t("player.tools")}
                      glyph={
                        <Ionicons
                          name="options-outline"
                          size={16}
                          color={inkKeyColor(ui.mode === "practice" ? "active" : "idle")}
                        />
                      }
                      onPress={() => ui.setMode(ui.mode === "practice" ? "player" : "practice")}
                      accessibilityLabel={ui.mode === "practice" ? t("player.closePractice") : t("player.openPractice")}
                    />
                  </View>
                </>
              )}
            </View>
          </View>
        }
        footer={
          <GestureDetector gesture={footerDismissGesture}>
          <View>
            {isFullView ? (
              <ProgressThread
                sharedCurrentTimeMs={transportClock.sharedCurrentTimeMs}
                sharedDurationMs={transportClock.sharedDurationMs}
                onSeek={(timeMs) => void handleSeekWithClick(timeMs)}
              />
            ) : null}
          <PlayerFooterSection
            mode={ui.mode}
            playDisabled={false}
            isPlaying={effectiveIsPlaying}
            hasPreviousTrack={hasPreviousTrack}
            hasNextTrack={hasNextTrack}
            repeatEnabled={ui.repeatEnabled}
            queueExpanded={ui.queueExpanded}
            onPreviousTrack={handlePreviousPress}
            onTogglePlay={handleTogglePlayWithCountIn}
            onNextTrack={lifecycle.handleNextTrack}
            onToggleRepeat={toggleRepeat}
            onToggleQueueExpanded={toggleQueueExpanded}
            onClose={lifecycle.stopSessionAndClose}
          />
          {/* With a tool or a page open, the room is theirs. */}
          {ui.mode === "player" && !isReading ? <PlayerFaceSwitch face="tools" /> : null}
          </View>
          </GestureDetector>
        }
      >
        {/* Anywhere that is just card drags the sheet down: the body wrapper carries
            the pan in plain player mode (side padding, the gap beside Tools, the
            paper under the doors). Horizontal movement still fails it, so the reel
            and minimap keep their scrubs; reading and practice modes disable it and
            keep their own scrolling. */}
        <GestureDetector gesture={bodyDismissGesture}>
        <View style={isReading ? playerScreenStyles.followContent : playerScreenStyles.content}>
          {isWriting ? (
            <PlayerLyricsWriter
              // Keyed on the SESSION, not the version id: a sealed version
              // forking silently mid-autosave must never remount the editor
              // (keyboard drop mid-thought). Deliberate reseeds bump the token. A
              // different sketch is a different writer (04-M2).
              key={`write-${ui.writingSession}-${playerIdea.id}`}
              ideaId={playerIdea.id}
              initialText={data.latestLyricsText}
              textDirection={data.latestLyricsVersion?.textDirection ?? "auto"}
            />
          ) : isReading ? (
            <>
              {ui.readingArtifact === "lyrics" &&
              (clipStampDiffers || data.clipLyrics.stampMissing || lyricsEditedSinceTake) ? (
                // The take's page vs the song's latest words — one quiet line.
                // Flippable when both pages exist; a deleted stamp or an
                // edited-in-place page just says so (a pencil marks the drift).
                <Pressable
                  style={({ pressed }) => [
                    playerScreenStyles.lyricsVersionRow,
                    pressed && clipStampDiffers ? styles.pressDown : null,
                  ]}
                  onPress={() => setLyricsShowLatest((value) => !value)}
                  disabled={!clipStampDiffers}
                  accessibilityRole={clipStampDiffers ? "button" : "text"}
                  accessibilityLabel={
                    data.clipLyrics.stampMissing
                      ? t("player.stampDeleted")
                      : !clipStampDiffers
                        ? t("player.editedSinceTake")
                        : readingStampedLyrics
                          ? t("player.showLatest")
                          : t("player.showTakes")
                  }
                >
                  {lyricsEditedSinceTake ? (
                    <Ionicons name="create-outline" size={12} color={colors.textMuted} />
                  ) : null}
                  <Text style={playerScreenStyles.lyricsVersionText}>
                    {data.clipLyrics.stampMissing
                      ? t("player.stampDeleted")
                      : !clipStampDiffers
                        ? t("player.editedSinceTake")
                        : readingStampedLyrics
                          ? t("player.takesPage", {
                              index: data.clipLyrics.index,
                              total: data.clipLyrics.total,
                            })
                          : t("player.latestPage", { total: data.clipLyrics.total })}
                  </Text>
                  {clipStampDiffers ? (
                    <Text style={playerScreenStyles.lyricsVersionAction}>
                      {readingStampedLyrics ? t("player.showLatest") : t("player.showTakes")}
                    </Text>
                  ) : null}
                </Pressable>
              ) : null}
              <PlayerArtifactReader
                artifact={ui.readingArtifact!}
                lyricLines={readingLyricLines}
                chordSheet={readingChordSheet}
                transposeIdeaId={playerIdea?.id ?? null}
                showTranspose={
                  ui.readingArtifact === "chart" ? hasChart : !!lyricsChordLines && !chordsHidden
                }
                playbackPitch={ui.pitchShiftSemitones}
                zoom={readingZoom}
                showChords={!chordsHidden}
                followEnabled={ui.followEnabled}
                positionMs={effectivePlayerPosition}
                durationMs={effectivePlayerDuration}
                isPlaying={effectiveIsPlaying}
                playbackRate={effectivePlaybackRate}
              />
              {ui.readingArtifact === "lyrics" ? <ReadingSizeLine /> : null}
            </>
          ) : ui.mode === "practice" ? (
            <PlayerPracticeDrawers
              analysis={data.analysis}
              recordingGridBpm={playerClip?.recordingGrid?.bpm ?? null}
              clickDetail={clickDetail}
              isAnalyzing={clipAnalysis.isAnalyzing}
              analysisError={clipAnalysis.error}
              practicePro={practicePro}
              onDetectAnalysis={() => {
                if (guardPracticeTool("analysis")) clipAnalysis.runAnalysis();
              }}
              durationMs={effectivePlayerDuration}
              playheadMs={effectivePlayerPosition}
              onSeek={handleSeekWithClick}
              onPlayFrom={(ms) => void handlePlayFromMark(ms)}
              isPlaying={effectiveIsPlaying}
              onRevealRow={handleRevealRow}
              zoomMultiple={ui.practiceZoomMultiple}
              visibleWindowStartMs={visiblePracticeRange.start}
              visibleWindowEndMs={visiblePracticeRange.end}
              practiceLoopEnabled={practiceLoopEnabled}
              practiceLoopRange={practiceLoopRange}
              onSetLoopRange={(start, end) => {
                if (guardPracticeTool("loop")) handleLoopRangeChange(start, end);
              }}
              onLoopSection={(section) => {
                if (guardPracticeTool("loop")) handleLoopSection(section);
              }}
              onTogglePracticeLoop={() => {
                if (guardPracticeTool("loop")) handlePracticeLoopToggle();
              }}
              stepUpEnabled={stepUp.stepUpEnabled}
              stepUpProgress={stepUp.stepUpProgress}
              stepUpSequence={stepUp.sequence}
              onChangeStepUpSequence={stepUp.setSequence}
              stepUpRateMin={PRACTICE_SPEED_MIN}
              stepUpRateMax={PRACTICE_SPEED_MAX}
              onToggleStepUp={() => {
                if (!guardPracticeTool("stepUp")) return;
                // Step up rides the loop, so switching it on starts the loop too
                // (founder, 2026-10-21: a switch that would not move read as broken).
                if (!stepUp.stepUpEnabled && !practiceLoopEnabled) handlePracticeLoopToggle();
                stepUp.toggleStepUp();
              }}
              onRestartStepUp={stepUp.restartStepUp}
              keepOn={keepOn}
              onToggleKeep={handleToggleKeep}
              onResetAll={() => void handleResetAllTools()}
              practiceMarkers={data.practiceMarkers}
              canUndoMarks={marksHistory.canUndo}
              canRedoMarks={marksHistory.canRedo}
              onUndoMarks={marksHistory.undo}
              onRedoMarks={marksHistory.redo}
              onAddPin={() => (guardPracticeTool("pins") ? handleRequestAddPin() : null)}
              onRepositionPin={handleRepositionMarker}
              onPinPreview={setPinPreview}
              onEditPin={handleEditPin}
              onDeletePin={handleDeletePinId}
              sections={data.sections}
              onAddSection={sectionsApi.handleAddSection}
              onEditSection={sectionsApi.handleEditSection}
              onRepositionSectionEdge={sectionsApi.handleRepositionSectionEdge}
              onSectionPreview={setSectionPreview}
              onDeleteSection={sectionsApi.handleDeleteSection}
              playbackSpeed={playbackSpeed}
              speedPresets={PRACTICE_SPEED_PRESETS}
              speedMin={PRACTICE_SPEED_MIN}
              speedMax={PRACTICE_SPEED_MAX}
              onSpeedTap={(value) => {
                if (guardSpeedStep(value)) {
                  // A manual speed change means the player took the wheel back.
                  stepUp.cancelStepUp();
                  handleSpeedTap(value);
                }
              }}
              onSpeedSlideStart={() => {
                // One ask per drag: the Pro page opens as the drag begins, and the
                // rest of that drag is ignored instead of asking on every step.
                speedDragAllowedRef.current = guardPracticeTool("speed");
                if (speedDragAllowedRef.current) handleSpeedSlideStart();
              }}
              onSpeedSliding={(value) => {
                if (speedDragAllowedRef.current) handleSpeedSliding(value);
              }}
              onSpeedSlideEnd={(value) => {
                if (speedDragAllowedRef.current) {
                  stepUp.cancelStepUp();
                  handleSpeedSlideEnd(value);
                }
              }}
              pitchShiftSemitones={ui.pitchShiftSemitones}
              supportsPitchShift={practicePitchTransport.isPitchShiftAvailable}
              onAdjustPitchShift={(value) => {
                // Back toward the original key is never gated (proGating isTowardOriginal).
                if (isTowardOriginal(ui.pitchShiftSemitones, value) || guardPracticeTool("pitch")) {
                  ui.setPitchShiftSemitones(value);
                }
              }}
              speedTempoBpm={speedTempoBpm}
              speedUnit={speedUnit}
              onChangeSpeedUnit={setSpeedUnit}
              countInOption={ui.countInOption}
              clickLevel={playbackClickLevel}
              onSetClickLevel={setPlaybackClickLevel}
              onSelectCountIn={ui.setCountInOption}
              clickAvailable={playbackClick.isAvailable}
              clickEnabled={playbackClick.enabled}
              onSetClickEnabled={playbackClick.setEnabled}
              clickHapticAvailable={playbackClick.supportsHaptic}
              clickHaptic={playbackClickHaptic}
              onSetClickHaptic={setPlaybackClickHaptic}
              clickVoice={playbackClick.supportsVoice ? metronomeClickVoice : undefined}
              onSetClickVoice={playbackClick.supportsVoice ? setMetronomeClickVoice : undefined}
              sound={data.overdubRootSettings}
              onCommitSoundLevel={(db) => handleAdjustRootGain(db - (data.overdubRootSettings?.gainDb ?? 0))}
              onToggleSoundTone={handleToggleRootToneFlag}
              soundAudioUri={playerClip?.audioUri ?? null}
              onSaveSound={offersSoundCopy ? handleSaveSound : null}
              savingSound={savingSound}
            />
          ) : (
            <PlayerSupportSections
              canAuthor={playerIdea.kind === "project"}
              readOnly={playerReadOnly}
              // Only a standalone clip gets the ghost door; takes inside a
              // sketch already live in one. Never in a parcel or an archive.
              onGrowSketch={playerIdea.kind === "clip" && !playerReadOnly ? lifecycle.handleMakeSketch : undefined}
              hasLyrics={data.hasProjectLyrics}
              lyricsPreview={lyricsPreview}
              lyricsChordSummary={doorChordSummary}
              lyricsMeta={lyricsMeta}
              lyricsEditedSinceTake={lyricsEditedSinceTake}
              hasChart={hasChart}
              chordSheet={chordSheet}
              onOpenLyrics={openLyricsReading}
              onOpenChart={openChartReading}
              // "Write" opens against the tape — the whole point of the door.
              onWriteLyrics={ui.openWriting}
              onBuildChart={openChartBuilder}
              clipNotes={data.clipNotes}
              notesIdeaId={notesIdeaId}
              notesClipId={notesClipId}
              notesLabel={playerIdea.kind === "project" ? t("player.takeNotesPage") : t("player.notesPage")}
              onSaveNotes={saveClipNotes}
              notesExpanded={ui.notesExpanded}
              hasQueue={data.playerQueue.length > 0}
              queueExpanded={ui.queueExpanded}
              onToggleNotesExpanded={ui.setNotesExpanded}
              onToggleQueueExpanded={ui.setQueueExpanded}
              onQueueOpenIdea={handleQueueOpenIdea}
            />
          )}
        </View>
        </GestureDetector>
      </TransportLayout>

      {/* A pin held on the reel opens the same editor as the Marks list
          (2026-10-20): name, note, delete; the old rename sheet is gone. */}
      <PinDetailModal
        visible={pinActionsVisible}
        initialName={pinActionsTarget?.label ?? ""}
        initialNote={pinActionsTarget?.note ?? ""}
        onConfirm={(edits) => {
          if (pinActionsTarget) handleEditPin(pinActionsTarget.id, edits, pinActionsOwner);
          setPinActionsVisible(false);
          setPinActionsTarget(null);
        }}
        onDelete={() => {
          if (pinActionsTarget) handleDeletePinId(pinActionsTarget.id, pinActionsOwner);
          setPinActionsVisible(false);
          setPinActionsTarget(null);
        }}
        onClose={() => {
          setPinActionsVisible(false);
          setPinActionsTarget(null);
        }}
      />

      {data.hasClipOverdubs && layerKit.openSheet ? (
        <PlayerLayersBench
          ref={layerSheetRef}
          stems={data.overdubStemEntries}
          rootAudioUri={playerClip.audioUri ?? null}
          rootDurationMs={playerClip.durationMs ?? 0}
          rootWaveformPeaks={playerClip.waveformPeaks}
          rootRecordingGrid={playerClip.recordingGrid ?? null}
          isRendering={isMixUpdating || soloPending}
          isMainPlaybackPlaying={effectiveIsPlaying}
          soloedLayerIds={soloedLayerIds}
          onToggleSolo={toggleSoloLayer}
          onPlayLayer={playFromLayer}
          onPauseMainPlayback={practicePitchTransport.pause}
          onAdjustStemGain={handleAdjustStemGain}
          onNudgeStem={handleNudgeStem}
          onSettleMix={settleMix}
          lineUpMixPlan={lineUpMixPlan}
          lineUpHear={lineUp?.hear ?? null}
          onLineUp={setLineUp}
          transport={{
            progress: timelineAudioProgress,
            durationMs: effectivePlayerDuration,
            isPlaying: effectiveIsPlaying,
            play: practicePitchTransport.play,
            pause: practicePitchTransport.pause,
            seekTo: seekForLineUp,
          }}
          onRenameStem={handleRenameStem}
          onToggleStemToneFlag={handleToggleStemToneFlag}
          onRemoveStem={handleRemoveStem}
          onSaveAsOneClip={handleSaveAsOneClip}
          onHelp={() => setHelpTopic("overdub")}
          onMergeStems={handleMergeStems}
        />
      ) : null}

      <HelpSheet
        visible={helpTopic !== null}
        onClose={() => setHelpTopic(null)}
        thesis={OVERDUB_HELP.thesis}
        items={OVERDUB_HELP.items}
      />

      <ReadingSheet
        visible={readingSheetOpen}
        onClose={() => setReadingSheetOpen(false)}
        sizeOnPage
        ideaId={playerIdea?.id ?? null}
        hasChords={!!lyricsChordLines || hasChart}
        hasLyricChords={!!lyricsChordLines && ui.readingArtifact !== "chart"}
      />
    </SafeAreaView>
  );

  // Freeze wall: return the exact element from the previous commit so React
  // bails out of reconciling this (huge) subtree. It stays frozen while:
  //   · the sheet is in motion (drag/animation) — so 20Hz playback commits
  //     can't stutter the transform, AND
  //   · the sheet is docked/inactive (pre-mounted below the fold) — so the
  //     off-screen player costs nothing beyond running its hooks.
  // It refreshes (renders live once) when the sheet is the active settled
  // surface, on first render, or when the clip changes — the last keeps the
  // docked snapshot current so expanding never reveals a stale track.
  const settledActive = isActive && !sheetInMotion && !sheetDragActive;
  const clipChanged = cachedClipIdRef.current !== playerClip.id;
  if (settledActive || frozenTreeRef.current == null || clipChanged) {
    frozenTreeRef.current = renderedTree;
    cachedClipIdRef.current = playerClip.id;
  }
  return frozenTreeRef.current;
}
