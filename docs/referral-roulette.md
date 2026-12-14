# Referral roulette

A referrer earns one spin for each invited friend who **pays** for Platinum or Oba. Every prize is a
**Platinum-features pass**. A pass never includes Platinum credits and never brings in money.

## Rules

- **Who counts:** the friend joined through the referrer's link (`referralClaims/{friend}`). The
  referral can only be added in the first 7 days after signup.
- **Purchase window:** the friend's first real-money Platinum or Oba purchase must come within
  **30 days** of joining. Joining time is `refereeJoinedAt`, taken from Firebase Auth. Older claims
  fall back to `createdAt`.
  - Purchases are read from `platinumRevenue`, so both card (Paystack) and coin purchases count.
  - Purchases with no money behind them (complimentary access) never count.
- **Unlocking:** a spin unlocks **7 days** after that payment, if the payment still stands.
  - **Card payment:**
    - A processed refund or a lost chargeback voids the spin.
    - A refund in progress or an open chargeback makes it wait.
    - A failed refund, or a chargeback that was won, is fine.
  - **Coin payment:** a coin wallet under refund review (`coinWalletControls`) makes it wait.
- **One spin per friend, ever.** The spin's document id is the friend's uid (`referralSpins/{friend}`).

## Prizes

| Pass       | Chance |
|------------|--------|
| 30 minutes | 25%    |
| 2 hours    | 20%    |
| 6 hours    | 15%    |
| 1 day      | 15%    |
| 2 days     | 10%    |
| 5 days     | 9%     |
| 7 days     | 4%     |
| 14 days    | 2%     |

The odds appear in the app (Settings → Referral link → Odds) and on the help page. The server draws
each prize with `crypto.randomInt`; the browser only animates the wheel to the result.

If the referrer already has paid Platinum, Oba or another pass, the new pass starts when those end.
A prize is never lost to time the referrer already has.

## What a pass does and doesn't do

`users/{uid}.platinumPassUntil` is written only by `POST /api/referrals/rewards`. The rules block it
on signup, on owner updates and on admin updates.

**Turns on:**
- `platinumActiveNow` in `lib/earlyAccess.ts`, which covers early access, packs, cover styles,
  members hub, downloads and anonymous profile visits.
- `hasPlatinumPerks` in `lib/oba.ts`.
- `platinumPerks()` in the rules, which covers chat wallpaper and bubbles, and 2K/4K uploads.
- On the client, `hooks/useAuth.ts` shows the signed-in profile as Platinum (`withPlatinumPass`),
  marked `platinumViaPass`.

**Never turns on:**
- **Platinum credits:** `hasPaidPlatinumNow` on the server; `hasPaidPlatinum` and
  `usePlatinumCredits` on the client skip `platinumViaPass`.
- **The Platinum pool:** money comes only from `platinumRevenue`, and a pass has none. Episode
  watches by pass holders are dropped because they have no revenue.
- **The "already subscribed" state** on the pricing page, so a pass holder can still subscribe.

## Nothing runs on a schedule

Opening the rewards panel (`GET /api/referrals/rewards`):
- finds new spins and unlocks the ones that have cleared;
- marks friends whose 30-day window has passed with `spinCheck: "none"`, so they aren't checked
  again.

At spin time the payment is checked again inside the transaction, so a refund that arrives late
still voids the spin. Accounts on an anti-cheat hold can't spin. A request that names a prize is
recorded as a `tampered_request`.

Tests: `scripts/test-referral-roulette.cjs`, plus pass cases in `scripts/test-firestore-rules.cjs`.
