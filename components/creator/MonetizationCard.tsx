"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { CheckCircle2, Circle, Coins, Loader2, Lock } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { callApi } from "@/lib/payouts";
import type { MonetizationCheck } from "@/lib/monetization";

interface Status {
  active: boolean;
  eligible: boolean;
  revoked: boolean;
  staff: boolean;
  checks: MonetizationCheck[];
  since: string | null;
  reason: string | null;
}

/**
 * Creator monetisation: the checklist a creator works through before they can price chapters,
 * receive tips and earn from Platinum, and the switch to turn it on (lib/monetization.ts).
 */
export default function MonetizationCard() {
  // The profile is a live subscription, so `monetized` updates by itself after turning it on.
  const user = useAuth((s) => s.user);
  const [status, setStatus] = useState<Status | null>(null);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);

  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    if (user) callApi<Status>(user, "/api/creator/monetization").then((s) => active && setStatus(s)).catch(() => {});
    return () => { active = false; };
  }, [user, version]);

  if (!status || status.staff) return null;

  if (status.active) {
    return (
      <section className="mt-8 flex items-center gap-3 rounded-2xl border border-green/30 bg-green/10 p-4">
        <CheckCircle2 className="h-5 w-5 shrink-0 text-green2" />
        <p className="font-noto text-sm text-text">
          <span className="font-semibold">Monetisation is on.</span> You can price chapters after chapter 5, receive tips and earn from Platinum readers
          {status.since ? ` (since ${new Date(status.since).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })})` : ""}.
        </p>
      </section>
    );
  }

  async function turnOn() {
    if (!user) return;
    setBusy(true);
    try {
      await callApi(user, "/api/creator/monetization", { method: "POST", body: { agree: true } });
      toast.success("Monetisation is on. You can now set chapter prices.");
      setVersion((v) => v + 1);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't turn on monetisation.");
    } finally {
      setBusy(false);
    }
  }

  const met = status.checks.filter((c) => c.met).length;
  return (
    <section className="mt-8 rounded-2xl border border-gold/30 bg-bg2 p-5 sm:p-6" aria-labelledby="monetisation-heading">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gold/15 text-gold">
          {status.revoked ? <Lock className="h-5 w-5" /> : <Coins className="h-5 w-5" />}
        </span>
        <div className="min-w-0">
          <h2 id="monetisation-heading" className="font-syne text-base font-semibold text-text">
            {status.revoked ? "Monetisation is paused" : "Start earning from your work"}
          </h2>
          <p className="mt-1 font-noto text-sm text-muted">
            {status.revoked
              ? `An administrator paused monetisation on your account${status.reason ? `: ${status.reason}` : "."} Your work is free to read for now, and money you already earned is kept. Contact support to appeal.`
              : "Until monetisation is on, everything you publish is free to read and tips are closed. It opens once you've built a real audience."}
          </p>
        </div>
      </div>

      {!status.revoked && (
        <>
          <p className="mt-5 font-syne text-xs uppercase tracking-[0.2em] text-muted">{met} of {status.checks.length} done</p>
          <ul className="mt-3 space-y-3">
            {status.checks.map((c) => (
              <li key={c.id} className="flex items-start gap-3">
                {c.met ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green2" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted" />}
                <div className="min-w-0 flex-1">
                  <p className={`font-noto text-sm ${c.met ? "text-text" : "text-muted"}`}>
                    {c.id === "badge" && !c.met ? <Link href="/settings" className="underline decoration-gold/50 hover:text-gold">{c.label}</Link> : c.label}
                  </p>
                  {c.progress && !c.met && (
                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-bg4" role="progressbar" aria-label={c.label} aria-valuemin={0} aria-valuemax={c.progress.need} aria-valuenow={Math.min(c.progress.have, c.progress.need)}>
                        <div className="h-full rounded-full bg-gold" style={{ width: `${Math.min(100, (c.progress.have / c.progress.need) * 100)}%` }} />
                      </div>
                      <span className="font-noto text-[11px] tabular-nums text-muted">{Math.min(c.progress.have, c.progress.need).toLocaleString()} / {c.progress.need.toLocaleString()}</span>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-4 font-noto text-xs text-muted">
            Your audience counts each different person, once, who reads one of your chapters, finishes one of your episodes or finishes one of your videos. You don&apos;t count yourself.
          </p>
          {status.eligible && (
            <div className="mt-5 space-y-3 border-t border-bg4 pt-5">
              <label className="flex items-start gap-2 font-noto text-sm text-text">
                <input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
                <span>I&apos;ve read and accept the <Link href="/creator-agreement" className="text-gold underline">Creator Agreement</Link>.</span>
              </label>
              <button type="button" className="btn-gold" disabled={!agree || busy} onClick={turnOn}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Coins className="h-4 w-4" />} Turn on monetisation
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
