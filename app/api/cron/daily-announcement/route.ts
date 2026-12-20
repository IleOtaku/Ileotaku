import "server-only";
import { adminDb } from "@/lib/server/firebaseAdmin";
import { runDailyBroadcast } from "@/lib/server/dailyBroadcast";
import { bearerMatches, verifyGithubWorkflow } from "@/lib/server/githubOidc";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Sends today's daily broadcast (lib/server/dailyBroadcast.ts). Called at 12:00 WAT by the free
 * GitHub Actions workflow `.github/workflows/daily-announcement.yml` (GitHub's signed OIDC token),
 * or manually with CRON_SECRET. Safe to call any number of times: each day sends once.
 */
export async function POST(request: Request) {
  const header = request.headers.get("authorization") ?? "", token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const allowed = bearerMatches(header, process.env.CRON_SECRET) || (!!token && await verifyGithubWorkflow(token, {
    repository: "IleOtaku/Ileotaku", workflow: "daily-announcement.yml", audience: "https://www.ileotaku.com",
  }));
  if (!allowed) return Response.json({ success: false }, { status: 401 });
  const result = await runDailyBroadcast(adminDb());
  // Counts only: this workflow's logs are public.
  return Response.json({ success: true, ...result }, { headers: { "Cache-Control": "no-store" } });
}
