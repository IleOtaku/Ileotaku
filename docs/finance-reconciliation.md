# Historical Paystack reconciliation (read-only)

## Purpose and safety

The reconciliation command compares the authoritative Paystack transaction export with the Firestore payment and coin-ledger snapshot. It is deliberately read-only: it does not credit wallets, rewrite transactions, alter payout rows, clear refund holds, or trigger transfers.

Do not use customer emails, screenshots, browser callbacks, bank settlement credits, or a client-created transaction row as proof of a successful purchase. They can help locate an issue, but the Paystack transaction record and the server-side Firestore records must agree.

## Required source exports

1. In the Paystack Dashboard, export **all transactions** for the relevant historical period as CSV. Include reference, status, amount, currency, metadata, and mode/environment if available. Keep the original export unchanged.
2. Using an authorized Firebase Admin operator in the correct production project, export:
   - `paystackCharges` documents as `charges`
   - every user's `transactions` subcollection as `transactions`
   - `paystackRefunds` documents as `refunds`

   The repository includes a project-guarded, read-only exporter. With ADC or `GOOGLE_APPLICATION_CREDENTIALS` configured:
   ```sh
   node scripts/export-paystack-ledger.cjs \
     --project-id ileotaku-17a2d --confirm-project ileotaku-17a2d \
     --out /private/path/firestore-ledger.json
   ```
   It requires the project ID to be repeated as confirmation, refuses output paths inside the repository, creates the file without overwriting an existing one, and performs zero Firestore writes.
3. Put the exports in a private working directory. Do not commit raw exports, bank details, customer emails, service-account keys, or secrets to Git.

The ledger snapshot JSON format is:

```json
{
  "charges": [
    { "reference": "paystack-reference", "uid": "firebase-user-id", "kind": "coins", "amountNGN": 300 }
  ],
  "transactions": [
    { "paystackRef": "paystack-reference", "userId": "firebase-user-id", "type": "purchase", "category": "coins" }
  ],
  "manualCredits": [
    { "reference": "manually-credited-paystack-reference", "uid": "firebase-user-id", "creditedCoins": 50, "creditedAt": "2026-11-04T12:00:00.000Z", "note": "Admin-confirmed manual credit" }
  ]
}
```

These are the minimum fields. Preserve the original document IDs and full source records in the private evidence archive as well. Never fabricate missing fields to make a row match.

## Run

```sh
node scripts/reconcile-paystack-history.cjs \
  --paystack-csv /private/path/paystack-transactions.csv \
  --ledger-json /private/path/firestore-ledger.json \
  --out /private/path/ileotaku-paystack-reconciliation.csv
```

The command refuses to overwrite an existing report file. Use a new output filename for each run.

Paystack CSV `amount` is interpreted as NGN and converted to kobo. If the export explicitly supplies `amount_kobo` or `amount_in_kobo`, it is interpreted as kobo. If the export includes `requested_amount` and `fees`, both are interpreted as kobo, the requested amount is checked against the catalogue price, and the total debit must equal requested amount plus fees. The tool matches coin-pack metadata to the canonical catalogue prices in `lib/catalog.ts` (50/130/300+30/800+80 packs).

## Result meanings

- `MATCHED_VERIFIED`: successful NGN charge, exact catalogue amount, matching buyer UID, one matching `paystackCharges` document and one matching coin-purchase ledger row.
- `EXCLUDE_TEST`: test-mode payment. Never counts as cash received.
- `EXCLUDE_NOT_SUCCESS`: payment was not successful.
- `MANUAL_REVIEW`: missing, duplicated, mismatched, unsupported, or incomplete evidence. Do not infer or patch.
- `LEDGER_WITHOUT_EXPORT`: a coin-purchase ledger row has no corresponding transaction in the supplied Paystack export.
- `MANUAL_CREDIT_ALREADY_APPLIED`: the reference appears in the explicit `manualCredits` exception list; do not credit the buyer again. Keep the evidence for the manual credit in the private archive.

A match is a candidate for historical accounting review, not an instruction to issue creator payouts. Any linked refund record or refund-review flag forces `MANUAL_REVIEW`; even a partial or processed refund must not be netted automatically. Compare Paystack's refund export with `paystackRefunds`, charge-level refund fields, and refund holds. Reversals, chargebacks, duplicated events, and historical client-originated ledger rows require human review.

## Historical creator earnings

Creator earnings are now posted to the creator ledger as they happen (see [creator-ledger.md](creator-ledger.md)). To bring verified pre-ledger unlocks onto the ledger, use the dry-run-by-default `scripts/migrate-creator-ledger.cjs` after this reconciliation has been reviewed. The rules below still apply to anything it does not cover.

A verified coin purchase proves that money entered the platform. It does **not**, by itself, prove which creator should receive money later. Historical coin spends must be traced to the correct purchase lots and transaction-level chapter unlocks/tips. Where the old ledger has no trustworthy provenance, leave the amount unresolved; do not apply the current ₦6 legacy fallback as though it were audited cash basis.

The report must be reviewed by an accountant against the Paystack dashboard and bank settlement statements before any historical earnings adjustment. Any approved adjustment should be a separately documented, append-only accounting entry, not a rewrite of historical source transactions.

## Release gates

Creator payouts remain held until all of the following are complete:

- Paystack transaction export is reconciled with Firestore charge and transaction records.
- Refunds, reversals, chargebacks, settlement fees, and net settlement amounts are reconciled.
- Historical coin-lot provenance is proven or explicitly excluded.
- Creator Agreement payout splits and historical effective dates are confirmed.
- Platinum pool policy is signed off by the business owner and qualified legal/accounting reviewer.
- A staging payout test is completed, followed by a separate authorized production approval.

This command completes none of those gates by itself.
