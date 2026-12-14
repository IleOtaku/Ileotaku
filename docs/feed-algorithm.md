# For You feed: how ranking works

The ranking lives on the server in `lib/server/feedRanker.ts` and runs on every request to `POST /api/feed/for-you`. Its weights never ship to browsers. This page explains the design; the numbers are in the code.

## What it optimises for

The feed shows each viewer the posts they're most likely to care about. New creators get a fair chance to be discovered, nobody can buy or fake reach except through a paid boost, and the feed doesn't show a wall of one creator or one format.

## How a post is scored for one viewer

1. **Quality is a rate, not a total.** The score is weighted engagement per unique viewer: likes, comments, saves, shares, profile visits, video completions, replays and watch-through. A post that 25 out of 40 viewers liked beats one that 10 out of 2,000 liked. Each signal is capped at one per viewer, so an inflated counter can't exceed the audience the post was actually shown to.
2. **Smoothed towards a starting assumption.** With few viewers the rate is unreliable, so it's blended with a prior (a Bayesian average). The prior is deliberately below average, because most posts are average or worse. Verified accounts start a little higher.
3. **Every new post gets tested.** A post nobody has seen gets an exploration bonus that shrinks as viewers arrive. A stable per-viewer draw spreads that bonus out, so different viewers test different new posts: each new post reaches a real slice of viewers, not all of them and not none. After a few dozen views the bonus has faded, and the post keeps its audience only if people engage. This is how unverified creators get discovered, on merit.
4. **Freshness is applied when the feed is read** (48-hour half-life, with a small floor so a small catalogue still has something to show). The old system froze a time-decayed score into the database at the moment of the last like or view, so untouched posts never aged.
5. **Personal, like TikTok.** The device keeps a private interest model (`lib/feedPreferences.ts`) and sends it with each request; it is never stored on a server. It scores each post's features (`lib/feedFeatures.ts`): the creator, hashtags, sound, the story it's about, the AI Shorts series, the format, and whether it was made with AI. It learns mostly from how someone watches:
   - **Pushes away:** scrolling past within about a second and a half is a skip, and "Not interested" hides the post and pushes hard against its creator and topics.
   - **Pulls in:** staying for most of a video is a linger. Finishing and rewatching count more. Likes, comments, saves, shares, profile visits and follows count most.
   - **Fading:** scores fade with a two-week half-life, so the feed follows what someone is into now.

   On the server, the match is scaled by how much the device has learned (`interestConfidence`), so a newcomer's first few taps don't swing the feed. A strong match can lift a post about 4× or sink it to about a fifth. Following the author or a hashtag adds on top. Hidden creators and "not interested" posts are removed, and posts already seen on this device sink. Viewers see and edit what the feed has learned in **Your For You** in the sidebar: "show less" drops a topic, and "Refresh your For You" starts over.
6. **People who liked what you liked.** Co-engagement (`coEngagement`): candidates liked by the same people who liked the viewer's own liked or recently engaged posts rise, by up to 2.5× (cosine similarity over liker sets in the candidate pool). This works for guests too, through the device's recent engagement.
7. **Discovery.** Once the device knows someone's taste, one slot in five goes to the best post outside it, judged on quality, freshness and boosts alone. This keeps the feed finding new interests instead of narrowing into a bubble.
8. **Boosts do what is sold.** While a boost is active its post's score is multiplied by the tier's multiplier (2×, 5× or 10×, `lib/boostConfig.ts`). It stops the moment the boost expires.
9. **Variety.** Each page is picked greedily so the same creator never appears twice in a row and one creator can't dominate the page. Three of the same format in a row is gently discouraged.

## Verification tiers

Verification is a trust signal, not a gate. Founder, Publisher/Admin, Verified Creator and Verified accounts start with a higher prior and a larger test audience. A verified post that people don't engage with still sinks below an unverified post that people love. Badges are read from the author's account as it is now, so a granted or revoked badge applies to old posts immediately. Banned and suspended authors drop out of For You straight away.

## Integrity: why the inputs can be trusted

- Views, unique viewers, watch time, completions, replays, shares and profile visits are written only by `POST /api/feed/engage`:
  - each signed-in viewer counts once per action (up to three replays);
  - watch time is capped per viewer at three times the video's length;
  - authors engaging with their own posts aren't counted.
  - Per-viewer state lives in `creatorFeed/{postId}/engagement/{uid}`, which clients can't read or write.
- `firestore.rules`:
  - a new post's badges must match the author's account, and its counters must start at zero;
  - clients can only add or remove **their own** like, and move comment or bookmark counts by one;
  - nobody but the server or an admin can change counters, badges, boosts or the score. That includes the post's author.
- The old stored `forYouScore` is no longer used and stays at 0.

## Candidates and cost

The ranker scores the newest 400 posts plus any with an active boost. That pool, and each author's badges, is cached on the server for 15 seconds and shared by every viewer (new posts show up for others within that time). Per viewer it reads two documents (their follows and followed tags), and everything else is in-memory arithmetic. Pages continue by excluding what's already on screen, so there's no cursor to get out of sync.

When the catalogue grows past a few thousand active posts, add a second candidate source (for example, the best posts of the last week by engagement rate, maintained by a scheduled job) alongside the newest-400 pool.

## Tuning

The tunable constants are at the top of `lib/server/feedRanker.ts`. `scripts/test-feed-ranker.cjs` checks the properties above rather than exact numbers, including a simulation of 300 viewers:
- every new post must reach at least 12% (and at most 50%) of first pages;
- new posts must take 25–60% of slots when competing with well-liked established posts.

Change a weight, run the test, and it tells you which promise you broke.

## AI Shorts tab

`/feed?tab=ai` is the third tab, after Following and For You.

- **Who can post:** creators mark a post "Made with AI" in the composer, which sets
  `creatorFeed.aiGenerated: true`. Anyone can post one, and every such post shows an
  "AI-generated" label wherever it appears.
- **What the tab shows:** published AI **videos** (`lib/aiShorts.ts` `isAiShort`).
- **Ranking:** `POST /api/feed/for-you` with `{ feed: "ai" }` uses the same ranker as For You, over
  `loadAiPool` in `lib/server/feedPool.ts`. That pool holds the newest AI posts from the
  `(aiGenerated, createdAt desc)` index. Until the index is deployed, it falls back to the AI posts
  in the main pool.
- **For You:** AI posts still appear there too.
