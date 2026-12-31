import { metaLine } from "../../i18n/direction";
import { shownPhotoOf } from "../../domain/ideaPhoto";
import { useCallback, useEffect, useRef } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import { useIsFocused, useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { AppAlert } from "../common/AppAlert";
import { EmptyState } from "../common/EmptyState";
import { IconButton } from "../common/IconButton";
import { InlineIdeaCard } from "../common/InlineIdeaCard";
import { ScreenHeader } from "../common/ScreenHeader";
import { ViewInCollectionButton } from "../common/ViewInCollectionButton";
import { getClipPlaybackDurationMs, getPlayableClipForIdea, isClipWaveformSynthetic } from "../../domain/clipPresentation";
import { placeLabel, type PlacedIdea } from "../../domain/places";
import { useMiniPlayerContext } from "../../hooks/FullPlayerProvider";
import { visitCollection, type RootStackParamList } from "../../navigation";
import { forgetPlaces } from "../../services/placeActions";
import { useStore } from "../../state/useStore";
import { spacing } from "../../design/tokens";
import { styles as base } from "../../styles";
import { formatClipCardTime, isIdeaTitleAutoNamed } from "../../utils";
import { usePlaces } from "./usePlaces";

/** One place's ideas, newest first (no key: the ideas without a place). */
export function PlaceIdeasScreen() {
  const { t } = useTranslation();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { placeKey } = useRoute<RouteProp<RootStackParamList, "PlaceIdeas">>().params ?? {};
  const { places, withoutPlace } = usePlaces();
  const group = placeKey ? places.find((place) => place.key === placeKey) : undefined;
  // A forgotten place keeps its name on the page while Undo is still up.
  const lastTitle = useRef("");
  // The neighborhood alone: the row that opened this already said the city.
  if (group) lastTitle.current = group.place.area ?? placeLabel(group.place);
  const ideas = placeKey ? group?.ideas ?? [] : withoutPlace;

  const player = useMiniPlayerContext();
  const stopRef = useRef(player.resetInlinePlayer);
  stopRef.current = player.resetInlinePlayer;
  const focused = useIsFocused();
  useEffect(() => {
    if (!focused) void stopRef.current();
  }, [focused]);

  const renderItem = useCallback(({ item }: { item: PlacedIdea }) => <PlacedIdeaCard item={item} />, []);

  return (
    <SafeAreaView style={base.screen} edges={["top", "left", "right"]}>
      <ScreenHeader
        title={placeKey ? lastTitle.current : t("places.none")}
        variant="place"
        leftIcon="back"
        rightElement={
          group ? (
            <IconButton
              icon="ellipsis-horizontal"
              tone="muted"
              accessibilityLabel={t("common.moreOptions")}
              onPress={() =>
                AppAlert.menu(placeLabel(group.place), [
                  {
                    key: "forget",
                    label: t("places.forget"),
                    icon: "close-circle-outline",
                    hint: t("places.forgetHint"),
                    onPress: () => {
                      forgetPlaces(group.ideas.map((item) => item.idea));
                      navigation.goBack();
                    },
                  },
                ])
              }
            />
          ) : undefined
        }
      />
      <FlatList
        testID="place-ideas"
        data={ideas}
        keyExtractor={(item) => item.idea.id}
        renderItem={renderItem}
        ItemSeparatorComponent={Gap}
        ListEmptyComponent={<EmptyState icon="location-outline" title={t("places.emptyPlace")} />}
        showsVerticalScrollIndicator={false}
        style={s.list}
        contentContainerStyle={s.content}
      />
    </SafeAreaView>
  );
}

function PlacedIdeaCard({ item }: { item: PlacedIdea }) {
  const { t } = useTranslation();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const player = useMiniPlayerContext();
  const { idea, workspaceId } = item;
  const clip = getPlayableClipForIdea(idea);
  const durationMs = (clip && getClipPlaybackDurationMs(clip)) ?? 0;
  const isActive = useStore((state) => state.inlineTarget?.ideaId === idea.id);
  const isPlaying = useStore((state) => state.inlineTarget?.ideaId === idea.id && state.inlineIsPlaying);
  const isSketch = idea.kind === "project";

  // The same doors as Activity and Revisit: a clip plays, a sketch opens.
  const open = async () => {
    await player.resetInlinePlayer();
    const store = useStore.getState();
    if (store.activeWorkspaceId !== workspaceId) store.setActiveWorkspaceId(workspaceId);
    if (isSketch) {
      store.setSelectedIdeaId(idea.id);
      navigation.navigate("IdeaDetail", { ideaId: idea.id });
    } else if (clip) {
      store.setPlayerQueueForScreen([{ ideaId: idea.id, clipId: clip.id }], 0, true);
    }
  };
  const viewInCollection = async () => {
    await player.resetInlinePlayer();
    const store = useStore.getState();
    if (store.activeWorkspaceId !== workspaceId) store.setActiveWorkspaceId(workspaceId);
    visitCollection(navigation, {
      collectionId: idea.collectionId,
      workspaceId,
      focusIdeaId: idea.id,
      focusToken: Date.now(),
    });
  };
  const hasPlace = idea.clips.some((candidate) => candidate.place);

  return (
    <InlineIdeaCard
      title={idea.title}
      titleIsAuto={isIdeaTitleAutoNamed(idea)}
      isProject={isSketch}
      status={isSketch ? idea.status : null}
      durationMs={durationMs}
      canPlay={!!clip && durationMs > 0}
      workspaceId={workspaceId}
      photoUri={shownPhotoOf(idea)?.thumbUri}
      waveform={clip ? { peaks: clip.waveformPeaks ?? null, synthetic: isClipWaveformSynthetic(clip) } : undefined}
      isActive={isActive}
      isPlaying={isPlaying}
      footerContent={
        <View style={base.ideasListMetaRow}>
          <Text style={base.ideasListCreatedAtText} numberOfLines={1}>
            {metaLine([formatClipCardTime(item.at), item.collectionTitle].filter(Boolean))}
          </Text>
          <ViewInCollectionButton
            onPress={() => void viewInCollection()}
            accessibilityLabel={t("common.viewInCollection", { title: idea.title })}
          />
        </View>
      }
      onOpen={() => void open()}
      onOpenMenu={
        hasPlace
          ? () =>
              AppAlert.menu(idea.title, [
                { key: "forget", label: t("places.remove"), icon: "close-circle-outline", onPress: () => forgetPlaces([idea]) },
              ])
          : undefined
      }
      onTogglePlay={() => {
        if (clip) void player.toggleInlinePlayback(idea.id, clip);
      }}
      onStopPlay={() => void player.resetInlinePlayer()}
      onSeekStart={() => void player.beginInlineScrub()}
      onSeek={(ms) => void player.endInlineScrub(ms)}
      onSeekCancel={() => void player.cancelInlineScrub()}
    />
  );
}

function Gap() {
  return <View style={s.gap} />;
}

const s = StyleSheet.create({
  // Out to the page edge, so the list never clips its cards' shadows.
  list: { marginHorizontal: -spacing.lg },
  content: { paddingTop: spacing.md, paddingBottom: 120, paddingHorizontal: spacing.lg },
  gap: { height: spacing.sm },
});
