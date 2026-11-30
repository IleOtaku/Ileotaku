# Creator ledger, Platinum pool and payouts

This is how ÍléOtaku tracks what it owes creators and pays them. It replaces the old system, which rebuilt earnings by scanning the whole database every month and then sent amounts typed in the accountant's browser.

All money is stored as **integer kobo** (₦1 = 100 kobo). Shares are rounded down, so the platform can never owe more than it received, and allocations always add up exactly.

## The economics

**Real money only.** Every coin is bought through Paystack. Nothing mints free coins: there are no promotional ("Phantom") coins, roulette, streak, referral, reading-challenge or "watch an ad" coin rewards, and no ad-unlocked chapters or ad-funded Platinum. Bigger coin packs are a volume discount (330 coins for ₦1,500, 880 for ₦3,500), never bonus coins. The only code path that credits a wallet is verified Paystack settlement, and a test enforces that.

| Source | Creator share | Of what |
|---|---|---|
| Chapter coin unlock | 70% | The verified naira the reader paid for the coins they spent |
| Tip | 85% | The verified naira behind the coins the tipper sent |
| Sticker-pack sale | 70% | The verified naira behind the coins the buyer spent |
| Platinum | 60% | **Each subscriber's own** monthly fee, split across the creators *that subscriber* read |
| Feed ads and boosts | 0% | During the launch period |

Everything else people buy (the verification badge, boosts, ad-free hours, visitor reveals, cover styles, official sticker packs) is platform revenue.

**Coins are a liability until spent.** When someone buys coins, the platform owes them chapters or items. The finance overview shows unspent coins at their naira value, next to what is owed to creators. Revenue is *recognised* only when coins are spent, when a Platinum month is covered, or when a cash-only item is bought, and that recognised figure is what the platform margin is computed from.

**Ads:** display ads (PropellerAds) only run if a publisher ID is configured, and their revenue is not yet recorded in the books. Rewarded ads were removed because they were a timer around the app's own promo box, not a real ad network. They should only come back with a network that confirms each view server-side and reports revenue that can be recorded.

The numbers live in `lib/earningsConfig.ts` (`CREATOR_SHARE_BPS`). The Creator Agreement page, the pricing FAQ, the earnings chart and the server all read from there, so they can't drift apart.

**What changed from before, and why**

- **Tips are now withdrawable cash.** The Agreement promised 85% of tips, but the old code gave creators spendable coins that could never be cashed out. Creators now earn 85% as money, and *don't* also receive coins, which would pay the same naira twice.
- **Platinum is user-centric.** The old pool counted "reads" from browser-written history: every chapter open added a row, and nothing checked it, so one account could claim most of the pool. Now:
  - the server writes the read receipt (`/api/reading/receipt`);
  - each chapter counts once per reader per month;
  - the receipt is only written if the reader's paid Platinum is active at the time of the read;
  - most importantly, a reader's fee can only go to what *that reader* read. A fake account reading a friend's work a thousand times can only move its own ₦2,000.
- **Platinum is revenue-recognised.** An annual plan's ₦20,000 is spread over the months it covers (`allocateAcrossMonths`), instead of landing in one month as a windfall.
- **Platinum creators get 60% of the fee, up from 18%.** The old formula paid creators 60% of a 30% pool. Platinum readers unlock paid chapters for free, so the subscription is the only way those reads pay creators; 18% was far below the unlock economics it replaces.
- **Coin prices for Platinum and verification match cash.** Paying with coins used to be 56–61% cheaper than paying cash. Coin prices now match the cheapest coin pack (`coinParityPrice`): 510 coins monthly, 5,030 annual, 260 for the badge.
- **Minimum payout is ₦1,000, and balances roll over.** Nothing is forfeited, and the platform pays Paystack's transfer fees. The old Agreement promised "no minimum" while the code silently dropped anyone without bank details.

## Data model

| Collection | Written by | Purpose |
|---|---|---|
| `creatorBalances/{uid}` | server | `availableKobo`, `reservedKobo`, `lifetimeEarnedKobo`, `lifetimePaidOutKobo`, and `workEarnedKobo.{workId}` (unlocks and tips per work, shown on each work card; counted from entries posted after it was added, and Platinum shares are not split by work) |
| `creatorBalances/{uid}/ledgerEntries/{id}` | server, append-only | Every earning, payout, return and adjustment |
| `payoutRuns/{runId}` | server | Frozen run: lines, holds, totals, Paystack state |
| `payoutTransfers/{reference}` | server | Reference → run lookup for webhooks |
| `ledgerAdjustments/{id}` | server | Two-person corrections |
| `platinumRevenue/{source}_{period}` | server | One purchase's share of revenue for one month |
| `platinumReadReceipts/{period}_{reader}_{work}_{chapter}` | server | Platinum reads that count |
| `platinumPoolCloses/{period}` | server | Close status and totals; makes closing a month idempotent |

**Invariant, checked by the tests after every scenario:** the sum of a creator's `ledgerEntries.amountKobo` equals `availableKobo + reservedKobo`.

Earnings are posted inside the same Firestore transaction as the reader's coin spend, so an unlock can never exist without its earning, or the other way round. Creators can read their own balance and entries; finance roles can read everything; no client can write any of it (`firestore.rules`).

