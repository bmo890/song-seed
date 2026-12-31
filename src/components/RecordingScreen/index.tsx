import { META_DOT, metaLine } from "../../i18n/direction";
import { returnHome } from "../../navigation";
import React from "react";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import { styles } from "../../styles";
import { QuickNameModal } from "../modals/QuickNameModal";
import { useDraftText } from "../../hooks/useDraftText";
import { RecordingHeader } from "./components/RecordingHeader";
import { RecordingBody } from "./components/RecordingBody";
import { RecordingBeatBreath } from "./components/RecordingBeatBreath";
import { RecordingBottomDock } from "./components/RecordingBottomDock";
import { RecordingSettingsModal } from "./components/RecordingSettingsModal";
import { RecordingLyricsPicker } from "./components/RecordingLyricsPicker";
import { RecordingMetronomeSheet } from "./components/RecordingMetronomeSheet";
import { RecordingTimingWarnings } from "./components/RecordingTimingWarnings";
import { SaveDestinationPickerSheet } from "../modals/SaveDestinationPickerSheet";
import { METRONOME_METER_PRESETS } from "../../domain/metronome";
import { useStore } from "../../state/useStore";
import { useRecordingScreenModel } from "./hooks/useRecordingScreenModel";
import { HelpSheet } from "../common/HelpSheet";
import { afterOverlayCloses } from "../common/afterOverlayCloses";
import { RECORDING_HELP } from "../common/helpContent";
import { useTranslation } from "react-i18next";
import { setRecorderScreenOpen } from "../../services/audioForegroundActivity";

