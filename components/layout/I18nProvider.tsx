"use client";

import { useEffect, useState } from "react";
import { NextIntlClientProvider } from "next-intl";
import { useAuth } from "@/hooks/useAuth";
import { getStoredLocale, isAppLocale, type AppLocale } from "@/lib/i18n";
import en from "@/messages/en.json";
import fr from "@/messages/fr.json";
import yo from "@/messages/yo.json";
import sw from "@/messages/sw.json";
import ha from "@/messages/ha.json";

const MESSAGES: Record<AppLocale, typeof en> = { en, fr, yo, sw, ha };

/** Missing Features sprint, Part 17 — see lib/i18n.ts's doc comment for why this is a plain
 * client-side locale switch rather than next-intl's routing integration. A signed-in reader's
 * `profile.language` wins once their profile loads; before that (or for a signed-out visitor) the
 * localStorage choice applies immediately, so there's never a flash of the wrong language. */
export default function I18nProvider({ children }: { children: React.ReactNode }) {
  const { profile } = useAuth();
  const [locale, setLocale] = useState<AppLocale>("en");

  useEffect(() => {
    setLocale(getStoredLocale());
  }, []);

  useEffect(() => {
    if (isAppLocale(profile?.language)) setLocale(profile.language);
  }, [profile?.language]);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  return (
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]} timeZone="UTC">
      {children}
    </NextIntlClientProvider>
  );
}
