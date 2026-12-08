"use client";

import { auth } from "./firebase";

type Result = { ok: true; decision?: string; status?: string } | { ok: false; message: string };

async function call(body: unknown): Promise<Result> {
  const user = auth.currentUser;
  if (!user) return { ok: false, message: "Sign in first." };
  try {
    const res = await fetch("/api/admin/anticheat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || data.success === false) return { ok: false, message: typeof data.message === "string" ? data.message : "Something went wrong." };
    return { ok: true, decision: data.decision as string | undefined, status: data.status as string | undefined };
  } catch {
    return { ok: false, message: "No connection. Try again." };
  }
}

/** Ban the account behind a case, or clear the case as a mistake (lifts the hold, says sorry). */
export function reviewCheatCase(caseId: string, action: "ban" | "clear", note: string) {
  return call({ action, caseId, note });
}

/** Open a case on an account yourself: it goes on hold until another review. */
export function flagForCheating(uid: string, note: string) {
  return call({ action: "flag", uid, note });
}
