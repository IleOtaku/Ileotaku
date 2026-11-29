"use strict";

/**
 * One-off retirement of Phantom (free/promotional) coins: the platform now runs on real money only,
 * so any coin balance without a Paystack purchase behind it is removed.
 *
 * DRY RUN BY DEFAULT — prints what would change. With --apply, each affected wallet is updated in
 * its own transaction that re-reads the profile, sets bonusCoins to 0 and coins to the Purchased
 * balance, and writes an audit row (category "phantom_retired") to the user's coin ledger.
 * Purchased Coins and their cost basis are never touched. Idempotent: a second run finds nothing.
 *
 *   node scripts/retire-phantom-coins.cjs --project-id ileotaku-17a2d --confirm-project ileotaku-17a2d [--apply]
 */

const round = (n) => Math.round(n * 100) / 100;

/** Pure: what one profile's wallet should become. Mirrors readCoinWallet(): a split is trusted
 * only when both buckets are valid and sum to the total; anything else has no proof of purchase,
 * so the whole balance is treated as unpurchased. */
function planWallet(profile) {
  const total = typeof profile.coins === "number" && Number.isFinite(profile.coins) && profile.coins > 0 ? round(profile.coins) : 0;
  const paid = profile.paidCoins, bonus = profile.bonusCoins;
  const validSplit = typeof paid === "number" && Number.isFinite(paid) && paid >= 0 &&
    typeof bonus === "number" && Number.isFinite(bonus) && bonus >= 0 && Math.abs(round(paid + bonus) - total) < 0.011;
  const purchased = validSplit ? round(paid) : 0;
  const retired = round(total - purchased);
  if (retired <= 0 && (bonus === 0 || bonus === undefined)) return null;
  return { before: { coins: total, paidCoins: validSplit ? purchased : null, bonusCoins: validSplit ? round(bonus) : null }, after: { coins: purchased, paidCoins: purchased, bonusCoins: 0 }, retired };
}

async function main() {
  const args = { apply: false };
  for (let i = 2; i < process.argv.length; i++) {
    const a = process.argv[i];
    if (a === "--project-id") args.projectId = process.argv[++i];
    else if (a === "--confirm-project") args.confirmProject = process.argv[++i];
    else if (a === "--apply") args.apply = true;
    else throw new Error("Unknown argument: " + a);
  }
  if (!args.projectId || args.projectId !== args.confirmProject) {
    throw new Error("Refusing to run: --project-id and --confirm-project must both be supplied and match exactly.");
  }
  const { initializeApp, applicationDefault, getApps } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");
  const app = getApps()[0] ?? initializeApp({ credential: applicationDefault(), projectId: args.projectId });
  if (app.options.projectId !== args.projectId) throw new Error("Firebase Admin resolved a different project. Refusing to continue.");
  const db = getFirestore(app);

  const users = await db.collection("users").get();
  const plans = users.docs.map((d) => ({ uid: d.id, plan: planWallet(d.data()) })).filter((x) => x.plan);
  const totalRetired = round(plans.reduce((s, x) => s + x.plan.retired, 0));
  console.log(JSON.stringify({ mode: args.apply ? "APPLY" : "DRY RUN", project: args.projectId, usersScanned: users.size, walletsAffected: plans.length, coinsRetired: totalRetired }, null, 2));
  if (!args.apply) {
    console.log("Dry run only. Re-run with --apply to retire these coins.");
    return;
  }
  let changed = 0;
  for (const { uid } of plans) {
    const ref = db.collection("users").doc(uid);
    const done = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const plan = snap.exists ? planWallet(snap.data()) : null;
      if (!plan) return false;
      const at = new Date().toISOString();
      tx.update(ref, plan.after);
      tx.create(ref.collection("transactions").doc(), {
        userId: uid, type: "spend", category: "phantom_retired", amount: -plan.retired,
        balanceAfter: plan.after.coins, description: "Promotional coins retired — ÍléOtaku now uses purchased coins only",
        paidCoinsSpent: 0, serverVerified: true, createdAt: at,
      });
      return true;
    });
    if (done) changed++;
  }
  console.log(`Retired promotional coins in ${changed} wallets.`);
}

if (require.main === module) main().catch((e) => { console.error(e.message || e); process.exitCode = 1; });
module.exports = { planWallet };
