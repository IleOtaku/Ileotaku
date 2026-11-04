#!/usr/bin/env node
"use strict";

/**
 * Read-only historical Paystack reconciliation.
 *
 * Inputs:
 *   --paystack-csv <Paystack transaction export CSV>
 *   --ledger-json <JSON snapshot: { charges: [...], transactions: [...] }>
 *   [--out <report.csv>]
 *
 * This tool never writes to Firestore, credits coins, changes payout rows, or
 * treats an email receipt/client record as proof. Export data from Paystack and
 * Firestore using an authorized operator, preserve the originals, then run:
 *   node scripts/reconcile-paystack-history.cjs --paystack-csv paystack.csv \
 *     --ledger-json firestore-ledger.json --out reconciliation.csv
 *
 * Paystack CSV amounts are expected in major NGN units unless the header says
 * amount_kobo / amount (kobo). See docs/finance-reconciliation.md.
 */
const fs = require("node:fs");
const path = require("node:path");

const PACKS = new Map([
  ["pack-50", 300], ["pack-130", 700], ["pack-300", 1500], ["pack-800", 3500],
]);

function parseCsv(input) {
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field.length === 0) quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field.replace(/\r$/, "")); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (quoted) throw new Error("Malformed CSV: unterminated quoted field.");
  if (field.length || row.length) { row.push(field.replace(/\r$/, "")); rows.push(row); }
  if (!rows.length) return [];
  const headers = rows.shift().map(h => h.trim().toLowerCase().replace(/[\s-]+/g, "_"));
  return rows.filter(r => r.some(v => v !== "")).map(r =>
    Object.fromEntries(headers.map((h, i) => [h, r[i] ?? ""]))
  );
}

