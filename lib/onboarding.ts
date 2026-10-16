export const ONBOARDING_VERSION = 1;
export const OPEN_ONBOARDING_EVENT = "ileotaku:open-onboarding";
export const ONBOARDING_VISIBILITY_EVENT = "ileotaku:onboarding-visible";
export const ONBOARDING_RECENT_DAYS = 30;
export function onboardingStorageKey(uid?: string): string { return `ileotaku:onboarding:v${ONBOARDING_VERSION}:${uid ?? "guest"}`; }
export function isRecentSignup(createdAt: string | undefined, now = Date.now()): boolean {
  const created = Date.parse(createdAt ?? "");
  return Number.isFinite(created) && created <= now && now - created <= ONBOARDING_RECENT_DAYS * 86_400_000;
}
