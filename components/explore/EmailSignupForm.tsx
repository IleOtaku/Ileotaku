"use client";

import { useState } from "react";
import { CheckCircle2, Loader2, Mail } from "lucide-react";

/** African Originals opt-in form backed by a real, deduplicated server signup. */
export default function EmailSignupForm() {
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");
  const [consent, setConsent] = useState(false);
  const [website, setWebsite] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) return;
    setSubmitting(true);
    setError("");
    try {
      const res = await fetch("/api/waitlist", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, consent, website }) });
      const data = await res.json() as { success?: boolean; message?: string };
      if (!res.ok || !data.success) throw new Error(data.message ?? "Signup failed. Please try again.");
      setSubmitted(true);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Signup failed.");
    } finally { setSubmitting(false); }
  }

  if (submitted) {
    return (
      <p className="flex items-center gap-2 font-syne text-sm font-semibold text-green2">
        <CheckCircle2 className="h-5 w-5" /> You&apos;re on the list — we&apos;ll email you the moment it
        launches.
      </p>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex w-full max-w-md flex-col gap-3">
      <div className="relative flex-1">
        <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          className="input-base pl-9"
        />
      </div>
      <label className="flex items-start gap-2 font-noto text-xs text-muted">
        <input type="checkbox" required checked={consent} onChange={e => setConsent(e.target.checked)} className="mt-0.5 accent-clay" />
        Email me about the launch of African Originals. I can unsubscribe from future updates.
      </label>
      <input aria-hidden="true" tabIndex={-1} type="text" name="website" value={website} onChange={e => setWebsite(e.target.value)} className="hidden" autoComplete="off" />
      {error && <p role="alert" className="font-noto text-xs text-red-400">{error}</p>}
      <button type="submit" disabled={submitting || !consent} className="btn-gold shrink-0">
        {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Notify Me"}
      </button>
    </form>
  );
}
