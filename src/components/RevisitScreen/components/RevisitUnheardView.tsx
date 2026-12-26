import React from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { EmptyState } from "../../common/EmptyState";
import { spacing } from "../../../design/tokens";
import type { RevisitCandidate, RevisitSectionItem } from "../../../domain/revisit";
import { RevisitCandidateCard } from "./RevisitCandidateCard";
import { useTranslation } from "react-i18next";

type Props = {
  items: RevisitSectionItem[];
  /** The same card wiring the page's sections use. */
  cardProps: (candidate: RevisitCandidate) => Omit<
    React.ComponentProps<typeof RevisitCandidateCard>,
    "candidate" | "reason"
  >;
};

/** Every clip not played back yet, oldest first (Revisit → Unheard → See all). A
 *  virtualized list: months of quick captures can wait here. */
export function RevisitUnheardView({ items, cardProps }: Props) {
  const { t } = useTranslation();
  return (
    <FlatList
      testID="revisit-unheard-list"
      data={items}
      keyExtractor={(item) => item.candidate.key}
      renderItem={({ item }) => (
        <RevisitCandidateCard candidate={item.candidate} reason={item.reason} {...cardProps(item.candidate)} />
      )}
      ItemSeparatorComponent={Gap}
      ListEmptyComponent={<EmptyState icon="ear-outline" title={t("revisit.emptyTitle")} />}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={s.content}
    />
  );
}

function Gap() {
  return <View style={s.gap} />;
}

const s = StyleSheet.create({
  content: { paddingTop: spacing.md, paddingBottom: 120 },
  gap: { height: spacing.sm },
});
