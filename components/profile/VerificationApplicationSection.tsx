"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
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
  getVerificationApplication,
  isWhiteVerificationExpired,
  submitVerificationApplication,
} from "@/lib/verification";
import type { VerificationApplication, VerificationCategory } from "@/types";

const CATEGORY_OPTIONS: { label: string; value: VerificationCategory }[] = [
  { label: "Content Creator", value: "Content Creator" },
  { label: "Writer", value: "Writer" },
  { label: "Artist", value: "Artist" },
  { label: "Musician", value: "Musician" },
  { label: "Brand", value: "Brand" },
  { label: "Other", value: "Other" },
];

const MIN_REASON_LENGTH = 50;

/**
 * Settings → Verification.
 *
 * Master sprint Part A splits this cleanly by audience:
 *  - A creator/publisher account sees ONLY the free application form and its status. Applying is
 *    no longer Platinum-gated, costs nothing, and there is no eligibility checklist to clear —
 *    the old four-requirement gate (30 days / 500 followers / 25 posts / 3-of-4 weeks) is gone and
 *    admins decide manually. An approved badge is permanent.
 *  - A regular reader sees ONLY the paid white badge: ₦1,000 or 100 coins for 30 days, granted
 *    instantly with no application. Creator/publisher pricing (₦1,500/₦2,000 a month) is gone, so
 *    there's no per-tier price lookup here any more.
 *
 * Both purchase paths run through server routes now (see lib/payments.ts) because the client is no
 * longer permitted to write its own verification fields.
 */
export default function VerificationApplicationSection() {
  const { user, profile } = useAuth();
  const [application, setApplication] = useState<VerificationApplication | null | undefined>(undefined);
  const [showForm, setShowForm] = useState(false);
  const [reason, setReason] = useState("");
  const [links, setLinks] = useState(["", "", ""]);
  const [category, setCategory] = useState<VerificationCategory>("Content Creator");
  const [submitting, setSubmitting] = useState(false);
  const [buying, setBuying] = useState(false);

  // Who this section is FOR: creator/publisher accounts apply (free); everyone else buys the
  // white badge. An account that already holds a permanent badge sees neither.
  const isCreatorAccount = profile?.isCreator === true || profile?.isPublisher === true;
  const permanent = !!profile && verificationIsPermanent(profile);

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
      toast.success("Application submitted! We review applications within 48 hours.");
      setApplication(await getVerificationApplication(user.uid));
      setShowForm(false);
      setReason("");
      setLinks(["", "", ""]);
    } catch {
      toast.error("Couldn't submit your application. Please try again.");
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
                  placeholder="Tell us about your work and why you should be verified..."
                  className="input-base w-full resize-none"
                />
                <p className="mt-1 font-noto text-[11px] text-muted">
                  {reason.trim().length}/{MIN_REASON_LENGTH} characters minimum
                </p>
              </div>

              <div>
                <p className="mb-1.5 font-syne text-xs font-semibold text-muted">Links to your work/social profiles</p>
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
                disabled={submitting || reason.trim().length < MIN_REASON_LENGTH}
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
              <button type="button" onClick={() => setShowForm(true)} className="btn-ghost w-fit text-sm">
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
