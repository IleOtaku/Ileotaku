/** Shared policy; account age and activity are supplied by the server, never the applicant. */
export const VERIFICATION_MIN_AGE_DAYS = 7;
export const VERIFICATION_REAPPLY_DAYS = 7;
export const VERIFICATION_CATEGORIES = [
  "Content Creator",
  "Writer",
  "Artist",
  "Musician",
  "Brand",
  "Other",
] as const;

export interface EligibilityCheck {
  id: string;
  label: string;
  met: boolean;
  detail?: string;
}

export interface VerificationEligibility {
  eligible: boolean;
  checks: EligibilityCheck[];
  retryAt?: string;
}

export interface VerificationEvidence {
  createdAt: string;
  emailVerified: boolean;
  publicPosts: number;
  activeDays: number;
  publishedWorks: number;
}

export function evaluateVerificationEligibility(
  profile: Record<string, unknown>,
  evidence: VerificationEvidence,
  application: { status?: string; reviewedAt?: string } | null,
  now = Date.now(),
): VerificationEligibility {
  const age = now - Date.parse(evidence.createdAt);
  const retryMs =
    application?.status === "rejected"
      ? Date.parse(application.reviewedAt ?? "") +
        VERIFICATION_REAPPLY_DAYS * 86400000
      : NaN;
  const retryAt =
    Number.isFinite(retryMs) && retryMs > now
      ? new Date(retryMs).toISOString()
      : undefined;
  const suspendedUntil = Date.parse(String(profile.suspendedUntil ?? ""));
  const checks: EligibilityCheck[] = [
    {
      id: "creator",
      label: "Active creator or publisher account",
      met:
        (profile.isCreator === true || profile.isPublisher === true) &&
        profile.creatorAccessRevoked !== true,
    },
    {
      id: "profile",
      label: "Username, profile photo, and a bio of at least 20 characters",
      met:
        /^[\w]{3,20}$/.test(String(profile.handle ?? "")) &&
        /^https?:\/\//.test(String(profile.photoURL ?? "")) &&
        String(profile.bio ?? "").trim().length >= 20,
    },
    {
      id: "email",
      label: "Verified email address",
      met: evidence.emailVerified,
    },
    {
      id: "age",
      label: "Account at least 7 days old",
      met: Number.isFinite(age) && age >= VERIFICATION_MIN_AGE_DAYS * 86400000,
    },
    {
      id: "work",
      label: "1 published work, or 3 public posts across at least 2 days",
      met:
        evidence.publishedWorks >= 1 ||
        (evidence.publicPosts >= 3 && evidence.activeDays >= 2),
      detail: `${evidence.publishedWorks} published works · ${evidence.publicPosts} public posts · ${evidence.activeDays} active days`,
    },
    {
      id: "standing",
      label: "Account in good standing",
      met:
        profile.isBanned !== true &&
        profile.isSuspended !== true &&
        !(suspendedUntil > now),
    },
    {
      id: "review",
      label: "No pending application; 7 days since any rejection",
      met: application?.status !== "pending" && !retryAt,
      ...(retryAt
        ? {
            detail: `Reapply from ${new Date(retryAt).toLocaleDateString("en-GB", { timeZone: "UTC" })}`,
          }
        : {}),
    },
  ];
  return {
    eligible: checks.every((check) => check.met),
    checks,
    ...(retryAt ? { retryAt } : {}),
  };
}

export function validateVerificationSubmission(input: {
  reason?: unknown;
  links?: unknown;
  category?: unknown;
}) {
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < 50 || reason.length > 1500)
    throw new Error(
      "Please write between 50 and 1,500 characters about your work.",
    );
  if (
    !VERIFICATION_CATEGORIES.includes(
      input.category as (typeof VERIFICATION_CATEGORIES)[number],
    )
  )
    throw new Error("Choose a valid creator category.");
  if (
    !Array.isArray(input.links) ||
    input.links.length < 1 ||
    input.links.length > 3
  )
    throw new Error("Add 1–3 links to your original work or portfolio.");
  const links = [
    ...new Set(
      input.links.map((link) => {
        if (typeof link !== "string" || link.length > 500)
          throw new Error("Each portfolio link must be a valid web address.");
        let url: URL;
        try {
          url = new URL(link.trim());
        } catch {
          throw new Error(
            "Portfolio links must start with https:// or http://.",
          );
        }
        if (
          !["https:", "http:"].includes(url.protocol) ||
          url.username ||
          url.password
        )
          throw new Error("Use public http:// or https:// portfolio links.");
        return url.href;
      }),
    ),
  ];
  return {
    reason,
    links,
    category: input.category as (typeof VERIFICATION_CATEGORIES)[number],
  };
}
