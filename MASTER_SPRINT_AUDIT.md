> **Historical work log, not the final release status.** Several findings below were fixed in later commits. For the current security state, verified checks and unresolved release blockers, read [MASTER_SPRINT_FINAL_REPORT.md](./MASTER_SPRINT_FINAL_REPORT.md). Do not interpret the old bullet points below as current.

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
3. **Historical payout data needs reconciliation.** The continuation now
   rejects browser-created payout-related transaction categories and calculates
   creator payout inputs only from `serverVerified: true` receipts written by
   authenticated server routes. This closes the new-entry spoofing path ONLY
   after deploying revised rules. Legitimate historical receipts without this
   flag are deliberately excluded until reconciled by a trusted migration;
   do NOT release payouts against unverified historical ledger entries.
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

## Continuation after PR opened (2026-10-09)

- `52ef1d3`: Authenticated `/api/chapters/unlock` calculates the real chapter
  price from Firestore, confirms current author badge and chapter status, and
  writes the deduction, unlock and `serverVerified` receipt atomically.
  Firestore rules stop client creation of unlock docs and monetary ledger
  categories, and `lib/earnings.ts` ignores unverified legacy receipts.
  Existing client UI still uses the same unlock buttons and reading paths.
- `651d0ce`: Ad-free hour now uses the server coin entitlements transaction,
  and client writes to `adsFreeUntil` are prohibited.
- `802f1a0`: Removed obsolete client-payment imports identified by CI lint.

**Required follow-ups:**
1. Migrate ALL remaining client coin mutations (roulette, streaks, reading
   challenges, series completion, sticker packs, boosts and visitor reveal)
   into authenticated server transactions. Only then forbid ALL direct
   browser writes to `users/{uid}.coins`.
2. Audit/reconcile earlier transaction ledgers before any payout calculations.
   `serverVerified: true` is a new provenance marker, not a retroactive proof
   of historical charges or creator payouts.
3. Data access to priced chapter image/text payloads still bypasses the UI
   paywall. A server-authorized delivery and migration is required.
4. Never deploy schema/rules changes in isolation. Use a staging Firebase
   project for rule tests; then deploy migration, endpoints and rules together.

## Security continuation: client-coin-write migration (2026-10-09)

Additional branch commits:
- `ac781fa`: server-authoritative roulette and once-daily reading streak, with transactional coin rewards. Streak claims check the user's same-day chapter-history entry.
- `1ed88e4`: authenticated sticker purchases (including creator sale share) and 24-hour visitor reveal, all charged atomically. Clients can only add genuinely free sticker packs.
- `f3c8e04`, `6230da9`, `afd2c39`: authenticated server-side feed boosting with shared, pure ranking score and boost tiers; fix CI integration.
- `dd0dfa7`: after buying reveal, load the newest three anonymous visitor profiles (previous UI never fetched them).
- `ec8ff20`: block creator self-approval of pending sticker packs in Firestore rules.
- `009e153`: server-issued, idempotent challenge milestones and series-completion rewards; users can no longer directly alter `users/{uid}.coins` in revised rules.
- `1e8c639`: retry one-time series bonus settlement on later reads if its first request fails.

### Important security and business limitations

**Coin balances are protected by the proposed rules only.** These changes must be deployed
atomically with ALL new API routes. Deploying the rules without these routes would break
coin rewards and purchases; deploying the routes without the rules leaves balance tampering possible.

**Challenge activity isn't cryptographically verified.** Its progress document is still client-
writable, and reading history can be fabricated by a malicious client. This release restricts
awards to a finite set of monthly milestones, caps their amounts server-side and enforces
one-time claim markers. That mitigates unlimited reward replay but not fraudulent reading.
Move reading checkpoints and challenge progress to a server-attested event pipeline before
considering challenge rewards abuse-proof.

**Series completion** is awarded once per published work using server-verified collection
existence, published chapter count, completed progress and an immutable payout claim marker.
The reader progress itself remains client-written, so a malicious client may claim a one-time
bonus per valid work without actually reading. Back-end chapter-delivery/reading receipts are
a longer-term requirement.

**Paid chapter data remains readable from public Firestore rules.** The UI paywall alone
does not protect paid prose text or image URLs from direct API access.

**Visitor anonymity is not confidential.** The owner can still read visitor UID records
from the Firestore collection even before purchasing the reveal. A truly anonymous/revealable
visitor feature needs server-held identity records and a paid, server-authorized lookup.

**Production has NOT been touched by this branch.** Firebase rules, database migrations,
Classics import and five-book content validation require project-specific credentials.
This is a draft PR, not a deployed or security-certified release.

**Historical payout records are excluded** from new verified payout calculations.
An accountant must reconcile legitimate older records before paying creators; never
blindly mark legacy browser-created transactions as server-verified.

### Suggested staging verification matrix

1. A normal user cannot set `isAdmin`, `isFounder`, `coins`, `adsFreeUntil`,
   `lastRouletteSpin`, `streakDays` or `verifiedType` through Firestore.
2. Two concurrent roulette calls credit once; streak rewards credit once; rejection
   on no reading history does not credit.
3. Concurrent purchases of the same sticker pack charge once and credit the artist once.
   No creator can approve their own sticker pack. Free packs remain claimable.
4. Concurrent unlock calls charge once and grant one chapter unlock record.
5. Post boosting verifies ownership and price; unauthorized clients cannot set boost level.
6. Series and challenge coin rewards are idempotent on repeated requests.
7. After a white verification expiration or creator badge revocation, existing paid
   chapters resolve as free to read while old unlock records stay valid.
8. All new API routes return 401 for missing/invalid ID token, and credit no coins.
