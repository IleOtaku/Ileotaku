/** A valid star rating: 0.5 to 5 in half-star steps (the RatingWidget's StarInput range). */
export function isValidRating(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0.5 && value <= 5 && Number.isInteger(value * 2);
}

/** Public rating rollup: average of the valid ratings only, to 2 dp. Invalid values (e.g. a
 * forged 1,000,000) are ignored rather than allowed to skew a title's average. */
export function ratingRollup(values: unknown[]): { averageRating: number; ratingCount: number } {
  const valid = values.filter(isValidRating);
  return {
    averageRating: valid.length ? Math.round((valid.reduce((s, v) => s + v, 0) / valid.length) * 100) / 100 : 0,
    ratingCount: valid.length,
  };
}
