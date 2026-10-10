# ÍléOtaku master sprint: final engineering handoff and release status

**Date:** October 10, 2026  
**Repository:** IleOtaku/Ileotaku  
**Branch:** `codex/master-sprint-continuation`  
**Pull request:** #1, draft; `main` unchanged.  
**Verdict:** Substantial code implementation and security audit completed. **Production release NOT APPROVED.** This report supersedes chronological/historical findings in `MASTER_SPRINT_AUDIT.md` where new code has since fixed the problem.

## Executive assessment

The sprint now includes monetization cleanup, verified chapter price enforcement, an importable public-domain Classics library, Paystack source review, server-verified payment and reward operations, chapter-content read controls, privacy improvements, emulator security rules testing, release workflows, and TypeScript/build CI.

These are code-level results. No user identities, payment details, live transactions, or production Firestore documents were accessed. Production configuration, content migrations, and interactive testing are not verified and must never be represented as complete.

### Part A: Monetization

- Claude's recovered commits `84caa9a`, `b4a307c` implement free upload resolutions, the new verification model, Platinum monthly/yearly tiers, and pricing cleanup.
- Continuation `ef33c6b` moves the ad-free hour to a between-chapter card; `651d0ce` moves its 5-coin charge to an authenticated server transaction.
- The remaining contextual extras and hourly Platinum require a full signed-in UI regression pass to verify the intended placement and grandfathering. No real purchase exercised.

### Part B: Creator chapter pricing

- Pre-sprint: the creator editor accepted 0 or any positive price, and Firestore rules did not cap prices or check the current author's verified role.
- New policy: 0 for free, 1–15 coins when approved Creator/Publisher (or founder/admin), with first five chapter numbers always free. Paid white verification alone confers no pricing rights.
- Client and Firestore rules check the badge; revoked badge makes chapters free at read time while old purchased unlocks persist.
- Price handling and Creator Agreement updated (`lib/chapterPricing.ts`, `lib/publishedSeries.ts`, editor components, `firestore.rules`, Creator Agreement).
- Added dry-run-first migration `scripts/backfill-chapter-pricing.js` to print actual legacy min/max and every noncompliant chapter, then optionally set those prices to zero.
- **Not done:** real database backfill and actual affected-chapter inventory. Cannot know the current number of legacy invalid prices without authorized Firebase Admin access.

### Part C: Classics, public-domain prose

- New `lib/classics.ts`: `searchClassics`, `getPopularClassics`, `getClassic` with English/French, Gutendex copyright flag false, and all authors' death year before 1956.
- New `scripts/import-classics.js`: approximately 50 books, cover validation, Gutenberg start/end trimming, branding rejection, heading-aware splits and roughly 3,000-word chunks, 750KB chapter ceiling, zero coin price, no creator, no creator earnings. Default is dry run. Supports `--apply` and `--limit=N`.
- Browse and Explore show imported Classics; creator earnings and trending rankings filter them; the prose detail page gives public-domain attribution.
- Source host issue: https://gutendex.com/books responds **HTTP 403** from GitHub Actions. The dry-run did **not** produce five checked titles, and zero titles were imported.
- Set `GUTENDEX_API_ORIGIN` and `NEXT_PUBLIC_GUTENDEX_API_ORIGIN` to a trusted accessible self-hosted Gutendex endpoint. The optional CI spot-check is manual while public access is blocked.
- **Not done:** live import and post-import inspection of five actual titles; server content checks do not substitute for a human copyright/content review.

### Part D: Paystack static source review

- `NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY` is consumed client-side from environment; `PAYSTACK_SECRET_KEY` is consumed server-side for verification, webhook and transfers. No literal hardcoded Paystack secret or test key was found during repository source searches.
- Card purchases settle through `/api/paystack/settle`; server independently verifies Paystack transaction status, reference/amount/currency, purchase identity and idempotency.
- Coins-for-Platinum and paid white verification use server-entitlement transactions. Transfers still require a validated Super Admin and separate payout controls.
- Authenticated server transactions now govern chapter unlocks, roulette, streak claims, ad-free hour, stickers, 70% creator sticker credit, profile visitor reveal, feed boosts, monthly reading milestones and series-completion coins.
- Ledger entries used for new creator payouts require `serverVerified:true`; legacy client-originated transactions are excluded pending reconciliation.
- **Not done:** prove production credentials are LIVE (rather than test), prove configured Paystack webhook URL, send/receive test payments or payouts. Real transactions were intentionally not made.

### Part E: Code audit, bugs fixed at root

