"use strict";

/**
 * Read-only, project-guarded export of the minimum Firestore evidence needed
 * for historical Paystack reconciliation. Uses Application Default Credentials
 * (gcloud ADC or GOOGLE_APPLICATION_CREDENTIALS); never writes to Firestore.
 *
 * Example:
 *   node scripts/export-paystack-ledger.cjs \
 *     --project-id ileotaku-17a2d --confirm-project ileotaku-17a2d \
 *     --out /private/path/firestore-ledger.json
 */
const fs = require("node:fs");
const path = require("node:path");

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--project-id") args.projectId = argv[++i];
    else if (argv[i] === "--confirm-project") args.confirmProject = argv[++i];
    else if (argv[i] === "--out") args.out = argv[++i];
    else if (argv[i] === "--help" || argv[i] === "-h") args.help = true;
    else throw new Error("Unknown argument: " + argv[i]);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log("Usage: node scripts/export-paystack-ledger.cjs --project-id <firebase-project> --confirm-project <same-project> --out <private-file.json>");
    return;
  }
  if (!args.projectId || args.projectId !== args.confirmProject) {
    throw new Error("Refusing export: --project-id and --confirm-project must both be supplied and match exactly.");
  }
  if (!args.out) throw new Error("--out is required. Store the export outside the repository.");
  const resolvedOut = path.resolve(args.out);
  if (resolvedOut.startsWith(path.resolve(process.cwd()) + path.sep)) {
    throw new Error("Refusing to write finance exports inside the repository. Choose a private path outside the checkout.");
  }

  const { initializeApp, applicationDefault, getApps } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");
  const app = getApps()[0] ?? initializeApp({
    credential: applicationDefault(),
    projectId: args.projectId,
  });
  if (app.options.projectId !== args.projectId) {
    throw new Error("Firebase Admin resolved a different project. Refusing to continue.");
  }
  const db = getFirestore(app);

  const [chargesSnap, transactionsSnap, refundsSnap] = await Promise.all([
    db.collection("paystackCharges").get(),
    db.collectionGroup("transactions").get(),
    db.collection("paystackRefunds").get(),
  ]);

  const charges = chargesSnap.docs.map(doc => {
    const d = doc.data();
    return {
      documentId: doc.id,
      reference: doc.id,
      uid: typeof d.uid === "string" ? d.uid : "",
      kind: typeof d.kind === "string" ? d.kind : "",
      amountNGN: typeof d.amountNGN === "number" ? d.amountNGN : null,
      refundStatus: typeof d.refundStatus === "string" ? d.refundStatus : "",
      refundAmountKobo: typeof d.refundAmountKobo === "number" ? d.refundAmountKobo : null,
      refundCurrency: typeof d.refundCurrency === "string" ? d.refundCurrency : "",
      refundReviewRequired: d.refundReviewRequired === true,
    };
  });

  const transactions = transactionsSnap.docs.flatMap(doc => {
    const d = doc.data();
    if (d.type !== "purchase" || (d.category !== "coins" && d.category !== "coin_purchase")) return [];
    return [{
      documentPath: doc.ref.path,
      userId: doc.ref.parent.parent?.id ?? "",
      type: d.type,
      category: d.category,
      paystackRef: typeof d.paystackRef === "string" ? d.paystackRef : "",
      amount: typeof d.amount === "number" ? d.amount : null,
      amountNGN: typeof d.amountNGN === "number" ? d.amountNGN : null,
      paidCoinsCredited: typeof d.paidCoinsCredited === "number" ? d.paidCoinsCredited : null,
      bonusCoinsCredited: typeof d.bonusCoinsCredited === "number" ? d.bonusCoinsCredited : null,
      serverVerified: d.serverVerified === true,
      createdAt: typeof d.createdAt === "string" ? d.createdAt : "",
    }];
  });

  const refunds = refundsSnap.docs.map(doc => {
    const d = doc.data();
    return {
      documentId: doc.id,
      transactionReference: typeof d.transactionReference === "string" ? d.transactionReference : "",
      refundReference: typeof d.refundReference === "string" ? d.refundReference : "",
      status: typeof d.status === "string" ? d.status : "",
      amountKobo: typeof d.amountKobo === "number" ? d.amountKobo : null,
      currency: typeof d.currency === "string" ? d.currency : "",
      matched: d.matched === true,
      reconciliationRequired: d.reconciliationRequired === true,
    };
  });

  const payload = {
    exportedAt: new Date().toISOString(),
    projectId: args.projectId,
    readOnly: true,
    charges,
    transactions,
    refunds,
  };
  fs.writeFileSync(resolvedOut, JSON.stringify(payload, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  console.log(JSON.stringify({
    projectId: args.projectId,
    charges: charges.length,
    coinPurchaseTransactions: transactions.length,
    refundRecords: refunds.length,
    output: resolvedOut,
    firestoreWrites: 0,
  }, null, 2));
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
module.exports = { parseArgs };
