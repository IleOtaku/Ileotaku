# Creator ledger, Platinum credits and payouts

This is how ÍléOtaku tracks what it owes creators and pays them. It replaces the old system, which rebuilt earnings by scanning the whole database every month and then sent amounts typed in the accountant's browser.

All money is stored as **integer kobo** (₦1 = 100 kobo). Shares are rounded down, so the platform can never owe more than it received, and allocations always add up exactly.

**Three rules keep the platform out of debt:**
1. **Shares come from net money.** Every creator share is taken from what the platform actually keeps: the price minus the VAT inside it (7.5%, `VAT_BPS`) minus the Paystack fee the platform paid. Paystack's reported fee is recorded on each charge; when it isn't reported, the standard local fee is assumed (1.5%, plus ₦100 from ₦2,500, capped at ₦2,000).
2. **Earnings are held for 31 days** (`EARNINGS_HOLD_DAYS`) before they can be paid out, the window in which most refunds and card disputes arrive.
3. **Platinum pays per credit, capped by each member's own fee.** Unused credits stay with the platform.

## The economics

**Real money only.** Every coin is bought through Paystack. Nothing mints free coins: there are no promotional ("Phantom") coins, roulette, streak, referral, reading-challenge or "watch an ad" coin rewards, and no ad-unlocked chapters or ad-funded Platinum. Bigger coin packs are a volume discount (330 coins for ₦1,500, 880 for ₦3,500), never bonus coins. The only code path that credits a wallet is verified Paystack settlement, and a test enforces that.

**Who earns: creator monetisation.** Becoming a creator is free and instant, so it isn't also the key to the till. A creator earns only once monetisation is on (`lib/monetization.ts`): an approved creator or publisher badge, an account 30+ days old, 100 followers, and an audience of 100 different people who read one of their chapters, finished one of their episodes or finished one of their videos (counted server-side in `creatorAudience/{uid}`, by `/api/chapters/content`, `/api/animation/watch` and `/api/feed/engage`; the author never counts). The creator turns it on in Creator Studio (`/api/creator/monetization`), or a super admin grants or pauses it (`/api/admin/monetization`, audited in `monetizationAudit`). The record lives in `creatorMonetization/{uid}` (server-only); `users.monetized` is a display copy the rules stop clients from setting. Until it's on, every chapter is free (even under a fixed book price), tips are refused, and the animator share of Platinum stays with the platform. Earnings already posted are never taken back. Founders and admins are never gated.

| Source | Creator share | Of what |
|---|---|---|
| Chapter coin unlock | 70% | The **net** naira behind the coins the reader spent |
| Tip | 85% | The net naira behind the coins the tipper sent |
| Sticker-pack sale | 70% | The net naira behind the coins the buyer spent. **Stickers are free for now** (`STICKERS_FREE` in `lib/catalog.ts`): packs keep their price for when paid types launch, and the store grants them without coins. |
| Platinum credits | up to 60% | **Each member's own** net monthly fee, paid per credit spent on the creator's chapters |
| Feed ads and boosts | 0% | During the launch period |

## Platinum credits

Paying Platinum members get `PLATINUM_MONTHLY_CREDITS` (300) credits each calendar month. One credit pays for one coin of a chapter's price, so a 5-coin chapter takes 5 credits. A credit unlock is permanent, exactly like a coin unlock. Credits reset on the 1st and don't roll over. Founders and admins have complimentary Platinum: they read everything free, and nothing is paid or charged.

Each credit spent pays the chapter's creator:

