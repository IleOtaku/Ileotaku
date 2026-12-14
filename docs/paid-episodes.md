# Paid episodes

Animators who are **verified creators with monetisation on** can charge for episodes of their
ÍléOtaku Screen series. Everyone else's episodes stay free, and so does the first episode of every
series, so viewers can try it. AI Shorts series parts will follow the same rules in a later change.

## Rules (`lib/paidMedia.ts`)

| | Episodes |
|---|---|
| Who can charge | `canPriceChapters(author)`: creator badge **and** an active `creatorMonetization` record |
| Always free | Episode 1 |
| Price | Whole coins, 1–30 (0 = free) |
| Pay with | Purchased Coins, or a paying Platinum member's monthly credits (1 credit per coin) |

A price is read from the server every time, and it **fails free**. If the creator loses
monetisation, has a malformed price stored, or the episode isn't protected, it costs 0.

## Protected video (`lib/server/protectedVideo.ts`)

A paid video must not keep a public link, or the price would be pointless.

1. The creator prices an **approved** episode for the first time
   (`PATCH /api/animation/episodes {coins}`).
2. The server renames the Cloudinary asset from delivery type `upload` to `authenticated`, with
   `invalidate=true`. The CDN copy of the old public link is purged and the old URL stops working.
3. The episode is stored with `protected: true` and `deliveryFormat`.
4. From then on, episode lists return `playback: null` for it. The player asks
   `POST /api/animation/playback`, which checks the viewer may watch, then returns a **signed
   download link that expires after 6 hours**. The watch page asks for a new link when an old one
   stops loading (at most once a minute).

Renaming is not a copy or a transformation, so it adds nothing to the media bill. The trade-off is
that paid episodes play the MP4 file rather than adaptive HLS.

An episode stays protected if the creator later sets the price to 0. It is then free, but still
plays through signed links.

## Unlocking (`lib/server/paidUnlock.ts`, `POST /api/animation/unlock`)

All of this happens in one Firestore transaction, with the same money rules as chapter unlocks:

- **Coins:** only Purchased Coins are spent. The creator earns `CREATOR_SHARE_BPS.chapterUnlock`
  (70%) of the verified naira those coins cost, as an `episode_unlock` ledger entry.
- **Platinum credits:** the creator is paid per credit from that member's own net Platinum fee, as
  a `platinum_credit` entry.
- The unlock is written to `users/{uid}/unlocked/anim:{seriesId}:{episodeId}`, along with a
  transaction for the viewer (`category: "episode_unlock"`). The viewer is never named on the
  creator's ledger.
- Retries are safe: an existing unlock returns `alreadyUnlocked` and charges nothing.
- No charge for the creator themselves, admins, or founders (complimentary Platinum).
- Age ratings and the anti-cheat hold are checked before any money moves.

A finished paid episode still writes a watch receipt (for audience counts), but it is marked
`paidEpisode: true`. The monthly Platinum pool skips it, so the animator isn't paid twice for the
same episode.

## Not yet

- AI Shorts series parts.
- The mobile app doesn't handle paid episodes yet: it receives no stream for them and has no unlock button, so viewers unlock and watch them on the web.
