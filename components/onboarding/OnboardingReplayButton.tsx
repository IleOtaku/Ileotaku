"use client";

import { CircleHelp } from "lucide-react";
import { OPEN_ONBOARDING_EVENT } from "@/lib/onboarding";

export default function OnboardingReplayButton({ compact = false }: { compact?: boolean }) {
  return <button type="button" onClick={() => window.dispatchEvent(new Event(OPEN_ONBOARDING_EVENT))} aria-label="Replay the ÍléOtaku tour" title="How ÍléOtaku works" className={compact ? "flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/40 text-white/70 backdrop-blur hover:bg-white/15" : "btn-ghost text-xs"}>
    <CircleHelp className="h-4 w-4" />{!compact && "Take the app tour"}
  </button>;
}
