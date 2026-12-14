# ÍléOtaku Ads (in-house advertising)

ÍléOtaku sells its own ads. There is no PropellerAds, Monetag, AdSense or any other ad network
or third-party ad script on the site. Businesses buy campaigns at **/advertise**, our team reviews
them in the admin console's **Ads** tab, and they run in our own ad slots. **All ad revenue is the
platform's; creators earn nothing from ads** (`CREATOR_SPLITS.adRevenue = 0`).

## How other platforms do it, and what we copied

| | TikTok | Reddit | Meta (Nigeria) | ÍléOtaku |
|---|---|---|---|---|
| Structure | Campaign → ad group → ad | Campaign → ad group → ad | Campaign → ad set → ad | Campaign → up to 3 ads (A/B/C) |
| Buying | Auction (CPM/oCPM/CPV/CPC) | Auction (CPM, CPC) | Auction | **Fixed price**, no bidding |
| Minimum | $50/day campaign, $20/day ad group | ~$5/day | — | ₦5,000 top-up, optional ₦1,000+/day limit |
| Typical price | CPM ~$4–9 | CPM $0.50–10, CPC $0.20–3 | CPM avg ~₦2,100 (₦450–5,000), CPC ₦30–300 | **₦1,000 CPM** / **₦80 CPC** |

