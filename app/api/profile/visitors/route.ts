import { platinumActiveNow } from "@/lib/earlyAccess";
import { Timestamp } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { pushNotice } from "@/lib/server/noticePush";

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
    // Who viewed your profile is a Platinum perk: free accounts get the count and the times, with
    // every name locked, so they can see the interest without seeing who.
    if (!platinumActiveNow(caller.profile)) {
      const visitors = latest.docs.map((entry, i) => ({
        visitorUid: `locked-${i}`, visitedAt: iso(entry.data().visitedAt), isAnonymous: false, locked: true,
      }));
      return Response.json({ visitors, weeklyCount: week.size, revealActive: false, locked: true },
        { headers: { "Cache-Control": "private, no-store" } });
    }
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
    return Response.json({ visitors, weeklyCount: week.size, revealActive, locked: false },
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
    const isAnonymous = hide && platinumActiveNow(caller.profile);
    const ref = db.collection("profileVisits").doc(body.profileUid).collection("visitors").doc(caller.uid);
    const previous = await ref.get();
    const recent = previous.exists ? new Date(iso(previous.data()?.visitedAt)).getTime() : 0;
    await ref.set({
      visitorUid: caller.uid, visitedAt: Timestamp.now(), isAnonymous,
    });
    if (!recent || Date.now()-recent>3600000) {
      // A free account isn't told who it was (that's Platinum's "who viewed your profile").
      const ownerIsMember = platinumActiveNow(target.data());
      const notificationBody = isAnonymous ? "Someone viewed your profile."
        : !ownerIsMember ? "Someone viewed your profile. See who with Platinum."
        : `${String(caller.profile.displayName ?? "Someone")} viewed your profile`;
      const notice = {
        type: "PROFILE_VISIT",
        title: "New profile visitor",
        body: notificationBody,
        actionURL: !isAnonymous && !ownerIsMember ? "/pricing" : "/profile", isRead: false, createdAt: new Date().toISOString(),
      };
      const noticeRef = await db.collection("users").doc(body.profileUid).collection("notifications").add(notice);
      await pushNotice(body.profileUid, noticeRef.id, notice);
      // Preserve the original event's optional push notification without
      // exposing any recipient FCM tokens or masked visitor IDs to the client.
      const targetProfile = target.data()!;
      if (targetProfile.notificationPreferences?.profileVisit !== false) {
        const tokens = Array.isArray(targetProfile.fcmTokens)
          ? targetProfile.fcmTokens.filter((token: unknown): token is string =>
              typeof token === "string" && token.length > 12).slice(0, 8) : [];
        if (tokens.length) {
          await getMessaging().sendEachForMulticast({
            tokens, notification: { title: "New profile visitor", body: notificationBody },
            data: { url: "/profile", type: "PROFILE_VISIT" },
            webpush: { fcmOptions: { link: "/profile" } },
          }).catch(error => console.error("[profile visitor push]", error));
        }
      }
    }
    return Response.json({ success: true });
  });
}
