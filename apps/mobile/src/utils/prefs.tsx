import * as SecureStore from "expo-secure-store";
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useColorScheme } from "react-native";
import { LANGUAGES, LOCALES, STRINGS, type Language, type Strings } from "@/i18n/strings";
import { buildTokens, type Scheme, type Tokens } from "@/theme/tokens";

export type ThemePref = "system" | "light" | "dark";

const THEME_KEY = "checkpoint_pref_theme";
const LANG_KEY = "checkpoint_pref_lang";

type PrefsValue = {
  ready: boolean;
  theme: ThemePref;
  scheme: Scheme;
  tokens: Tokens;
  lang: Language;
  locale: string;
  t: Strings;
  setTheme: (theme: ThemePref) => void;
  setLang: (lang: Language) => void;
};

const PrefsContext = createContext<PrefsValue | null>(null);

function isTheme(value: string | null): value is ThemePref {
  return value === "system" || value === "light" || value === "dark";
}

function isLang(value: string | null): value is Language {
  return (LANGUAGES as readonly string[]).includes(value ?? "");
}

export function PrefsProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [ready, setReady] = useState(false);
  const [theme, setThemeState] = useState<ThemePref>("system");
  const [lang, setLangState] = useState<Language>("en");

  useEffect(() => {
    void (async () => {
      try {
        const [storedTheme, storedLang] = await Promise.all([
          SecureStore.getItemAsync(THEME_KEY),
          SecureStore.getItemAsync(LANG_KEY),
        ]);
        if (isTheme(storedTheme)) setThemeState(storedTheme);
        if (isLang(storedLang)) setLangState(storedLang);
      } finally {
        setReady(true);
      }
    })();
  }, []);

  const setTheme = useCallback((next: ThemePref) => {
    setThemeState(next);
    void SecureStore.setItemAsync(THEME_KEY, next);
  }, []);

  const setLang = useCallback((next: Language) => {
    setLangState(next);
    void SecureStore.setItemAsync(LANG_KEY, next);
  }, []);

  const scheme: Scheme =
    theme === "system" ? (system === "dark" ? "dark" : "light") : theme;

  const value = useMemo<PrefsValue>(
    () => ({
      ready,
      theme,
      scheme,
      tokens: buildTokens(scheme),
      lang,
      locale: LOCALES[lang],
      t: STRINGS[lang],
      setTheme,
      setLang,
    }),
    [ready, theme, scheme, lang, setTheme, setLang],
  );

  return <PrefsContext value={value}>{children}</PrefsContext>;
}

export function usePrefs(): PrefsValue {
  const value = use(PrefsContext);
  if (!value) throw new Error("PrefsProvider missing");
  return value;
}

/** Design tokens for the active scheme. */
export function useTokens(): Tokens {
  return usePrefs().tokens;
}

/** Translated strings for the active language. */
export function useStrings(): Strings {
  return usePrefs().t;
}
