# Ads and Google Search readiness

## Native advertisements

Ads are **in-house**: ÍléOtaku Ads (see `docs/in-house-ads.md`). There is
no PropellerAds, Monetag or other third-party ad script anywhere on the
site. Advertisers buy campaigns at `/advertise`; admins review them in
the admin console's **Ads** tab. Clearly labelled cards appear between
Home sections, after every sixth Feed post, between chapters and on the
novel reader's side rails. Platinum, Oba and ads-free-hour users get no
placements. When no paid campaign fits a slot, an ÍléOtaku house promo
fills it; house promos are never counted as ad revenue.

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
