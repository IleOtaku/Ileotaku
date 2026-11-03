"use client";

import { useEffect, useState } from "react";
import { sendEmailVerification } from "firebase/auth";
import Link from "next/link";
import toast from "react-hot-toast";
import { CheckCircle2, Clock, Loader2, XCircle } from "lucide-react";
import { Select } from "@/components/ui";
import { VerificationBadge } from "@/components/ui/VerificationBadge";
import { useAuth } from "@/hooks/useAuth";
import { getCoinBalances } from "@/lib/coinBalances";
import {
  purchaseWhiteVerification,
  purchaseWhiteVerificationWithCard,
  verificationIsPermanent,
  WHITE_VERIFICATION_PRICE_COINS,
  WHITE_VERIFICATION_PRICE_NGN,
} from "@/lib/payments";
import {
  getVerificationApplication,
  isWhiteVerificationExpired,
  submitVerificationApplication,
} from "@/lib/verification";
import type { VerificationApplication, VerificationCategory } from "@/types";
import { authenticatedJson } from "@/lib/apiClient";
import type { VerificationEligibility } from "@/lib/verificationPolicy";

const CATEGORY_OPTIONS: { label: string; value: VerificationCategory }[] = [
  { label: "Content Creator", value: "Content Creator" },
  { label: "Writer", value: "Writer" },
  { label: "Artist", value: "Artist" },
  { label: "Musician", value: "Musician" },
  { label: "Brand", value: "Brand" },
  { label: "Other", value: "Other" },
];

const MIN_REASON_LENGTH = 50;

