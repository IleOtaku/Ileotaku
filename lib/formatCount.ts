/** TikTok-style compact counts: 999, 1.2K, 12K, 120K, 1.2M, 1.2B. */
export function formatCount(value: number | undefined | null): string {
  const n = typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  const units: Array<[number, string]> = [[1e9, "B"], [1e6, "M"], [1e3, "K"]];
  for (const [size, suffix] of units) {
    if (n >= size) {
      const scaled = n / size;
      const text = scaled < 10 ? (Math.floor(scaled * 10) / 10).toFixed(1).replace(/\.0$/, "") : String(Math.floor(scaled));
      return `${text}${suffix}`;
    }
  }
  return String(n);
}
