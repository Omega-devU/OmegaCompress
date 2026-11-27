import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { AppLanguage } from "../types";

export const LANGUAGE_STORAGE_KEY = "omegacompress_language";

export function readStoredLanguage(): AppLanguage {
  try {
    const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (saved === "en" || saved === "pt") {
      return saved;
    }
  } catch {
    // Ignore storage access failures.
  }
  return "pt";
}

interface I18nContextValue {
  lang: AppLanguage;
  setLang: (lang: AppLanguage) => void;
  tr: (pt: string, en: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: "pt",
  setLang: () => {},
  tr: (pt) => pt,
});

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<AppLanguage>(readStoredLanguage);

  const setLang = useCallback((nextLang: AppLanguage) => {
    setLangState(nextLang);
    try {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, nextLang);
    } catch {
      // Ignore storage access failures.
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang === "en" ? "en" : "pt-BR";
  }, [lang]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== LANGUAGE_STORAGE_KEY) return;
      if (event.newValue === "en" || event.newValue === "pt") {
        setLangState(event.newValue);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const tr = useCallback(
    (pt: string, en: string) => (lang === "en" ? en : pt),
    [lang],
  );

  const value = useMemo(
    () => ({ lang, setLang, tr }),
    [lang, setLang, tr],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}
