"use strict";

/**
 * One-off reset of every coin balance to zero. Every coin purchase before the site was switched off
 * was refunded through Paystack, so the balances left on accounts have no money behind them.
 *
 * DRY RUN BY DEFAULT: it prints what would change and changes nothing.
 *
 * Safety:
 *  - A wallet whose owner has a coin purchase that Paystack has NOT reported as refunded
 *    (paystackCharges.refundStatus !== "processed") is SKIPPED and listed, because those coins may
 *    still be paid for. --include-unrefunded resets them too; use it only once the refunds have been
 *    confirmed in the Paystack dashboard (refunds made there while webhooks were off are not recorded).
 *  - Before a wallet changes, its old values are copied to coinBalanceResets/{runId}/wallets/{uid},
 *    so the reset can be checked and undone by hand.
 *  - Each wallet changes in its own transaction that re-reads it, writes an audit row
 *    (category "coins_reset_refunded") to the owner's coin ledger, and clears refund locks, since
 *    the balance they protected is gone. Idempotent: a second run finds nothing to do.
 *
 *   node scripts/reset-coin-balances.cjs --project-id ileotaku-17a2d --confirm-project ileotaku-17a2d [--apply] [--include-unrefunded]
 */

const round = (n) => Math.round(n * 100) / 100;
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** Pure: the reset for one account, or null when there is nothing to reset. */
function planReset(profile = {}, control = {}, charges = []) {
  const coins = round(Math.max(0, num(profile.coins)));
  const paid = round(Math.max(0, num(profile.paidCoins)));
  const bonus = round(Math.max(0, num(profile.bonusCoins)));
  const priced = round(Math.max(0, num(control.pricedPaidCoins)));
  const basis = round(Math.max(0, num(control.paidCoinCostBasisNGN)));
  const net = round(Math.max(0, num(control.paidCoinNetBasisNGN)));
  const locked = control.coinRefundHold === true || control.coinRefundReviewRequired === true || num(control.coinRefundHoldCount) > 0;
  if (coins === 0 && paid === 0 && bonus === 0 && priced === 0 && basis === 0 && net === 0 && !locked) return null;
  const coinCharges = charges.filter((c) => c && c.kind === "coins");
  const unrefunded = coinCharges.filter((c) => c.refundStatus !== "processed").map((c) => ({ reference: c.reference ?? null, amountNGN: num(c.amountNGN), settledAt: c.settledAt ?? null }));
  return {
    before: {
      coins, paidCoins: paid, bonusCoins: bonus,
      pricedPaidCoins: priced, paidCoinCostBasisNGN: basis, paidCoinNetBasisNGN: net,
      coinRefundHold: control.coinRefundHold === true, coinRefundHoldCount: num(control.coinRefundHoldCount),
      coinRefundReviewRequired: control.coinRefundReviewRequired === true,
    },
    profileAfter: { coins: 0, paidCoins: 0, bonusCoins: 0 },
    controlAfter: {
      pricedPaidCoins: 0, paidCoinCostBasisNGN: 0, paidCoinNetBasisNGN: 0,
      coinRefundHold: false, coinRefundHoldCount: 0, coinRefundReviewRequired: false,
    },
    removed: coins,
    purchases: coinCharges.length,
    unrefunded,
  };
}

