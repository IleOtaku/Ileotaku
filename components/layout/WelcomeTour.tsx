"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  Clapperboard,
  Compass,
  MessageCircle,
  Sparkles,
  X,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { updateUserPrefs } from "@/lib/firestore";
import {
  ONBOARDING_EVENT,
  ONBOARDING_VERSION,
  shouldOfferTour,
} from "@/lib/onboarding";

const sessionDismissed = new Set<string>();

/** Route-aware spotlight with separate guest/account completion and an explicit start. */
export default function WelcomeTour() {
  const { user, profile, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [phase, setPhase] = useState<"closed" | "welcome" | "tour">("closed");
  const [step, setStep] = useState(0);
  const [rect, setRect] = useState<{
    top: number;
    left: number;
    width: number;
    height: number;
  } | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const identity = user?.uid ?? "guest";
  const key = `ileotaku:tour:${ONBOARDING_VERSION}:${identity}`;
  const excluded =
    /^\/(auth|banned|admin|animation)(\/|$)/.test(pathname) ||
    /^\/story\/[^/]+\/read/.test(pathname);
  const steps = [
    {
      title: "Find your next obsession",
      text: "Browse manga, manhwa, and original stories. Search by title, author, or genre, then open a work to start reading.",
      href: "/explore",
      selector: '[data-tour="discover"]',
      icon: Compass,
    },
    {
      title: "Keep your place",
      text: user
        ? "Save works to your library, pick up from your reading history, and follow the creators you want to hear from."
        : "Read as a guest. Create a free account when you want your own library, reading history, and follows.",
      href: user ? "/profile" : "/explore",
      selector: '[data-tour="library"]',
      icon: BookOpen,
    },
    {
      title: "A feed made for your fandom",
      text: "Swipe through For You, follow your favourites, and save posts you love. Use search to find creators, videos, and hashtags.",
      href: "/feed",
      selector: '[data-tour="feed-tabs"]',
      icon: Sparkles,
    },
    ...(user
      ? [
          {
            title: "Make something worth sharing",
            text: "Tap Create, choose video, and open the Clip Studio. Trim, split, reorder, add text, or import a video exported from your favourite editor. Your post can be saved as a draft.",
            href: "/feed",
            selector: '[data-tour="feed-create"]',
            icon: Clapperboard,
          },
          {
            title: "Your people, one conversation away",
            text: "Open messages to start conversations, share media, and call friends. Review privacy and notification options in your profile settings.",
            href: "/profile?tab=settings",
            selector: '[data-tour="settings"]',
            icon: MessageCircle,
          },
        ]
      : []),
  ];
  const current = steps[Math.min(step, steps.length - 1)];

  const finish = useCallback(() => {
    setPhase("closed");
    sessionDismissed.add(key);
    try {
      localStorage.setItem(key, "done");
    } catch {
      /* storage can be unavailable */
    }
    if (user)
      void updateUserPrefs(user.uid, {
        onboardingVersion: ONBOARDING_VERSION,
      }).catch(() => {});
  }, [key, user]);

  useEffect(() => {
    const open = phase !== "closed" && !excluded;
    document.body.dataset.ileotakuTour = open ? "open" : "closed";
    window.dispatchEvent(
      new CustomEvent("ileotaku:tour-visibility", { detail: open }),
    );
    return () => {
      document.body.dataset.ileotakuTour = "closed";
      window.dispatchEvent(
        new CustomEvent("ileotaku:tour-visibility", { detail: false }),
      );
    };
  }, [phase, excluded]);

  useEffect(() => {
    if (
      phase !== "closed" ||
      loading ||
      excluded ||
      (user && !profile) ||
      sessionDismissed.has(key)
    )
      return;
    let completed = false;
    try {
      completed = localStorage.getItem(key) === "done";
    } catch {
      /* still offer in this session */
    }
    if (
      !completed &&
      shouldOfferTour(user?.metadata.creationTime, profile?.onboardingVersion)
    ) {
      const timer = window.setTimeout(() => setPhase("welcome"), 1100);
      return () => window.clearTimeout(timer);
    }
  }, [
    phase,
    loading,
    excluded,
    key,
    user,
    profile?.onboardingVersion,
    profile,
  ]);

  useEffect(() => {
    const replay = () => {
      setStep(0);
      setPhase("welcome");
    };
    window.addEventListener(ONBOARDING_EVENT, replay);
    return () => window.removeEventListener(ONBOARDING_EVENT, replay);
  }, []);

  useEffect(() => {
    if (phase === "closed") return;
    const before = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") finish();
      if (event.key !== "Tab") return;
      const focusables = dialogRef.current?.querySelectorAll<HTMLElement>(
        "button:not([disabled]), a[href]",
      );
      if (!focusables?.length) return;
      const first = focusables[0],
        last = focusables[focusables.length - 1];
      if (
        event.shiftKey &&
        (document.activeElement === first ||
          document.activeElement === dialogRef.current)
      ) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (before?.isConnected) before.focus();
    };
  }, [phase, finish]);

  useEffect(() => {
    if (phase !== "tour") {
      return;
    }
    const sync = () => {
      const candidates = document.querySelectorAll<HTMLElement>(
        current.selector,
      );
      const element = Array.from(candidates).find(
        (el) => el.getBoundingClientRect().width > 0,
      );
      const box = element?.getBoundingClientRect();
      setRect(
        box && box.top < window.innerHeight && box.bottom > 0
          ? {
              top: Math.max(8, box.top - 6),
              left: Math.max(8, box.left - 6),
              width: Math.min(box.width + 12, window.innerWidth - 16),
              height: Math.min(box.height + 12, window.innerHeight - 16),
            }
          : null,
      );
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", sync);
    window.addEventListener("scroll", sync, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", sync);
      window.removeEventListener("scroll", sync, true);
    };
  }, [phase, current.selector, pathname]);

  function goTo(index: number) {
    setStep(index);
    setPhase("tour");
    router.push(steps[index].href);
  }

  if (phase === "closed" || excluded || typeof document === "undefined")
    return null;
  const Icon = current.icon;
  return createPortal(
    <div className="fixed inset-0 z-[250]" data-testid="welcome-tour">
      {phase === "tour" && rect ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed rounded-2xl border-2 border-gold shadow-[0_0_0_9999px_rgba(0,0,0,0.78)] transition-all duration-200"
          style={rect}
        />
      ) : (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-black/75 backdrop-blur-sm"
        />
      )}
      <div className="absolute inset-0" />
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-tour-title"
        aria-describedby="welcome-tour-description"
        className={`absolute max-h-[85dvh] overflow-y-auto rounded-3xl border border-gold/30 bg-bg p-6 shadow-2xl outline-none ${phase === "welcome" ? "left-1/2 top-1/2 w-[min(92vw,460px)] -translate-x-1/2 -translate-y-1/2 sm:p-8" : "bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 w-[min(calc(100vw-2rem),390px)]"}`}
      >
        <button
          type="button"
          onClick={finish}
          aria-label="Dismiss tutorial"
          className="absolute right-4 top-4 rounded-full p-2 text-muted hover:bg-bg3 hover:text-text"
        >
          <X className="h-4 w-4" />
        </button>
        <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl border border-gold/20 bg-gold/10 text-gold">
          {phase === "welcome" ? (
            <Sparkles className="h-6 w-6" />
          ) : (
            <Icon className="h-6 w-6" />
          )}
        </div>
        <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.22em] text-gold">
          {phase === "welcome"
            ? "A little orientation"
            : `Step ${step + 1} of ${steps.length}`}
        </p>
        <h2
          id="welcome-tour-title"
          className="pr-4 font-syne text-2xl font-bold text-text"
        >
          {phase === "welcome" ? "Welcome to your next world." : current.title}
        </h2>
        <p
          id="welcome-tour-description"
          className="mt-3 text-sm leading-relaxed text-muted"
        >
          {phase === "welcome"
            ? "Stories to get lost in. Creators to connect with. A place for your own ideas. Take a quick look around — you can skip or replay this whenever you like."
            : current.text}
        </p>
        {phase === "tour" && (
          <div
            className="mt-5 flex gap-1.5"
            aria-label={`Tutorial progress: ${step + 1} of ${steps.length}`}
          >
            {steps.map((s, i) => (
              <span
                key={s.title}
                className={`h-1 flex-1 rounded-full ${i <= step ? "bg-gold" : "bg-bg4"}`}
              />
            ))}
          </div>
        )}
        <div className="mt-6 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={
              phase === "tour" && step > 0 ? () => goTo(step - 1) : finish
            }
            className="flex items-center gap-1 text-xs text-muted hover:text-text"
          >
            {phase === "tour" && step > 0 ? (
              <>
                <ArrowLeft className="h-3.5 w-3.5" /> Back
              </>
            ) : (
              "Skip for now"
            )}
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={() =>
              phase === "welcome"
                ? goTo(0)
                : step === steps.length - 1
                  ? finish()
                  : goTo(step + 1)
            }
          >
            {phase === "welcome"
              ? "Show me around"
              : step === steps.length - 1
                ? "Let's go"
                : "Next"}
            {phase === "tour" && step === steps.length - 1 ? (
              <Check className="h-4 w-4" />
            ) : (
              <ArrowRight className="h-4 w-4" />
            )}
          </button>
        </div>
        <p className="mt-4 text-[10px] text-muted">
          Replay from{" "}
          {user ? "Profile → Settings" : "the Help button on the feed"}.
        </p>
      </div>
    </div>,
    document.body,
  );
}
