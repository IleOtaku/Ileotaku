import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const TENOR_BASE = "https://tenor.googleapis.com/v2";

interface TenorMediaFormat { url: string; dims: [number, number] }
interface TenorResult {
  id: string;
  content_description: string;
  media_formats: { gif?: TenorMediaFormat; tinygif?: TenorMediaFormat; nanogif?: TenorMediaFormat };
}

/**
 * GET [?q=search] → GIFs from Tenor (featured when there's no search). The key stays on the server
 * (TENOR_API_KEY; NEXT_PUBLIC_TENOR_API_KEY is accepted for older deployments), and a missing or
 * rejected key is reported as such instead of looking like "no results".
 */
export async function GET(request: Request) {
  const key = process.env.TENOR_API_KEY || process.env.NEXT_PUBLIC_TENOR_API_KEY;
  if (!key) {
    return NextResponse.json({ success: false, reason: "not_configured", message: "GIFs aren't set up yet." }, { status: 503 });
  }
  const q = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 100);
  const params = new URLSearchParams({ key, client_key: "ileotaku", limit: "24", media_filter: "gif,tinygif,nanogif", contentfilter: "medium" });
  if (q) params.set("q", q);
  try {
    const res = await fetch(`${TENOR_BASE}/${q ? "search" : "featured"}?${params}`, { signal: AbortSignal.timeout(8000), cache: "no-store" });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string; details?: Array<{ reason?: string }> } };
      const rejected = res.status === 400 || res.status === 401 || res.status === 403;
      console.error("[gifs] Tenor responded", res.status, body.error?.message);
      return NextResponse.json(
        { success: false, reason: rejected ? "key_rejected" : "upstream", message: rejected ? "The GIF service rejected our API key." : "GIFs are unavailable right now." },
        { status: 502 },
      );
    }
    const data = (await res.json()) as { results?: TenorResult[] };
    const gifs = (data.results ?? []).flatMap((r) => {
      const full = r.media_formats.gif;
      const preview = r.media_formats.tinygif ?? r.media_formats.nanogif ?? full;
      if (!full || !preview) return [];
      return [{ id: r.id, previewUrl: preview.url, fullUrl: full.url, width: full.dims[0], height: full.dims[1], description: r.content_description }];
    });
    return NextResponse.json({ success: true, gifs }, { headers: { "Cache-Control": "public, max-age=300" } });
  } catch {
    return NextResponse.json({ success: false, reason: "upstream", message: "GIFs are unavailable right now." }, { status: 502 });
  }
}