/** Free, eligibility-based creator applications and the separate paid white badge. */
export default function VerificationApplicationSection() {
  const { user, profile } = useAuth();
  const [application, setApplication] = useState<VerificationApplication | null | undefined>(undefined);
  const [showForm, setShowForm] = useState(false);
  const [reason, setReason] = useState("");
  const [links, setLinks] = useState(["", "", ""]);
  const [category, setCategory] = useState<VerificationCategory>("Content Creator");
  const [submitting, setSubmitting] = useState(false);
  const [buying, setBuying] = useState(false);
  const [eligibility, setEligibility] = useState<VerificationEligibility | null>(null);
  const [checking, setChecking] = useState(false);
  const [eligibilityError, setEligibilityError] = useState("");
  const [sendingEmail, setSendingEmail] = useState(false);

  // Who this section is FOR: creator/publisher accounts apply (free); everyone else buys the
  // white badge. An account that already holds a permanent badge sees neither.
  const isCreatorAccount = profile?.isCreator === true || profile?.isPublisher === true;
  const permanent = !!profile && verificationIsPermanent(profile) && !(isCreatorAccount && !profile.isFounder && !profile.isAdmin && profile.verifiedType !== "creator" && profile.verifiedType !== "publisher");

  async function refreshEligibility() {
    if (!user) return;
    setChecking(true); setEligibilityError("");
    try {
      await user.reload();
      setEligibility(await authenticatedJson<VerificationEligibility>("/api/verification/application"));
    } catch (error) { setEligibilityError(error instanceof Error ? error.message : "Couldn't check eligibility."); }
    finally { setChecking(false); }
  }

  useEffect(() => {
    if (!user || !isCreatorAccount || permanent) return;
    let cancelled = false;
    setChecking(true);
    authenticatedJson<VerificationEligibility>("/api/verification/application")
      .then(result => { if (!cancelled) { setEligibility(result); setEligibilityError(""); } })
      .catch(() => { if (!cancelled) setEligibilityError("Couldn't check eligibility. Try again."); })
      .finally(() => { if (!cancelled) setChecking(false); });
    return () => { cancelled = true; };
  }, [user, isCreatorAccount, permanent]);

  useEffect(() => {
    if (!user || !isCreatorAccount) {
      setApplication(null);
      return;
    }
    let cancelled = false;
    getVerificationApplication(user.uid)
      .then((app) => !cancelled && setApplication(app))
      .catch(() => !cancelled && setApplication(null));
    return () => {
      cancelled = true;
    };
  }, [user, isCreatorAccount]);

  async function handleSubmit() {
    if (!user || !profile) return;
    if (reason.trim().length < MIN_REASON_LENGTH) {
      toast.error(`Tell us a bit more — at least ${MIN_REASON_LENGTH} characters.`);
      return;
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
      });
      toast.success("Application submitted for review.");
      setApplication(await getVerificationApplication(user.uid));
      setShowForm(false);
      setReason("");
      setLinks(["", "", ""]);
      await refreshEligibility();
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
      <section id="verification">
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
      <section id="verification">
        {heading}
        <div className="flex flex-col gap-4 rounded-2xl border border-bg4 bg-bg2 p-5">
          <p className="font-noto text-xs text-muted">
            Creator and Publisher verification is <span className="text-green2">free</span> — apply below and an admin
            will review it. Approved badges are permanent, and they unlock chapter pricing.
          </p>
          <div className="rounded-xl border border-gold/20 bg-bg p-4">
            <div className="flex items-center justify-between gap-3"><h4 className="font-syne text-sm font-semibold text-text">Ready for verification?</h4><button type="button" disabled={checking} onClick={refreshEligibility} className="text-xs text-gold">{checking ? "Checking…" : "Check again"}</button></div>
            <p className="mt-1 text-xs text-muted">Build a real body of work. No follower target, Platinum plan, or fee required.</p>
            {eligibilityError && <p role="alert" className="mt-3 text-xs text-clay2">{eligibilityError}</p>}
            <ul className="mt-3 space-y-2">{eligibility?.checks.map(check => <li key={check.id} className="flex items-start gap-2 text-xs"><CheckCircle2 className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${check.met ? "text-green2" : "text-muted"}`} /><span className={check.met ? "text-text" : "text-muted"}>{check.label}{check.detail && <span className="mt-0.5 block text-[11px] text-muted">{check.detail}</span>}</span></li>)}</ul>
            {eligibility?.checks.some(check => check.id === "email" && !check.met) && <button type="button" disabled={sendingEmail} className="mt-3 text-xs text-gold" onClick={async () => {
              if (!user) return; setSendingEmail(true);
              try { await sendEmailVerification(user); toast.success("Verification email sent. Open it, then select Check again."); }
              catch { toast.error("Couldn't send the verification email. Please try again shortly."); }
              finally { setSendingEmail(false); }
            }}>{sendingEmail ? "Sending…" : "Send verification email"}</button>}
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-xs text-gold"><Link href="/profile?edit=1">Complete your profile</Link><Link href="/creator">Open Creator Studio</Link><Link href="/feed?create=1">Create a post</Link></div>
          </div>

          {application === undefined ? (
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
                  maxLength={1500}
                  placeholder="Tell us about your work and why you should be verified..."
                  className="input-base w-full resize-none"
                />
                <p className="mt-1 font-noto text-[11px] text-muted">
                  {reason.trim().length}/{MIN_REASON_LENGTH} characters minimum
                </p>
              </div>

              <div>
                <p className="mb-1.5 font-syne text-xs font-semibold text-muted">Links to original work or portfolio (at least one)</p>
                <div className="flex flex-col gap-2">
                  {links.map((link, i) => (
                    <input
                      key={i}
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

              <button
                type="button"
                onClick={handleSubmit}
                disabled={submitting || !eligibility?.eligible || checking || reason.trim().length < MIN_REASON_LENGTH || !links.some(link => link.trim())}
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
              <button type="button" disabled={!eligibility?.eligible || checking} onClick={() => setShowForm(true)} className="btn-ghost w-fit text-sm disabled:opacity-40">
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
  const balance = getCoinBalances(profile).purchased;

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
            {`or ${WHITE_VERIFICATION_PRICE_COINS.toLocaleString()} Purchased Coins`}
          </button>
        </div>
        <p className="font-noto text-[11px] text-muted">
          {balance < WHITE_VERIFICATION_PRICE_COINS
            ? `You have ${balance.toLocaleString()} Purchased Coins — you need ${WHITE_VERIFICATION_PRICE_COINS.toLocaleString()}. `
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
