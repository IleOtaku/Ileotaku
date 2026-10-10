import { Timestamp } from "firebase-admin/firestore";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";
const validUid = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,150}$/.test(v);
function iso(value: unknown): string {
  if (value && typeof value === "object" && "toDate" in value)
    return (value as { toDate: () => Date }).toDate().toISOString();
  return typeof value === "string" ? value : new Date().toISOString();
}

/** The raw visitor document IDs are private; only the backend knows anonymous visitors. */
export async function GET(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const db = adminDb();
    const base = db.collection("profileVisits").doc(caller.uid).collection("visitors");
    const [latest, week, reveal] = await Promise.all([
      base.orderBy("visitedAt", "desc").limit(10).get(),
      base.where("visitedAt", ">=", Timestamp.fromMillis(Date.now()-7*24*3600*1000)).get(),
      db.collection("users").doc(caller.uid).collection("revealedVisitors").doc(caller.uid).get(),
    ]);
    const until = reveal.exists && typeof reveal.data()?.expiresAt === "string"
      ? new Date(reveal.data()!.expiresAt).getTime() : 0;
    const revealActive = Number.isFinite(until) && until > Date.now();
    let hiddenIndex = 0;
    const visitors = latest.docs.map((entry, i) => {
      const row = entry.data();
      const anonymous = row.isAnonymous === true;
      const canReveal = anonymous && revealActive && hiddenIndex < 3;
      if (anonymous) hiddenIndex++;
      return {
        visitorUid: anonymous && !canReveal ? `anonymous-${i}` : entry.id,
        visitedAt: iso(row.visitedAt),
        isAnonymous: anonymous,
      };
    });
    return Response.json({ visitors, weeklyCount: week.size, revealActive },
      { headers: { "Cache-Control": "private, no-store" } });
  });
}

/** Each visit is attributed to the verified token, never a userId supplied by a caller. */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const body = (await request.json().catch(() => ({}))) as { profileUid?: string };
    if (!validUid(body.profileUid)) throw new HttpError(400, "Invalid profile.");
    if (body.profileUid === caller.uid) return Response.json({ success: true });
    const db = adminDb();
    const target = await db.collection("users").doc(body.profileUid).get();
    if (!target.exists) throw new HttpError(404, "Profile not found.");
    const hide = caller.profile.hideProfileVisits === true;
    const expiry = typeof caller.profile.platinumUntil === "string"
      ? new Date(caller.profile.platinumUntil).getTime() : 0;
    const isAnonymous = hide && caller.profile.isPlatinum === true &&
      (caller.profile.isAdmin === true || caller.profile.isFounder === true || expiry > Date.now());
    const ref = db.collection("profileVisits").doc(body.profileUid).collection("visitors").doc(caller.uid);
    const previous = await ref.get();
    const recent = previous.exists ? new Date(iso(previous.data()?.visitedAt)).getTime() : 0;
    await ref.set({
      visitorUid: caller.uid, visitedAt: Timestamp.now(), isAnonymous,
    });
    if (!recent || Date.now()-recent>3600000) {
      await db.collection("users").doc(body.profileUid).collection("notifications").add({
        type: "PROFILE_VISIT",
        title: "New profile visitor",
        body: isAnonymous ? "Someone viewed your profile 👁" :
          `${String(caller.profile.displayName ?? "Someone")} viewed your profile`,
        actionURL: "/profile", isRead: false, createdAt: new Date().toISOString(),
      });
    }
    return Response.json({ success: true });
  });
}
