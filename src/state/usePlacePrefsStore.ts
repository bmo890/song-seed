import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/**
 * Whether new recordings keep the place they were made (off until asked for). It goes
 * with this phone's own location permission, so no backup carries it to another one.
 */
type PlacePrefs = {
  keepPlaces: boolean;
  setKeepPlaces: (keep: boolean) => void;
};

export const usePlacePrefsStore = create<PlacePrefs>()(
  persist(
    (set) => ({
      keepPlaces: false,
      setKeepPlaces: (keepPlaces) => set({ keepPlaces }),
    }),
    {
      name: "songnook-place-prefs",
      version: 1,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({ keepPlaces: state.keepPlaces }),
      merge: (persisted, current) => ({
        ...current,
        keepPlaces: (persisted as Partial<PlacePrefs> | undefined)?.keepPlaces === true,
      }),
    }
  )
);
