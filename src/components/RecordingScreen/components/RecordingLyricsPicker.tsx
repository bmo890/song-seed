import { metaLine } from "../../../i18n/direction";
import React from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Press } from "../../common/Press";
import { Ionicons } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { BottomSheet } from "../../common/BottomSheet";
import { ListRow, ListRows } from "../../common/ListRow";
import { SearchField } from "../../common/SearchField";
import { cutUpText, magpieText, wordLadderText } from "../../common/sparkSend";
import { useStore } from "../../../state/useStore";
import { colors, spacing } from "../../../design/tokens";
import { styles as appStyles } from "../../../styles";
import { dirIcon } from "../../../design/directionalIcons";
import { formatClipDate } from "../../../utils";
import type { RecorderLyrics } from "../../../domain/recorderLyrics";

/**
 * "Read while you record" (founder, 2026-11-30): a page to have on screen while
 * the take rolls. Pinned pad pages first (only when there are any), then the
 * Lyric Pad and Lyric Spark as two places you open, never one long mixed list,
 * and a blank page to type or paste into. Search looks through both.
 *
 * Picking never starts the take: the page opens in the recorder and the red
 * button is still the only way to record.
 */

type Item = {
  key: string;
  title: string;
  /** The title was typed (earned serif); an untitled page reads quietly. */
  named: boolean;
  text: string;
  updatedAt: number;
  pinned: boolean;
  lyrics: RecorderLyrics;
  from: "pad" | "spark";
};

type Folder = "pad" | "spark" | null;

