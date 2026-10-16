/** A downgrade keeps content, balances, purchases, and paid membership intact. */
export function readerAccountPatch(profile: Record<string, unknown>, reason: string, now: string) {
  const professionalBadge = profile.verifiedType === "creator" || profile.verifiedType === "publisher" || (profile.isPublisher === true && profile.isVerified === true);
  return {
    role: "reader" as const, isCreator: false, isPublisher: false, verified: false, foundingCreator: false,
    creatorAccessRevoked: true, creatorAccessReason: reason, creatorAccessChangedAt: now,
    ...(professionalBadge ? { isVerified: false, verifiedType: null, verificationExpiresAt: null } : {}),
    updatedAt: now,
  };
}
