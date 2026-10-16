"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { sendEmailVerification } from "firebase/auth";
import toast from "react-hot-toast";
import { CheckCircle2, Clock, Loader2, XCircle } from "lucide-react";
import { Select } from "@/components/ui";
import { VerificationBadge } from "@/components/ui/VerificationBadge";
import { useAuth } from "@/hooks/useAuth";
import {
  purchaseWhiteVerification,
  purchaseWhiteVerificationWithCard,
  verificationIsPermanent,
  WHITE_VERIFICATION_PRICE_COINS,
  WHITE_VERIFICATION_PRICE_NGN,
} from "@/lib/payments";
import {
  getVerificationEligibility,
  isWhiteVerificationExpired,
  submitVerificationApplication,
} from "@/lib/verification";
import { VERIFICATION_MIN_REASON, isPortfolioUrl, type VerificationEligibility } from "@/lib/verificationRequirements";
import type { VerificationApplication, VerificationCategory } from "@/types";

const CATEGORY_OPTIONS: { label: string; value: VerificationCategory }[] = [
  { label: "Content Creator", value: "Content Creator" },
  { label: "Writer", value: "Writer" },
  { label: "Artist", value: "Artist" },
  { label: "Musician", value: "Musician" },
  { label: "Brand", value: "Brand" },
  { label: "Other", value: "Other" },
];

const MIN_REASON_LENGTH = VERIFICATION_MIN_REASON;

