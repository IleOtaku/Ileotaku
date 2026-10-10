/** Case- and accent-insensitive admin search across several record fields.
 * Terms may appear in different fields: "dagonet isaac" matches title+author.
 * Kept separate from React so moderation search can be regression-tested. */
export function matchesAdminSearch(
  query: string,
  ...fields: Array<string | number | string[] | null | undefined>
): boolean {
  const normalize = (value: string) =>
    value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().trim();
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const haystack = normalize(fields.map(field =>
    Array.isArray(field) ? field.join(" ") : String(field ?? ""),
  ).join(" "));
  return terms.every(term => haystack.includes(term));
}
