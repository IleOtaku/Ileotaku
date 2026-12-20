import { doc, getDoc, type Unsubscribe } from "firebase/firestore";
import { logError } from "./errorLogger";
import { auth, db } from "./firebase";

export interface ProfileVisitor {
  visitorUid: string;
  visitedAt: string;
  isAnonymous: boolean;
  /** Free accounts: the visit is real but who it was is a Platinum perk. */
  locked?: boolean;
}

async function authorizedVisitorRequest<T>(
  method: "GET" | "POST",
  profileUid?: string
): Promise<T> {
  const current = auth.currentUser;
  if (!current) throw new Error("Sign in to view profile visitors.");
  const token = await current.getIdToken();
  const response = await fetch("/api/profile/visitors", {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    ...(method === "POST" ? { body: JSON.stringify({ profileUid }) } : {}),
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Unable to load profile visitors.");
  return response.json() as Promise<T>;
}

interface VisitorsResponse {
  visitors: ProfileVisitor[];
  weeklyCount: number;
  revealActive: boolean;
}

/** Server controls all visitor identity reads and writes; raw doc IDs are private. */
export async function recordVisit(visitorUid: string, profileUid: string): Promise<void> {
  if (visitorUid === profileUid || auth.currentUser?.uid !== visitorUid) return;
  try {
    await authorizedVisitorRequest("POST", profileUid);
  } catch (error) {
    await logError(error, { operation: "profileVisits.recordVisit", visitorUid, profileUid });
  }
}

export async function getRecentVisitors(profileUid: string, viewerUid: string): Promise<ProfileVisitor[]> {
  if (profileUid !== viewerUid) return [];
  try { return (await authorizedVisitorRequest<VisitorsResponse>("GET")).visitors; }
  catch { return []; }
}
export async function getVisitorCount(profileUid: string): Promise<number> {
  if (auth.currentUser?.uid !== profileUid) return 0;
  try { return (await authorizedVisitorRequest<VisitorsResponse>("GET")).weeklyCount; }
  catch { return 0; }
}

/** Poll the authenticated backend; no Firestore subscription can reveal raw anonymous IDs. */
export function subscribeToVisitors(profileUid: string, callback: (visitors: ProfileVisitor[]) => void): Unsubscribe {
  let active = true, previous = "";
  const load = async () => {
    if (auth.currentUser?.uid !== profileUid) return;
    try {
      const visitors = (await authorizedVisitorRequest<VisitorsResponse>("GET")).visitors;
      const hash = JSON.stringify(visitors);
      if (active && hash !== previous) { previous = hash; callback(visitors); }
    } catch { if (active && previous === "") callback([]); }
  };
  void load();
  const poll = setInterval(() => { void load(); }, 10000);
  return () => { active = false; clearInterval(poll); };
}

export interface RevealResult {
  success: boolean;
  message?: string;
}

/** Paid visitor reveal is issued by the authenticated server, never minted by the client. */
export async function purchaseVisitorReveal(uid: string, profileUid: string): Promise<RevealResult> {
  if (uid !== profileUid) return { success: false, message: "Only your own visitor list can be revealed." };
  try {
    const current = auth.currentUser;
    if (!current || current.uid !== uid) return { success: false, message: "Sign in to continue." };
    const token = await current.getIdToken();
    const response = await fetch("/api/coins/store", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ item: "visitor_reveal" }),
    });
    const result = await response.json() as RevealResult;
    return response.ok ? result : { success: false, message: result.message ?? "Could not reveal visitors." };
  } catch (error) {
    await logError(error, { operation: "profileVisits.purchaseVisitorReveal", uid, profileUid });
    return { success: false, message: "Couldn't reveal your visitors right now. Please try again." };
  }
}

/** Whether `uid` currently has an unexpired reveal purchased for `profileUid` — checked by the
 * "Who Viewed Your Profile" section to decide whether to show real identities for otherwise-
 * anonymous entries. */
export async function isVisitorRevealActive(uid: string, profileUid: string): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, "users", uid, "revealedVisitors", profileUid));
    if (!snap.exists()) return false;
    const expiresAt = snap.data().expiresAt as string | undefined;
    return !!expiresAt && new Date(expiresAt).getTime() > Date.now();
  } catch (error) {
    await logError(error, { operation: "profileVisits.isVisitorRevealActive", uid, profileUid });
    return false;
  }
}