> floor( 60% × the member's net Platinum revenue for the month ÷ 300 )

The net revenue comes from `platinumRevenue` slices, which already have VAT and fees removed (`netKobo`). Because the member's pool is divided by the *full* allowance and rounded down, spending every credit can never pay creators more than 60% of that member's net fee. The platform keeps at least 40%, plus everything behind credits that aren't used.

| Plan | Price | Net after VAT and fee | Creator pool / month | Per credit | A coin unlock pays |
|---|---|---|---|---|---|
| Monthly | ₦2,000 | ₦1,830 | ₦1,098 | ₦3.66 | ₦2.47–₦3.84 per coin |
| Annual | ₦20,000 | ₦18,205 (₦1,517/month) | ₦910 | ₦3.03 | |

Credits pay creators at least as well as a coin from the best-value pack does, so Platinum never makes a creator worse off than a coin reader.

**Animation.** Episodes are free to watch, so animators are paid from what each member's credits didn't use:
- Each paying member's finished episode (one `animationWatchReceipts` per episode per month) earns its animator `ANIMATION_EPISODE_CREDITS` (10) credits' worth at that member's rate: about ₦36.60 on monthly.
- The total comes out of the member's unused creator pool (`60% × net − credit payments`). If it asks for more than that, it's scaled down in proportion (`allocateByWeights`).
- Posted when the month closes, as one `platinum_anim_{period}` entry per animator (type `platinum_pool`, held 31 days like every earning).
- Complimentary (admin) viewers and refunded subscriptions fund nothing.

**Where it lives:**
- `platinumCredits/{uid}_{YYYY-MM}` holds `{ allowance, used, paidKobo }` (server-written; the member can read their own).
- `/api/chapters/unlock` with `method: "credits"` checks the allowance, pays the creator through a `platinum_credit` ledger entry, and writes the unlock, all in one transaction.

Everything else people buy (the verification badge, boosts, ad-free hours, visitor reveals, cover styles, official sticker packs) is platform revenue.

**Coins are a liability until spent.** When someone buys coins, the platform owes them chapters or items. The finance overview shows unspent coins at their naira value, next to what is owed to creators. Revenue is *recognised* only when coins are spent, when a Platinum month is covered, or when a cash-only item is bought, and that recognised figure is what the platform margin is computed from.

**Ads:** ads are sold in-house through ÍléOtaku Ads (`docs/in-house-ads.md`). All ad revenue stays with the platform; creators earn nothing from ads (`CREATOR_SPLITS.adRevenue` is 0) and no ad money ever enters the creator ledger. Prepaid ad budget is a liability until delivered: revenue is recognised per viewable impression (CPM) or click (CPC) as `spentKobo` on each campaign, and unspent budget is refundable.

The numbers live in `lib/earningsConfig.ts` (`CREATOR_SHARE_BPS`). The Creator Agreement page, the pricing FAQ, the earnings chart and the server all read from there, so they can't drift apart.

**What changed from before, and why**

- **Tips are now withdrawable cash.** The Agreement promised 85% of tips, but the old code gave creators spendable coins that could never be cashed out. Creators now earn 85% as money, and *don't* also receive coins, which would pay the same naira twice.
- **Platinum is credits, not unlimited reading.** Unlimited reading let one heavy reader take hundreds of chapters for ₦2,000, diluting creators to a few naira a chapter. Credits give every member a generous monthly allowance, pay creators a fixed, predictable amount per credit from that member's own fee, and leave unused value with the platform. (The earlier "user-centric pool" split each fee by read receipts at month end; receipts and `/api/reading/receipt` are retired.)
- **Platinum is revenue-recognised.** An annual plan's ₦20,000 is spread over the months it covers (`allocateAcrossMonths`), instead of landing in one month as a windfall.
- **Shares are net of VAT and fees, and earnings are held 30 days.** Before, creators got their percentage of the gross price while the platform paid VAT and Paystack's fee out of its own share, which on a tip left about 6%. A dispute after payout came out of the platform's pocket.
- **December 2026: the hold is 31 days, card disputes are handled, and each earning shows its breakdown.** A hold covering a full calendar month catches disputes and refunds that land on day 30. Paystack `charge.dispute.*` events freeze the buyer's Purchased Coins, keep the payment out of the Platinum pool and alert finance admins with Paystack's response deadline (`lib/server/handlePaystackDispute.ts`); lost disputes and processed refunds wait in Admin → Finance → Payment issues until a super admin reconciles them. New earning entries record what the buyer paid, what was left after VAT and card fees, and the share (`paidKobo`, `netKobo`, `shareBps`), shown per entry in Creator Studio → Payout. Entries already posted keep their 30-day release date.
- **Coin prices for Platinum and verification match cash.** Paying with coins used to be 56–61% cheaper than paying cash. Coin prices now match the cheapest coin pack (`coinParityPrice`): 510 coins monthly, 5,030 annual, 260 for the badge.
- **Minimum payout is ₦1,000, and balances roll over.** Nothing is forfeited, and the platform pays Paystack's transfer fees. The old Agreement promised "no minimum" while the code silently dropped anyone without bank details.

## Data model

| Collection | Written by | Purpose |
|---|---|---|
| `creatorBalances/{uid}` | server | `availableKobo`, `reservedKobo`, `pendingKobo` (earned, inside the 31-day hold), `lifetimeEarnedKobo`, `lifetimePaidOutKobo`, and `workEarnedKobo.{workId}` (unlocks and tips per work, shown on each work card; counted from entries posted after it was added, and Platinum shares are not split by work) |
| `creatorBalances/{uid}/ledgerEntries/{id}` | server, append-only | Every earning, payout, return and adjustment. Earnings carry `pending` and `maturesAt`; maturing only flips `pending` |
| `payoutRuns/{runId}` | server | Frozen run: lines, holds, totals, Paystack state |
| `payoutTransfers/{reference}` | server | Reference → run lookup for webhooks |
| `ledgerAdjustments/{id}` | server | Two-person corrections |
| `platinumRevenue/{source}_{period}` | server | One purchase's share of revenue for one month: gross `amountKobo` and `netKobo` |
| `platinumCredits/{uid}_{period}` | server | A member's credits for one month: allowance, used, paid to creators |
| `platinumPoolCloses/{period}` | server | The month's accounting record; makes closing idempotent |
| `paystackCharges/{reference}` | server | Each settled charge, with `merchantFeeKobo`, `vatKobo` and `netKobo` |

**Invariant, checked by the tests after every scenario:** the sum of a creator's `ledgerEntries.amountKobo` equals `availableKobo + reservedKobo + pendingKobo`.

**The 31-day hold.** Every earning entry (unlocks, credits, tips, sticker sales) is posted to `pendingKobo` with `maturesAt` = 31 days later. `matureCreatorEarnings` moves due entries to `availableKobo`, one transaction per creator that re-checks each entry, so it can't move money twice. It runs before every payout run and whenever a creator opens their Payout tab. Only `availableKobo` is ever reserved for payout. Adjustments and returned payouts aren't held.

Earnings are posted inside the same Firestore transaction as the reader's coin spend, so an unlock can never exist without its earning, or the other way round. Creators can read their own balance and entries; finance roles can read everything; no client can write any of it (`firestore.rules`).

## Lifecycle of a payout

1. **Prepare** (Accountant, or a Super Admin): Finance Dashboard → Payout Runs → *Prepare run*.
   - The server first closes any finished Platinum month and releases every earning whose 31-day hold has ended.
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

Creator Balances → Platinum month → *Close {month}*. A month can be closed from two days after it ends, which leaves time for late refunds; preparing a payout run also closes it automatically. Creators were already paid per credit when each unlock happened. Closing posts the animators' entries (idempotent: one per animator per month) and records:

- recognised revenue and its net after VAT and fees;
- refunded charges, which are excluded;
- credits used and what they paid creators;
- animation episode watches and what they paid animators (posted by the close);
- what the platform kept (net minus credit and animation payments).

## Migrating existing data

`npm run finance:migrate-creator-ledger -- --project-id <p> --confirm-project <p>` runs as a **dry run** and reports what it would post.

- **Credited:** only version-2, server-verified chapter unlocks with a verified naira cost basis, at 70%.
- **Never credited:** legacy coins with no verified price, version-2 tips (the creator already holds those coins), and historical Platinum (its reads were browser-written).
- **Legacy payouts:** `--include-legacy-payouts` records transfers that the old system marked as paid, so they aren't paid again.

Add `--apply` to post. Entry IDs are deterministic, so running it again never double-posts.

## Retiring old promotional coins

`scripts/retire-phantom-coins.cjs` (workflow operations `retire-phantom-coins-dry-run` / `-apply`) removes any coin balance without a Paystack purchase behind it. Purchased Coins and their cost basis are never touched, and every removal is recorded in that user's coin ledger as `phantom_retired`.

## Clearing earnings paid from refunded coins

Every coin purchase before the relaunch was refunded and the coins were zeroed (`scripts/reset-coin-balances.cjs`), but the creator earnings those coins had paid for were still in the ledger. `scripts/clear-refunded-earnings.cjs` (workflow operations `clear-refunded-earnings-dry-run` / `-apply` / `-apply-including-platinum`) takes them back out:

- It clears coin-funded earnings (unlocks, tips, gifts, sticker and flair-pack sales) posted before the latest coin reset finished, or before `--before <ISO time>`. `--include-platinum` clears Platinum earnings before then too.
- One `clawback` entry per work removes the money; the cleared earnings are marked `clearedAt` / `clearedBy` and stop being pending, so they never mature. The ledger invariant holds.
- Each creator's old balance and the cleared entry ids are copied to `refundedEarningsClears/{runId}/creators` first. A creator whose balance would go below zero (money reserved or paid out) is skipped and listed. Running it again does nothing.

## Release checklist (before setting `CREATOR_PAYOUTS_ENABLED=true`)

- [ ] Deploy indexes and rules: GitHub → Actions → *Firebase release operations* → `deploy-firestore-indexes`, then `deploy-firestore-rules` (both need the `CONFIRM-ILEOTAKU-PRODUCTION` confirmation). Wait for the indexes to show *Enabled* in the Firebase console. Until then, the finance overview and the creator Payout tab can error.
- [ ] Run `creator-ledger-dry-run` from the same workflow. Have the accountant review it against the Paystack reconciliation (`docs/finance-reconciliation.md`), then run `creator-ledger-apply`. (To also record old paid payouts, run the script locally with `--include-legacy-payouts`.)
- [ ] Confirm the Paystack webhook URL is `https://<domain>/api/paystack/webhook`, with transfer events enabled.
- [ ] Get a qualified reviewer to sign off on the economics above and the updated Creator Agreement. In particular, confirm the VAT position: `VAT_BPS` is 7.5%. If the business is VAT-exempt (for example as a small company under the Nigeria Tax Act 2025), set it to 0 so creators aren't short-changed.
- [ ] Test in staging with Paystack test keys: prepare → reject; prepare → send; force a failed transfer and watch it return to the balance; run *Check status*.
- [ ] Set `CREATOR_PAYOUTS_ENABLED=true` in production only after a separate, explicit approval.

Earnings accrue in the ledger whether or not payouts are switched on, so nothing is lost while the switch is off.

## Tests

- `npm run test:creator-ledger`: maths, net-of-VAT-and-fee shares, the 31-day hold, Platinum credits (rate, allowance, cap, complimentary access) and month close, every payout path, adjustments, and the backfill planner. These run the real route and engine code against `scripts/fake-firestore.cjs`.
- `scripts/test-real-money-economy.cjs`: sticker sales pay creators real earnings, cosmetics need Purchased Coins, and streaks and referrals mint nothing. `scripts/test-coin-provenance.cjs` enforces that only Paystack settlement can credit a wallet.
- `scripts/test-firestore-rules.cjs`: real emulator tests, including the ledger lockdown (CI job `firestore-rules`).
