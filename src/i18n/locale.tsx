import AsyncStorage from "@react-native-async-storage/async-storage";
import { getLocales } from "expo-localization";
import * as Updates from "expo-updates";
import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { DevSettings, I18nManager, Platform } from "react-native";
import { i18n } from "./instance";
import {
  DEFAULT_LANGUAGE,
  directionFor,
  formatLocaleFor,
  isAppLanguage,
  matchLanguage,
  type AppLanguage,
  type FormatLocale,
  type UiDirection,
} from "./languages";

/** AsyncStorage key holding the chosen UI language. Exported so the exact backup can
 *  carry it (see services/satelliteSnapshot.ts). */
export const UI_LANGUAGE_STORAGE_KEY = "songnook-ui-language-v1";
const LANGUAGE_KEY = UI_LANGUAGE_STORAGE_KEY;

type LocaleContextValue = {
  language: AppLanguage;
  formatLocale: FormatLocale;
  direction: UiDirection;
  setLanguage: (language: AppLanguage) => Promise<void>;
};

const LocaleContext = createContext<LocaleContextValue | null>(null);

function detectInitialLanguage(): AppLanguage {
  return matchLanguage(getLocales().map((locale) => locale.languageCode));
}

/** The device's language, for defaults created before the i18n bootstrap has run
 *  (e.g. the first-run starter library, built at store-module init). */
export function deviceLanguage(): AppLanguage {
  return detectInitialLanguage();
}

export async function readOrCreateLanguage(): Promise<AppLanguage> {
  const stored = await AsyncStorage.getItem(LANGUAGE_KEY);
  if (isAppLanguage(stored)) return stored;
  const detected = detectInitialLanguage();
  await AsyncStorage.setItem(LANGUAGE_KEY, detected);
  return detected;
}

async function reloadApplication() {
  if (Platform.OS === "web") {
    if (typeof window !== "undefined") window.location.reload();
    return;
  }
  try {
    await Updates.reloadAsync();
  } catch (error) {
    if (__DEV__) {
      DevSettings.reload();
      return;
    }
    throw error;
  }
}

async function applyNativeDirection(language: AppLanguage): Promise<boolean> {
  const shouldBeRtl = directionFor(language) === "rtl";
  if (Platform.OS === "web") {
    if (typeof document !== "undefined") {
      document.documentElement.lang = language;
      document.documentElement.dir = shouldBeRtl ? "rtl" : "ltr";
    }
    return false;
  }
  I18nManager.allowRTL(true);
  I18nManager.forceRTL(shouldBeRtl);
  // Android turns `left` into `right` in Hebrew (margins, padding, insets, borders);
  // iPhone leaves them alone. The app's layout is written and checked for the iPhone
  // rule: `left` is the physical left, `start` follows the language. A phone still on
  // the old rule restarts once, because a surface reads this only as it starts.
  let staleSwap = false;
  if (Platform.OS === "android") {
    I18nManager.swapLeftAndRightInRTL(false);
    staleSwap = shouldBeRtl && I18nManager.getConstants().doLeftAndRightSwapInRTL;
  }
  return I18nManager.isRTL !== shouldBeRtl || staleSwap;
}

export function useLocaleBootstrap() {
  const [language, setLanguage] = useState<AppLanguage | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let active = true;
    void readOrCreateLanguage()
      .then(async (next) => {
        await i18n.changeLanguage(next);
        const needsReload = await applyNativeDirection(next);
        if (needsReload) {
          await reloadApplication();
          return;
        }
        if (active) setLanguage(next);
      })
      .catch((nextError) => {
        if (active) {
          setError(nextError);
          void i18n.changeLanguage(DEFAULT_LANGUAGE);
          setLanguage(DEFAULT_LANGUAGE);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  return { language, error };
}

export function LocaleProvider({ language, children }: { language: AppLanguage; children: React.ReactNode }) {
  const value = useMemo<LocaleContextValue>(() => ({
    language,
    formatLocale: formatLocaleFor(language),
    direction: directionFor(language),
    setLanguage: async (next) => {
      if (next === language) return;
      await AsyncStorage.setItem(LANGUAGE_KEY, next);
      await i18n.changeLanguage(next);
      await applyNativeDirection(next);
      await reloadApplication();
    },
  }), [language]);

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale(): LocaleContextValue {
  const value = useContext(LocaleContext);
  if (!value) throw new Error("useLocale must be used inside LocaleProvider");
  return value;
}
