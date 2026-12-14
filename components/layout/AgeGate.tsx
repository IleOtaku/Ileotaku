"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { Loader2, ShieldAlert } from "lucide-react";
import BirthDateFields from "@/components/auth/BirthDateFields";
import { useAuth } from "@/hooks/useAuth";
import { ageConfirmed, ageOn, birthDateProblem, MIN_AGE, parseBirthDate } from "@/lib/agePolicy";
import { confirmBirthDate } from "@/lib/ageClient";
import { logout } from "@/lib/auth";

/**
 * Age protection (lib/agePolicy.ts), for signed-in accounts:
 *  - no date of birth on record yet (accounts made before this existed, Google sign-ups, the
 *    Android app) → a one-time prompt over the page; it can't be skipped, and once given it's locked
 *  - recorded as under 13 → the account can't be used; an admin handles it
 * Sign-in pages and the legal/help pages stay reachable.
 */
const EXEMPT = ["/auth", "/banned", "/terms", "/privacy", "/help", "/support", "/contact"];

export default function AgeGate({ children }: { children: React.ReactNode }) {
  const { user, profile, loading } = useAuth();
  const pathname = usePathname() ?? "";
  const exempt = EXEMPT.some((p) => pathname.startsWith(p));
  if (loading || !user || !profile || exempt) return <>{children}</>;
  if (profile.ageBlocked === true) return <UnderAge />;
  if (!ageConfirmed(profile)) return (<>{children}<BirthDatePrompt /></>);
  return <>{children}</>;
}

function UnderAge() {
  return (
    <div className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center gap-4 px-4 text-center">
      <ShieldAlert className="h-12 w-12 text-clay2" />
      <h1 className="font-cinzel text-2xl text-gold">Sorry, you&apos;re too young</h1>
      <p className="font-noto text-sm text-muted">
        You need to be at least {MIN_AGE} to use ÍléOtaku. If your date of birth was entered by mistake, contact support
        and an admin will look at it.
      </p>
      <button type="button" className="btn-ghost" onClick={() => void logout()}>Sign out</button>
    </div>
  );
}

function BirthDatePrompt() {
  const [value, setValue] = useState("");
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function review() {
    const birth = parseBirthDate(value);
    const problem = birthDateProblem(birth);
    if (!birth || problem === "invalid") return setError("That date doesn't exist. Check the day and month.");
    if (problem === "future") return setError("That date is in the future.");
    if (problem === "too_old") return setError("Please check the year.");
    setError(null);
    setChecking(true);
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await confirmBirthDate(value);
      // The live profile listener picks up the server's fields and closes this prompt.
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save that. Try again.");
      setChecking(false);
    } finally {
      setSaving(false);
    }
  }

  const birth = parseBirthDate(value);
  const age = birth ? ageOn(birth) : null;

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/80 px-4" role="dialog" aria-modal="true" aria-labelledby="age-title">
      <div className="w-full max-w-md rounded-2xl border border-gold/30 bg-bg2 p-6 shadow-2xl">
        <h2 id="age-title" className="font-cinzel text-xl text-gold">When were you born?</h2>
        <p className="mt-2 font-noto text-sm text-muted">
          We need your date of birth to keep younger readers away from adult content. It&apos;s private, and once
          saved it can only be changed by contacting support.
        </p>
        <div className="mt-4">
          <BirthDateFields onChange={(v) => { setValue(v); setChecking(false); }} disabled={saving} />
        </div>
        {error && <p className="mt-3 font-noto text-xs text-clay2">{error}</p>}
        {checking && age !== null ? (
          <div className="mt-4 rounded-xl border border-bg4 bg-bg3/50 p-3">
            <p className="font-noto text-sm text-text">That makes you {age}. Is that right? You can&apos;t change it later.</p>
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" className="btn-ghost text-sm" onClick={() => setChecking(false)} disabled={saving}>Go back</button>
              <button type="button" className="btn-primary text-sm" onClick={save} disabled={saving}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Yes, save it"}
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-4 flex items-center justify-between gap-2">
            <button type="button" className="font-noto text-xs text-muted hover:text-text" onClick={() => void logout()}>Sign out</button>
            <button type="button" className="btn-primary text-sm disabled:opacity-50" disabled={!value} onClick={review}>Continue</button>
          </div>
        )}
      </div>
    </div>
  );
}
