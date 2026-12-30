import React, { memo } from "react";
import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { spacing } from "../../design/tokens";
import type { PlayerView } from "../../domain/listeningView";
import { switchPlayerView } from "../../state/playerView";
import { SegmentedControl } from "./SegmentedControl";

/**
 * The player's two faces, Listen and Studio (founder, 2026-12-30: the disc wasn't clear as a
 * button, and the way back was somewhere else). The same control in the same spot on both:
 * the last thing on the sheet, under the transport.
 */
export const PlayerFaceSwitch = memo(function PlayerFaceSwitch({ face }: { face: PlayerView }) {
  const { t } = useTranslation();
  return (
    <View style={s.wrap} testID="player-face-switch">
      <SegmentedControl
        options={[
          { key: "listening", label: t("nowPlaying.listen") },
          { key: "tools", label: t("nowPlaying.studio") },
        ]}
        selectedKey={face}
        onSelect={switchPlayerView}
      />
    </View>
  );
});

const s = StyleSheet.create({
  wrap: {
    alignSelf: "center",
    width: 216,
    marginTop: spacing.xs,
  },
});
