import React, { useEffect, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import Animated from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";
import { haptic } from "../../design/haptics";
import { popIn } from "../../design/motion";
import { dialogStore, type DialogButton, type DialogConfig } from "./dialogStore";
import { colors, radii } from "../../design/tokens";
import { Press } from "./Press";

/**
 * Styled in-app dialog that replaces native Alert.alert.
 * Mount one <AppDialogHost /> near the root of the app. BottomSheet mounts a
 * second, `nested`, inside its own Modal: while a sheet is open the root host
 * stands down (iOS cannot present a Modal over a Modal from the root) and the
 * nested one draws the dialog as a plain overlay above the sheet (2026-09-10).
 *
 * Visual language: Nocturne Paper — warm scrim, warm paper card,
 * PlusJakartaSans typography, hairline dividers, action icons.
 *
 * Button presentation:
 * - A button with a `description` renders as a full-width "option row"
 *   (tinted icon · bold label · description) — for choice dialogs.
 * - Otherwise: 2 plain buttons sit side-by-side when both labels fit half the
 *   card; a long label ("Delete permanently") stacks them instead of clipping
 *   (2026-10-19). 1 or 3+ always stack.
 */

/** Characters a label (plus its glyph) can hold in half the card at 15 pt. */
const SIDE_BY_SIDE_MAX_CHARS = 14;
const fitsHalf = (btn: DialogButton) => btn.label.length + (btn.icon ? 3 : 0) <= SIDE_BY_SIDE_MAX_CHARS;
export function AppDialogHost({ nested = false }: { nested?: boolean } = {}) {
  const [config, setConfig] = useState<DialogConfig | null>(null);
  const [sheetHosts, setSheetHosts] = useState(0);

  useEffect(() => dialogStore.subscribe(setConfig), []);
  useEffect(() => (nested ? undefined : dialogStore.subscribeSheetHosts(setSheetHosts)), [nested]);

  // The root host yields to an open sheet's nested host.
  const standingDown = !nested && sheetHosts > 0;

  // A destructive ask should be felt before it's read — once, by the host that shows it.
  useEffect(() => {
    if (standingDown) return;
    if (config?.buttons.some((b) => b.style === "destructive")) haptic.warning();
  }, [config, standingDown]);

  if (!config || standingDown) return null;

  const dismiss = () => dialogStore.dismiss();
  // Scrim / hardware back: no button was chosen, so the dialog's own dismiss hook runs.
  const dismissWithoutChoice = () => {
    const { onDismiss } = config;
    dismiss();
    onDismiss?.();
  };
  const handleButton = (onPress?: () => void) => {
    haptic.tap();
    dismiss();
    onPress?.();
  };

  const hasCancel = config.buttons.some((b) => b.style === "cancel");
  const isRich = config.buttons.some((b) => !!b.description);
  const plainButtons = config.buttons.filter((b) => !b.description);
  const sideBySide = !isRich && config.buttons.length === 2 && config.buttons.every(fitsHalf);

  const iconColor = (style?: string) =>
    style === "destructive" ? colors.danger : style === "cancel" ? colors.textSecondary : colors.textStrong;

  const Frame = nested ? NestedFrame : Modal;
  return (
    <Frame visible transparent animationType="fade" onRequestClose={hasCancel ? dismissWithoutChoice : undefined}>
      <Pressable style={s.scrim} onPress={hasCancel ? dismissWithoutChoice : undefined} />
      <View style={s.centring} pointerEvents="box-none">
        <Animated.View style={s.card} entering={popIn}>
          {/* Header */}
          <View style={[s.body, isRich ? s.bodyRich : null]}>
            <Text style={s.title}>{config.title}</Text>
            {config.message ? <Text style={s.message}>{config.message}</Text> : null}
            {config.option ? <DialogOptionLine key={config.title} option={config.option} /> : null}
          </View>

          {sideBySide ? (
            <>
              <View style={s.dividerH} />
              <View style={s.buttonRow}>
                {config.buttons.map((btn, i) => (
                  <View key={btn.label} style={s.buttonRowCell}>
                    {i > 0 && <View style={s.dividerV} />}
                    <Pressable
                      testID={dialogBtnTestID(btn.label)}
                      accessibilityRole="button"
                      accessibilityLabel={btn.label}
                      style={({ pressed }) => [s.compactBtn, pressed ? s.pressed : null]}
                      onPress={() => handleButton(btn.onPress)}
                    >
                      {btn.icon ? (
                        <Ionicons name={btn.icon} size={16} color={iconColor(btn.style)} />
                      ) : null}
                      <Text style={[s.btnText, btnTextStyle(btn.style)]}>{btn.label}</Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            </>
          ) : (
            <>
              {/* Rich option rows first (those with a description) */}
              {config.buttons
                .filter((b) => !!b.description)
                .map((btn) => (
                  <View key={btn.label}>
                    <View style={s.dividerH} />
                    <RichRow btn={btn} onPress={() => handleButton(btn.onPress)} />
                  </View>
                ))}

              {/* Then any plain buttons, stacked and centred */}
              {plainButtons.map((btn) => (
                <View key={btn.label}>
                  <View style={s.dividerH} />
                  <Pressable
                    testID={dialogBtnTestID(btn.label)}
                    accessibilityRole="button"
                    accessibilityLabel={btn.label}
                    style={({ pressed }) => [s.stackBtn, pressed ? s.pressed : null]}
                    onPress={() => handleButton(btn.onPress)}
                  >
                    {btn.icon ? (
                      <Ionicons name={btn.icon} size={16} color={iconColor(btn.style)} />
                    ) : null}
                    <Text style={[s.btnText, btnTextStyle(btn.style)]}>{btn.label}</Text>
                  </Pressable>
                </View>
              ))}
            </>
          )}
        </Animated.View>
      </View>
    </Frame>
  );
}

/** Inside a sheet's Modal there is nothing to present over, so the dialog is a
 *  plain overlay filling the sheet's window. Same props as Modal for symmetry. */
/**
 * The dialog layer for a screen that draws in its own native Modal (WarmModal,
 * full-screen editors, gates). Mount it as the Modal's LAST child, with
 * `active` = the Modal's visibility. While active the root host stands down and
 * dialogs draw here: iOS cannot present the root host's Modal over another one,
 * and an unpresented root Modal jams every later dialog (2026-10-17).
 */
export function ModalDialogLayer({ active }: { active: boolean }) {
  useEffect(() => (active ? dialogStore.registerSheetHost() : undefined), [active]);
  return active ? <AppDialogHost nested /> : null;
}

function NestedFrame({ children }: { children: React.ReactNode; visible?: boolean; transparent?: boolean; animationType?: string; onRequestClose?: () => void }) {
  return (
    <View style={s.nestedFrame} pointerEvents="box-none">
      {children}
    </View>
  );
}

/** The dialog's one on/off line: multi-select ink (word + leading dot, hollow →
 *  terracotta), never a chip or a switch. Haptics vocabulary: light, a small state flip. */
function DialogOptionLine({ option }: { option: NonNullable<DialogConfig["option"]> }) {
  const [on, setOn] = useState(option.initial);
  return (
    <Press
      feel="glyph"
      haptic="light"
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      accessibilityLabel={option.label}
      hitSlop={6}
      style={s.optionLine}
      onPress={() => {
        const next = !on;
        setOn(next);
        option.onChange(next);
      }}
    >
      <View style={[s.optionDot, on ? s.optionDotOn : null]} />
      <Text style={s.optionText}>{option.label}</Text>
    </Press>
  );
}

function RichRow({ btn, onPress }: { btn: DialogButton; onPress: () => void }) {
  const destructive = btn.style === "destructive";
  return (
    <Pressable
      testID={dialogBtnTestID(btn.label)}
      accessibilityRole="button"
      accessibilityLabel={btn.label}
      style={({ pressed }) => [s.richRow, pressed ? s.pressed : null]}
      onPress={onPress}
    >
      {btn.icon ? (
        <View style={[s.richIconWrap, destructive ? s.richIconWrapDanger : null]}>
          <Ionicons name={btn.icon} size={20} color={destructive ? colors.danger : colors.textStrong} />
        </View>
      ) : null}
      <View style={s.richTextCol}>
        <Text style={[s.richLabel, destructive ? s.richLabelDanger : null]}>{btn.label}</Text>
        {btn.description ? <Text style={s.richDesc}>{btn.description}</Text> : null}
      </View>
    </Pressable>
  );
}

function btnTextStyle(style?: string) {
  if (style === "destructive") return s.btnTextDestructive;
  if (style === "cancel") return s.btnTextCancel;
  return s.btnTextDefault;
}

/** Stable, predictable testID for a dialog button, derived from its label —
 * e.g. "Delete" → "dialog-btn-delete". Lets UI tests target a specific dialog
 * action even when several buttons share the same visible word. */
function dialogBtnTestID(label: string) {
  return `dialog-btn-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")}`;
}

const s = StyleSheet.create({
  nestedFrame: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 1000,
    elevation: 1000,
  },
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(28,28,25,0.45)",
  },
  centring: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 40,
  },
  card: {
    width: "100%",
    backgroundColor: colors.page,
    borderRadius: radii.xl,
    overflow: "hidden",
    shadowColor: "#3D3732",
    shadowOpacity: 0.1,
    shadowOffset: { width: 0, height: 8 },
    shadowRadius: 24,
    elevation: 12,
  },
  body: {
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 18,
    gap: 6,
  },
  bodyRich: {
    paddingBottom: 14,
  },
  title: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 16,
    lineHeight: 22,
    color: colors.textPrimary,
    textAlign: "center",
  },
  message: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13,
    lineHeight: 19,
    color: colors.textStrong,
    textAlign: "center",
  },
  optionLine: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 9,
    marginTop: 8,
    paddingVertical: 4,
  },
  optionDot: {
    width: 10,
    height: 10,
    borderRadius: radii.round,
    borderWidth: 1.5,
    borderColor: colors.textMuted,
  },
  optionDotOn: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  optionText: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 13.5,
    lineHeight: 19,
    color: colors.textPrimary,
    flexShrink: 1,
  },
  dividerH: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle,
  },
  dividerV: {
    width: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle,
  },
  // Side-by-side
  buttonRow: {
    flexDirection: "row",
    minHeight: 50,
  },
  buttonRowCell: {
    flex: 1,
    flexDirection: "row",
  },
  compactBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 14,
    paddingHorizontal: 8,
  },
  // Stacked plain
  stackBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 15,
    paddingHorizontal: 20,
    minHeight: 50,
  },
  // Rich option row
  richRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingVertical: 14,
    paddingHorizontal: 18,
  },
  // A bare ink glyph, the same lead every menu row wears (2026-10-15):
  // the tinted disc behind it is retired.
  richIconWrap: {
    width: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  richIconWrapDanger: {},
  richTextCol: {
    flex: 1,
    gap: 2,
  },
  richLabel: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 15,
    lineHeight: 19,
    color: colors.textPrimary,
  },
  richLabelDanger: {
    color: colors.danger,
  },
  richDesc: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12.5,
    lineHeight: 17,
    color: colors.textSecondary,
  },
  pressed: {
    backgroundColor: colors.surfaceContainer,
  },
  btnText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 15,
    lineHeight: 20,
  },
  btnTextDefault: { color: colors.textPrimary },
  btnTextCancel: { color: colors.textSecondary },
  btnTextDestructive: {
    color: colors.danger,
    fontFamily: "PlusJakartaSans_700Bold",
  },
});
