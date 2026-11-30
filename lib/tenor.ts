/** DM Feature Overhaul (Part A): Tenor GIF search for the DM composer's GIF picker. Uses Tenor's
 * public v2 search API directly from the client — no server round-trip needed, same as how this
 * app already calls other public third-party APIs (manga sources) straight from the browser. */

export interface TenorGif {
  id: string;
  /** A modestly-sized preview GIF for the results grid. */
  previewUrl: string;
  /** The full-quality GIF actually sent/rendered in the chat. */
  fullUrl: string;
  width: number;
  height: number;
  description: string;
}

export class GifServiceError extends Error {
  constructor(public reason: "not_configured" | "key_rejected" | "upstream", message: string) {
    super(message);
  }
}

/** GIFs from Tenor through our own /api/gifs (featured when the query is empty). Throws GifServiceError
 * when the service isn't set up or is failing, so the picker can say so instead of showing nothing. */
export async function searchGifs(query: string): Promise<TenorGif[]> {
  const trimmed = query.trim();
  const res = await fetch(`/api/gifs${trimmed ? `?q=${encodeURIComponent(trimmed)}` : ""}`).catch(() => null);
  if (!res) throw new GifServiceError("upstream", "GIFs are unavailable right now.");
  const data = (await res.json().catch(() => ({}))) as { gifs?: TenorGif[]; reason?: GifServiceError["reason"]; message?: string };
  if (!res.ok) throw new GifServiceError(data.reason ?? "upstream", data.message ?? "GIFs are unavailable right now.");
  return data.gifs ?? [];
}
