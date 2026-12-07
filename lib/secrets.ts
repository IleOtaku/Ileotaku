"use client";

import toast from "react-hot-toast";
import { useAuth } from "@/hooks/useAuth";
import { playRain } from "@/components/secrets/SecretFx";
import { NotificationType } from "@/types";
import { ACHIEVEMENTS } from "./achievements";
import { unlockAchievement } from "./firestore";
import { createNotification } from "./notifications";

/**
 * Hidden features people stumble on. Each secret unlocks once per account: a little rain, a toast
 * that admits it was a secret, and a card on the Achievements tab that was "???" until now.
 */
const pending = new Set<string>();

export async function unlockSecret(id: string): Promise<void> {
  const achievement = ACHIEVEMENTS.find((a) => a.id === id && a.secret);
  const { user, profile, setProfile } = useAuth.getState();
  if (!achievement || !user || !profile || profile.achievements?.includes(id) || pending.has(id)) return;
  pending.add(id);
  try {
    await unlockAchievement(user.uid, id);
    const latest = useAuth.getState().profile;
    if (latest) setProfile({ ...latest, achievements: [...(latest.achievements ?? []), id] });
    playRain([achievement.emoji, "✨"], { title: `${achievement.emoji} ${achievement.label}`, subtitle: "Secret achievement found" }, `secret-${id}`);
    toast(`🤫 Secret found: ${achievement.label}`, { duration: 4000 });
    await createNotification(user.uid, NotificationType.ACHIEVEMENT_UNLOCKED, "Secret achievement!", achievement.label, "/profile?tab=achievements").catch(() => {});
  } catch {
    // Not fatal: they can find it again.
  } finally {
    pending.delete(id);
  }
}

/** True between 1am and 4am on the user's own clock. */
export function isWitchingHour(date = new Date()): boolean {
  const h = date.getHours();
  return h >= 1 && h < 4;
}

/** True between midnight and 4am. */
export function isAfterMidnight(date = new Date()): boolean {
  return date.getHours() < 4;
}

let taps: number[] = [];
/** Tap the logo seven times quickly: a proverb, and a secret. */
export function logoTap(now = Date.now()) {
  taps = [...taps.filter((t) => now - t < 3000), now];
  if (taps.length < 7) return;
  taps = [];
  toast(PROVERBS[Math.floor(Math.random() * PROVERBS.length)], { icon: "🪶", duration: 6000 });
  void unlockSecret("curious");
}

/** Creator earning milestones, celebrated once each the first time the creator sees them. */
export const EARNING_MILESTONES: readonly { kobo: number; title: string; subtitle: string }[] = [
  { kobo: 1, title: "Your first naira 💸", subtitle: "Someone paid for what you made. This is how it starts." },
  { kobo: 100_000, title: "₦1,000 earned", subtitle: "Your work is paying. Keep posting." },
  { kobo: 1_000_000, title: "₦10,000 earned", subtitle: "Readers are backing you with real money." },
  { kobo: 10_000_000, title: "₦100,000 earned", subtitle: "Six figures from your stories." },
  { kobo: 100_000_000, title: "₦1,000,000 earned 👑", subtitle: "A millionaire creator. Ìlé is proud." },
];

/** The highest milestone at or below `lifetimeKobo` (index), or -1. */
export function milestoneIndex(lifetimeKobo: number): number {
  let idx = -1;
  EARNING_MILESTONES.forEach((m, i) => { if (lifetimeKobo >= m.kobo) idx = i; });
  return idx;
}

/** Celebrate a newly reached earning milestone (once per milestone per device). */
export function celebrateEarnings(uid: string, lifetimeKobo: number) {
  const idx = milestoneIndex(lifetimeKobo);
  if (idx < 0) return;
  void unlockSecret("first-naira");
  const key = `earn-milestone-${uid}`;
  let seen = -1;
  try { seen = Number(localStorage.getItem(key) ?? "-1"); } catch { /* private mode */ }
  if (idx <= seen) return;
  try { localStorage.setItem(key, String(idx)); } catch { /* private mode */ }
  const m = EARNING_MILESTONES[idx];
  playRain(idx >= 3 ? ["💰", "👑", "🪙", "✨"] : ["💸", "🪙", "✨"], { title: m.title, subtitle: m.subtitle }, `earn-${idx}`);
}

/** Proverbs for the curious (the logo easter egg). */
export const PROVERBS = [
  "Ìwà lẹ̀wà: character is beauty.",
  "A river that forgets its source will dry up.",
  "Bí a bá ń gun ẹṣin, a máa ń wo ilẹ̀: even on horseback, watch the ground.",
  "However long the night, the dawn will break.",
  "Àgbà kì í wà lọ́jà kí orí ọmọ títún wọ́: elders don't stand by while things go wrong.",
  "The child who is not embraced by the village will burn it down to feel its warmth.",
  "Until the lion learns to write, every story will glorify the hunter. So write.",
];