Sources: [TikTok ad structure](https://ads.tiktok.com/resources/help/article/tiktok-ads-structure),
[TikTok budgets](https://ads.tiktok.com/resources/help/article/budget),
[TikTok budget & bidding FAQ](https://ads.tiktok.com/resources/help/article/budget-and-bidding-faq?lang=en),
[WordStream on Reddit ad costs](https://www.wordstream.com/blog/reddit-advertising-cost),
[Single Grain on Reddit ad budgets](https://www.singlegrain.com/blog-posts/reddit-ads-cost-budget/),
[Grey on Facebook ad costs in Nigeria](https://grey.co/blog/facebook-ads-cost-nigeria) (vendor estimate),
[IAB/MRC viewable impression guidelines](https://www.iab.com/wp-content/uploads/2015/06/MRC-Viewable-Ad-Impression-Measurement-Guideline.pdf),
[Google Ads on viewability](https://support.google.com/google-ads/answer/7029393).

A fixed rate card instead of an auction makes sense for a new platform with few advertisers: an
auction with two bidders isn't a market, and small Nigerian businesses want a price they can
plan around. The ₦1,000 CPM sits at about half Meta's Nigerian average, an honest price for a
new, smaller audience. Rates live in `lib/adsConfig.ts` (`AD_RATES`) and are **locked into each
campaign when it's created**, so changing them never reprices a running campaign.

## Objectives and billing

- **Awareness**: billed per 1,000 *viewable* impressions (₦1 each). Clicks free.
- **Traffic**: billed per click (₦80). Impressions free (but counted).
- Prepaid: the advertiser tops up a campaign by card through Paystack (`type: "ad_funding"`,
  settled in `lib/server/settlePaystackCharge.ts`). **VAT 7.5% is added on top** of the budget;
  the budget credited excludes VAT. The server recomputes the charge from the budget and refuses a
  mismatch. Paystack's fee is absorbed by us.
- Bank transfer / invoice: a **Super Admin** records it on the campaign ("Add budget"), with the
  bank reference (each reference can be used once).
- Refunds: unspent budget is refundable. A Super Admin clicks **End & refund unspent**, which ends
  the campaign and books the remainder as `refundedKobo`; **the money itself is sent back by hand**
  (Paystack dashboard refund or bank transfer). Nothing is automated, in line with keeping
  anything that moves money manual for now.
- A charge for a campaign that has since ended or isn't the payer's still settles (the money
  arrived) but adds no budget; its ledger entry has `adFundingApplied: false` so finance can
  refund it. Disputed ad payments are flagged for review like any non-coin charge.

## Where ads appear

| Placement | Slot | Component |
|---|---|---|
| `feed` | Full-screen card after every 6th feed post | `NativeAdCard location="feed"` |
| `home` | Card on the home page | `NativeAdCard location="home"` |
| `reader` | Banner on the next-chapter card (comics and novels) | `NextChapterCard` → `AdSlot` |
| `sidebar` | Side rails beside novels on large screens | `ProseReaderClient` → `AdSlot` |

Platinum, Oba and ads-free-hour accounts get no slot at all (client) and `/api/ads/serve` refuses
them too (server). With no paid campaign to show, the slot shows an ÍléOtaku house promo
(`HouseAd`, which now also advertises /advertise). House promos are never counted as revenue.

Optional **genre targeting** (up to 5): the reader passes the book's genres, and a targeted
campaign only serves next to matching books. Untargeted campaigns run everywhere they're booked.

## Counting (anti-fraud)

1. `/api/ads/serve` picks an eligible campaign and returns a **signed token** (HMAC-SHA256) naming
   the campaign, ad, placement, viewer and a random nonce. The secret is `AD_TOKEN_SECRET`, or one
   derived from the service account's private key.
2. **Viewable impression** (`components/ads/SponsoredAd.tsx`): only after ≥50% of the ad is on
   screen for one continuous second in a visible tab (the MRC display standard), the slot posts the
   token to `/api/ads/event`.
3. The event route verifies the signature and that the token belongs to **this viewer**
   (signed-in uid, or for visitors a one-way hash of IP + user agent; raw addresses are never
   stored), is fresh (15 min for impressions, 1 h for clicks) and unused (`adEvents/{nonce}`).
4. A click only counts after that token's impression counted, once per token.
5. Caps: at most **3 charged impressions and 2 charged clicks per viewer per campaign per day**
   (`adFrequency`), and per-IP rate limits. Advertisers are never served (or charged for) their
   own campaigns.
6. Spend is taken in the same Firestore transaction as the count, never beyond the remaining
   budget or the daily limit. Days are West Africa Time.

## Data (all server-only; Firestore rules deny clients by default, so no rules deploy)

- `adCampaigns/{id}`: owner, name, objective, placements, genres, schedule, daily limit, creatives,
  status (`draft → in_review → active ⇄ paused`, `rejected`, `ended`), locked rate, `budgetKobo`,
  `spentKobo`, `refundedKobo`, `impressions`, `clicks`, review note.
- `adCampaigns/{id}/daily/{YYYY-MM-DD}`: totals plus `byPlacement` and `byCreative`.
- `adCampaigns/{id}/funding/{reference}`: each card payment or admin credit (idempotent by id).
- `adEvents/{nonce}`, `adFrequency/{hash}`: dedupe and caps. Both carry `expiresAt`; to have
  Firestore delete them automatically, add TTL policies on `expiresAt` for both collection groups
  in the Firebase console (optional; without it they just accumulate slowly).
- `adAudit`: every admin decision.

No composite indexes are needed.

## Review

Every campaign is reviewed by a person before it runs (`/admin` → **Ads**). Editing the ads,
placements or genres of an approved campaign sends it back to review. The policy advertisers agree
to is at **/advertise/policy**: 13+ suitable; no adult, gambling, alcohol/tobacco, crypto/forex
schemes, political ads, impersonation, misleading UI or malware.

## Reporting

- **Advertiser** (`/advertise/[id]`): impressions, clicks, CTR, spend, budget left, effective
  CPC/CPM, a 30-day daily chart (impressions / clicks / spend, one at a time, with a table view),
  breakdowns by placement and by ad, payment history, and CSV export.
- **Admin finance**: the Finance tab's "Ad Revenue (delivered)" bar is the total delivered spend;
  ad budget paid in (cash, VAT included) shows under "Other Paid Items", and the unspent part is
  shown as owed back to advertisers. The Ads tab shows the same totals.

## Scale notes

Each counted impression is ~4 Firestore writes (event, frequency, campaign, daily). At ₦1 of
revenue per impression that is negligible cost. A single campaign document accepts roughly one
sustained write per second; if one campaign ever needs more, move its counters to sharded docs.
