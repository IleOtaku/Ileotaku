import "server-only";
import { adminDb } from "@/lib/server/firebaseAdmin";
import { bearerMatches, verifyGithubWorkflow } from "@/lib/server/githubOidc";
import { releaseDue } from "@/lib/server/scheduledMessages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Delivers due scheduled DMs. Called every few minutes by the free GitHub Actions workflow
 * `.github/workflows/scheduled-messages.yml` (authenticated with GitHub's signed OIDC token),
 * or manually with CRON_SECRET. Opening the app also releases anything due, so this is a backstop.
 */
export async function POST(request: Request) {
  const header = request.headers.get("authorization") ?? "", token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const allowed = bearerMatches(header, process.env.CRON_SECRET) || (!!token && await verifyGithubWorkflow(token, {
    repository: "IleOtaku/Ileotaku", workflow: "scheduled-messages.yml", audience: "https://www.ileotaku.com",
  }));
  if (!allowed) return Response.json({ success: false }, { status: 401 });
  const sent = await releaseDue(adminDb());
  return Response.json({ success: true, sent }, { headers: { "Cache-Control": "no-store" } });
}
