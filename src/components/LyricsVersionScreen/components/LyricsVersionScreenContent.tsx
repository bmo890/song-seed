import { metaLine } from "../../../i18n/direction";
import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, StyleSheet, Text } from "react-native";
import { Press } from "../../common/Press";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import { colors, spacing, text } from "../../../design/tokens";
import { useStore } from "../../../state/useStore";
import { useOriginLabel } from "../../../hooks/useOriginLabel";
import { styles } from "../styles";
import { ScreenHeader } from "../../common/ScreenHeader";
import { useLyricsVersionScreenModel } from "../hooks/useLyricsVersionScreenModel";
import { LyricsVersionEditor } from "./LyricsVersionEditor";
import { LyricsVersionPreview } from "./LyricsVersionPreview";
import { LyricsVersionUnavailableState } from "./LyricsVersionUnavailableState";
import { ChordChartEditor } from "./chords/ChordChartEditor";
import { ChordExportSheet } from "./chords/ChordExportSheet";
import { SongbookChooserSheet } from "../../common/SongbookChooserSheet";
import { useChordExport } from "./chords/useChordExport";
import { useTranslation } from "react-i18next";

export function LyricsVersionScreenContent() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const model = useLyricsVersionScreenModel();
  const [chordEditMode, setChordEditMode] = useState(false);
  const [exportVisible, setExportVisible] = useState(false);
  const [songbookChooserVisible, setSongbookChooserVisible] = useState(false);
  const originLabel = useOriginLabel();
  // The words run to the bottom of the page, or to the mini player while it is up.
  const playerDockHeight = useStore((state) => state.playerDockHeight);

  // "Back" steps up exactly one level: an edit mode returns to the version view;
  // the version view returns to the song. (cancelEdit confirms if there are
  // unsaved lyric edits; the beforeRemove guard covers a brand-new draft.)
  function handleBack() {
    if (chordEditMode) {
      setChordEditMode(false);
      return;
    }
    if (model.isEditMode) {
      if (model.resolvedVersion) {
        model.cancelEdit();
      } else {
        navigation.goBack();
      }
      return;
    }
    navigation.goBack();
  }
  const { exportPdf, exportText } = useChordExport(
    model.projectIdea?.title ?? "",
    model.resolvedVersion,
    model.projectIdea?.id
  );

  const resolvedVersionId = model.resolvedVersion?.id;
  // Leave chord-edit mode whenever the underlying version changes or text editing begins.
  useEffect(() => {
    setChordEditMode(false);
  }, [resolvedVersionId, model.isEditMode]);

  if (!model.projectIdea) return <LyricsVersionUnavailableState />;

  const lines = model.resolvedVersion?.document.lines ?? [];
  const hasChords = lines.some((line) => line.chords.length > 0);
  const canChart = !!model.resolvedVersion && lines.length > 0;
  const showChordEditor = chordEditMode && !model.isEditMode && !model.readOnlyReason && !!model.resolvedVersion;
  // Export lives in the header for both reading and charting chords (a version
  // exists in both); only the plain-text lyric editor hides it.
  const canExport = !model.isEditMode;

  return (
    <SafeAreaView style={styles.screen} edges={["top", "left", "right"]}>
      <ScreenHeader
        title={model.versionLabel}
        leftIcon="back"
        onLeftPress={handleBack}
        rightElement={
          canExport ? (
            // The right slot holds one bare ink glyph, never a filled circle.
            <Press
              feel="glyph"
              haptic="tap"
              style={headerStyles.exportBtn}
              onPress={() => setExportVisible(true)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t("chordChart.export")}
            >
              <Ionicons name="share-outline" size={21} color={colors.textStrong} />
            </Press>
          ) : undefined
        }
      />

      {/* The sketch's name only when back doesn't already say it. */}
      <Text style={headerStyles.meta} numberOfLines={1}>
        {sameName(originLabel, model.projectIdea.title)
          ? model.versionMeta
          : metaLine([model.projectIdea.title, model.versionMeta])}
      </Text>

      <KeyboardAvoidingView
        style={[
          styles.flexFill,
          { paddingBottom: model.isKeyboardVisible ? 0 : Math.max(insets.bottom, playerDockHeight) },
        ]}
        // "height", not "padding": padding would replace the bottom room set above.
        behavior="height"
        // Android measures against the closed keyboard too, and kept the page short by
        // the system bars after it went away (2026-12-27): off whenever it is down.
        enabled={Platform.OS === "ios" || model.isKeyboardVisible}
      >
        {model.isEditMode ? (
          <LyricsVersionEditor
            draftText={model.draftText}
            textDirection={model.textDirection}
            onTextDirectionChange={model.setTextDirection}
            canSave={model.canSave}
            showSaveAsNew={!!model.resolvedVersion && model.isLatestSource && !model.editSavesAsNew}
            canUndo={model.canUndoDraft}
            canRedo={model.canRedoDraft}
            onUndo={model.undoDraft}
            onRedo={model.redoDraft}
            onChangeText={model.handleDraftTextChange}
            onSave={() => model.saveDraft()}
            onSaveAsNew={() => model.saveDraft(true)}
            onLayout={model.setEditorViewportHeight}
            onContentSizeChange={model.handleEditorContentSize}
            onScroll={model.handleEditorScroll}
            scrollIndicator={model.renderScrollIndicator(
              model.editorViewportHeight,
              model.editorContentHeight,
              model.editorScrollY
            )}
          />
        ) : showChordEditor ? (
          <ChordChartEditor
            ideaId={model.projectIdea.id}
            version={model.resolvedVersion!}
            palette={model.projectIdea.chordPalette}
          />
        ) : (
          <LyricsVersionPreview
            sourceText={model.sourceText}
            textDirection={model.textDirection}
            lines={lines}
            hasChords={hasChords}
            canChart={canChart}
            transposeIdeaId={model.projectIdea.id}
            onEdit={model.readOnlyReason ? undefined : model.beginEdit}
            readOnlyReason={model.readOnlyReason}
            onChords={() => setChordEditMode(true)}
            onLayout={model.setPreviewViewportHeight}
            onContentSizeChange={model.setPreviewContentHeight}
            onScroll={model.setPreviewScrollY}
            scrollIndicator={model.renderScrollIndicator(
              model.previewViewportHeight,
              model.previewContentHeight,
              model.previewScrollY
            )}
          />
        )}
      </KeyboardAvoidingView>

      <ChordExportSheet
        visible={exportVisible}
        onClose={() => setExportVisible(false)}
        onExportPdf={() => {
          setExportVisible(false);
          void exportPdf();
        }}
        onExportText={() => {
          setExportVisible(false);
          exportText();
        }}
        onCopy={() => {
          setExportVisible(false);
          model.copyText();
        }}
        onAddToSongbook={
          model.resolvedVersion
            ? () => {
                setExportVisible(false);
                setSongbookChooserVisible(true);
              }
            : undefined
        }
      />

      {model.projectIdea && model.resolvedVersion ? (
        <SongbookChooserSheet
          visible={songbookChooserVisible}
          onClose={() => setSongbookChooserVisible(false)}
          items={[{ kind: "lyricChart", versionId: model.resolvedVersion.id }]}
          ideaId={model.projectIdea.id}
          ideaTitle={model.projectIdea.title}
        />
      ) : null}

    </SafeAreaView>
  );
}

function sameName(a: string | null, b: string) {
  return !!a && a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
}

const headerStyles = StyleSheet.create({
  meta: {
    ...text.supporting,
    color: colors.textSecondary,
    marginBottom: spacing.sm,
  },
  exportBtn: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
});
