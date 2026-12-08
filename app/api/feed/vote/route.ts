import { guardRate } from "@/lib/server/antiCheat";
import "server-only";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";

/** The browser chooses a poll option, never the voter's identity or its
 * tally. All counts and voter lists are computed server-side transactionally. */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    await guardRate(caller.uid, "vote", "feed/vote");
    const body = await request.json().catch(() => ({})) as { postId?: unknown; optionIndex?: unknown };
    const optionIndex = body.optionIndex;
    if (typeof body.postId !== "string" || !/^[\w-]{1,160}$/.test(body.postId)
      || typeof optionIndex !== "number" || !Number.isInteger(optionIndex))
      throw new HttpError(400, "Invalid poll choice.");
    const ref = adminDb().collection("creatorFeed").doc(body.postId);
    const result = await adminDb().runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new HttpError(404, "Poll not found.");
      const post = snap.data()!;
      if (post.type !== "poll" || !Array.isArray(post.options) ||
          post.options.length < 2 || post.options.length > 20 ||
          optionIndex < 0 || optionIndex >= post.options.length)
        throw new HttpError(400, "Invalid poll choice.");
      // Invalid/unknown expiry is not a free pass to extend a closed poll.
      if (post.expiresAt) {
        const expiresAt = Date.parse(String(post.expiresAt));
        if (!Number.isFinite(expiresAt) || expiresAt <= Date.now())
          throw new HttpError(409, "Poll has ended.");
      }
      if (caller.profile.isBanned === true || caller.profile.isSuspended === true)
        throw new HttpError(403, "Account cannot vote.");
      const options = (post.options as Array<{ text?: string; votes?: number; votedBy?: string[] }>).map((option, i) => {
        const voters = Array.isArray(option.votedBy)
          ? [...new Set(option.votedBy.filter((v): v is string => typeof v === "string" && v !== caller.uid))]
          : [];
        if (i === optionIndex) voters.push(caller.uid);
        return { ...option, votedBy: voters, votes: voters.length };
      });
      tx.update(ref, { options });
      return { options: options.map(o => ({ votes: o.votes })) };
    });
    return Response.json({ success: true, ...result }, { headers: { "Cache-Control": "no-store" } });
  });
}
