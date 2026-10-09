# ÍléOtaku Master Sprint: continuation and release audit

Branch: `codex/master-sprint-continuation` (based on main `617b198`).
Last updated: 2026-10-09. **This branch is a draft release, not production-certified.**

## Recovery

Work already on main before continuation:
- `84caa9a`: upload resolutions shown as free.
- `b4a307c`: verification and Platinum cleanup, Paystack server settlement.
- `617b198`: social collections, notifications, ratings, challenges, referrals.

Continuation commits:
- `36330e1`: chapter pricing policies, editing UI, Firestore rules, agreement.
- `7e724dd`: Gutendex catalog, importer (dry-run by default).
- `574a434`: classifying classics, excluding them from rankings and earnings.
- `b28f098`: Classics shelves, attribution and no tips/follow for classics.
- `ef33c6b`: relocated hour of ad-free purchase to between-chapter card.
- `0e7fb4a`: close self-granted admin/founder/publisher and moderation reset loopholes.
- `5e8159a`: GitHub Actions typecheck and build workflow.
- `3c0044d`: safe, read-only-first chapter pricing migration.
- `db65b58`: repair inconsistent nested @swc/helpers dependency lock.

## Part A — monetization cleanup

The earlier commits changed resolutions, verification, pricing, and hourly Platinum.
This branch removes the ad-free-hour purchase from `/pricing` and exposes it
on the between-chapter ad card. **Not manually exercised against live accounts.**

## Part B — chapter pricing

Prior code enforced min=0 but **no maximum** on creator prices in the UI or
Firestore rules. New policy: 0 for free, 1–15 coins if eligible, first five free,
only current Creator/Publisher verification or founder/admin grants paid pricing.
White verification alone is insufficient. The reader re-fetches the author's
current profile, so revocation makes chapters free. Previous unlocks remain.

Run `node scripts/backfill-chapter-pricing.js` with ADC to print affected chapters
and observed prices. Inspect; then `node scripts/backfill-chapter-pricing.js --apply`
to reset noncompliant chapters to zero. **Neither was executed in this session
because no authorized Firebase Admin credentials were available.**

## Part C — Classics

`lib/classics.ts` provides eligible English/French Gutendex discovery. The
importer writes free prose chapters, excludes payout and creator IDs, uses covers,
requires Gutenberg START/END markers and refuses residual branding, oversized
chapters, missing covers, or missing author death years. The first-run is dry-run.

Run `node scripts/import-classics.js`, manually check at least five books,
then `node scripts/import-classics.js --apply` with ADC to import. Review the
output for chapters actually split at heading boundaries, and local public-domain
law. **The import has not been executed; the shelves remain empty until data exists.**

## Part D — Paystack (static source inspection)

- Browser public key from `NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY`; server REST client
  and webhook signing secret from `PAYSTACK_SECRET_KEY`.
- Card purchases use a client Paystack reference and server `/api/paystack/settle`
  with verified Firebase identity, Paystack verify-success response, NGN checks,
  item-price checks, metadata user match and idempotent Firestore marker.
- Coins-for-Platinum and paid white verification use server entitlement endpoints.
- Bulk payouts use Paystack transfer API and require a verified Super Admin;
  there is also an accountant/supervisor separation.
- No real transaction or test transfer was performed. The actual installed
  production credentials were not accessible, so **LIVE key configuration
  cannot be established**. Static source inspection cannot verify webhook
  registration or receiving-account verification end-to-end.

## Part E — unresolved high-priority risks

1. **Do not deploy as a production-certified payment system yet.**
   `users/{uid}.coins` is still client-writable by existing roulette, streaks,
   chapter unlocks and other paths. A modified client can forge balances.
   Migrate the remaining flows to authenticated Admin SDK transactions, then
   prohibit client writes to `coins` in Firestore rules.
2. **Paid chapter content is publicly queryable.** `firestore.rules` gives
   `series/{id}/chapters/{id}` public read access, including paid prose text
   and image URLs. Client paywalls only protect normal UI. Move protected
   payloads behind server-authorized reads/short-lived URLs before promising
   paid content security.
3. **Client transaction records may distort payout accounting.** Rules allow
   signed-in users to create transaction ledger documents. The payout engine
   reads categories such as `chapter_unlock` and `tip` from that data.
   Require trusted server receipts and prohibit forging payout-related
   transaction categories in Firestore rules before production finance launch.
4. **Privileged profile self-writes are blocked in the NEW rules only.**
   Earlier rules permitted new self-created `isAdmin:true` and updates to
   `isAdmin`, `isFounder`, `adminType`, and sanction fields.
   The security fix exists on this branch but is **NOT DEPLOYED**.
   Inspect the current database for already-escalated accounts and revoke any
   illegitimate grants before relying on it.
5. **No device/persona interaction test completed.** Login, referral, age gate,
   reading, feed, DMs and calls, upload delivery, localizations, admin panels,
   wallet, notifications, and all cross-feature links still need manual or
   automated end-to-end tests against a staging Firebase project.

## Part F — launch gates

- Run GitHub Actions on this branch until **TypeScript and Next.js production
  build both pass**. Inspect run logs for errors, not just a Vercel deployment.
- Deploy rules with `firebase deploy --only firestore:rules` using an authorized
  project-specific Firebase CLI session **after** staging/rules tests.
- Review database migration output, execute it, then import and inspect Classics.
- Smoke-test all Part E personas. Avoid live Paystack payouts during testing.
- Only then merge the PR and deploy to production. Do not mark release
  "all done" with the above critical financial risks unresolved.
