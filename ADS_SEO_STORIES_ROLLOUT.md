# Ads and Google Search readiness

## Native advertisements

ÍléOtaku now supports **Wattpad-style contextual ad cards** between
Home sections and, for free readers, after every sixth Feed post.
Placements are explicitly marked **Advertisement / Sponsored** and never
pop up over reading/creation. Platinum members and temporary ads-free
users do not receive placements.

The project already has a PropellerAds banner integration. To monetize
the new placements, configure the banner-compatible zones in Vercel:

- `NEXT_PUBLIC_PROPELLERADS_PUBLISHER_ID`
- `NEXT_PUBLIC_PROPELLERADS_ZONE_HOME`
- `NEXT_PUBLIC_PROPELLERADS_ZONE_FEED`

These are distinct from the existing between-chapters/profile zones.
**Provider approval and zone availability are not automatic.** A zone
must be valid for the provider's banner contract, and ad income only
happens if a real provider serves and pays for impressions.

### Video ad creatives

An optional first-party or properly licensed **video ad** can replace
the native banner if these two environment variables are configured:

- `NEXT_PUBLIC_VIDEO_AD_URL`: HTTPS MP4/video URL for a creative you
  have permission to run as an advertisement.
- `NEXT_PUBLIC_VIDEO_AD_DESTINATION`: internal path or HTTPS landing
  page for the creative.

The video pauses off-screen, runs muted while visible, remains
skippable by scrolling, and has standard controls. The URL is public
by design; **do not add secret video assets or private publisher keys**.
This is a publisher video creative slot, not a VAST ad auction or
programmatic video ad network. For actual third-party video ads, obtain
a provider that offers a supported VAST/IMA integration and add
impression verification, consent handling, and their policy checks.
Without a configured video creative the site serves its normal
banner/ÍléOtaku house-promo fallback instead.

Do not claim house promos generate advertising revenue. If working
with ad networks, review policies on incentivized views, autoplay,
placement density, and geographic eligibility.

## Google Search: Zamyilton and books

Book detail pages have per-work page titles, summaries, canonical URLs,
Open Graph tags, structured Book/ComicSeries data, and sitemap entries.
Public creator profiles have display-name and handle metadata, and
public reader profiles now have their own name/description metadata.

This makes content *eligible* to appear in Google but **does not
guarantee any page is indexed or ranked**, nor any ranking for
"Zamyilton". To verify:

1. Open Google Search Console: https://search.google.com/search-console
2. Verify a domain property for `ileotaku.com`, ideally DNS TXT, so
   both `www` and bare domain are included. Alternatively, a URL-prefix
   Search Console property can use the public
   `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` environment token to expose a
   verification tag (redeploy after configuring).
3. Submit `https://ileotaku.com/sitemap.xml` (or the primary canonical
   domain you use). Confirm it returns valid XML on production.
4. In **URL Inspection**, enter an exact published book or public
   creator-profile URL. See whether it is indexed and request indexing
   if eligible but undiscovered.
5. Use `site:ileotaku.com "Zamyilton"` and an exact book title to
   spot-check. Google's own inspection and search results are the
   authority, not search snippets from a third-party search engine.

Keep one canonical hostname and set `NEXT_PUBLIC_APP_URL` to it. Avoid
accidental redirects, robots blocking, 404s or generic server-rendered
metadata when Firestore credentials fail. Prominent internal links and
legitimate creator shares improve discovery; no metadata guarantees
that Google will place a result above other sites.

## Limitations and QA

- Check 320px to widescreen on Home, story composer and story playback.
- Story modal duration chips must remain reachable via scrolling with
  a mobile on-screen keyboard. Text stories can be scrolled without
  leaking outside the portrait card.
- Only ordinary, still-visible shared media appears in DM galleries.
  View-once, expired, deleted and private media stay out.
- A failed Firestore media query shows an error, **not** "No shared
  media", and long chats page beyond the most recent 200 messages.
- Calls still depend on microphone hardware, network quality and
  working STUN/TURN. Requesting 128kbps Opus does not guarantee that
  connection will deliver 128kbps; voice notes request 160kbps where
  supported, falling back safely.
