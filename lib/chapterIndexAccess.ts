/** Access decision for creator chapter endpoints.
 * Public non-R chapter indexes are metadata only and require no login.
 * R-rated indexes and ALL requests for full chapter bodies check a Firebase identity when provided, then enforce age/payment rules
 * downstream. Public/free full-text requests can still be anonymous.
 */
export function shouldCheckViewerToken(
  chapterId: string | null,
  ageRating: unknown,
): boolean {
  return chapterId !== null || ageRating === "R";
}
