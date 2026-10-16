"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, BookOpen, Check, Compass, Film, Heart, MessageCircle, Play, Scissors, ShieldCheck, Sparkles, X } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { updateUserPrefs } from "@/lib/firestore";
import { isRecentSignup, onboardingStorageKey, ONBOARDING_VERSION, ONBOARDING_VISIBILITY_EVENT, OPEN_ONBOARDING_EVENT } from "@/lib/onboarding";

const STEPS = [
  { label: "DISCOVER", title: "Find your next obsession.", body: "Manga, original prose, animation, and creators with something to say. Search a title, browse a genre, or start with African Originals.", icon: Compass, destination: "/explore", action: "Explore the library", tips: ["Save titles to your library", "Pick up where you stopped reading", "Follow creators for new chapters"] },
  { label: "YOUR FEED", title: "A whole world in one swipe.", body: "Swipe up for the next post. For You brings discoveries; Following keeps your circle close. Tap the speaker when you want sound.", icon: Play, destination: "/feed", action: "Open your feed", tips: ["Double-tap a video to like it", "Save posts you want to revisit", "Use Not interested to shape your feed"] },
  { label: "MAKE SOMETHING", title: "Give your clips a story.", body: "Import exported videos from CapCut, Alight Motion, or After Effects. Use Clip Studio to trim, join, reorder, add text, change speed, and choose a cover.", icon: Scissors, destination: "/feed?compose=video", action: "Create your first clip", tips: ["Import MP4, MOV, or WebM videos", "Mix up to 8 clips into one edit", "Add a caption, hashtags, and a soundtrack"] },
  { label: "YOUR SPACE", title: "Make yourself at home.", body: "Your profile holds your saved titles, reading history, posts, and settings. Add a photo, bio, and a username people can find you by.", icon: Heart, destination: "/profile?tab=settings", action: "Set up your profile", tips: ["Choose your preferred app language", "Control messages and privacy", "Find your saved posts in your library"] },
  { label: "CREATE & CONNECT", title: "Your audience is out there.", body: "Activate a free creator account to publish original work. Verification has a clear checklist and human review. Use reports and blocks to keep your space comfortable.", icon: ShieldCheck, destination: "/creator", action: "Visit Creator Studio", tips: ["Publish your own stories and comics", "Check verification in Profile → Settings", "Replay this guide anytime from Help"] },
];

