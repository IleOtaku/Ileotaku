import type { User } from "firebase/auth";

/** Fire-and-forget: tells the server a Platinum member opened a creator chapter, which is what
 * directs part of their subscription to that chapter's creator (app/api/reading/receipt). The
 * server re-checks everything, so calling it for a non-Platinum reader or an imported title is a
 * harmless no-op; we skip the request client-side only to save a round trip. */
export function recordPlatinumRead(user: User, isPlatinum: boolean | undefined, workId: string, chapterId: string): void {
  if (!isPlatinum || !workId || !chapterId) return;
  user.getIdToken()
    .then((token) => fetch("/api/reading/receipt", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ workId, chapterId }),
      keepalive: true,
    }))
    .catch(() => {});
}
