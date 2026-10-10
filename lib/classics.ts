/** Gutendex search, restricted to English/French books by authors who died before 1956. */
export interface ClassicAuthor { name: string; birth_year: number | null; death_year: number | null }
export interface ClassicBook {
  id: number; title: string; authors: ClassicAuthor[]; languages: string[];
  subjects: string[]; formats: Record<string, string>; copyright: boolean | null; download_count: number;
}
interface Page { next: string | null; results: ClassicBook[] }
// Set this to an accessible self-hosted Gutendex API when the shared
// gutendex.com service returns 403. Never use an arbitrary untrusted URL.
const ROOT = (process.env.NEXT_PUBLIC_GUTENDEX_API_ORIGIN || "https://gutendex.com").replace(/\/$/, "");
const ORIGIN = new URL(ROOT).origin;

export function isEligibleClassic(book: ClassicBook): boolean {
  return book.copyright === false && book.authors.length > 0 &&
    book.authors.every((a) => a.death_year !== null && Number.isInteger(a.death_year) && a.death_year < 1956) &&
    book.languages.length > 0 && book.languages.every((l) => l === "en" || l === "fr");
}
async function load(url: string): Promise<Page> {
  const u = new URL(url, ROOT);
  if (u.origin !== ORIGIN || (u.pathname !== "/books" && u.pathname !== "/books/")) throw new Error("Invalid Gutendex URL");
  const response = await fetch(u.toString(), { next: { revalidate: 3600 } });
  if (!response.ok) throw new Error("Gutendex request failed: " + response.status);
  return response.json() as Promise<Page>;
}
async function listBooks(search: string | undefined, count: number): Promise<ClassicBook[]> {
  const qs = new URLSearchParams({ languages: "en,fr", copyright: "false", sort: "popular" });
  if (search?.trim()) qs.set("search", search.trim());
  const found: ClassicBook[] = [];
  let next: string | null = ROOT + "/books?" + qs.toString();
  for (let page = 0; next && page < 24 && found.length < count; page++) {
    const response = await load(next);
    found.push(...response.results.filter(isEligibleClassic).slice(0, count - found.length));
    next = response.next;
  }
  return found;
}
export function searchClassics(search: string, count = 20): Promise<ClassicBook[]> {
  return listBooks(search, Math.max(1, Math.min(100, count)));
}
export function getPopularClassics(count = 50): Promise<ClassicBook[]> {
  return listBooks(undefined, Math.max(1, Math.min(100, count)));
}
export async function getClassic(id: number): Promise<ClassicBook | null> {
  if (!Number.isSafeInteger(id) || id < 1) return null;
  const response = await fetch(ROOT + "/books/" + id, { next: { revalidate: 3600 } });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Gutendex request failed: " + response.status);
  const book = await response.json() as ClassicBook;
  return isEligibleClassic(book) ? book : null;
}
