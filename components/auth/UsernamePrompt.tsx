"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import toast from "react-hot-toast";
import { AtSign, Check, Loader2, X } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { claimHandle, HandleTakenError, isValidHandleFormat } from "@/lib/handles";

/** A once-per-browser-session prompt for an existing user who has never picked a handle.
 * Never blocks sign-out, and all writes still go through the atomic handle reservation. */
export default function UsernamePrompt() {
  const { user, profile, loading } = useAuth();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!user || !profile?.handle || loading) return;
    setOpen(false);
  }, [user, profile?.handle, loading]);

  useEffect(() => {
    if (!user || !profile || loading || profile.handle?.trim() || pathname?.startsWith("/auth")) return;
    const key = "ileotaku-username-prompt-v1:" + user.uid;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "shown");
    } catch { /* still show the prompt if storage is blocked */ }
    setOpen(true);
  }, [user, profile, loading, pathname]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!user || saving) return;
    const desired = username.trim().replace(/^@/, "");
    if (!isValidHandleFormat(desired)) {
      toast.error("Choose 3–20 letters, numbers or underscores.");
      return;
    }
    setSaving(true);
    try {
      await claimHandle(user.uid, desired, profile?.handle);
      toast.success("Your @username is ready.");
      setOpen(false);
    } catch (error) {
      toast.error(error instanceof HandleTakenError ? "That username is taken. Try another." : "Couldn't save your username. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (!open || !user || !profile || profile.handle?.trim() || pathname?.startsWith("/auth")) return null;
  return (
    <div className="fixed inset-0 z-[410] flex items-center justify-center bg-black/80 px-4 py-6 backdrop-blur-sm" role="presentation">
      <div role="dialog" aria-modal="true" aria-labelledby="username-prompt-heading"
        className="relative w-full max-w-md rounded-3xl border border-gold/30 bg-bg2 p-6 shadow-[0_30px_100px_rgba(0,0,0,0.7)] sm:p-8">
        <button type="button" aria-label="Remind me later" onClick={() => setOpen(false)}
          className="absolute right-4 top-4 rounded-full p-2 text-muted transition-colors hover:bg-bg4 hover:text-text">
          <X className="h-4 w-4" />
        </button>
        <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl border border-gold/30 bg-gold/10 text-gold">
          <AtSign className="h-6 w-6" />
        </div>
        <p className="mb-1 font-syne text-xs uppercase tracking-[0.2em] text-gold">Make your mark</p>
        <h2 id="username-prompt-heading" className="font-cinzel text-2xl text-text">Choose your username</h2>
        <p className="mt-3 font-noto text-sm leading-relaxed text-muted">
          Your username helps readers find you, tag you and sign in. Your display name stays unchanged.
        </p>
        <form onSubmit={save} className="mt-6">
          <label htmlFor="prompt-username" className="mb-2 block font-syne text-xs text-muted">Unique username</label>
          <div className="relative">
            <AtSign className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gold" />
            <input id="prompt-username" autoFocus value={username} onChange={e => setUsername(e.target.value.replace(/^@/, ""))}
              autoComplete="username" placeholder="yourusername" minLength={3} maxLength={20} pattern="[A-Za-z0-9_]{3,20}"
              className="input-base w-full pl-10" required />
          </div>
          <p className="mt-2 font-noto text-[11px] text-muted">3–20 characters · letters, numbers and underscores</p>
          <button type="submit" disabled={saving} className="btn-primary mt-5 flex w-full items-center justify-center gap-2">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            Claim username
          </button>
        </form>
        <button type="button" onClick={() => setOpen(false)} className="mt-4 w-full py-2 font-syne text-xs text-muted hover:text-text">
          Maybe later
        </button>
      </div>
    </div>
  );
}
