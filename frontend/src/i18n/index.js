import i18n from "i18next";
import { initReactI18next } from "react-i18next";
// import LanguageDetector from "i18next-browser-languagedetector";

import fr from "./locales/fr.json";
import en from "./locales/en.json";
import { IS_CRAZYGAMES } from "../platform/platform";

// Saved choice first. On CrazyGames the default is always English (portal
// requirement); on the website, the browser language (French or English).
// Storage access is wrapped: it can throw inside sandboxed iframes.
function initialLanguage() {
  try {
    const saved = window.localStorage.getItem("i18nextLng");
    if (saved) return saved;
  } catch (_) {}
  if (IS_CRAZYGAMES) return "en";
  const nav = (navigator.language || "en").toLowerCase();
  return nav.startsWith("fr") ? "fr" : "en";
}

i18n
  .use(initReactI18next)
  .init({
    resources: {
      fr: { translation: fr },
      en: { translation: en },
    },
    lng: initialLanguage(),
    fallbackLng: "en",
    interpolation: {
      escapeValue: false,
    },
  });

export default i18n;