import { dialogStore, type DialogButton, type DialogConfig } from "./dialogStore";
import { actionIcons, type IoniconName } from "./actionIcons";
import { i18n } from "../../i18n";
import { actionMenuStore } from "./actionMenuStore";
import { haptic } from "../../design/haptics";
import type { SelectionAction } from "./SelectionDock";

type ConfirmOpts = { confirmLabel?: string; cancelLabel?: string; icon?: IoniconName };
type DestructiveOpts = { confirmLabel?: string; cancelLabel?: string; icon?: IoniconName };

/**
 * App-wide alert helpers. Route through the styled in-app AppDialog
 * instead of the native Alert.alert, so every dialog matches the
 * Nocturne Paper design system and carries a relevant action icon.
 *
 * Use these instead of raw Alert.alert() everywhere.
 */
export const AppAlert = {
  /** A list of things to do with one item (its "…"): the shared action sheet,
   *  not a dialog. No Cancel row; the scrim and the grabber close it. */
  menu(title: string, actions: SelectionAction[], titleContext?: string): void {
    actionMenuStore.show({ title, titleContext, actions });
  },

  /** Yes/No confirmation — confirm button on right, with a checkmark by default. */
  confirm(title: string, message: string, onConfirm: () => void, opts?: ConfirmOpts): void {
    dialogStore.show({
      title,
      message,
      buttons: [
        { label: opts?.cancelLabel ?? i18n.t("common.cancel"), style: "cancel" },
        {
          label: opts?.confirmLabel ?? i18n.t("common.confirm"),
          style: "default",
          icon: opts?.icon ?? actionIcons.confirm,
          onPress: onConfirm,
        },
      ],
    });
  },

  /** Destructive action — red button, trash icon by default. */
  destructive(title: string, message: string, onConfirm: () => void, opts?: DestructiveOpts): void {
    dialogStore.show({
      title,
      message,
      buttons: [
        { label: opts?.cancelLabel ?? i18n.t("common.cancel"), style: "cancel" },
        {
          label: opts?.confirmLabel ?? i18n.t("common.delete"),
          style: "destructive",
          icon: opts?.icon ?? actionIcons.delete,
          onPress: onConfirm,
        },
      ],
    });
  },

  /** Leaving an editor with unsaved typing: a question, never a silent loss
   *  (data-safety audit 2026-11-02, root cause 4). Discard is the danger tier;
   *  Keep editing (and the scrim, and back) keeps the words. */
  discardChanges(onDiscard: () => void, onKeepEditing?: () => void): void {
    dialogStore.show({
      title: i18n.t("common.discardChangesTitle"),
      message: i18n.t("common.discardChangesBody"),
      buttons: [
        { label: i18n.t("common.keepEditing"), style: "cancel", onPress: onKeepEditing },
        {
          label: i18n.t("common.discard"),
          style: "destructive",
          icon: actionIcons.discard,
          onPress: onDiscard,
        },
      ],
      onDismiss: onKeepEditing,
    });
  },

  /** Something failed: the `error` haptic (haptics.ts: "error → something failed",
   *  failures must fire it) and the same single-button dialog as `info`. */
  error(title: string, message?: string): void {
    haptic.error();
    AppAlert.info(title, message);
  },

  /** Information — single dismiss button. Failures use `error`. */
  info(title: string, message?: string): void {
    dialogStore.show({
      title,
      message,
      buttons: [{ label: i18n.t("common.ok"), style: "default" }],
    });
  },

  /** Fully custom button set (icons / descriptions supported). `onDismiss` runs when the
   *  dialog is closed by scrim tap or Android back instead of a button. */
  custom(
    title: string,
    message: string | undefined,
    buttons: DialogButton[],
    opts?: { onDismiss?: () => void; waitsForAnswer?: boolean; option?: DialogConfig["option"] }
  ): void {
    dialogStore.show({
      title,
      message,
      buttons,
      onDismiss: opts?.onDismiss,
      waitsForAnswer: opts?.waitsForAnswer,
      option: opts?.option,
    });
  },
};
