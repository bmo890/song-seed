import { metaLine } from "../../i18n/direction";
import React, { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { Press } from "../common/Press";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { ScreenHeader } from "../common/ScreenHeader";
import { EmptyState } from "../common/EmptyState";
import { styles } from "../../styles";
import { useBrowseRootBackHandler } from "../../hooks/useBrowseRootBackHandler";
import { useRevisitScreenModel } from "./hooks/useRevisitScreenModel";
import { revisitStyles } from "./styles";
import { RevisitAroundSnapshotView } from "./components/RevisitAroundSnapshotView";
import { RevisitUnheardView } from "./components/RevisitUnheardView";
import type { RevisitCandidate } from "../../domain/revisit";
import { RevisitSectionBlock } from "./components/RevisitSectionBlock";
import { RevisitCustomizeSheet } from "./components/RevisitCustomizeSheet";
import { colors } from "../../design/tokens";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n";

// Maps a section to its "What to surface" tag so the Customize toggles hide it.
const SECTION_TAG: Record<string, string> = {
  unheard: "unheard",
  pickup: "unfinished",
  forgotten: "seed",
  vault: "vault",
  around: "anniversary",
};

export function RevisitScreen() {
  const { t } = useTranslation();
  const { formatLocale } = useLocale();
  const screen = useRevisitScreenModel();
  const [customizeOpen, setCustomizeOpen] = useState(false);

  useBrowseRootBackHandler({
    onBack: screen.openList ? screen.closeList : undefined,
  });

  const dateLabel = new Date(screen.now).toLocaleDateString(formatLocale, {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
  const populatedSections = screen.revisitModel.sections.filter(
    (section) => section.items.length > 0 && screen.tagPrefs[SECTION_TAG[section.key]] !== false
  );
  const shownCount = populatedSections.reduce(
    (sum, section) => sum + Math.min(section.items.length, 2),
    0
  );

  const cardProps = (candidate: RevisitCandidate) => ({
    status: screen.getCandidateStatus(candidate),
    isActive: screen.isCandidateActive(candidate),
    isPlaying: screen.isCandidatePlaying(candidate),
    onOpen: () => screen.onOpenCandidate(candidate),
    onTogglePlay: () => screen.onTogglePlayCandidate(candidate),
    onStopPlay: screen.onStopPlayCandidate,
    onSeekStart: screen.onSeekInlineStart,
    onSeek: screen.onSeekInline,
    onSeekCancel: screen.onSeekInlineCancel,
    onOpenMenu: () => screen.onOpenCandidateMenu(candidate),
    onViewInCollection: () => screen.onViewCandidateInCollection(candidate),
  });

  return (
    <SafeAreaView style={revisitStyles.screen}>
      <ScreenHeader
        title={screen.openList === "around" ? t("revisit.aroundTitle") : screen.openList === "unheard" ? t("revisit.unheard") : t("revisit.title")}
        variant={screen.openList ? "tool" : "place"}
        leftIcon={screen.openList ? "back" : "hamburger"}
        onLeftPress={screen.openList ? screen.closeList : undefined}
        rightElement={
          screen.openList ? undefined : (
            <Press
              haptic="none"
              feel="glyph"
              style={revisitStyles.headerHelpBtn}
              onPress={() => setCustomizeOpen(true)}
              hitSlop={6}
              accessibilityLabel={t("revisit.customize")}
            >
              <Ionicons name="options-outline" size={22} color={colors.textStrong} />
            </Press>
          )
        }
      />

      {screen.openList === "unheard" ? (
        <RevisitUnheardView items={screen.revisitModel.unheardItems} cardProps={cardProps} />
      ) : (
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={revisitStyles.scrollContent}>
        {screen.openList === "around" ? (
          <RevisitAroundSnapshotView
            snapshot={screen.revisitModel.aroundSnapshot}
            getCandidateStatus={screen.getCandidateStatus}
            isCandidateActive={screen.isCandidateActive}
            isCandidatePlaying={screen.isCandidatePlaying}
            onTogglePlay={screen.onTogglePlayCandidate}
            onStopPlay={screen.onStopPlayCandidate}
            onSeekStart={screen.onSeekInlineStart}
            onSeek={screen.onSeekInline}
            onSeekCancel={screen.onSeekInlineCancel}
            onOpen={screen.onOpenCandidate}
            onOpenMenu={screen.onOpenCandidateMenu}
            onViewInCollection={screen.onViewCandidateInCollection}
            onOpenInActivity={screen.openAroundSnapshotInActivity}
          />
        ) : (
          <>
            {populatedSections.length > 0 ? (
              <View style={revisitStyles.pageHeader}>
                <Text style={revisitStyles.todayLine}>
                  {metaLine([screen.dailyRefresh ? dateLabel : t("revisit.toRevisit"), t("revisit.ideaCount", { count: shownCount })])}
                </Text>
              </View>
            ) : null}

            {populatedSections.length === 0 ? (
              <EmptyState
                icon="time-outline"
                title={t("revisit.emptyTitle")}
                body={t("revisit.empty")}
                testID="revisit-empty"
              />
            ) : (
              populatedSections.map((section, index) => (
                <React.Fragment key={section.key}>
                  {index > 0 ? <View style={revisitStyles.sectionDivider} /> : null}
                  <RevisitSectionBlock
                    section={section}
                    getCandidateStatus={screen.getCandidateStatus}
                    isCandidateActive={screen.isCandidateActive}
                    isCandidatePlaying={screen.isCandidatePlaying}
                    onTogglePlay={screen.onTogglePlayCandidate}
                    onStopPlay={screen.onStopPlayCandidate}
                    onSeekStart={screen.onSeekInlineStart}
                    onSeek={screen.onSeekInline}
                    onSeekCancel={screen.onSeekInlineCancel}
                    onOpen={screen.onOpenCandidate}
                    onOpenMenu={screen.onOpenCandidateMenu}
                    onViewInCollection={screen.onViewCandidateInCollection}
                    onOpenSection={
                      section.key === "around" || section.key === "unheard"
                        ? () => screen.showList(section.key as "around" | "unheard")
                        : undefined
                    }
                  />
                </React.Fragment>
              ))
            )}
          </>
        )}
      </ScrollView>
      )}

      <RevisitCustomizeSheet
        visible={customizeOpen}
        onClose={() => setCustomizeOpen(false)}
        groups={screen.workspaceFilterGroups}
        expandedWorkspaceId={screen.expandedWorkspaceId}
        setExpandedWorkspaceId={screen.setExpandedWorkspaceId}
        setWorkspaceIncluded={screen.setWorkspaceIncluded}
        setCollectionIncluded={screen.setCollectionIncluded}
        hasSourceOverrides={screen.hasSourceOverrides}
        resetSourceFilters={screen.resetSourceFilters}
        hasHiddenItems={screen.hasHiddenItems}
        hiddenCount={screen.hiddenCandidateIds.length}
        restoreHiddenCandidates={screen.restoreHiddenCandidates}
        tagPrefs={screen.tagPrefs}
        setTagEnabled={screen.setTagEnabled}
        dailyRefresh={screen.dailyRefresh}
        setDailyRefresh={screen.setDailyRefresh}
      />

    </SafeAreaView>
  );
}
