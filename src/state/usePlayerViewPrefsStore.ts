import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { PlayerView } from "../domain/listeningView";

/**
 * The face the player sheet showed last (founder, 2026-12-29): the dock opens that one
 * again. Only the two keys that switch faces write it; opening one clip from its card
 * shows the tools without changing it.
 */
type PlayerViewPrefs = {
  lastView: PlayerView;
  setLastView: (view: PlayerView) => void;
};

export const usePlayerViewPrefsStore = create<PlayerViewPrefs>()(
  persist(
    (set) => ({
      lastView: "tools",
      setLastView: (lastView) => set({ lastView }),
    }),
    {
      name: "songnook-player-view-prefs",
      version: 1,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({ lastView: state.lastView }),
      merge: (persisted, current) => {
        const saved = persisted as Partial<PlayerViewPrefs> | undefined;
        return { ...current, lastView: saved?.lastView === "listening" ? "listening" : "tools" };
      },
    }
  )
);