function parseArgs(argv) {
  const args = { apply: false, includeUnrefunded: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--project-id") args.projectId = argv[++i];
    else if (a === "--confirm-project") args.confirmProject = argv[++i];
    else if (a === "--apply") args.apply = true;
    else if (a === "--include-unrefunded") args.includeUnrefunded = true;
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

  const [users, controls, charges] = await Promise.all([
    db.collection("users").get(),
    db.collection("coinWalletControls").get(),
    db.collection("paystackCharges").where("kind", "==", "coins").get(),
  ]);
  const controlBy = new Map(controls.docs.map((d) => [d.id, d.data()]));
  const chargesBy = new Map();
  for (const d of charges.docs) {
    const c = { ...d.data(), reference: d.id };
    if (typeof c.uid !== "string") continue;
    chargesBy.set(c.uid, [...(chargesBy.get(c.uid) ?? []), c]);
  }
  const plans = users.docs
    .map((d) => ({ uid: d.id, plan: planReset(d.data(), controlBy.get(d.id), chargesBy.get(d.id)) }))
    .filter((x) => x.plan);
  const blocked = plans.filter((x) => x.plan.unrefunded.length > 0);
  const toReset = args.includeUnrefunded ? plans : plans.filter((x) => x.plan.unrefunded.length === 0);
  const newest = charges.docs.map((d) => d.data().settledAt).filter((s) => typeof s === "string").sort().pop() ?? null;

  console.log(JSON.stringify({
    mode: args.apply ? "APPLY" : "DRY RUN",
    project: args.projectId,
    usersScanned: users.size,
    walletsWithCoinsOrLocks: plans.length,
    coinsOnThoseWallets: round(plans.reduce((s, x) => s + x.plan.removed, 0)),
    coinPurchasesOnRecord: charges.size,
    coinPurchasesRefunded: charges.docs.filter((d) => d.data().refundStatus === "processed").length,
    newestCoinPurchaseAt: newest,
    walletsWithUnrefundedPurchases: blocked.length,
    unrefundedPurchaseNGN: round(blocked.reduce((s, x) => s + x.plan.unrefunded.reduce((t, c) => t + c.amountNGN, 0), 0)),
    walletsThisRunWillReset: toReset.length,
    coinsThisRunWillRemove: round(toReset.reduce((s, x) => s + x.plan.removed, 0)),
    includeUnrefunded: args.includeUnrefunded,
  }, null, 2));
  if (blocked.length > 0) {
    console.log(`\n${args.includeUnrefunded ? "Included (--include-unrefunded)" : "Skipped"}: wallets with coin purchases Paystack has not reported as refunded:`);
    for (const { uid, plan } of blocked.slice(0, 200)) {
      console.log(`  ${uid}: ${plan.removed} coins; unrefunded ${plan.unrefunded.map((c) => `${c.reference} ₦${c.amountNGN} (${c.settledAt ?? "?"})`).join(", ")}`);
    }
    if (blocked.length > 200) console.log(`  …and ${blocked.length - 200} more`);
  }
  if (!args.apply) {
    console.log("\nDry run only. Nothing was changed.");
    return;
  }

  if (toReset.length === 0) {
    console.log("\nNothing to reset.");
    return;
  }
  const runId = new Date().toISOString().replace(/[:.]/g, "-");
  const runRef = db.collection("coinBalanceResets").doc(runId);
  await runRef.set({ startedAt: new Date().toISOString(), includeUnrefunded: args.includeUnrefunded, planned: toReset.length });
  let changed = 0;
  let removed = 0;
  for (const { uid } of toReset) {
    const userRef = db.collection("users").doc(uid);
    const controlRef = db.collection("coinWalletControls").doc(uid);
    const done = await db.runTransaction(async (tx) => {
      const [userSnap, controlSnap] = await Promise.all([tx.get(userRef), tx.get(controlRef)]);
      if (!userSnap.exists) return 0;
      const plan = planReset(userSnap.data(), controlSnap.exists ? controlSnap.data() : {}, chargesBy.get(uid));
      if (!plan || (!args.includeUnrefunded && plan.unrefunded.length > 0)) return 0;
      const at = new Date().toISOString();
      tx.set(runRef.collection("wallets").doc(uid), { uid, before: plan.before, unrefunded: plan.unrefunded, resetAt: at });
      tx.update(userRef, plan.profileAfter);
      tx.set(controlRef, { ...plan.controlAfter, coinBalanceResetAt: at, coinBalanceResetRun: runId, updatedAt: at }, { merge: true });
      if (plan.removed > 0) {
        tx.create(userRef.collection("transactions").doc(), {
          userId: uid, type: "spend", category: "coins_reset_refunded", amount: -plan.removed,
          balanceAfter: 0, description: "Coins removed: every coin purchase before the relaunch was refunded",
          paidCoinsSpent: plan.before.paidCoins, serverVerified: true, createdAt: at,
        });
      }
      return plan.removed || 0.0001;
    });
    if (done) { changed++; removed += done >= 0.01 ? done : 0; }
  }
  await runRef.set({ finishedAt: new Date().toISOString(), walletsReset: changed, coinsRemoved: round(removed) }, { merge: true });
  console.log(`\nReset ${changed} wallets, removed ${round(removed)} coins. Backup: coinBalanceResets/${runId}/wallets.`);
}

if (require.main === module) main().catch((e) => { console.error(e.message || e); process.exitCode = 1; });
module.exports = { planReset, parseArgs };
