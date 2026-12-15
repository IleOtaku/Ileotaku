/**
 * The creator-payout switch. A Super Admin turns it on or off from the admin dashboard; it lives in
 * Firestore (server-only: the default-deny rule covers it, and only this module writes it).
 *
 * - Off is the default: no document means payouts are off.
 * - Turning OFF is instant and needs no reason. Turning ON needs a reason and a typed confirmation.
 * - Every change is written to `payoutSwitchAudit` and every other admin is notified.
 * - Emergency override: CREATOR_PAYOUTS_FORCE_OFF=true on the server keeps payouts off whatever
 *   the switch says (for a hosting-level kill switch). Nothing on the server can force them ON.
 *
 * The switch only gates SENDING money. Earnings keep accruing, runs can still be prepared,
 * reviewed and rejected, and a run still needs a second person to send it.
 */
import type { Firestore } from "firebase-admin/firestore";
import { HttpError } from "./firebaseAdmin";
import { NoticeOutbox } from "./noticePush";

export const PAYOUT_SWITCH_PATH = { collection: "platformSettings", doc: "payouts" } as const;
export const PAYOUT_SWITCH_AUDIT = "payoutSwitchAudit";
/** What a Super Admin types to turn payouts on, so it can't happen with one stray tap. */
export const PAYOUT_ON_PHRASE = "TURN ON PAYOUTS";

export interface PayoutSwitchState {
  enabled: boolean;
  /** True when the server's emergency override is holding payouts off. */
  forcedOff: boolean;
  /** What the admin switch itself is set to (may be on while forcedOff). */
  switchOn: boolean;
  updatedAt: string | null;
  updatedByName: string | null;
  note: string | null;
}

export interface PayoutSwitchActor { uid: string; displayName?: string; isSuperAdmin: boolean }

function forcedOff(): boolean {
  return process.env.CREATOR_PAYOUTS_FORCE_OFF === "true";
}

const switchRef = (db: Firestore) => db.collection(PAYOUT_SWITCH_PATH.collection).doc(PAYOUT_SWITCH_PATH.doc);

export async function getPayoutSwitch(db: Firestore): Promise<PayoutSwitchState> {
  const snap = await switchRef(db).get();
  const d = (snap.exists ? snap.data() : undefined) ?? {};
  const switchOn = d.enabled === true;
  const forced = forcedOff();
  return {
    enabled: switchOn && !forced,
    forcedOff: forced,
    switchOn,
    updatedAt: typeof d.updatedAt === "string" ? d.updatedAt : null,
    updatedByName: typeof d.updatedByName === "string" ? d.updatedByName : null,
    note: typeof d.note === "string" ? d.note : null,
  };
}

/** Can money be sent right now? Fails closed: any read error means no. */
export async function payoutsEnabled(db: Firestore): Promise<boolean> {
  try {
    return (await getPayoutSwitch(db)).enabled;
  } catch {
    return false;
  }
}

export async function setPayoutSwitch(
  db: Firestore,
  actor: PayoutSwitchActor,
  input: { enabled?: unknown; note?: unknown; confirm?: unknown },
): Promise<PayoutSwitchState> {
  if (!actor.isSuperAdmin) throw new HttpError(403, "Only a Super Admin can switch payouts on or off.");
  if (typeof input.enabled !== "boolean") throw new HttpError(400, "Say whether payouts should be on or off.");
  const enabled = input.enabled;
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 500) : "";
  if (enabled) {
    if (note.length < 5) throw new HttpError(400, "Write a short reason for turning payouts on.");
    if (input.confirm !== PAYOUT_ON_PHRASE) throw new HttpError(400, `Type ${PAYOUT_ON_PHRASE} to confirm.`);
    if (forcedOff()) throw new HttpError(409, "The server's emergency override (CREATOR_PAYOUTS_FORCE_OFF) is holding payouts off. Remove it on the host first.");
  }
  const at = new Date().toISOString();
  const name = actor.displayName ?? "Super Admin";
  const ref = switchRef(db);
  const changed = await db.runTransaction(async (tx) => {
    const current = await tx.get(ref);
    const was = current.exists && current.data()?.enabled === true;
    if (was === enabled) return false;
    tx.set(ref, { enabled, updatedAt: at, updatedBy: actor.uid, updatedByName: name, note: note || null });
    tx.set(db.collection(PAYOUT_SWITCH_AUDIT).doc(), { enabled, from: was, at, by: actor.uid, byName: name, note: note || null });
    return true;
  });
  if (changed) await alertOtherAdmins(db, actor.uid, enabled, name, note, at).catch(() => {});
  return getPayoutSwitch(db);
}

export async function recentSwitchChanges(db: Firestore, take = 10) {
  const snap = await db.collection(PAYOUT_SWITCH_AUDIT).orderBy("at", "desc").limit(take).get();
  return snap.docs.map((d) => {
    const x = d.data();
    return { id: d.id, enabled: x.enabled === true, at: String(x.at ?? ""), byName: String(x.byName ?? ""), note: typeof x.note === "string" ? x.note : null };
  });
}

/** Every other admin hears about it, so a switch flipped by a compromised account is noticed. */
async function alertOtherAdmins(db: Firestore, byUid: string, enabled: boolean, name: string, note: string, at: string) {
  const admins = await db.collection("users").where("isAdmin", "==", true).limit(50).get();
  const batch = db.batch(), notices = new NoticeOutbox();
  admins.docs.filter((d) => d.id !== byUid).forEach((d) => notices.write(batch, d.ref, {
    type: "ANNOUNCEMENT",
    title: enabled ? "Creator payouts were switched ON" : "Creator payouts were switched off",
    body: `${name}${note ? `: ${note}` : ""}. Check the Payout runs tab if this wasn't expected.`,
    actionURL: "/admin", sentByName: "ÍléOtaku Finance", isRead: false, createdAt: at,
  }, `payout_switch_${at.replace(/[^0-9]/g, "")}`));
  await batch.commit();
  await notices.flush();
}
