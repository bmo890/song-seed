import i18n, { type PostProcessorModule } from "i18next";
import { initReactI18next } from "react-i18next";
import { resources } from "./translations";
import { META_DOT, metaLine } from "./direction";
import { APP_LANGUAGE_CODES, DEFAULT_LANGUAGE } from "./languages";

/** The dot between two filled-in parts keeps them in order in Hebrew too (see META_DOT). */
const keepPartsApart: PostProcessorModule = {
  type: "postProcessor",
  name: "keepPartsApart",
  process: (value) => (typeof value === "string" && META_DOT !== " · " && value.includes(" · ") ? metaLine(value.split(" · ")) : value),
};

void i18n.use(keepPartsApart).use(initReactI18next).init({
  resources,
  lng: DEFAULT_LANGUAGE,
  fallbackLng: DEFAULT_LANGUAGE,
  supportedLngs: APP_LANGUAGE_CODES,
  interpolation: { escapeValue: false },
  returnNull: false,
  postProcess: "keepPartsApart",
});

export { i18n };
