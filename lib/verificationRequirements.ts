/** Shared policy; all evidence is loaded and checked again by the server. */
export const VERIFICATION_MIN_ACCOUNT_DAYS = 7;
export const VERIFICATION_REAPPLY_DAYS = 7;
export const VERIFICATION_MIN_REASON = 100;
export const VERIFICATION_CATEGORIES = ["Content Creator", "Writer", "Artist", "Musician", "Brand", "Other"] as const;
const DAY = 86_400_000;

export interface VerificationCheck {
  id: string;
  label: string;
  met: boolean;
  href?: string;
}
export interface VerificationEligibility {
  checks: VerificationCheck[];
  canApply: boolean;
  accountAgeDays: number;
  mediaPosts: number;
  publishedWorks: number;
  reapplyAt: string | null;
}
export interface VerificationEvidence {
  profile: Record<string, unknown>;
  authCreatedAt: string;
  emailVerified: boolean;
  mediaPosts: number;
  publishedWorks: number;
  application: { status?: string; reviewedAt?: string } | null;
}

export function isPortfolioUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !!url.hostname && !url.username && !url.password;
  } catch { return false; }
}

export function evaluateVerificationRequirements(evidence: VerificationEvidence, now = Date.now()): VerificationEligibility {
  const p = evidence.profile;
  const created = Date.parse(evidence.authCreatedAt);
  const age = Number.isFinite(created) ? Math.max(0, Math.floor((now - created) / DAY)) : 0;
  const reviewed = evidence.application?.status === "rejected" ? Date.parse(evidence.application.reviewedAt ?? "") : NaN;
  const retry = Number.isFinite(reviewed) ? reviewed + VERIFICATION_REAPPLY_DAYS * DAY : 0;
  const suspension = typeof p.suspendedUntil === "string" ? Date.parse(p.suspendedUntil) : 0;
  const profileComplete = typeof p.handle === "string" && p.handle.trim().length >= 3
    && typeof p.displayName === "string" && p.displayName.trim().length >= 2
    && typeof p.bio === "string" && p.bio.trim().length >= 30
    && typeof p.photoURL === "string" && isPortfolioUrl(p.photoURL);
  const checks: VerificationCheck[] = [
    { id: "account", label: "Active creator or publisher account", met: (p.isCreator === true || p.isPublisher === true) && p.creatorAccessRevoked !== true, href: "/creator" },
    { id: "age", label: `Account at least 7 days old (${age}/7 days)`, met: age >= VERIFICATION_MIN_ACCOUNT_DAYS },
    { id: "email", label: "Verified email address", met: evidence.emailVerified },
    { id: "profile", label: "Name, @username, profile photo, and bio of at least 30 characters", met: profileComplete, href: "/profile?tab=settings" },
    { id: "work", label: `1 approved published work or 3 public media posts (${evidence.publishedWorks} works, ${evidence.mediaPosts} posts)`, met: evidence.publishedWorks >= 1 || evidence.mediaPosts >= 3, href: "/creator" },
    { id: "standing", label: "No active ban or suspension", met: p.isBanned !== true && !(suspension > now) },
    { id: "cooldown", label: retry > now ? `Reapply from ${new Date(retry).toISOString().slice(0, 10)}` : "7-day wait after a rejection completed", met: retry <= now },
  ];
  const alreadyVerified = p.isVerified === true && (p.verifiedType === "creator" || p.verifiedType === "publisher");
  return { checks, canApply: checks.every(c => c.met) && evidence.application?.status !== "pending" && !alreadyVerified,
    accountAgeDays: age, mediaPosts: evidence.mediaPosts, publishedWorks: evidence.publishedWorks,
    reapplyAt: retry > now ? new Date(retry).toISOString() : null };
}

export function parseVerificationSubmission(body: Record<string, unknown>) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid application.");
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (reason.length < VERIFICATION_MIN_REASON || reason.length > 2000)
    throw new Error("Explain your original work in 100–2,000 characters.");
  if (!VERIFICATION_CATEGORIES.includes(body.category as typeof VERIFICATION_CATEGORIES[number]))
    throw new Error("Choose a verification category.");
  if (!Array.isArray(body.links) || body.links.length < 1 || body.links.length > 3
    || body.links.some(l => typeof l !== "string" || l.length > 2048 || !isPortfolioUrl(l.trim())))
    throw new Error("Add 1–3 valid links to your original work or portfolio.");
  if (body.originalWorkConfirmed !== true) throw new Error("Confirm that you created or hold the rights to your submitted work.");
  return { reason, category: body.category as typeof VERIFICATION_CATEGORIES[number],
    links: [...new Set((body.links as string[]).map(l => l.trim()))], originalWorkConfirmed: true };
}