export function RecordingScreen() {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const screen = useRecordingScreenModel();
  const promptForClipName = useStore((state) => state.promptForClipName);
  // Finalizing a take (audio flush + waveform + persist) takes a real beat; drive the
  // Save button's spinner/locked state so the tap has feedback and can't fire twice.
  const [isSavingClip, setIsSavingClip] = React.useState(false);
  // Set if an auto-name save fails: falls back to showing the modal so the take is never
  // stranded on a hidden dialog. Cleared when a fresh naming session opens.
  const [autoNameFailed, setAutoNameFailed] = React.useState(false);
  const [helpVisible, setHelpVisible] = React.useState(false);
  const autoSaveTriedRef = React.useRef(false);

  // Persist the take, then leave the recording screen back to where it came from.
  // Shared by the naming modal's Save and the auto-name path below. Returns whether it saved.
  const finishSave = React.useCallback(async () => {
    if (isSavingClip) return false;
    setIsSavingClip(true);
    try {
      const saved = await screen.saveQuickClipName();
      if (!saved) return false;
      if (navigation.canGoBack()) {
        navigation.goBack();
      } else {
        returnHome(navigation);
      }
      return true;
    } finally {
      setIsSavingClip(false);
    }
  }, [isSavingClip, navigation, screen]);

  // "Name each recording" off: skip the naming modal and save under the suggested title.
  // Overdubs always keep the modal (it doubles as their take review). The modal becoming
  // visible means the save target is committed, so saveQuickClipName runs with fresh state
  // and picks up the suggested name from an empty draft. Fires once per session; a failure
  // reveals the modal instead of retrying blindly.
  // While this screen is up, background waveform decoding stands down (it shares a
  // native queue with the recorder). Tied to mount so it can never outlive the screen.
  React.useEffect(() => {
    setRecorderScreenOpen(true);
    return () => setRecorderScreenOpen(false);
  }, []);

  const isOverdubSession = !!screen.recordingOverdubClip;
  const autoNameActive =
    screen.quickNameModalVisible && !promptForClipName && !isOverdubSession && !autoNameFailed;
  React.useEffect(() => {
    if (!screen.quickNameModalVisible) {
      autoSaveTriedRef.current = false;
      if (autoNameFailed) setAutoNameFailed(false);
      return;
    }
    if (autoNameActive && !isSavingClip && !autoSaveTriedRef.current) {
      autoSaveTriedRef.current = true;
      void finishSave().then((saved) => {
        if (!saved) setAutoNameFailed(true);
      });
    }
  }, [screen.quickNameModalVisible, autoNameActive, isSavingClip, finishSave, autoNameFailed]);
  // A save can be asked for while another recorder sheet is up (the guide ends and
  // stops an overdub with help open). iOS refuses the name sheet beside it and the
  // recorder stops taking touches (overnight check 2026-10-20): close the others first,
  // then show the name sheet once they have gone.
  const otherSheetOpen =
    helpVisible || screen.settingsVisible || screen.metronomeSheetVisible || screen.lyricsPickerVisible;
  const [nameSheetWaiting, setNameSheetWaiting] = React.useState(false);
  const { setSettingsVisible, setMetronomeSheetVisible, setLyricsPickerVisible } = screen;
  React.useEffect(() => {
    if (!screen.quickNameModalVisible || autoNameActive || !otherSheetOpen) return;
    setHelpVisible(false);
    setSettingsVisible(false);
    setMetronomeSheetVisible(false);
    setLyricsPickerVisible(false);
    setNameSheetWaiting(true);
    void afterOverlayCloses().then(() => setNameSheetWaiting(false));
  }, [
    screen.quickNameModalVisible,
    autoNameActive,
    otherSheetOpen,
    setSettingsVisible,
    setMetronomeSheetVisible,
    setLyricsPickerVisible,
  ]);
  const meterLabel =
    METRONOME_METER_PRESETS.find((p) => p.id === screen.metronome.meterId)?.label ?? "";
  const metronomeSummary = metaLine([screen.metronome.bpm, `${meterLabel}${screen.metronome.countInBars > 0 ? `${META_DOT}${t("recording.countSummary", { count: screen.metronome.countInBars })}` : ""}`]);

  return (
    // The room changes colour, not shape: a live take washes the page to
    // recordSurface. Nothing moves, nothing resizes — the state is felt.
    <SafeAreaView
      style={[styles.screen, screen.recording.isRecording ? styles.recordingScreenLive : null]}
    >
      <View style={styles.recordingScreenLayout}>
        <RecordingHeader
          eyebrow={screen.headerEyebrow}
          eyebrowShort={screen.headerEyebrowShort}
          // Name the thing the take actually attaches to: the clip being
          // layered on, else the take being versioned, else the sketch.
          title={
            screen.recordingOverdubClip?.title ||
            screen.recordingParentClip?.title ||
            // A loose clip with a named page on it: the sketch it will save as.
            screen.attachedPageName ||
            screen.recordingIdea?.title ||
            t("recording.title")
          }
          titleIsPlaceholder={screen.headerTitleMachineNamed && !screen.attachedPageName}
          controlsDisabled={screen.recordingControlsDisabled}
          collapsed={screen.lyricsExpanded}
          onBack={screen.confirmDiscardAndExit}
          onMinimize={screen.minimizeRecording}
          onOpenSettings={() => screen.setSettingsVisible(true)}
        />

        <RecordingTimingWarnings
          warnings={screen.timingWarnings}
          onCalibrate={screen.openBluetoothCalibration}
          onDismiss={screen.dismissTimingWarning}
        />

        <RecordingBody
          recordingIdea={screen.recordingIdea ?? null}
          recordingOverdubClip={screen.recordingOverdubClip ?? null}
          guideOnPhoneSpeaker={screen.guideOnPhoneSpeaker}
          guideMixIsPlaying={screen.guideMixIsPlaying}
          guideMixPositionMs={screen.guideMixPositionMs}
          guideMixDurationMs={screen.guideMixDurationMs}
          guideMixWaveformPeaks={screen.guideMixWaveformPeaks}
          guideCue={{
            movable: screen.guideMovable,
            listening: screen.isListeningToGuide,
            startMs: screen.guideStartMs,
            onMove: screen.setGuideStart,
            onToggleListen: screen.toggleGuideListening,
          }}
          hasProjectLyrics={screen.hasProjectLyrics}
          hasLyricsPanel={screen.hasLyricsPanel}
          panelLyricsText={screen.panelLyricsText}
          pageLabel={
            screen.attachedLyrics
              ? screen.attachedLyrics.title || (screen.attachedLyrics.kind === "blank" ? t("notepad.newPage") : t("common.untitled"))
              : undefined
          }
          onPressPageLabel={() => screen.setLyricsPickerVisible(true)}
          lyricsEditable={screen.lyricsEditable}
          lyricsEditing={screen.lyricsEditing && screen.lyricsEditable}
          onChangeLyricsText={screen.changeRecorderLyricsText}
          onToggleLyricsEditing={screen.setLyricsEditing}
          lyricsKey={
            screen.canAttachLyrics || screen.hasProjectLyrics
              ? {
                  on: screen.hasLyricsPanel && screen.lyricsExpanded,
                  hasPage: screen.hasLyricsPanel,
                  onPress: screen.handleLyricsKey,
                }
              : null
          }
          latestLyricsText={screen.latestLyricsText}
          latestLyricsUpdatedAt={screen.latestLyricsVersion?.updatedAt ?? null}
          lyricsExpanded={screen.lyricsExpanded}
          lyricsAutoscrollMode={screen.lyricsAutoscrollMode}
          lyricsAutoscrollSpeedMultiplier={screen.lyricsAutoscrollSpeedMultiplier}
          isRecording={screen.recording.isRecording}
          isPaused={screen.recording.isPaused}
          elapsedMs={screen.recording.elapsedMs}
          isCountIn={screen.metronome.isCountIn}
          isPreRoll={screen.isPreRoll}
          layerTimeLeftMs={screen.layerTimeLeftMs}
          countInBars={screen.metronome.countInBars}
          countInCurrentBar={screen.metronome.currentBar}
          countInCurrentBeat={screen.metronome.currentBeatInBar}
          countInBeatsPerBar={screen.metronome.meterPreset.pulsesPerBar}
          guideJoin={screen.guideJoinInfo}
          metronomeEnabled={screen.recordingMetronomeEnabled}
          stereoKey={screen.stereoKey}
          liveTakeGrid={screen.liveTakeGrid}
          metronomeSummary={metronomeSummary}
          // Locked for the whole take, PAUSED INCLUDED. Changing tempo, meter or the click
          // itself mid-take would mean the grid stamped at the downbeat no longer describes
          // the audio after the change — a tempo map with no anchor for its later segments.
          // Out of scope by choice; the lock is how that choice stays honest.
          metronomeToggleDisabled={
            screen.metronomeLockedForTake || !screen.metronome.isNativeAvailable
          }
          onToggleMetronome={() =>
            screen.setMetronomeEnabledForTake(!screen.recordingMetronomeEnabled)
          }
          onOpenMetronome={() => screen.setMetronomeSheetVisible(true)}
          livePins={screen.livePins}
          onAddPin={screen.addLivePin}
          onToggleLyricsExpanded={screen.setLyricsExpanded}
          onToggleLyricsAutoscroll={(enabled) =>
            screen.setLyricsAutoscrollMode(enabled ? "follow" : "off")
          }
          onLyricsAutoscrollInterrupted={() => screen.setLyricsAutoscrollMode("manual")}
          onSelectLyricsAutoscrollSpeedMultiplier={screen.setLyricsAutoscrollSpeedMultiplier}
        />

        <RecordingBottomDock
          compact={screen.lyricsExpanded}
          metronome={{
            beatToken: screen.metronome.beatCount,
            beatInBar: screen.metronome.currentBeatInBar,
            pulsesPerBar: screen.metronome.meterPreset.pulsesPerBar,
            accentPattern: screen.metronome.accentPattern,
            grouping: screen.metronome.grouping,
            isCountIn: screen.metronome.isCountIn,
            isRunning: screen.metronome.isRunning,
          }}
          recording={{
            isRecording: screen.recording.isRecording,
            isPaused: screen.recording.isPaused,
            isArming: screen.isArmingRecording,
            isReviewLocked: screen.overdubReviewLocked,
            onPause: screen.handlePauseRecording,
            onResume: screen.handleResumeRecording,
            onStart: screen.handleStartRecording,
            onRequestSave: screen.requestSaveRecording,
            // Discard asks "Redo or Discard?"; Redo has no key of its own.
            onDiscard: screen.confirmDiscardOrRedo,
          }}
        />
      </View>

      <DraftedQuickNameModal
        visible={screen.quickNameModalVisible && !autoNameActive && !otherSheetOpen && !nameSheetWaiting}
        // A layer is a layer; inside a sketch a new recording is a take; elsewhere a clip.
        // Only a take can be the sketch's primary.
        title={
          isOverdubSession
            ? t("modals.saveLayerAs")
            : screen.recordingIdea?.kind === "project"
              ? t("modals.saveTakeAs")
              : screen.savesAsSketch
                ? t("modals.saveSketchAs")
                : undefined
        }
        primaryLabel={screen.recordingIdea?.kind === "project" && !isOverdubSession ? t("modals.makePrimaryTake") : undefined}
        draftValue={screen.quickNameDraft}
        placeholderValue={screen.recordingPlaceholderTitle}
        onChangeDraft={screen.setQuickNameDraft}
        isPrimary={screen.isPrimaryDraft}
        onChangeIsPrimary={
          screen.recordingIdea?.kind === "project" && !isOverdubSession ? screen.setIsPrimaryDraft : undefined
        }
        onCancel={screen.handleQuickNameCancel}
        saving={isSavingClip}
        onSave={finishSave}
        pins={screen.sheetPins}
        onChangePinLabel={screen.setLivePinLabel}
        destinationWorkspaceTitle={
          screen.canPickSaveDestination ? screen.effectiveDestinationWorkspaceTitle : undefined
        }
        destinationCollectionLabel={
          screen.canPickSaveDestination ? screen.effectiveDestinationCollectionLabel : undefined
        }
        destinationCollectionId={
          screen.canPickSaveDestination ? screen.effectiveDestinationCollectionId : undefined
        }
        destinationWorkspaceColor={
          screen.canPickSaveDestination ? screen.effectiveDestinationWorkspaceColor : undefined
        }
        destinationWorkspaceAvatarKey={
          screen.canPickSaveDestination ? screen.effectiveDestinationWorkspaceAvatarKey : undefined
        }
        onPressDestination={
          screen.canPickSaveDestination ? () => screen.setSaveDestinationPickerVisible(true) : undefined
        }
      >
        {/* Hosted inside the save dialog: iOS cannot stack a second Modal over it. */}
        <SaveDestinationPickerSheet
          visible={screen.saveDestinationPickerVisible}
          destinations={screen.saveDestinations}
          selectedCollectionId={
            screen.saveDestinationOverride?.collectionId ?? screen.recordingIdea?.collectionId ?? null
          }
          originCollectionId={screen.recordingIdea?.collectionId ?? null}
          onClose={() => screen.setSaveDestinationPickerVisible(false)}
          onSelect={screen.handleSelectSaveDestination}
        />
      </DraftedQuickNameModal>

      <RecordingSettingsModal
        visible={screen.settingsVisible}
        disabled={screen.recordingControlsDisabled}
        preferredInputId={screen.preferredRecordingInputId}
        outputLabel={screen.monitoringOutputLabel}
        isBluetoothOutput={screen.isBluetoothMonitoringOutput}
        onClose={() => screen.setSettingsVisible(false)}
        onChangePreferredInputId={screen.setPreferredRecordingInputId}
        onHelp={() => {
          screen.setSettingsVisible(false);
          void afterOverlayCloses().then(() => setHelpVisible(true));
        }}
      />

      <RecordingLyricsPicker
        visible={screen.lyricsPickerVisible}
        hasPage={screen.showsAttachedLyrics}
        onClose={() => screen.setLyricsPickerVisible(false)}
        onPick={screen.pickRecorderLyrics}
        onPickBlank={screen.pickBlankRecorderLyrics}
      />

      <RecordingMetronomeSheet
        visible={screen.metronomeSheetVisible}
        onClose={() => screen.setMetronomeSheetVisible(false)}
        disabled={screen.recordingControlsDisabled}
        isNativeAvailable={screen.metronome.isNativeAvailable}
        enabled={screen.recordingMetronomeEnabled}
        previewPlaying={
          screen.metronome.isRunning &&
          !screen.metronome.isCountIn &&
          !screen.recording.isRecording &&
          !screen.recording.isPaused
        }
        onTogglePreview={screen.toggleMetronomeSound}
        bpm={screen.metronome.bpm}
        onToggleEnabled={(next) => screen.setMetronomeEnabledForTake(next)}
        meterId={screen.metronome.meterId}
        feelId={screen.metronome.feelId}
        accentPattern={screen.metronome.accentPattern}
        subdivision={screen.metronome.subdivision}
        supportsRests={screen.metronome.supportsRests}
        supportsSubdivision={screen.metronome.supportsClickStyle}
        onSelectFeel={(feelId) => screen.metronome.setFeel(screen.metronome.meterId, feelId)}
        onChangeCustomPattern={(pattern) => screen.metronome.setCustomPattern(screen.metronome.meterId, pattern)}
        songGrid={screen.songGrid}
        onChangeSongGrid={screen.canEditSongGrid ? screen.handleSongGridChange : undefined}
        countInBars={screen.metronome.countInBars}
        outputs={screen.metronome.outputs}
        beepLevel={screen.metronome.beepLevel}
        hapticLevel={screen.metronome.hapticLevel}
        tapCount={screen.metronome.tapCount}
        clickVoice={screen.metronome.supportsClickStyle ? screen.metronome.clickVoice : undefined}
        onSelectClickVoice={screen.metronome.supportsClickStyle ? screen.metronome.setClickVoiceValue : undefined}
        restoredGridLabel={screen.restoredGridLabel}
        onNudgeBpm={screen.metronome.nudgeBpm}
        onSetBpmValue={screen.metronome.setBpmValue}
        onTapTempo={screen.metronome.tapTempo}
        onSelectMeter={screen.metronome.setMeterIdValue}
        onSelectCountInBars={screen.metronome.setCountInBarsValue}
        onToggleOutput={screen.metronome.toggleOutput}
        onChangeBeepLevel={screen.metronome.setBeepLevelValue}
        onChangeHapticLevel={screen.metronome.setHapticLevelValue}
      />

      {/* Sits above everything and eats no touches: the beat belongs to the room,
          not to a control. */}
      <RecordingBeatBreath
        beatToken={screen.metronome.beatCount}
        beatInBar={screen.metronome.currentBeatInBar}
        accentPattern={screen.metronome.accentPattern}
        active={
          (screen.metronome.isRunning || screen.metronome.isCountIn) &&
          screen.metronome.outputs.visual
        }
      />

      <HelpSheet
        visible={helpVisible}
        onClose={() => setHelpVisible(false)}
        thesis={RECORDING_HELP.thesis}
        items={RECORDING_HELP.items}
      />
    </SafeAreaView>
  );
}

type DraftedQuickNameModalProps = React.ComponentProps<typeof QuickNameModal>;

/**
 * The take-name sheet keeps its own draft and commits to the store on a pause
 * (useDraftText). Each keystroke used to `setQuickNameDraft` — a store notify
 * for every mounted selector and a re-render of the whole recorder model while
 * the take is still armed. Save and cancel flush first, and the save path
 * reads the store afterwards rather than a closure from the last render.
 */
function DraftedQuickNameModal({ draftValue, onChangeDraft, onSave, onCancel, ...rest }: DraftedQuickNameModalProps) {
  const field = useDraftText(draftValue, onChangeDraft);
  const flush = field.flush;
  const handleSave = React.useCallback(() => {
    flush();
    onSave();
  }, [flush, onSave]);
  const handleCancel = React.useCallback(() => {
    flush();
    onCancel();
  }, [flush, onCancel]);
  return (
    <QuickNameModal
      {...rest}
      draftValue={field.draft}
      onChangeDraft={field.onChangeText}
      onSave={handleSave}
      onCancel={handleCancel}
    />
  );
}