function pick(obj, ...keys) {
  for (const key of keys) if (obj[key] !== undefined && obj[key] !== "") return obj[key];
  return undefined;
}
function parseMetadata(value) {
  if (!value) return {};
  if (typeof value === "object") return value;
  try { return JSON.parse(value); } catch { return {}; }
}
function toKobo(value, alreadyKobo = false) {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(String(value).replace(/[₦,\s]/g, ""));
  if (!Number.isFinite(n) || n < 0) return null;
  const kobo = alreadyKobo ? n : Math.round(n * 100);
  return Number.isSafeInteger(kobo) ? kobo : null;
}
function csvCell(value) {
  const s = String(value ?? "");
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function writeCsv(rows) {
  const headers = ["reference","status","currency","amount_kobo","uid","product","expected_ngn","paystack_charge","ledger_purchase","result","notes"];
  return [headers.join(","), ...rows.map(row => headers.map(h => csvCell(row[h])).join(","))].join("\n") + "\n";
}

function reconcile(paystackRows, ledger) {
  const charges = Array.isArray(ledger.charges) ? ledger.charges : [];
  const transactions = Array.isArray(ledger.transactions) ? ledger.transactions : [];
  const refunds = Array.isArray(ledger.refunds) ? ledger.refunds : [];
  // Explicitly documented manual credits are evidence that a buyer was already
  // compensated. They are never silently treated as a verified Paystack charge.
  const manualCredits = Array.isArray(ledger.manualCredits) ? ledger.manualCredits : [];
  const manualCreditByRef = new Map(manualCredits
    .filter(row => typeof row.reference === "string" && row.reference)
    .map(row => [row.reference, row]));
  const refundsByRef = new Map();
  for (const refund of refunds) {
    const ref = String(refund.transactionReference ?? "");
    if (!ref) continue;
    const list = refundsByRef.get(ref) ?? [];
    list.push(refund);
    refundsByRef.set(ref, list);
  }
  const chargeByRef = new Map();
  for (const charge of charges) {
    const ref = pick(charge, "reference", "id", "documentId");
    if (ref) chargeByRef.set(String(ref), charge);
  }
  const ledgerByRef = new Map();
  for (const tx of transactions) {
    const ref = pick(tx, "paystackRef", "reference");
    if (!ref) continue;
    const list = ledgerByRef.get(String(ref)) ?? [];
    list.push(tx);
    ledgerByRef.set(String(ref), list);
  }

  const seen = new Set();
  const report = paystackRows.map(raw => {
    const reference = String(pick(raw, "reference", "transaction_reference", "transaction_ref") ?? "").trim();
    const status = String(pick(raw, "status") ?? "").toLowerCase().trim();
    const currency = String(pick(raw, "currency") ?? "").toUpperCase().trim();
    const amountRaw = pick(raw, "amount_kobo", "amount_in_kobo", "amount");
    const amountKobo = toKobo(amountRaw, raw.amount_kobo !== undefined || raw.amount_in_kobo !== undefined);
    // Paystack's verify API reports requested_amount and fees in kobo. When
    // exported, validate product price against requested_amount and reconcile
    // the customer debit as requested amount + fees rather than mistaking the
    // processing fee for an overpayment.
    const requestedRaw = pick(raw, "requested_amount_kobo", "requested_amount");
    const requestedKobo = toKobo(requestedRaw, requestedRaw !== undefined);
    const feesRaw = pick(raw, "fees_kobo", "fees");
    const feesKobo = feesRaw === undefined ? 0 : toKobo(feesRaw, true);
    const metadata = parseMetadata(pick(raw, "metadata", "meta_data"));
    const uid = String(pick(metadata, "uid", "userId") ?? pick(raw, "metadata_uid", "uid") ?? "").trim();
    const product = String(pick(metadata, "packId", "pack_id") ?? "").trim();
    const expectedNGN = PACKS.has(product) ? PACKS.get(product) : null;
    const charge = chargeByRef.get(reference);
    const txs = ledgerByRef.get(reference) ?? [];
    const purchaseTxs = txs.filter(tx => tx.type === "purchase" && (tx.category === "coins" || tx.category === "coin_purchase"));
    const linkedRefunds = refundsByRef.get(reference) ?? [];
    const manualCredit = manualCreditByRef.get(reference);
    let result = "REVIEW";
    const notes = [];

    if (!reference) notes.push("Missing Paystack reference");
    if (seen.has(reference) && reference) notes.push("Duplicate reference in Paystack export");
    seen.add(reference);
    if (status !== "success") notes.push("Not a successful settled transaction");
    if (currency !== "NGN") notes.push("Currency is not NGN");
    if (amountKobo === null) notes.push("Missing or invalid amount");
    if (metadata.test === true || String(pick(raw, "mode", "environment") ?? "").toLowerCase() === "test") notes.push("Test-mode transaction");
    if (metadata.type !== "coin_purchase") notes.push("Not a coin-pack purchase");
    if (!product || expectedNGN === null) notes.push("Unknown or missing catalogue pack ID");
    if (uid && charge && charge.uid && String(charge.uid) !== uid) notes.push("Buyer UID differs from paystackCharges");
    if (charge && charge.kind && charge.kind !== "coins") notes.push("paystackCharges kind is not coins");
    if (charge && typeof charge.amountNGN === "number" && expectedNGN !== null && charge.amountNGN !== expectedNGN) notes.push("Charge document amount differs from catalogue");
    if (charge?.refundReviewRequired === true) notes.push("Charge is flagged for refund reconciliation");
    if (charge?.refundStatus && !["failed", "cancelled"].includes(String(charge.refundStatus).toLowerCase())) notes.push("Charge has a non-failed refund status");
    if (linkedRefunds.some(refund => !["failed", "cancelled"].includes(String(refund.status ?? "").toLowerCase()))) notes.push("Linked refund record requires manual review");
    if (purchaseTxs.length > 1) notes.push("Multiple purchase ledger rows share this reference");
    if (!charge) notes.push("No paystackCharges document for reference");
    if (!purchaseTxs.length) notes.push("No coin purchase ledger row for reference");
    if (manualCredit) notes.push("Buyer was manually credited; do not credit again");

    const productAmountKobo = requestedKobo ?? amountKobo;
    const exactProductAmount = expectedNGN !== null && productAmountKobo === expectedNGN * 100;
    const feeTotalValid = requestedKobo === null || (feesKobo !== null && amountKobo === requestedKobo + feesKobo);
    if (expectedNGN !== null && productAmountKobo !== null && !exactProductAmount) notes.push("Paystack requested/product amount does not equal catalogue price");
    if (!feeTotalValid) notes.push("Customer debit does not equal requested amount plus Paystack fees");
    const exactUid = !!uid && !!charge && String(charge.uid ?? "") === uid &&
      purchaseTxs.length === 1 && String(purchaseTxs[0].userId ?? purchaseTxs[0].uid ?? "") === uid;
    const eligible = status === "success" && currency === "NGN" && amountKobo !== null &&
      exactProductAmount && feeTotalValid && metadata.type === "coin_purchase" && expectedNGN !== null &&
      !metadata.test && !notes.some(n => n.includes("Duplicate reference")) &&
      !!charge && charge.kind === "coins" && charge.amountNGN === expectedNGN &&
      exactUid && purchaseTxs.length === 1 &&
      !notes.some(n => n.toLowerCase().includes("refund"));
    if (manualCredit) result = "MANUAL_CREDIT_ALREADY_APPLIED";
    else if (eligible) result = "MATCHED_VERIFIED";
    else if (notes.some(n => n.includes("Test-mode"))) result = "EXCLUDE_TEST";
    else if (status !== "success") result = "EXCLUDE_NOT_SUCCESS";
    else result = "MANUAL_REVIEW";

    return {
      reference, status, currency, amount_kobo: amountKobo ?? "", uid, product,
      expected_ngn: expectedNGN ?? "", paystack_charge: charge ? "yes" : "no",
      ledger_purchase: purchaseTxs.length, result, notes: notes.join("; "),
    };
  });

  // Also surface ledger coin purchases absent from the Paystack export.
  const exportedRefs = new Set(paystackRows.map(r => String(pick(r, "reference", "transaction_reference", "transaction_ref") ?? "").trim()));
  for (const tx of transactions) {
    if (tx.type !== "purchase" || (tx.category !== "coins" && tx.category !== "coin_purchase")) continue;
    const ref = String(tx.paystackRef ?? tx.reference ?? "").trim();
    if (!ref || !exportedRefs.has(ref)) report.push({
      reference: ref, status: "", currency: "", amount_kobo: "", uid: tx.userId ?? tx.uid ?? "",
      product: "", expected_ngn: "", paystack_charge: chargeByRef.has(ref) ? "yes" : "no",
      ledger_purchase: 1, result: "LEDGER_WITHOUT_EXPORT",
      notes: "Coin purchase ledger row has no matching row in supplied Paystack export; investigate, do not auto-credit",
    });
  }
  return report;
}

function argsFrom(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--paystack-csv") out.paystack = argv[++i];
    else if (argv[i] === "--ledger-json") out.ledger = argv[++i];
    else if (argv[i] === "--out") out.out = argv[++i];
    else if (argv[i] === "--help" || argv[i] === "-h") out.help = true;
    else throw new Error("Unknown argument: " + argv[i]);
  }
  return out;
}
function main() {
  const args = argsFrom(process.argv);
  if (args.help) {
    console.log("Usage: node scripts/reconcile-paystack-history.cjs --paystack-csv <file.csv> --ledger-json <file.json> [--out <report.csv>]");
    return;
  }
  if (!args.paystack || !args.ledger) throw new Error("Both --paystack-csv and --ledger-json are required. This tool is read-only.");
  const paystackRows = parseCsv(fs.readFileSync(args.paystack, "utf8"));
  const ledger = JSON.parse(fs.readFileSync(args.ledger, "utf8"));
  const report = reconcile(paystackRows, ledger);
  const csv = writeCsv(report);
  if (args.out) fs.writeFileSync(path.resolve(args.out), csv, { flag: "wx" });
  else process.stdout.write(csv);
  const counts = report.reduce((acc, row) => (acc[row.result] = (acc[row.result] ?? 0) + 1, acc), {});
  console.error(JSON.stringify({ rows: report.length, counts, readOnly: true, mutations: 0 }, null, 2));
}
if (require.main === module) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { parseCsv, reconcile, writeCsv };
