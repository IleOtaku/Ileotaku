# Paid episodes

Creators who are **verified with monetisation on** can charge for episodes of their ÍléOtaku
Screen animations and for parts of their AI Shorts series. Everyone else's work stays free (AI
Shorts creators still earn from gifts), and so does the first episode or part of every series, so
viewers can try it.

## Rules (`lib/paidMedia.ts`)

| | Animation episodes | AI Shorts series parts |
|---|---|---|
| Who can charge | `canPriceChapters(author)`: creator badge **and** an active `creatorMonetization` record | same |
| Always free | Episode 1 | Part 1 |
| Price | Whole coins, 1–30 (0 = free) | Whole coins, 1–10 (0 = free) |
| Pay with | Purchased Coins, or a paying Platinum member's monthly credits (1 credit per coin) | same |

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

## AI Shorts series parts (`lib/server/paidShorts.ts`, `POST /api/series/{id}`)

A part is an ordinary `creatorFeed` post, which anyone can read, so a paid part can't keep its video
link on the post. When the owner first prices a part (`{action: "price", postId, coins}`, from the
price button in the series player or the parts sheet), the server:

1. Saves a still of the video as its own small image (`paid-covers/{uid}/{postId}`) and makes it
   the part's cover. This has to happen first, because the video's own thumbnails stop working
   once it's private. It's the only new media, and it's one image.
2. Switches the video to private delivery (the same rename as episodes).
3. Moves the link to `creatorFeedPaid/{postId}`, which only the server can read. It removes
   `videoUrl`, `videoPosterUrl` and the post's own `soundUrl`, sets `paidMedia`, `paidCoins` and
   `paidAt`, and hides the part's sound from the sound picker.

Pricing is refused when other videos already use the part's sound, because their audio would
stop working. Firestore rules stop clients from creating or editing `paidMedia`, `paidCoins` or
`paidAt`.

How paid parts behave:

- **In the series:** a paid part stays in the series with its price and the viewer's access
  (`paidPrice`, `paidAccess`). The player shows the unlock panel, or plays the part from a signed
  link (`{action: "playback"}`). It works signed out for free parts.
- **Unlocking:** `{action: "unlock", postId, method}` works exactly like an episode unlock and
  writes `users/{uid}/unlocked/short:{postId}`.
- **Everywhere else:** paid parts never enter For You, the AI Shorts tab or search. Anywhere else a
  post can show up (profile grid, Following, a shared link), a paid part is a locked cover that
  opens its series. Paid parts offer no downloads, stickers, Duet or Stitch.

## Not yet

- The mobile app doesn't handle paid episodes or paid parts yet: it receives no stream for them and has no unlock button, so viewers unlock and watch them on the web.
