/** Access decision for creator chapter endpoints.
 * Public non-R chapter indexes are metadata only and require no login.
 * R-rated indexes and ALL requests for full chapter bodies must validate a
 * Firebase identity when supplied, then enforce age/payment rules downstream.
 */
export function chapterRequestRequiresToken(
  chapterId: string | null,
  ageRating: unknown,
): boolean {
  return chapterId !== null || ageRating === "R";
}
