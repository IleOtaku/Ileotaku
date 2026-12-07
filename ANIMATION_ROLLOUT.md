# ÍléOtaku Animation and Open Manga Rollout

## Safe launch sequence

1. Wait for PR #11 CI and Vercel checks and merge only when both pass.
2. Verify Vercel has CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET, NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME, and NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET. Keep secrets server-side.
3. The first imports (Blender open films, Morevna links, three TMS playlist links) were retired in December 2026. To remove them from a database, run remove-imported-animation-dry-run, then remove-imported-animation with confirmation CONFIRM-ILEOTAKU-PRODUCTION. It only deletes those seven IDs, and only when an importer wrote them.
4. Run official-anime-dry-run, read the list, then import-official-anime with confirmation CONFIRM-ILEOTAKU-PRODUCTION (see "Official free anime, donghua and African animation" below). Re-run it every few weeks: it adds new episodes and drops ones the studios took down.
5. Check /animation and playback.
6. Run library-status. If the existing CC BY Pepper&Carrot comic collection has not been imported, run import-open-comic with the same confirmation, then check /manga/open-pepper-carrot.
7. Test creator dashboard > Animation and Admin > Animation: submit an ORIGINAL series, upload a video, verify it stays private in catalog, approve series, approve episode, then play it.
8. Test a copyright report and an admin takedown. Remove unauthorized video copies from the underlying media provider when investigating an infringement.

## Rights and anti-piracy

Free-to-read manga on MANGA Plus, Webtoon, Asura Scans or other sites do not provide redistribution licenses. Commercial anime such as Attack on Titan requires an explicit rightsholder distribution agreement. No automated third-party franchise scraping is performed.
The original creator must provide a rights basis and evidence URL. Every new series and uploaded episode defaults to PENDING and needs a moderator. Copyright complaints are logged for review.
Public Cloudinary delivery is not DRM. The site cannot prevent screenshots, screen recording, or source URL copying. All initial episodes remain FREE, and direct coin-locked episodes are deliberately disabled until signed/private video delivery and stronger rights verification are integrated.
Approved original-animation viewing receipts can contribute to the existing Platinum earnings pool, with a once-per-viewer-per-episode-per-month cap. Open license imports never accrue creator payouts. Further anti-fraud checks are needed before large payouts.

## Sources and credit

- Pepper&Carrot, David Revoy, CC BY 4.0: https://www.peppercarrot.com/
- Spring, Blender Studio, CC BY 4.0: https://studio.blender.org/projects/spring/pages/about/
- Sprite Fright, Blender Studio, CC BY 4.0: https://studio.blender.org/projects/sprite-fright/pages/about/
- Sintel, Blender Foundation, CC BY 3.0: https://durian.blender.org/about/
- Morevna, Morevna Project, CC BY-SA 4.0: https://morevnaproject.org/anime/episode-3/

Imported Commons film files remain served from Commons on this first rollout. Before broad commercial traffic, mirror permitted files onto your own licensed media CDN with proper attribution and CDN policies, rather than treating volunteer Wikimedia bandwidth as an unlimited streaming origin.
## ÍléOtaku Screen (the animation section)

`/animation` is its own world: its own top bar, footer and phone tab bar (`components/animation/screen/ScreenShell.tsx`), no site navbar or welcome tour.

- **Home** (`/animation`): rotating hero of featured titles, then rails — Continue Watching, My List, ÍléOtaku Originals, Popular on Screen (distinct plays), Newly added, genre rails (3+ titles), Open films, Official free anime.
- **Browse** (`/animation/browse`) and **My List** (`/animation/my-list`): search, type, genre and sort filters.
- **Series page** (`/animation/[id]`): banner, poster, rating/genres/language, Start/Continue button, My List, share, episode grid with stills, durations and watched progress, Details tab with rights and credits, More like this.
- **Watch page** (`/animation/[id]/watch/[episodeId]`): theatre player with resume ("Resumed from 12:34 · Start over"), Skip intro, up-next card with an 8-second countdown at the end credits, autoplay toggle, quality (Auto/1080p/720p/…), speed, subtitles, scrubber with frame previews, keyboard shortcuts (space/K, J/L ±10s, ←/→ ±5s, ↑/↓ volume, M, F, C, S skip intro, N next, 0–9 jump, `<`/`>` speed), phone double-tap ±10s, lock-screen controls.

Creators add poster (2:3) and banner (16:9) art, genres, age rating and audio language in Creator Studio → Animation, and per episode a synopsis, intro start/end, end-credits time and subtitle files (.vtt or .srt, converted to WebVTT on upload).

Progress and My List live in `users/{uid}/animationProgress` and `users/{uid}/animationList` (owner-only, shape-checked rules), or in the browser for signed-out viewers. **These rules must be deployed** (`deploy-firestore-rules`) for signed-in Continue Watching and My List to save.

### Download protection — what it does and doesn't do

- Creator episodes on our Cloudinary stream as adaptive HLS (`sp_auto` → `.m3u8`) through hls.js into Media Source Extensions: the `<video>` holds a `blob:` URL, never a file. Safari uses its native HLS. If a stream isn't ready, the player falls back to a progressive MP4.
- The public episodes API no longer returns the uploaded file URL, its public id or rights evidence.
- No native controls, download button, picture-in-picture, casting, drag or context menu; Ctrl/Cmd+S is ignored on the watch page.
- Signed-in viewers see a faint watermark of their @handle and account id that drifts every 22 seconds, so screen recordings are traceable.
- This is **not DRM**. Someone determined can still capture the HLS segments or record their screen. Real DRM (Widevine/FairPlay, as large streaming services use) needs a DRM-capable video provider (for example Mux, Bitmovin or AWS MediaPackage with a licence server) and is the next step before premium or licensed catalogue content.
- Open-licence films keep their Commons file: their licences allow downloading anyway.

### Official free anime, donghua and African animation

`scripts/import-official-free-anime.js` lists titles that their **rightsholders publish free on their own YouTube channels**: TMS Entertainment (Sonic X, Cardfight!! Vanguard, Rémi sans famille), Yuewen Animation, Tencent Video, bilibili (donghua), and Ubongo (Akili and Me, Ubongo Kids). Screen plays each episode through **YouTube's official embedded player** (`youtube-nocookie.com`, IFrame API). This is the use YouTube's terms allow for embeddable videos.

- YouTube hosts and streams the video, shows the owner's ads, and enforces the owner's region and embedding settings. ÍléOtaku never downloads, copies, proxies or monetises these videos, and charges nothing for them (`coins: 0`, `monetizationEnabled: false`, no watch-receipt payouts).
- Before listing an episode the importer checks that the uploading channel ID matches the configured official channel. It also checks that the video is not members-only and is not a trailer, clip or compilation, and that the owner allows embedding (oEmbed).
- If YouTube refuses to play an episode (region block, embedding turned off, removed), the player says so and offers "Watch on YouTube".
- The importer only replaces or removes documents it wrote (`reviewedBy: official-youtube-curator`). To add a title, add an entry to `SERIES` with the channel and playlist IDs, then dry-run.
- Use `node scripts/discover-official-anime.js @Handle` to list a channel's public playlists before curating them (read-only).
- Availability differs by country. The dry run executes from GitHub's US runners, so a title can pass the check and still be region-blocked in Nigeria. Spot-check on a Nigerian connection.
- Embedded YouTube playback has no Screen watermark, quality menu or skip-intro. YouTube's own controls apply.
