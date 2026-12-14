/**
 * Anti-cheat: how the server decides someone is exploiting the app, and what happens next.
 *
 *  1. Sensitive routes report SIGNALS (lib/server/antiCheat.ts recordSignal): automated
 *     rapid-fire requests, requests the real app never sends (a tampered client), attempts to
 *     claim someone else's payment or underpay, economy exploits.
 *  2. Each signal has a weight. The score is the sum of the last SCORE_WINDOW_DAYS of signals.
 *  3. At WARN_AT the person gets a warning (at most once a day). At HOLD_AT, or on any CRITICAL
 *     signal, the account is put ON HOLD automatically: suspended (no posting, messaging or
 *     spending), and a case goes to the admins.
 *  4. An admin reviews the case: BAN (permanent), or CLEAR it as a false positive, which lifts the
 *     hold, resets the score and tells the person sorry, carry on.
 *
 * Staff accounts (admins, the founder) are never held automatically; their signals still open a
 * case so another admin can look.
 *
 * Pure and client-safe.
 */

export type SignalKind = "rate_abuse" | "tampered_request" | "economy_exploit" | "payment_fraud" | "admin_flag";

export const SIGNALS: Record<SignalKind, { weight: number; critical?: boolean; label: string }> = {
  rate_abuse: { weight: 10, label: "Automated or rapid-fire requests" },
  tampered_request: { weight: 20, label: "Sent something the real app never sends (tampered client)" },
  economy_exploit: { weight: 40, label: "Tried to exploit coins, gifts or prices" },
  payment_fraud: { weight: 100, critical: true, label: "Tried to claim someone else's payment or underpay" },
  admin_flag: { weight: 100, critical: true, label: "Flagged by an admin" },
};

export const WARN_AT = 30;
export const HOLD_AT = 100;
export const SCORE_WINDOW_DAYS = 7;
export const MAX_EVENTS = 50;
/** How long an automatic hold lasts if nobody reviews it (it stays until an admin acts, but the
 * suspension needs an end date; admins see the case long before this). */
export const HOLD_DAYS = 30;
export const WARN_COOLDOWN_HOURS = 24;

export interface CheatEvent {
  at: string;
  kind: SignalKind;
  weight: number;
  route: string;
  detail?: string;
}

export interface CheatHold { caseId: string; since: string; reason: string }

export function isSignalKind(value: unknown): value is SignalKind {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(SIGNALS, value);
}

/** Sum of signal weights inside the window. */
export function scoreOf(events: readonly CheatEvent[] | undefined, now = Date.now()): number {
  const since = now - SCORE_WINDOW_DAYS * 86_400_000;
  return (events ?? []).reduce((sum, e) => (Date.parse(e.at) >= since ? sum + (Number(e.weight) || 0) : sum), 0);
}

export type CheatDecision = "none" | "warn" | "hold";

/**
 * What a new signal leads to. `onHold` accounts just add evidence to their open case.
 * `staff` accounts are never held or warned automatically, but still reach a case.
 */
export function decide(input: {
  score: number;
  critical: boolean;
  onHold: boolean;
  staff: boolean;
  warnedAt?: string | null;
  now?: number;
}): CheatDecision | "evidence" | "staff_case" {
  const now = input.now ?? Date.now();
  if (input.onHold) return "evidence";
  if (input.critical || input.score >= HOLD_AT) return input.staff ? "staff_case" : "hold";
  if (input.score >= WARN_AT && !input.staff) {
    const last = input.warnedAt ? Date.parse(input.warnedAt) : NaN;
    if (!Number.isFinite(last) || now - last >= WARN_COOLDOWN_HOURS * 3_600_000) return "warn";
  }
  return "none";
}

/** Is this account on an anti-cheat hold (spending and creating blocked until an admin reviews)? */
export function onCheatHold(profile: { antiCheatHold?: unknown } | null | undefined): boolean {
  const hold = profile?.antiCheatHold as Partial<CheatHold> | null | undefined;
  return !!hold && typeof hold.caseId === "string" && hold.caseId.length > 0;
}

export const HOLD_MESSAGE =
  "Your account is on hold while our team reviews some unusual activity. If it was a mistake, you'll be back to normal as soon as it's checked.";

/** Rate limits per action: [requests, window in seconds]. Far above what a person can do by hand. */
export const RATE_LIMITS = {
  engage: [240, 60],
  gift: [30, 60],
  buy: [15, 60],
  unlock: [40, 60],
  tip: [20, 60],
  vote: [60, 60],
  repost: [30, 60],
  flair: [30, 60],
  submit: [10, 3600],
  upload: [60, 60],
} as const satisfies Record<string, readonly [number, number]>;
export type RateBucket = keyof typeof RATE_LIMITS;