export default function OnboardingGuide() {
  const { user, profile, loading } = useAuth();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const sessionSeen = useRef(new Set<string>());

  const remember = useCallback(() => {
    const key = onboardingStorageKey(user?.uid);
    sessionSeen.current.add(key);
    try { localStorage.setItem(key, "seen"); } catch { /* The in-memory record still prevents repeated prompts. */ }
    if (user && profile) void updateUserPrefs(user.uid, { onboardingCompletedAt: new Date().toISOString(), onboardingVersion: ONBOARDING_VERSION }).catch(() => {});
    setOpen(false);
  }, [user, profile]);

  useEffect(() => {
    const replay = () => { setStep(0); setOpen(true); };
    window.addEventListener(OPEN_ONBOARDING_EVENT, replay);
    return () => window.removeEventListener(OPEN_ONBOARDING_EVENT, replay);
  }, []);
  useEffect(() => {
    if (loading || (user && !profile)) return;
    if (/^\/(auth|admin|banned|reader|messages)(\/|$)/.test(pathname ?? "") || /^\/story\/[^/]+\/read/.test(pathname ?? "")) return;
    // The existing username prompt takes priority for older signups without a handle.
    if (user && (!isRecentSignup(user.metadata.creationTime) || (profile?.onboardingVersion ?? 0) >= ONBOARDING_VERSION)) return;
    const key = onboardingStorageKey(user?.uid);
    if (sessionSeen.current.has(key)) return;
    try { if (localStorage.getItem(key)) return; } catch { /* Showing once in memory works without browser storage. */ }
    let observer: MutationObserver | null = null;
    const showWhenReady = () => {
      if (document.querySelector('[aria-labelledby="username-prompt-heading"]')) return;
      observer?.disconnect();
      sessionSeen.current.add(key);
      setStep(0); setOpen(true);
    };
    const timer = window.setTimeout(() => {
      observer = new MutationObserver(showWhenReady);
      observer.observe(document.body, { childList: true, subtree: true });
      showWhenReady();
    }, 1600);
    return () => { clearTimeout(timer); observer?.disconnect(); };
  }, [loading, user, profile, pathname]);
  useEffect(() => { setOpen(false); }, [user?.uid]);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (open && dialog && !dialog.open) dialog.showModal();
    if (!open && dialog?.open) dialog.close();
    window.dispatchEvent(new CustomEvent(ONBOARDING_VISIBILITY_EVENT, { detail: open }));
    return () => { window.dispatchEvent(new CustomEvent(ONBOARDING_VISIBILITY_EVENT, { detail: false })); };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [open]);

  if (!open || typeof document === "undefined") return null;
  const current = STEPS[step]; const Icon = current.icon;
  const requiresAccount = !user && step >= 2;
  return createPortal(
    <dialog ref={dialogRef} data-onboarding aria-labelledby="onboarding-title" onCancel={e => { e.preventDefault(); remember(); }} className="m-auto w-[calc(100%-1.5rem)] max-w-2xl overflow-hidden rounded-3xl border border-white/10 bg-[#10141c] p-0 text-ivory shadow-2xl backdrop:bg-black/80 backdrop:backdrop-blur-sm">
      <div className="max-h-[90dvh] overflow-y-auto overscroll-contain">
        <div className="flex items-center justify-between px-5 pb-3 pt-5 sm:px-8"><p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.25em] text-gold"><Sparkles className="h-3.5 w-3.5" /> Welcome to ÍléOtaku</p><button type="button" onClick={remember} aria-label="Skip app tour" className="rounded-full p-2 text-white/40 hover:bg-white/10 hover:text-white"><X className="h-4 w-4" /></button></div>
        <div className="grid gap-4 px-5 py-3 sm:grid-cols-[1fr_180px] sm:gap-6 sm:px-8">
          <div><p className="text-[10px] font-bold tracking-[0.2em] text-clay2">{current.label} · {step + 1}/{STEPS.length}</p><h2 id="onboarding-title" className="mt-3 max-w-md font-syne text-3xl font-bold leading-[1.08] sm:text-4xl">{current.title}</h2><p className="mt-4 text-sm leading-relaxed text-white/55">{current.body}</p></div>
          <div aria-hidden="true" className="relative flex min-h-[130px] items-center justify-center overflow-hidden rounded-2xl border border-gold/15 bg-[radial-gradient(ellipse_at_top_right,rgba(212,168,67,0.2),transparent_70%)] sm:min-h-[190px]">
            <div className="absolute h-32 w-32 rotate-12 rounded-3xl border border-white/5 bg-white/[0.02]" /><div className="relative flex h-20 w-20 -rotate-6 items-center justify-center rounded-2xl border border-gold/30 bg-[#171d27] shadow-[0_15px_45px_rgba(0,0,0,.4)]"><Icon className="h-9 w-9 text-gold" strokeWidth={1.3} /></div>
            <div className="absolute bottom-3 right-3 flex gap-1.5 rounded-full border border-white/10 bg-black/40 px-3 py-1.5"><BookOpen className="h-3 w-3 text-clay2" /><Film className="h-3 w-3 text-gold" /><MessageCircle className="h-3 w-3 text-white/50" /></div>
          </div>
        </div>
        <ul className="mx-5 my-5 space-y-3 rounded-2xl border border-white/5 bg-white/[0.025] p-4 sm:mx-8">{current.tips.map(tip => <li key={tip} className="flex items-center gap-2.5 text-xs text-white/70"><Check className="h-3.5 w-3.5 shrink-0 text-gold" />{tip}</li>)}</ul>
        <div className="flex flex-wrap items-center gap-3 px-5 pb-5 sm:px-8"><Link href={requiresAccount ? "/auth/signup" : current.destination} onClick={remember} className="inline-flex items-center gap-2 rounded-full border border-gold/25 bg-gold/5 px-4 py-2.5 text-xs font-semibold text-gold hover:bg-gold/15">{requiresAccount ? "Create your free account" : current.action}<ArrowRight className="h-3.5 w-3.5" /></Link><Link href="/help" onClick={remember} className="text-[11px] text-white/40 hover:text-white">Help Center</Link></div>
        <div className="flex items-center justify-between gap-3 border-t border-white/10 bg-black/15 px-5 py-4 sm:px-8">
          <div className="flex items-center gap-1.5">{STEPS.map((item, i) => <button type="button" key={item.label} onClick={() => setStep(i)} aria-label={`Tour step ${i + 1}: ${item.label}`} aria-current={i === step ? "step" : undefined} className={`h-1.5 rounded-full transition-all ${i === step ? "w-6 bg-gold" : "w-1.5 bg-white/20 hover:bg-white/50"}`} />)}</div>
          <div className="flex gap-3">{step > 0 && <button type="button" onClick={() => setStep(i => i - 1)} className="text-xs text-white/50 hover:text-white">Back</button>}<button type="button" onClick={() => step === STEPS.length - 1 ? remember() : setStep(i => i + 1)} className="btn-primary rounded-full px-5 text-xs">{step === STEPS.length - 1 ? "Let's go" : "Next"}<ArrowRight className="h-3.5 w-3.5" /></button></div>
        </div>
      </div>
    </dialog>, document.body);
}