## Lifecycle of a payout

1. **Prepare** (Accountant, or a Super Admin): Finance Dashboard → Payout Runs → *Prepare run*.
   - The server first closes any finished Platinum month.
   - Then, for every creator owed at least ₦1,000 who has a verified bank account and no hold, it **reserves** that exact balance in a transaction.
   - Everyone else is listed as *held* or *below minimum*, and their money stays owed.
   - Only one run can be open at a time.
2. **Review** (a different Super Admin): Overview → payout card. This shows the frozen lines, held creators, the live Paystack balance and transfer fees. The reviewer can approve and send, or reject with a note (which releases the reservations).
3. **Send.** This needs `CREATOR_PAYOUTS_ENABLED=true` on the server, and the person sending must not be the one who prepared the run.
   - Bank details and holds are re-checked.
   - The Paystack balance must cover the amounts plus fees.
   - The server writes each `payout` ledger entry *before* calling Paystack, and uses a deterministic transfer reference, so a retry can never pay twice.
4. **Outcome.** The Paystack webhook, or *Check status*, applies the result:
   - **Paid:** the line is marked paid.
   - **Failed or reversed, even after success:** a `payout_returned` entry puts the money back in `availableKobo`, the creator is notified, and the money goes out in the next run.
   - **Confirmed paid after it was marked failed:** this is corrected with a `payout_direct` debit and flagged for review.
   - **Network failure mid-send:** lines stay *in transfer*. Use *Check status*, which asks Paystack by reference, and never resend by hand.

**Holds** (balance still owed, payout waits):
- no verified bank account;
- the account is suspended or creator access is under review;
- **the bank account was changed in the last 72 hours**. This protects against account takeover; the creator is notified on every change.

**Adjustments:** Creator Balances → creator → *Propose*. A different Super Admin approves it on the Overview tab, and it becomes an `adjustment` entry. Nothing is ever edited in place.

## Platinum month close

Creator Balances → Platinum pool → *Close {month}*. A month can be closed from two days after it ends, which leaves time for late receipts and refunds; preparing a payout run also closes it automatically. Closing:

- excludes any charge with refund activity;
- posts one `platinum_{period}` entry per creator, exactly once;
- records how much was allocated and how much stayed unallocated (subscribers who read nothing eligible).

## Migrating existing data

`npm run finance:migrate-creator-ledger -- --project-id <p> --confirm-project <p>` runs as a **dry run** and reports what it would post.

- **Credited:** only version-2, server-verified chapter unlocks with a verified naira cost basis, at 70%.
- **Never credited:** legacy coins with no verified price, version-2 tips (the creator already holds those coins), and historical Platinum (its reads were browser-written).
- **Legacy payouts:** `--include-legacy-payouts` records transfers that the old system marked as paid, so they aren't paid again.

Add `--apply` to post. Entry IDs are deterministic, so running it again never double-posts.

## Retiring old promotional coins

`scripts/retire-phantom-coins.cjs` (workflow operations `retire-phantom-coins-dry-run` / `-apply`) removes any coin balance without a Paystack purchase behind it. Purchased Coins and their cost basis are never touched, and every removal is recorded in that user's coin ledger as `phantom_retired`.

## Release checklist (before setting `CREATOR_PAYOUTS_ENABLED=true`)

- [ ] Deploy indexes and rules: GitHub → Actions → *Firebase release operations* → `deploy-firestore-indexes`, then `deploy-firestore-rules` (both need the `CONFIRM-ILEOTAKU-PRODUCTION` confirmation). Wait for the indexes to show *Enabled* in the Firebase console. Until then, the finance overview and the creator Payout tab can error.
- [ ] Run `creator-ledger-dry-run` from the same workflow. Have the accountant review it against the Paystack reconciliation (`docs/finance-reconciliation.md`), then run `creator-ledger-apply`. (To also record old paid payouts, run the script locally with `--include-legacy-payouts`.)
- [ ] Confirm the Paystack webhook URL is `https://<domain>/api/paystack/webhook`, with transfer events enabled.
- [ ] Get a qualified reviewer to sign off on the economics above (gross vs. net of Paystack fees, VAT treatment) and the updated Creator Agreement.
- [ ] Test in staging with Paystack test keys: prepare → reject; prepare → send; force a failed transfer and watch it return to the balance; run *Check status*.
- [ ] Set `CREATOR_PAYOUTS_ENABLED=true` in production only after a separate, explicit approval.

Earnings accrue in the ledger whether or not payouts are switched on, so nothing is lost while the switch is off.

## Tests

- `npm run test:creator-ledger`: maths, unlock/tip accrual, read receipts, the Platinum close, every payout path, adjustments, and the backfill planner. These run the real route and engine code against `scripts/fake-firestore.cjs`.
- `scripts/test-real-money-economy.cjs`: sticker sales pay creators real earnings, cosmetics need Purchased Coins, and streaks and referrals mint nothing. `scripts/test-coin-provenance.cjs` enforces that only Paystack settlement can credit a wallet.
- `scripts/test-firestore-rules.cjs`: real emulator tests, including the ledger lockdown (CI job `firestore-rules`).
