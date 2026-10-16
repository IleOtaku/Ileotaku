/** Preserve independent subscriptions when creator privileges are removed. */
export function readerAccountPatch(
  profile: Record<string, unknown>,
  now = Date.now(),
) {
  const creatorBadge =
    profile.verifiedType === "creator" ||
    profile.verifiedType === "publisher" ||
    profile.isPublisher === true;
  const hasWhiteBadge =
    Date.parse(String(profile.verificationExpiresAt ?? "")) > now;
  const isVerified = creatorBadge
    ? profile.isPlatinum === true || hasWhiteBadge
    : profile.isVerified === true;
  return {
    isCreator: false,
    isPublisher: false,
    role: "reader" as const,
    creatorAccessRevoked: true,
    isVerified,
    verified: false,
    verifiedType: null,
  };
}
