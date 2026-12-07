# Feed search, sound matching and songs

## Search (TikTok style)
- `/feed/search?q=…` and the search button on the feed: suggestions while typing, recent and
  trending searches, and Top / Videos / Users / Sounds / Hashtags results.
- A query finds every video whose caption, hashtags, sound (title and artist) or creator matches,
  plus every video using a sound the query names. Results are ranked by relevance, then quality
  (views, smoothed like/comment/share rate, completions), then freshness (`lib/feedSearch.ts`).
- Posts carry `searchTokens` (words and prefixes) written at post time. Run the **search-tokens-dry-run**
  then **search-tokens-backfill** operation of the Firebase release workflow once, so posts made
  before this change are found by caption and sound too (hashtags already work without it).
- Suggestions and trending searches come from signed-in searches, and a query is only suggested
  once two different people searched it. "Others searched for" under a video comes from searches
  people made before opening it (two or more), otherwise the song or a hashtag (labelled "Search").

## Sound matching (who owns a sound)
When a video is posted, `/api/sounds/identify` fingerprints its first 90 seconds of audio
(`lib/audioFingerprint.ts`, landmark hashes as used by Shazam) and checks the library:
1. Same audio already posted by someone → the video is filed under that original sound and the
   duplicate "original sound" is deleted.
2. Otherwise, a released song → the sound is renamed to the song ("Calm Down · Rema") with cover
   art and its Spotify track, and later videos using any part of that song join the same sound.
3. Otherwise it stays the creator's original sound and is indexed for future matches.

Matching needs nothing extra. Step 2 needs a recognition service key on Vercel (server only):
- `AUDD_API_TOKEN` (audd.io: first 300 requests free, then about $5 per 1,000), or
- `ACRCLOUD_HOST`, `ACRCLOUD_ACCESS_KEY`, `ACRCLOUD_ACCESS_SECRET` (acrcloud.com, 14-day trial).
Spotify ids and art are filled in with the existing `NEXT_PUBLIC_SPOTIFY_CLIENT_ID` /
`SPOTIFY_CLIENT_SECRET`.

Fingerprints live in `soundPrints`, a sampled lookup index in `soundPrintIndex` (about 70 index
entries per minute of audio, so it stays inside Firestore's free tier), and `songSounds` maps a
Spotify id / ISRC to its sound. All are server-only in `firestore.rules`. Direct audio uploads to
the sound library are recognised by name only when a video uses them; they aren't fingerprinted.

## Add to Spotify
- Listeners who connected Spotify save a song to Liked Songs in one tap (`PUT /me/library`, the
  endpoint Spotify introduced in February 2026, falling back to `PUT /me/tracks`). This needs the
  `user-library-modify` scope: people who connected before this change are asked to reconnect.
- Everyone else gets "Open in Spotify", where Spotify's own + adds the song.
- While the Spotify app is in Development Mode, only 5 allow-listed accounts can connect (and the
  app owner needs Premium). Apply for extended quota in the Spotify developer dashboard before
  launch, or most listeners will only see "Open in Spotify".
