export const ONBOARDING_VERSION = 1;
export const ONBOARDING_EVENT = "ileotaku:start-tour";

export function shouldOfferTour(
  createdAt: string | null | undefined,
  completedVersion = 0,
  now = Date.now(),
) {
  if (completedVersion >= ONBOARDING_VERSION) return false;
  if (createdAt == null) return true; // first-time guest
  const age = now - Date.parse(createdAt);
  return Number.isFinite(age) && age >= 0 && age <= 30 * 86400000;
}

export function replayOnboarding() {
  window.dispatchEvent(new Event(ONBOARDING_EVENT));
}