| Subsystem | Root cause | Implementation |
|---|---|---|
| Creator chapter pricing | No upper price bound or current verification gate | Editor, `chapterPricing.ts`, Firestore checks and backfill |
| User role escalation | Self-owned `users` docs could assign admin/founder/publisher and cancel bans | `safeNewProfile`, `noSelfGrantedEntitlements` in rules |
| Coin economy | Browser-modifiable balance, unlock records, unpaid coins | Server-only transactional debits/credits, blocked self-written `coins` |
| Payout ledger | Browser could forge transaction evidence | Server receipts; earnings count only `serverVerified` entries |
| Paid chapter access | Public queries leaked chapter body and page URLs | Authenticated chapter-content API, public metadata-only listings, direct-read restrictions |
| R-rated chapter bypass | Raw chapter reads ignored age gate | Chapter API and Firestore checks |
| Creator ownership theft | Any signed-in recipient could mutate someone else's authorship fields | Atomic `/api/transfers/respond` plus owner/moderator field rules |
| Sticker submission takeover | Creator could approve own pending pack | Restrict editable fields and hold status pending |
| Visitor privacy | Raw anonymous visitor UIDs were readable by profile owner | Authenticated sanitized visitor API and private Firestore records |
| Visitor reveal UI | Paid reveal never retrieved the three newly exposed profiles | Viewer list refresh after purchase |
| Reading reward replay | Client progress/reward updates could mint coins repeatedly | One-time server `rewardClaims` and unique `chapterReceipts`; daily streak uses server receipt |
| Classics formatting | Generic Chapter N and flattened paragraphs | Preserve source chapter headings and paragraph breaks |
| Build process | Mismatched SWC lockfile entry and old client-payment imports | Dependency lock repair, TypeScript/lint/build checks |

**Linking checks:** Previous Claude commit `617b198` addressed ratings, subscriptions, referrals, collections, notifications and challenges. Continuation wired chapter access, visitor identity reveals and server-verified reading rewards. No exhaustive GUI-based verification of DMs/calls, stories, polls, collections, referrals, notification sounds, translation, admin tabs or every click was possible without authenticated staging sessions.

### Part F: Tests, build and release actions

- GitHub Actions runs `npx tsc --noEmit`, `npm run build`, and Node syntax checks on the import/migration scripts.
- Firestore emulator security regression tests cover paid chapter reads, unauthorized roles, fake balances/unlocks/transaction receipts, R-rated content, fake ownership and visitor identity leaks.
- At the latest verified pre-audit revision, TypeScript, build and emulator rules tests passed. Re-check latest PR status before merge; workflows can supersede earlier green runs.
- Dependency audit added after the security sweep found **8 production advisories: 1 critical and 7 high**. Critical affects Next.js 14.2.35; the suggested fixed major release is Next 16.4.0. A Next16 isolated compatibility job was added. **Do not waive the critical advisory** by removing the CI check.
- **Not done:** `firebase deploy --only firestore:rules`, chapter-price database backfill, Classics import, five-title validation, live transactions and authenticated persona end-to-end testing.

## Explicit release blockers and why

1. **Next.js critical advisory (must upgrade):** Next 14 line has no patch for newer RSC advisories; migrate to supported Next 16 (or a verifiably patched supported alternative) with matching React, ESLint and `eslint-config-next`, update package lock, run CI and do a staging smoke test. `sharp`, `source-map-js` and some Firebase/grpc transitive vulnerabilities also require upgrades or mitigation.
2. **Production/Firestore rollout:** New API routes and Firestore rules must be deployed together. Deploying old routes with new rules breaks user purchases and rewards; deploying new routes with old rules leaves security vulnerabilities. The authorized secret/CLI are not available in this chat.
3. **Cloudinary page URLs:** Legacy uploaded page URLs may remain publicly reachable on Cloudinary after they have been shared, even though new Firestore reads and chapter API are protected. Truly protected premium image assets require private authenticated Cloudinary delivery, migration of existing media and signed expiring URLs.
4. **Historical payout integrity:** Old legitimate transactions have no `serverVerified` flag and are omitted from the new payout calculation. An accountant must reconcile these against immutable Paystack confirmations and ledger history, without trusting the prior client as proof.
5. **Reading reward abuse:** Chapter-delivery receipts are immutable from the client, unique, and required for coin payouts, but fetching a chapter is not evidence of human reading. Harden with time/pacing/reading checkpoints and anti-automation controls before significant rewards.
6. **Classics service:** Shared Gutendex blocks automated runner traffic. A reachable self-hosted catalog and project-authorized credentials are required. Content copyright must be reviewed for target jurisdictions.
7. **Live persona QA:** Logged-out, free, Platinum, creator, publisher and admin flows still need staging users and interactive browser/device tests, especially payments, DMs/calls, feed links, language toggle, notifications, payouts, age gate and Firestore rule migration.

## Guarded release procedure

