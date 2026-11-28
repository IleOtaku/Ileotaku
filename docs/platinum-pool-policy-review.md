> **Status (Nov 2026): superseded by the user-centric pool in [creator-ledger.md](creator-ledger.md).**
> The data-integrity concerns below are resolved: reads now come from server-written receipts that
> snapshot paid membership at read time, each reader's fee only funds what that reader read, annual
> plans are recognised across their months, and refunded charges are excluded at close. The
> business/legal sign-off items (revenue basis, tax, effective date) remain on the release checklist.

# Platinum creator pool: policy and data-integrity review

## Current implementation (not a payout approval)

The current code allocates 30% of gross Platinum subscription receipts to a monthly read-based pool, then assigns creators 60% of their calculated pool share. That means the current creator-facing share is effectively 18% of eligible gross Platinum revenue before any other adjustments. The remaining 40% of the pool allocation and 70% of subscription receipts outside the pool remain with the platform under the current formula.

The pool's revenue input includes server-verified NGN Platinum subscription purchases and, for version-2 coin-funded Platinum purchases, the verified NGN cost basis consumed. Phantom Coins and unpriced legacy coins do not create this cash basis.

## Unresolved policy questions

1. **Pool funding rate:** Is 30% of gross subscription revenue the approved allocation? The current code comment explicitly says this needs business/legal confirmation.
2. **Creator share:** Is 60% of the pool the agreed creator distribution, and is the remaining 40% retained by ÍléOtaku?
3. **Revenue basis:** Should the pool use gross receipts, or net receipts after Paystack fees, refunds, chargebacks, taxes, and other statutory deductions? The present calculation uses recorded gross product value, not bank settlement net.
4. **Coin-funded Platinum:** Should the pool include the cost basis of purchased coins consumed for Platinum, and how should discounts, bonuses, and historic coin lots be treated? Phantom Coins currently carry no cash basis.
5. **Eligible activity:** Should the pool count chapter reads only, animation watch completions, or both? Current code counts reading-history records and server-verified animation watch receipts.
6. **Membership at read time:** Current chapter-read allocation tests the reader's *current* `isPlatinum` flag when the payout period is calculated. It does not prove that the reader had Platinum at the time of each historical read. Historical membership state cannot safely be reconstructed from current profiles.
7. **Self-reading and eligibility:** Current code excludes a creator reading their own work and excludes imported public-domain Classics. Confirm that these exclusions match the published agreement.
8. **Effective date and amendments:** Define the date from which the final policy applies and how policy changes affect already accrued periods.

## Data-integrity concern

The earnings calculator uses `users/{uid}/history` records filtered by `readAt`. Those records do not contain a server-authenticated Platinum-at-read snapshot in the current calculation. Until a server-authoritative read receipt records the reader's membership status at the time of the qualifying activity, the historical read denominator and creator shares are not audit-grade. A current profile flag is not historical evidence.

Do not backfill historical membership state by copying today's `isPlatinum` value onto old reads. That would manufacture evidence.

## Recommendation

Keep the Platinum payout component on hold. Obtain written approval from the business owner and a qualified Nigerian legal/accounting reviewer for the pool percentage, creator split, revenue basis, eligible activity, refund treatment, and effective date. Then implement a server-verified, immutable activity receipt that snapshots membership eligibility at event time, test it in staging, and only calculate payouts from periods whose evidence meets the approved policy.

No payout should be generated from this review document. It records unresolved decisions, not an approved financial policy.
