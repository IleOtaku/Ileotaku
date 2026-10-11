/**
 * Missing Features sprint — Part 17: French localization. This app's App Router tree has no
 * `[locale]` segment (every route is a bare top-level path) — adding one would mean moving every
 * existing route under it, a repo-wide restructure far riskier than the sprint's actual ask
 * ("Apply translations to Navbar, Footer, auth pages, and settings"). Instead this uses next-intl
 * WITHOUT its routing integration: one global client-side `NextIntlClientProvider`
 * (components/layout/I18nProvider.tsx) whose `locale`/`messages` come from here, switched at
 * runtime with no URL change — the same "toggle in Settings" model the spec describes.
 */
export type AppLocale = "en" | "fr" | "yo" | "sw" | "ha";

export const LANGUAGE_OPTIONS: Array<{ value: AppLocale; label: string }> = [
  { value: "en", label: "English" },
  { value: "fr", label: "Français" },
  { value: "yo", label: "Yorùbá" },
  { value: "sw", label: "Kiswahili" },
  { value: "ha", label: "Hausa" },
];

export const LOCALE_STORAGE_KEY = "ileotaku_language";
export const LOCALE_CHANGE_EVENT = "ileotaku:locale-change";

export function isAppLocale(value: string | null | undefined): value is AppLocale {
  return value === "en" || value === "fr" || value === "yo" || value === "sw" || value === "ha";
}

/** Logged-out visitors keep their choice in localStorage only; a signed-in reader's choice lives
 * on `users/{uid}.language` instead (see SettingsTab) and wins once their profile loads. */
export function getStoredLocale(): AppLocale {
  if (typeof window === "undefined") return "en";
  try {
    const stored = localStorage.getItem(LOCALE_STORAGE_KEY);
    return isAppLocale(stored) ? stored : "en";
  } catch {
    return "en";
  }
}

export function setStoredLocale(locale: AppLocale): void {
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    window.dispatchEvent(new CustomEvent(LOCALE_CHANGE_EVENT, { detail: locale }));
  } catch {
    // Storage unavailable — the choice just won't persist across visits.
  }
}