1. Resolve the **critical Next.js dependency advisory** and keep CI green, including the Firestore emulator security job.
2. Deploy a staging Firebase project with test accounts; verify all staged controls. Verify correct Firebase project ID before production.
3. Configure Vercel's server-only `FIREBASE_SERVICE_ACCOUNT`, required Paystack env vars, and hosting deployment of new API routes. Never put a service account or Paystack secret in a NEXT_PUBLIC variable.
4. Run `node scripts/backfill-chapter-pricing.js` read-only; inspect the report. After backup and approval, run with `--apply`.
5. Run `node scripts/import-classics.js --limit=5` with a reachable Gutendex host. Inspect the five outputs, then import up to 50 with `--apply` and inspect random imported Firestore chapters/covers.
6. Deploy API and rules changes in the correct release window. Test denied owner `coins` updates and successful authorized purchase paths.
7. Reconcile historical payout ledger, audit legacy privileged profiles, and migrate existing paid chapter image URLs to private signed delivery.
8. Conduct all persona acceptance tests; only then mark PR ready for review and merge.
9. The manual `.github/workflows/firebase-release.yml` has explicit production confirmation and requires an authorized service-account secret. It must be present on the default branch to appear as a manually selectable Actions workflow. Merely adding it to this PR has **not** run or deployed it.


## Engineering follow-up, October 10 (later commits)

- **Admin account deletion:** `6bdb8e4` removes the client-supplied admin UID as an authority source. The browser must send a valid Firebase ID token; the API rechecks current Super Admin role via `authenticate(request, "super")`, rejects self/founder/Super Admin deletion, and retains a server audit trail. The account's nested subcollections are recursively deleted. No production delete was attempted.
- **Next security upgrade shipped to the draft branch:** `c0b8bbd` updated `package.json` and its regenerated lockfile to Next 16.4.0, React 19.2.6, ESLint 9, and newer `sharp`. The job verified a build and zero critical production advisories; earlier audit references to Next 14 now reflect pre-upgrade state. `b47b528` additionally locks patched `@grpc/grpc-js` 1.14.6. There were **four high and zero critical** production advisories on the first post-upgrade audit before the grpc override; inspect the latest dependency-audit job for remaining counts.
- **CI lint modernization:** `f8b6fcb` installs an ESLint 9 flat config. New React Compiler-specific warnings remain visible but non-blocking while the existing syntax, hook and TypeScript gates continue. These should be reduced incrementally rather than suppressed permanently.
- Temporary write-enabled GitHub Actions package upgrade workflows were removed after completing their one-time operations.
- **Remaining blockers are still real:** new Firestore rules are not deployed, production keys and Paystack webhook settings are unverified, historical payout ledger is unreconciled, private Cloudinary delivery remains unresolved, Classics import hit Gutendex HTTP 403, and no fully authenticated multi-persona staging acceptance audit has run.

## Follow-up: ileotaku.com and referral recovery

- New permanent sharing origin: `https://ileotaku.com`. Updated
  `NEXT_PUBLIC_APP_URL` example, Open Graph base URL, sitemap, robots.txt,
  notification clickthrough links, social link previews and deployment guidance.
  Vercel's automatic preview URLs remain untouched by these code changes.
- Personal referral links use `https://ileotaku.com/join?ref=CODE` on
  Settings and profile. `/ref/CODE` redirects to the canonical entry point
  to support legacy messages already sent.
- `POST /api/referrals/code` issues a cryptographically random code in a
  server-side Firestore reservation transaction. Existing code owners retain
  their old codes.
- `POST /api/apply-referral` validates the Firebase ID token, checks
  the account creation date (within seven days), rejects self-referral,
  accepts both modern and legacy code lookup, and atomically writes a
  permanent `referralClaims/{newUid}` marker, two server-verified
  transaction records, 30 referral coins and 10 newcomer coins.
  Historical successful referrals listed in `referralStats.referred`
  are not paid again.
- Referrer statistics now populate both `referralStats` and the fields
  `referralCount`/`referralCoins` displayed in Settings. Firestore
  rules forbid client writes to any referral code, marker or reward field.
- Email and Google signup both retain unsuccessful referral codes for retry.
  `/join?ref=CODE` also carries the code in the signup URL in case
  browser storage is disabled. Added emulator tests rejecting forged
  referral fields, claim records and reserved codes.
- **Unverified deployment requirements:** connect and verify the purchased
  domain in Vercel, update Vercel production env vars, allow the hostname in
  Firebase Auth, update Spotify callback allowlist and Paystack webhook URL.
  Refer to `DEPLOY.md`; domain ownership alone does not configure DNS.
  Production referral redemption has not been exercised with real accounts.
- **Remaining abuse caveat:** idempotence prevents repeated credits for one
  signup, but it cannot prove that multiple separately created email accounts
  belong to distinct humans. Add email verification, App Check, or rate limits
  if abuse becomes material.

## Conclusion

**Code branch pushed; not a completed live launch.** This is a draft PR with substantial implemented work, green static checks on tested revisions, and transparent remaining blockers. Do not claim the platform fully pentested, the paywall unbreakable, or payments/live payouts certified.
