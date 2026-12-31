import { metaLine } from "../../../i18n/direction";
import React from "react";
import { Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { styles } from "../../../styles";
import { BottomSheet } from "../../common/BottomSheet";
import { RecordingInputPicker } from "./RecordingInputPicker";
import { colors } from "../../../design/tokens";
import { useTranslation } from "react-i18next";
import { ListRow, ListRows } from "../../common/ListRow";

type RecordingSettingsModalProps = {
  visible: boolean;
  disabled: boolean;
  preferredInputId: string | null;
  outputLabel?: string | null;
  isBluetoothOutput?: boolean;
  onClose: () => void;
  onChangePreferredInputId: (value: string | null) => void;
  /** The recorder's help, moved here from the header (founder, 2026-11-30). */
  onHelp?: () => void;
};

export function RecordingSettingsModal({
  visible,
  disabled,
  preferredInputId,
  outputLabel = null,
  isBluetoothOutput = false,
  onClose,
  onChangePreferredInputId,
  onHelp,
}: RecordingSettingsModalProps) {
  const { t } = useTranslation();
  const outputIcon = isBluetoothOutput
    ? "bluetooth"
    : outputLabel && /head|airpod|buds|ear/i.test(outputLabel)
      ? "headset-outline"
      : "volume-high-outline";

  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <Text style={styles.recordingSettingsTitle}>{t("recording.settings")}</Text>

      <RecordingInputPicker
        disabled={disabled}
        preferredInputId={preferredInputId}
        onChangePreferredInputId={onChangePreferredInputId}
      />

      <View style={styles.recordingOutputRow}>
        {/* Output is not chosen here; it follows the phone. Said once, as the
            row's quiet second line. */}
        <Ionicons name={outputIcon} size={20} color={colors.textStrong} />
        <View style={styles.recordingOutputCopy}>
          <Text style={styles.recordingOutputLabel}>{t("recording.output")}</Text>
          <Text style={styles.recordingOutputValue} numberOfLines={1}>
            {metaLine([outputLabel || t("recording.phoneSpeaker"), t("recording.followsPhone")])}
          </Text>
        </View>
      </View>

      {onHelp ? (
        <ListRows>
          <ListRow
            icon="help-circle-outline"
            title={t("common.help")}
            serifTitle={false}
            userTitle={false}
            chevron={false}
            // Haptics vocabulary: tap, it opens a sheet.
            haptic="tap"
            onPress={onHelp}
          />
        </ListRows>
      ) : null}
    </BottomSheet>
  );
}
