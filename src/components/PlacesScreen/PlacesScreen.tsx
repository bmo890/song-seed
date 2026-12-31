import { metaLine } from "../../i18n/direction";
import { useCallback, useState } from "react";
import { Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { EmptyState } from "../common/EmptyState";
import { InkLink } from "../common/InkLink";
import { ListRow, ListRows } from "../common/ListRow";
import { ScreenHeader } from "../common/ScreenHeader";
import { SideMenuButton } from "../common/SideMenuButton";
import { placeLabel } from "../../domain/places";
import type { RootStackParamList } from "../../navigation";
import { canKeepPlaces, placesAllowed } from "../../services/recordedPlaces";
import { turnOnPlaces } from "../../services/placeActions";
import { usePlacePrefsStore } from "../../state/usePlacePrefsStore";
import { spacing, text as textTokens } from "../../design/tokens";
import { styles as base } from "../../styles";
import { formatClipCardTime } from "../../utils";
import { useAppInForeground } from "../../hooks/useAppForeground";
import { usePlaces } from "./usePlaces";

/**
 * Where ideas happened (mockup 8A): a list of names, never a map. Off until it is
 * turned on here or in Settings.
 */
export function PlacesScreen() {
  const { t } = useTranslation();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { places, withoutPlace } = usePlaces();
  const keeping = useKeepingPlaces();

  const turnOnLabel = t("places.turnOn");
  return (
    <SafeAreaView style={base.screen} edges={["top", "left", "right"]}>
      <ScreenHeader title={t("places.title")} variant="place" leftIcon="back" rightElement={<SideMenuButton />} />
      {places.length === 0 ? (
        keeping ? (
          <EmptyState icon="location-outline" title={t("places.emptyTitle")} body={t("places.emptyBody")} />
        ) : (
          <EmptyState
            icon="location-outline"
            title={t("places.offTitle")}
            body={t("places.offBody", { service: Platform.OS === "ios" ? "Apple" : "Google" })}
            actionLabel={canKeepPlaces() ? turnOnLabel : undefined}
            onAction={() => void turnOnPlaces()}
          />
        )
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.content}>
          <ListRows>
            {places.map((group) => (
              <ListRow
                key={group.key}
                icon="location-outline"
                title={placeLabel(group.place)}
                meta={metaLine([t("places.ideaCount", { count: group.ideas.length }), formatClipCardTime(group.lastAt)])}
                onPress={() => navigation.push("PlaceIdeas", { placeKey: group.key })}
              />
            ))}
            {withoutPlace.length > 0 ? (
              <ListRow
                icon="ellipse-outline"
                title={t("places.none")}
                serifTitle={false}
                userTitle={false}
                meta={t("places.ideaCount", { count: withoutPlace.length })}
                onPress={() => navigation.push("PlaceIdeas", {})}
              />
            ) : null}
          </ListRows>
          {!keeping && canKeepPlaces() ? (
            <View style={s.foot}>
              <Text style={s.footText}>{t("places.paused")}</Text>
              <InkLink label={turnOnLabel} onPress={() => void turnOnPlaces()} />
            </View>
          ) : null}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

/** On, and the phone still allows it: the permission can be taken back in Settings. */
function useKeepingPlaces(): boolean {
  const keep = usePlacePrefsStore((state) => state.keepPlaces);
  const foreground = useAppInForeground();
  const [allowed, setAllowed] = useState(true);
  useFocusEffect(
    useCallback(() => {
      if (!keep || !foreground) return;
      let here = true;
      void placesAllowed()
        .catch(() => false)
        .then((next) => {
          if (here) setAllowed(next);
        });
      return () => {
        here = false;
      };
    }, [foreground, keep])
  );
  return keep && allowed;
}

const s = StyleSheet.create({
  content: { paddingTop: spacing.sm, paddingBottom: 120 },
  foot: { marginTop: spacing.xl, alignItems: "flex-start" },
  footText: { ...textTokens.supporting },
});