/** Free professional verification with server-checked requirements and an appeal cooldown. */
export default function VerificationApplicationSection() {
  const { user, profile } = useAuth();
  const [application, setApplication] = useState<VerificationApplication | null | undefined>(undefined);
  const [eligibility, setEligibility] = useState<VerificationEligibility | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [originalWorkConfirmed, setOriginalWorkConfirmed] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [reason, setReason] = useState("");
  const [links, setLinks] = useState(["", "", ""]);
  const [category, setCategory] = useState<VerificationCategory>("Content Creator");
  const [submitting, setSubmitting] = useState(false);
  const [buying, setBuying] = useState(false);

  // Who this section is FOR: creator/publisher accounts apply (free); everyone else buys the
  // white badge. An account that already holds a permanent badge sees neither.
  const isCreatorAccount = profile?.isCreator === true || profile?.isPublisher === true;
  const permanent = !!profile && verificationIsPermanent(profile) && (!isCreatorAccount || profile.isFounder || profile.isAdmin || profile.verifiedType === "creator" || profile.verifiedType === "publisher");

  const refreshEligibility = useCallback(async () => {
    setLoadError(false);
    try {
      const result = await getVerificationEligibility();
      setApplication(result.application);
      setEligibility(result.eligibility);
    } catch { setLoadError(true); }
  }, []);
  useEffect(() => {
    if (!user || !isCreatorAccount) { setApplication(null); return; }
    let cancelled = false;
    setApplication(undefined);
    getVerificationEligibility().then(result => {
      if (!cancelled) { setApplication(result.application); setEligibility(result.eligibility); setLoadError(false); }
    }).catch(() => { if (!cancelled) setLoadError(true); });
    return () => { cancelled = true; };
  }, [user, isCreatorAccount]);

  async function verifyEmail() {
    if (!user) return;
    try { await sendEmailVerification(user); toast.success("Verification email sent. Open it, then refresh the checklist."); }
    catch { toast.error("Couldn't send the email. Please try again shortly."); }
  }

  async function handleSubmit() {
    if (!user || !profile) return;
    if (reason.trim().length < MIN_REASON_LENGTH) {
      toast.error(`Tell us a bit more — at least ${MIN_REASON_LENGTH} characters.`);
      return;
    }
    if (!eligibility?.canApply || !originalWorkConfirmed || !links.some(l => isPortfolioUrl(l.trim()))) {
      toast.error("Complete the checklist, add a work link, and confirm your rights first."); return;
    }
    setSubmitting(true);
    try {
      await submitVerificationApplication(user.uid, {
        displayName: profile.displayName,
        handle: profile.handle,
        photoURL: profile.photoURL,
        reason,
        links: links.filter((l) => l.trim()),
        category,
        isPlatinum: profile.isPlatinum === true,
        originalWorkConfirmed,
      });
      toast.success("Application submitted for review.");
      await refreshEligibility();
      setOriginalWorkConfirmed(false);
      setShowForm(false);
      setReason("");
      setLinks(["", "", ""]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't submit your application. Please try again.");
      await refreshEligibility();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleBuy(method: "card" | "coins") {
    if (!user) return;
    setBuying(true);
    try {
      const result = method === "card"
        ? await purchaseWhiteVerificationWithCard(user)
        : await purchaseWhiteVerification(user);
      if (result.success) toast.success("Verified for 30 days!");
      else toast.error(result.message ?? "Couldn't buy verification.");
    } finally {
      setBuying(false);
    }
  }

  const heading = (
    <h3 className="mb-4 flex items-center gap-2 font-syne text-sm font-semibold text-text">
      <CheckCircle2 className="h-4 w-4 text-gold" /> Verification
    </h3>
  );

  // ---- Already permanently verified (founder/admin/approved creator/publisher, or Platinum) ----
  if (permanent && profile) {
    return (
      <section>
        {heading}
        <div className="rounded-2xl border border-bg4 bg-bg2 p-5">
          <p className="flex items-center gap-2 font-noto text-sm text-text">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-green2" /> You&apos;re verified
            <VerificationBadge user={profile} size={16} />
          </p>
          <p className="mt-1.5 font-noto text-[11px] text-muted">
            This badge is permanent — there&apos;s nothing to renew.
          </p>
        </div>
      </section>
    );
  }

  // ---- Creator / publisher: the free application only ----
  if (isCreatorAccount) {
    return (
      <section>
        {heading}
        <div className="flex flex-col gap-4 rounded-2xl border border-bg4 bg-bg2 p-5">
          <p className="font-noto text-xs text-muted">
            Creator and Publisher verification is <span className="text-green2">free</span> — apply below and an admin
            will review it. Approved badges are permanent, and they unlock chapter pricing.
          </p>

          <div className="rounded-2xl border border-gold/20 bg-bg p-4">
            <div className="flex items-center justify-between gap-3"><p className="font-syne text-sm text-text">Your verification checklist</p><button type="button" onClick={refreshEligibility} className="text-xs text-gold hover:underline">Refresh</button></div>
            <p className="mt-1 text-xs text-muted">No follower minimum. No payment. Original work and a complete, trustworthy profile.</p>
            {eligibility && <ul className="mt-4 space-y-3">{eligibility.checks.map(check => <li key={check.id} className="flex items-start gap-2 text-xs">
              {check.met ? <CheckCircle2 className="h-4 w-4 shrink-0 text-green2" /> : <Clock className="h-4 w-4 shrink-0 text-muted" />}
              {check.href && !check.met ? <Link href={check.href} className="text-gold hover:underline">{check.label}</Link> : <span className={check.met ? "text-text" : "text-muted"}>{check.label}</span>}
            </li>)}</ul>}
            {eligibility?.checks.some(c => c.id === "email" && !c.met) && <button type="button" onClick={verifyEmail} className="btn-ghost mt-3 text-xs">Send verification email</button>}
            {loadError && <p role="alert" className="mt-3 text-xs text-clay2">Couldn&apos;t check your eligibility. Refresh to retry.</p>}
          </div>

          {loadError && application === undefined ? null : application === undefined ? (
            <div className="flex justify-center py-4">
              <Loader2 className="h-5 w-5 animate-spin text-muted" />
            </div>
          ) : !application || (application.status === "rejected" && showForm) ? (
            <>
              {application?.status === "rejected" && (
                <p className="rounded-lg border border-dashed border-clay2/40 bg-clay2/5 p-3 font-noto text-xs text-clay2">
                  Reapplying — your previous application was rejected.
                </p>
              )}
              <div>
                <label htmlFor="verify-reason" className="mb-1.5 block font-syne text-xs font-semibold text-muted">
                  Why do you want verification?
                </label>
                <textarea
                  id="verify-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={4}
                  maxLength={2000}
                  placeholder="Tell us about your work and why you should be verified..."
                  className="input-base w-full resize-none"
                />
                <p className="mt-1 font-noto text-[11px] text-muted">
                  {reason.trim().length}/{MIN_REASON_LENGTH} characters minimum
                </p>
              </div>

              <div>
                <p className="mb-1.5 font-syne text-xs font-semibold text-muted">Links to your original work or portfolio (at least one)</p>
                <div className="flex flex-col gap-2">
                  {links.map((link, i) => (
                    <input
                      key={i}
                      type="url"
                      aria-label={`Portfolio link ${i + 1}`}
                      maxLength={2048}
                      value={link}
                      onChange={(e) => setLinks((prev) => prev.map((l, idx) => (idx === i ? e.target.value : l)))}
                      placeholder="https://..."
                      className="input-base w-full text-sm"
                    />
                  ))}
                </div>
              </div>

              <Select
                label="What best describes you?"
                options={CATEGORY_OPTIONS}
                value={category}
                onChange={(e) => setCategory(e.target.value as VerificationCategory)}
              />

              <label className="flex items-start gap-3 text-xs text-muted"><input type="checkbox" checked={originalWorkConfirmed} onChange={e => setOriginalWorkConfirmed(e.target.checked)} className="mt-0.5 accent-[#d4a843]" /><span>I created or hold the publishing rights to the work I&apos;m submitting. Admins may request proof of ownership.</span></label>
              <button
                type="button"
                onClick={handleSubmit}
                disabled={submitting || !eligibility?.canApply || !originalWorkConfirmed || reason.trim().length < MIN_REASON_LENGTH || !links.some(l => isPortfolioUrl(l.trim()))}
                className="btn-primary w-fit disabled:opacity-40"
              >
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Submit Application"}
              </button>
            </>
          ) : application.status === "pending" ? (
            <p className="flex items-center gap-2 font-noto text-sm text-text">
              <Clock className="h-4 w-4 shrink-0 text-gold" /> Your application is under review.
            </p>
          ) : application.status === "approved" ? (
            <p className="flex items-center gap-2 font-noto text-sm text-text">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-green2" /> Verified
              <VerificationBadge user={profile} size={16} />
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              <p className="flex items-start gap-2 font-noto text-sm text-text">
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-clay2" />
                <span>Application rejected — {application.rejectionReason || "no reason given"}.</span>
              </p>
              <button type="button" onClick={() => setShowForm(true)} disabled={!eligibility?.canApply} className="btn-ghost w-fit text-sm disabled:opacity-40">
                Reapply
              </button>
            </div>
          )}
        </div>
      </section>
    );
  }

  // ---- Everyone else: the paid white badge only ----
  const hasExpiry = !!profile?.verificationExpiresAt;
  const expired = !!profile && hasExpiry && isWhiteVerificationExpired(profile);
  const expiryLabel = hasExpiry
    ? new Date(profile!.verificationExpiresAt as string).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "";
  const balance = profile?.coins ?? 0;

  return (
    <section>
      {heading}
      <div className="flex flex-col gap-3 rounded-2xl border border-bg4 bg-bg2 p-5">
        <p className="flex items-center gap-2 font-noto text-sm text-text">
          {!hasExpiry ? (
            <>
              <CheckCircle2 className="h-4 w-4 shrink-0 text-gold" /> Get the verified badge — instant, no application.
            </>
          ) : expired ? (
            <>
              <XCircle className="h-4 w-4 shrink-0 text-clay2" /> Your verification expired on {expiryLabel}.
            </>
          ) : (
            <>
              <CheckCircle2 className="h-4 w-4 shrink-0 text-green2" /> Verified until {expiryLabel}
              {profile && <VerificationBadge user={profile} size={16} />}
            </>
          )}
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            onClick={() => handleBuy("card")}
            disabled={buying}
            className="btn-primary w-fit disabled:opacity-40"
            data-testid="verify-card"
          >
            {buying ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              `${hasExpiry ? "Renew" : "Get verified"} — ₦${WHITE_VERIFICATION_PRICE_NGN.toLocaleString()} per month`
            )}
          </button>
          <button
            type="button"
            onClick={() => handleBuy("coins")}
            disabled={buying || balance < WHITE_VERIFICATION_PRICE_COINS}
            className="btn-ghost w-fit disabled:opacity-40"
            data-testid="verify-coins"
          >
            {`or ${WHITE_VERIFICATION_PRICE_COINS.toLocaleString()} 🪙`}
          </button>
        </div>
        <p className="font-noto text-[11px] text-muted">
          {balance < WHITE_VERIFICATION_PRICE_COINS
            ? `You have ${balance.toLocaleString()} coins — you need ${WHITE_VERIFICATION_PRICE_COINS.toLocaleString()}. `
            : ""}
          Creator and Publisher verification is free instead — activate a creator account to apply.{" "}
          <Link href="/creator" className="text-gold hover:underline">
            Become a creator
          </Link>
        </p>
      </div>
    </section>
  );
}
