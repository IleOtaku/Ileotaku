"use strict";

/**
 * One-off: record every verified payment as refunded. Every payment taken before the relaunch was
 * refunded in the Paystack dashboard, but many of those refunds were made while the webhook was
 * off, so the site still counts them as revenue. This is the bulk form of Admin → Payment issues →
 * "Mark refunded".
 *
 * DRY RUN BY DEFAULT: it prints what would change and changes nothing.
 *
 * What it writes, per payment (Paystack reference) not already refunded:
 *  - paystackRefunds/manual-<reference>: status "processed", source "manual-sweep", already
 *    reconciled (the coin wallets were reset separately), so revenue figures stop counting it;
 *  - the paystackCharges record, if there is one: refundStatus "processed" (this also keeps a
 *    refunded subscription out of the Platinum pool);
 *  - one paymentIssueAudit row.
 * It never touches wallets, memberships or creator earnings. Idempotent: a second run finds nothing.
 *
 * Output is safe for public Actions logs: no account ids, only references, amounts and dates.
 *
 *   node scripts/mark-payments-refunded.cjs --project-id ileotaku-17a2d --confirm-project ileotaku-17a2d [--apply]
 */

const round = (n) => Math.round(n * 100) / 100;
const NOTE = "Pre-relaunch sweep: every payment before the relaunch was refunded in the Paystack dashboard (owner confirmed).";

/** Pure: the payments to mark, one per reference, oldest first. */
function planSweep(transactions = [], refunds = []) {
  const refunded = new Set(refunds.filter((r) => r && r.status === "processed").map((r) => r.transactionReference));
  const seen = new Set();
  const out = [];
  for (const t of transactions) {
    if (!t || t.type !== "purchase" || t.serverVerified !== true) continue;
    const ref = typeof t.paystackRef === "string" ? t.paystackRef : "";
    if (!/^[A-Za-z0-9_.-]{6,160}$/.test(ref) || seen.has(ref) || refunded.has(ref)) continue;
    if (typeof t.amountNGN !== "number" || !Number.isFinite(t.amountNGN) || t.amountNGN <= 0) continue;
    seen.add(ref);
    out.push({
      reference: ref,
      amountNGN: t.amountNGN,
      category: typeof t.category === "string" ? t.category : "other",
      createdAt: typeof t.createdAt === "string" ? t.createdAt : null,
      uid: typeof t.userId === "string" ? t.userId : null,
    });
  }
  return out.sort((a, b) => String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")));
}

function summarize(plan) {
  const byCategory = {};
  const byMonth = {};
  for (const p of plan) {
    byCategory[p.category] = round((byCategory[p.category] ?? 0) + p.amountNGN);
    const month = p.createdAt ? p.createdAt.slice(0, 7) : "unknown";
    byMonth[month] = round((byMonth[month] ?? 0) + p.amountNGN);
  }
  return { payments: plan.length, totalNGN: round(plan.reduce((s, p) => s + p.amountNGN, 0)), byCategory, byMonth };
}

function parseArgs(argv) {
  const args = { apply: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--project-id") args.projectId = argv[++i];
    else if (a === "--confirm-project") args.confirmProject = argv[++i];
    else if (a === "--apply") args.apply = true;
    else throw new Error("Unknown argument: " + a);
  }
  if (!args.projectId || args.projectId !== args.confirmProject) {
    throw new Error("Refusing to run: --project-id and --confirm-project must both be supplied and match exactly.");
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv);
  const { initializeApp, applicationDefault, getApps } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");
  const app = getApps()[0] ?? initializeApp({ credential: applicationDefault(), projectId: args.projectId });
  if (app.options.projectId !== args.projectId) throw new Error("Firebase Admin resolved a different project. Refusing to continue.");
  const db = getFirestore(app);

  const [txSnap, refundSnap] = await Promise.all([
    db.collectionGroup("transactions").get(),
    db.collection("paystackRefunds").where("status", "==", "processed").get(),
  ]);
  const plan = planSweep(txSnap.docs.map((d) => d.data()), refundSnap.docs.map((d) => d.data()));
  console.log(JSON.stringify({ mode: args.apply ? "APPLY" : "DRY RUN", project: args.projectId, alreadyRefunded: refundSnap.size, ...summarize(plan) }, null, 2));
  for (const p of plan.slice(0, 300)) console.log(`  ${p.createdAt ?? "?"}  ₦${p.amountNGN}  ${p.category}  ${p.reference}`);
  if (plan.length > 300) console.log(`  …and ${plan.length - 300} more`);

  if (!args.apply) {
    console.log("\nDry run only. Nothing was changed.");
    return;
  }
  if (plan.length === 0) {
    console.log("\nNothing to mark.");
    return;
  }
  let marked = 0;
  for (const p of plan) {
    const recordRef = db.collection("paystackRefunds").doc(`manual-${p.reference}`);
    const chargeRef = db.collection("paystackCharges").doc(p.reference);
    const done = await db.runTransaction(async (tx) => {
      const [record, charge] = await Promise.all([tx.get(recordRef), tx.get(chargeRef)]);
      if (record.exists && record.data().status === "processed") return false;
      const now = new Date().toISOString();
      const amountKobo = Math.round(p.amountNGN * 100);
      tx.set(recordRef, {
        refundId: recordRef.id, transactionReference: p.reference, refundReference: null, paystackRefundId: null,
        status: "processed", amountKobo, currency: "NGN", source: "manual-sweep",
        matched: false, chargeKind: charge.exists ? charge.data().kind ?? null : p.category,
        holdApplied: false, identityAmbiguous: false, ...(p.uid ? { uid: p.uid } : {}),
        reconciliationRequired: false, reconciledBy: "release-workflow", reconciledAt: now, reconcileNote: NOTE,
        updatedAt: now,
      });
      if (charge.exists) {
        tx.update(chargeRef, {
          refundStatus: "processed", refundAmountKobo: amountKobo, refundCurrency: "NGN", refundSource: "manual-sweep",
          refundUpdatedAt: now, refundReviewRequired: false, reconciledAt: now,
        });
      }
      tx.set(db.collection("paymentIssueAudit").doc(), {
        kind: "refund", id: recordRef.id, reference: p.reference, uid: p.uid, amountKobo,
        action: "mark_refunded", note: NOTE, by: "release-workflow", at: now,
      });
      return true;
    });
    if (done) marked++;
  }
  console.log(`\nMarked ${marked} payments refunded.`);
}

if (require.main === module) main().catch((e) => { console.error(e.message || e); process.exitCode = 1; });
module.exports = { planSweep, summarize, parseArgs };
