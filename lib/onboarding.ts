export const ONBOARDING_VERSION = 1;
export const ONBOARDING_EVENT = "ileotaku:start-tour";

export function shouldOfferTour(
  createdAt: string | null | undefined,
  completedVersion = 0,
  now = Date.now(),
) {
  if (completedVersion >= ONBOARDING_VERSION) return false;
  // Guests are never interrupted: a modal over a page someone opened from a shared link is the
  // fastest way to lose them. They can still start the tour from Help.
  if (createdAt == null) return false;
  const age = now - Date.parse(createdAt);
  return Number.isFinite(age) && age >= 0 && age <= 30 * 86400000;
}

export function replayOnboarding() {
  window.dispatchEvent(new Event(ONBOARDING_EVENT));
}

// Compatibility for existing Help links; all entry points open the same tour.
export const OPEN_ONBOARDING_EVENT = ONBOARDING_EVENT;
export const ONBOARDING_VISIBILITY_EVENT = "ileotaku:tour-visibility";
export function isRecentSignup(createdAt: string | null | undefined, now = Date.now()) {
  return createdAt != null && shouldOfferTour(createdAt, 0, now);
}
export function onboardingStorageKey(uid?: string) { return `ileotaku:tour:${uid ?? "guest"}`; }