export function RecordingLyricsPicker({
  visible,
  hasPage,
  onClose,
  onPick,
  onPickBlank,
}: {
  visible: boolean;
  /** A page is already in the recorder: offer to put it away. */
  hasPage: boolean;
  onClose: () => void;
  onPick: (lyrics: RecorderLyrics | null) => void;
  onPickBlank: () => void;
}) {
  const { t } = useTranslation();
  const notes = useStore((s) => s.notes);
  const wordLadders = useStore((s) => s.wordLadders);
  const cutUpSparks = useStore((s) => s.cutUpSparks);
  const magpieSparks = useStore((s) => s.magpieSparks);
  const [folder, setFolder] = React.useState<Folder>(null);
  const [query, setQuery] = React.useState("");

  React.useEffect(() => {
    if (!visible) {
      setFolder(null);
      setQuery("");
    }
  }, [visible]);

  const untitled = t("common.untitled");
  const padItems = React.useMemo<Item[]>(
    () =>
      notes
        .filter((note) => note.body.trim().length > 0)
        .map((note) => {
          const title = note.title.trim();
          return {
            key: `note-${note.id}`,
            title: title || untitled,
            named: !!title,
            text: note.body,
            updatedAt: note.updatedAt,
            pinned: note.isPinned,
            from: "pad" as const,
            lyrics: { kind: "page" as const, noteId: note.id, title, baseText: note.body, text: note.body },
          };
        })
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [notes, untitled]
  );
  const sparkItems = React.useMemo<Item[]>(() => {
    const spark = (id: string, rawTitle: string, text: string, updatedAt: number): Item => {
      const title = rawTitle.trim();
      return {
        key: `spark-${id}`,
        title: title || untitled,
        named: !!title,
        text,
        updatedAt,
        pinned: false,
        from: "spark",
        lyrics: { kind: "spark", title, baseText: text, text },
      };
    };
    return [
      ...wordLadders.map((s) => spark(s.id, s.title, wordLadderText(s), s.updatedAt)),
      ...cutUpSparks.map((s) => spark(s.id, s.title, cutUpText(s), s.updatedAt)),
      ...magpieSparks.map((s) => spark(s.id, s.title, magpieText(s), s.updatedAt)),
    ]
      .filter((item) => item.text.trim().length > 0)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [wordLadders, cutUpSparks, magpieSparks, untitled]);

  const needle = query.trim().toLowerCase();
  const matches = (item: Item) =>
    !needle || item.title.toLowerCase().includes(needle) || item.text.toLowerCase().includes(needle);
  const pinned = padItems.filter((item) => item.pinned);
  const searchPool = folder === "pad" ? padItems : folder === "spark" ? sparkItems : [...padItems, ...sparkItems];
  const listed = folder || needle ? searchPool.filter(matches) : [];

  const itemRow = (item: Item) => (
    <ListRow
      key={item.key}
      icon={item.pinned ? "bookmark" : item.from === "spark" ? "sparkles-outline" : "document-text-outline"}
      title={item.title}
      serifTitle={item.named}
      meta={
        folder
          ? formatClipDate(item.updatedAt)
          : metaLine([item.from === "spark" ? t("navigation.sparks") : t("navigation.lyricsPad"), formatClipDate(item.updatedAt)])
      }
      chevron={false}
      // Haptics vocabulary: tap, a choice that changes the page.
      haptic="tap"
      onPress={() => onPick(item.lyrics)}
    />
  );

  return (
    <BottomSheet visible={visible} onClose={onClose} keyboardAvoiding>
      <View style={localStyles.head}>
        {folder ? (
          <Press
            feel="glyph"
            // Navigation is silent.
            haptic="navigate"
            onPress={() => setFolder(null)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t("common.back")}
            style={localStyles.back}
          >
            <Ionicons name={dirIcon("chevron-back")} size={18} color={colors.textStrong} />
            <Text style={appStyles.recordingSettingsTitle}>
              {folder === "pad" ? t("navigation.lyricsPad") : t("navigation.sparks")}
            </Text>
          </Press>
        ) : (
          <Text style={appStyles.recordingSettingsTitle}>{t("recording.lyricsPickerTitle")}</Text>
        )}
      </View>
      <SearchField value={query} onChangeText={setQuery} placeholder={t("recording.searchLyrics")} />
      <ScrollView style={localStyles.scroll} keyboardShouldPersistTaps="handled">
        {folder || needle ? (
          listed.length > 0 ? (
            <ListRows>{listed.map(itemRow)}</ListRows>
          ) : (
            <Text style={localStyles.empty}>{t("recording.noLyricsFound")}</Text>
          )
        ) : (
          <>
            {pinned.length > 0 ? (
              <>
                <Text style={localStyles.label}>{t("recording.pinned")}</Text>
                <ListRows>{pinned.map(itemRow)}</ListRows>
              </>
            ) : null}
            <View style={localStyles.places}>
              <ListRows>
                <ListRow
                  icon="document-text-outline"
                  title={t("navigation.lyricsPad")}
                  serifTitle={false}
                  userTitle={false}
                  meta={t("recording.pageCount", { count: padItems.length })}
                  onPress={() => setFolder("pad")}
                />
                {sparkItems.length > 0 ? (
                  <ListRow
                    icon="sparkles-outline"
                    title={t("navigation.sparks")}
                    serifTitle={false}
                    userTitle={false}
                    meta={t("recording.sparkCount", { count: sparkItems.length })}
                    onPress={() => setFolder("spark")}
                  />
                ) : null}
                <ListRow
                  icon="add"
                  title={t("recording.blankPage")}
                  serifTitle={false}
                  userTitle={false}
                  chevron={false}
                  haptic="tap"
                  onPress={onPickBlank}
                />
                {hasPage ? (
                  <ListRow
                    icon="close-outline"
                    title={t("recording.noLyrics")}
                    serifTitle={false}
                    userTitle={false}
                    chevron={false}
                    haptic="tap"
                    onPress={() => onPick(null)}
                  />
                ) : null}
              </ListRows>
            </View>
          </>
        )}
      </ScrollView>
    </BottomSheet>
  );
}

const localStyles = StyleSheet.create({
  head: {
    minHeight: 30,
    justifyContent: "center",
  },
  back: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  scroll: {
    maxHeight: 420,
    marginTop: spacing.sm,
  },
  label: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 10.5,
    letterSpacing: 1.2,
    textTransform: "uppercase",
    color: colors.textSecondary,
    marginTop: spacing.md,
    marginBottom: spacing.xs,
  },
  places: {
    marginTop: spacing.md,
  },
  empty: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13.5,
    color: colors.textSecondary,
    paddingVertical: spacing.lg,
  },
});
