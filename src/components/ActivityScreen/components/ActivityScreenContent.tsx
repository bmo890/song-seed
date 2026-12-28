import { useNavigation, useRoute } from "@react-navigation/native";
import { SideMenuButton } from "../../common/SideMenuButton";
import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { Press } from "../../common/Press";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { ScreenHeader } from "../../common/ScreenHeader";
import { styles } from "../styles";
import { ActivityHeatmapGrid } from "../ActivityHeatmapGrid";
import { ActivityRangeResults } from "../ActivityRangeResults";
import { ActivityCustomizeSheet } from "./ActivityCustomizeSheet";
import { useBrowseRootBackHandler } from "../../../hooks/useBrowseRootBackHandler";
import { useActivityScreenModel } from "../hooks/useActivityScreenModel";
import { InkLink } from "../../common/InkLink";
import { openHowYouWrite, openPlaces } from "../../../navigation";
import { useProLocked } from "../../common/ProMark";
import { ensurePro } from "../../common/proUpsell";
import { colors } from "../../../design/tokens";
import { useTranslation } from "react-i18next";

export function ActivityScreenContent() {
  const { t } = useTranslation();
  useBrowseRootBackHandler();
  const navigation = useNavigation();
  const model = useActivityScreenModel();
  const howYouWritePro = useProLocked("how-you-write");
  const placesPro = useProLocked("places");
  const [customizeOpen, setCustomizeOpen] = useState(false);
  // Root-pushed Activity (collection-scoped, or Revisit's "around this time") has
  // a back button where the hamburger would be, so the menu opens from the mark.
  const isPushedPage = useRoute().name === "Activity";

  return (
    <SafeAreaView style={styles.screen}>
      <ScreenHeader
        title={t("screens.activity")}
        variant="place"
        leftIcon="hamburger"
        rightElement={
          model.isCollectionScoped ? (
            isPushedPage ? <SideMenuButton /> : undefined
          ) : (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            {isPushedPage ? <SideMenuButton /> : null}
            <Press
              haptic="none"
              feel="glyph"
              style={styles.customizeBtn}
              onPress={() => setCustomizeOpen(true)}
              hitSlop={6}
              accessibilityLabel={t("activity.customize")}
            >
              <Ionicons name="options-outline" size={22} color={colors.textStrong} />
            </Press>
            </View>
          )
        }
      />

      <View
        onLayout={(event) => {
          const { y, height } = event.nativeEvent.layout;
          model.setStickyDayTop((prev) => {
            const nextTop = y + height + 2;
            return Math.abs(prev - nextTop) < 1 ? prev : nextTop;
          });
        }}
      />

      {model.showStickyDayChip ? (
        <View style={[styles.ideasStickyDayWrap, { top: model.stickyDayTop }]} pointerEvents="none">
          <View style={styles.ideasStickyDayChip}>
            <Text style={styles.ideasStickyDayChipText}>{model.stickyDayLabel}</Text>
          </View>
        </View>
      ) : null}

      <ScrollView
        style={styles.pageScroll}
        contentContainerStyle={[styles.activityScreenContent, styles.pageScrollContent]}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={model.onHeaderScroll}
      >
        <View>
          <ActivityHeatmapGrid
            year={model.year}
            currentYear={model.currentYear}
            scopeLabel={model.scopeLabel}
            selectedRange={model.normalizedRange}
            monthMarkers={model.monthMarkers}
            weeks={model.weeks}
            countsByDay={model.countsByDay}
            onChangeYear={model.onChangeYear}
            onJumpToToday={model.onJumpToToday}
            onPressMonth={model.onPressMonth}
            onPressDay={model.onPressDay}
            revealToken={model.revealToken}
            // The page about all of it, once there is enough to say.
            footLink={
              model.showHowYouWrite || model.showPlaces ? (
                <View style={styles.footLinks}>
                  {model.showHowYouWrite ? (
                    <InkLink
                      testID="activity-how-you-write"
                      label={t("howYouWrite.title")}
                      pro={howYouWritePro}
                      onPress={() => {
                        if (ensurePro("how-you-write")) openHowYouWrite(navigation);
                      }}
                    />
                  ) : null}
                  {model.showPlaces ? (
                    <InkLink
                      testID="activity-places"
                      label={t("places.title")}
                      pro={placesPro}
                      onPress={() => {
                        if (ensurePro("places")) openPlaces(navigation);
                      }}
                    />
                  ) : null}
                </View>
              ) : null
            }
          />
        </View>

        <ActivityRangeResults
          selectedRangeItemCount={model.selectedRangeEntries.length}
          singleDay={model.normalizedRange != null && model.normalizedRange.startTs === model.normalizedRange.endTs}
          itemResults={model.itemResults}
          onLayout={model.onResultsLayout}
          onDayLayout={model.onDayLayout}
          canPlayItem={model.canPlayItem}
          isItemPlaying={model.isItemPlaying}
          getItemDurationMs={model.getItemDurationMs}
          activeInlineItemId={model.activeInlineItemId}
          onTogglePlayItem={model.onTogglePlayItem}
          onStopPlayItem={model.onStopPlayItem}
          onSeekInline={model.onSeekInline}
          onSeekInlineStart={model.onSeekInlineStart}
          onSeekInlineCancel={model.onSeekInlineCancel}
          onOpenItem={model.onOpenItem}
          onViewInCollection={model.onViewInCollection}
          onOpenItemMenu={model.onOpenItemMenu}
        />
      </ScrollView>

      <ActivityCustomizeSheet
        visible={customizeOpen}
        onClose={() => setCustomizeOpen(false)}
        groups={model.workspaceFilterGroups}
        expandedWorkspaceId={model.expandedWorkspaceId}
        setExpandedWorkspaceId={model.setExpandedWorkspaceId}
        setWorkspaceIncluded={model.setWorkspaceIncluded}
        setCollectionIncluded={model.setCollectionIncluded}
        hasSourceOverrides={model.hasSourceOverrides}
        resetSourceFilters={model.resetSourceFilters}
      />
    </SafeAreaView>
  );
}
