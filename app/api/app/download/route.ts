import { getAndroidRelease } from "@/lib/server/appReleases";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  try {
    const release = await getAndroidRelease();
    if (release) return new Response(null, { status: 307, headers: { ...headers, Location: release.downloadUrl } });
  } catch { /* Show the download page rather than an internal error or a stale APK. */ }
  return new Response(null, { status: 303, headers: { ...headers, Location: new URL("/download-app?unavailable=1", request.url).href } });
}
