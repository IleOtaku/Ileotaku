# Responsive layout and DM Privacy 2.0 rollout

## Scope

This change tightens shared modal/tab/input layout behavior and the mobile
profiles, creator profiles, creator dashboard, admin dashboard, animation
pages and DM inbox/chat room. Responsive class and CI contract checks do
**not** replace actual visual audits: manually visit other routes at 320,
375, 390, 768, 1024 and 1440px, in both orientations where possible.

## Deploy requirements

1. Set `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET` as **server-only**
   Vercel environment variables; keep the existing
   `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME`. Never expose the API secret to the
   browser or copy it to any bug report.
2. Verify that Cloudinary's authenticated delivery type is enabled and API
   access works for this product environment. New view-once photo/video
   uploads use **signed, authenticated** upload requests rather than the old
   unsigned/public upload preset. Each request gets a unique public ID
   namespaced under a conversation and sender.
3. Merge the PR and deploy the **new Firestore rules**. Rules reject newly
   sent view-once images/video that contain public Cloudinary URLs. Older
   browser tabs could temporarily fail to send these protected media until
   refreshed. Other types of messages remain unchanged.
4. Run end-to-end checks using *two different accounts in the same DM* and
   a fresh browser session. Send an image then a video marked View Once.
   The Firestore message must contain `privateMedia` but NOT `mediaUrl`
   or `mediaUrls`. The recipient gets a secure media response on the
   first open and HTTP 410 on a second attempt, including a second tab
   or device signed into the same account. Unrelated accounts receive 403.
5. Check the ordinary photo/video upload, group DMs, sender preview, image
   fullscreen, chat switching, tab focus hiding, other view modes, and old
   historical messages for regressions.
6. Verify mobile views with narrow and wide display names/bios, full
   conversation histories, an on-screen keyboard, and mobile Safari.

## Operational realities

- Expiring Cloudinary API download links are issued for 120 seconds (images)
  or 600 seconds (videos). Server-side Firestore receipts are *one per
  recipient per message*, so reopening in another tab cannot mint a new
  link. Already downloaded media remains accessible in that browser's
  memory and can be recorded while visible.
- The account's Cloudinary media must support the `authenticated` type and
  the private download API. A build test only validates code, NOT Cloudinary
  configuration or actual playback.
- The private-media API verifies the Cloudinary asset's true public ID,
  media kind, format and delivery type. Requests fail closed when credentials
  are missing. Issued upload grants are capped at 50 images / 10 videos per
  account each UTC day. The client limits images to 15MB and videos to 75MB;
  Cloudinary account upload limits still apply.
- Existing **public** DM URLs cannot be retroactively made private from
  a UI change. They must be re-uploaded under authenticated delivery,
  reviewed for retention, and removed from the public account separately.
- **Voice notes, files, GIFs, stickers, and other timed/multi-view/daily
  modes** still use the legacy storage path in this increment. Do not
  describe those as using authenticated temporary delivery.
- On the web, screenshot blocking, screen recording prevention and perfect
  one-time confidentiality are not possible. Watermarks, no-download UI,
  and hiding the view when focus is lost are deterrents, not DRM.
- The Firestore message still carries unencrypted captions and sender/
  recipient metadata; do not promise end-to-end encryption.
- This sprint does not physically purge historical Cloudinary objects
  after viewing. Add a retention/deletion worker separately before
  representing view-once as guaranteed permanent deletion.

## Production smoke matrix

| Area | 320px | 375px | 390px | 768px | Desktop |
| --- | --- | --- | --- | --- | --- |
| Personal profile cover, badges, bio, stats | Verify | Verify | Verify | Verify | Verify |
| Public reader/creator profiles | Verify | Verify | Verify | Verify | Verify |
| DM inbox and conversation composer | Verify | Verify | Verify | Verify | Verify |
| Admin/creator tabs, overflow | Verify | Verify | Verify | Verify | Verify |
| Reader and animation detail | Verify | Verify | Verify | Verify | Verify |
| Site navigation, modals, bottom sheets | Verify | Verify | Verify | Verify | Verify |

Only update the matrix when actual browser/device verification is complete.
