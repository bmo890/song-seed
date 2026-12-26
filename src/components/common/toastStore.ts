import type { IoniconName } from "./actionIcons";

/**
 * Tiny module-level pub/sub for quiet, non-blocking confirmations ("Saved",
 * "Added to playlist", "Copied") — the gap between AppDialog (blocking, for
 * decisions/errors) and silence. Mirrors dialogStore so it's callable from
 * non-React code (actions, hooks, services).
 *
 * One toast at a time: a new show() replaces the current one (no queue — quiet
 * confirmations are ephemeral; if two race, the newest is the one that matters).
 */

export type ToastAction = {
  label: string;
  onPress: () => void;
};

export type ToastConfig = {
  message: string;
  icon?: IoniconName;
  /** Auto-dismiss delay. Default 2000ms (4000ms when an action is present). */
  durationMs?: number;
  /** Optional tap-through ("View shelf") — pressing it also dismisses the toast. */
  action?: ToastAction;
  /** Room to leave under the toast, above the safe area. Default: the media dock's. */
  clearance?: number;
};

type ActiveToast = ToastConfig & { id: number };

type Listener = (toast: ActiveToast | null) => void;

let _toast: ActiveToast | null = null;
let _listener: Listener | null = null;
let _nextId = 1;
let _pageClearance: number | undefined;

export const toastStore = {
  show(config: ToastConfig) {
    _toast = { clearance: _pageClearance, ...config, id: _nextId++ };
    _listener?.(_toast);
  },
  /** A page whose own controls sit where toasts land asks for more room while it is
   *  up (Sort by ear's piles), and gives it back with undefined when it leaves. */
  setPageClearance(clearance: number | undefined) {
    _pageClearance = clearance;
  },
  dismiss() {
    _toast = null;
    _listener?.(null);
  },
  /** Drop the current toast WITHOUT notifying — the host calls this once its own
   *  auto-hide animation has finished, so a later re-subscribe can't replay a stale one. */
  clear() {
    _toast = null;
  },
  subscribe(listener: Listener) {
    _listener = listener;
    listener(_toast);
    return () => {
      if (_listener === listener) _listener = null;
    };
  },
};

/** Convenience: `toast("Saved", "checkmark-outline")`. */
export function toast(
  message: string,
  icon?: IoniconName,
  opts?: { durationMs?: number; action?: ToastAction }
) {
  toastStore.show({ message, icon, ...opts });
}
