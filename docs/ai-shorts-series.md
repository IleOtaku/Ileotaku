# AI Shorts series

Creators can group short videos into a numbered series ("Neon Ronin · Part 3 of 7") so viewers
can binge them in order and come back for the next part.

## For creators

- **Anyone can start a series.** There is no follower minimum. When posting a video, choose
  *Part of a series*: pick one of your series (the video becomes the next part) or *Start a new
  series* (the video becomes Part 1).
- Up to 50 series per creator and 300 parts per series.
- On your profile's **Series** shelf you can mark a series **complete**, which stops new parts
  until you reopen it.
- When you post a new part, everyone following the series gets a notification that opens that
  part directly.
- Series are free like all AI Shorts. Creators earn through gifts, and verified, monetised
  creators will be able to sell episodes later (see the paid-episodes roadmap item).

## For viewers

- Every part in the feed carries a **series pill**. Tap it for the series sheet: parts with
  posters and lengths, *Watching* / *New* / watched marks, **Continue · Part N**, *Start again*
  and **Follow**.
- The **binge player** (`/feed/series/{id}?part=N`) plays parts in order. When one ends, an
  *Up next* card counts down and moves on (autoplay can be switched off; the choice is
  remembered). At the end you get "You're all caught up" with a Follow button.
- Progress is saved on the server, so **Continue** resumes on any device. It resumes after the
  furthest part you've watched, or at the first one you skipped.
- The AI Shorts tab shows **Continue watching** (sidebar on desktop, a chip on phones), including
  how many new parts arrived since you last watched.
- Each creator's profile lists their series.

## Compared with TikTok

TikTok offers free *Playlists*, which need a large following (about 10k followers), and paid
*Series* collections (up to 80 videos). Neither offers cross-device resume, an up-next
countdown, follow-a-series notifications or a continue-watching row. Here, any creator can make a
series, and viewers get all of those.

## How it works

- Data is written only through `app/api/series` (Admin SDK). There are no client-writable
  collections, so no Firestore rules change is needed.
  - `shortSeries/{id}`: title, description, cover, partCount, followerCount, complete.
  - `shortSeries/{id}/followers/{uid}` and `users/{uid}/followedSeries/{id}`.
  - `users/{uid}/seriesProgress/{id}`: watched part numbers, lastPart, partCountSeen.
  - Parts are ordinary `creatorFeed` posts carrying `seriesId`, `seriesTitle` and `seriesPart`.
- A series only ever lists its **owner's** published videos, so a post naming someone else's
  series is ignored. Parts are renumbered 1..n when loaded, so a deleted part leaves no gap.
- Queries are single-field (`seriesId ==`, `ownerUid ==`), so no composite index is needed.
- Code: `lib/shortSeries.ts` (shared helpers), `lib/server/shortSeries.ts`,
  `lib/seriesClient.ts`, `components/feed/Series*.tsx`, `ContinueWatching.tsx`,
  `ProfileSeriesShelf.tsx`. Tests: `scripts/test-short-series.cjs`.
