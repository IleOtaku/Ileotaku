# Creator controls, verification, onboarding, and Clip Studio

Super Admins can switch a creator/publisher to a normal reader account from Admin → Users. A reason is required, the user receives an in-app notification, and the change is audited. Only a Super Admin can restore revoked creator access. Content, purchases, coins and Platinum are preserved. Staff/founder accounts are protected. Revoked accounts cannot reactivate themselves or publish new works/chapters/animation episodes.

Professional verification remains free with no automatic expiry. New applications and grants require an account at least seven days old, a verified Firebase Auth email, a name/username/photo and 30-character bio, no active ban/suspension, and either one published work or three public media posts. Applications need a 100–2,000-character explanation, 1–3 portfolio links, and confirmation of publishing rights. Rejected applicants can reapply after seven days. Auth creation time and email status come from Firebase Auth, not editable profile fields. Submission and review use transactions; clients cannot fabricate or overwrite an application. Existing approved badges are retained. The old inactivity sweep is disabled.

Badge changes refresh historical posts, comments, stories, saved posts and published series. Admin → Users → Refresh badge displays retries a failed historical refresh. The live profile remains authoritative for permissions and chapter pricing.

First-time guests and accounts created in the past 30 days receive a skippable, keyboard-accessible tour. Completion is remembered per guest browser or signed-in account. The username prompt takes priority. Replay is available from Help and the feed. Feed playback and keyboard navigation pause while the tour is open.

Clip Studio imports exported MP4/MOV/WebM files from CapCut, Alight Motion, After Effects/Media Encoder and other editors. It supports up to eight clips, trimming, ordering, speed, muting/volume, aspect ratio/framing, filters, on-video text and a selected cover. Edits are baked into the uploaded video; WebM duration metadata is repaired for seeking. Covers survive drafts, publishing, saved posts, and profile grids. Old automatic thumbnail fallbacks remain supported.

Edited exports are limited to three minutes, up to 1080p and 100 MB. Each source is limited to 100 MB, with 200 MB combined. Unedited single clips retain their original file. Browser export takes approximately the edit's playback time and requires a visible tab; cancellation preserves the edit. Unsupported browsers may upload an unedited finished video. Native project files are not imported.

## Validation

- `node scripts/test-creator-onboarding-video.cjs` exercises actual account/application/review routes against a transactional Firestore model, alongside policy and cover/timeline checks.
- Existing deterministic regression scripts, ESLint, TypeScript and production build.
- Firestore emulator tests cover direct SDK bypasses, server-only application writes, revoked creator publishing, and preservation of ordinary reader access.
- Real Chromium tests: guest tour, skip persistence/replay, 390px editor layout, two-clip import, trim/order/speed/mute/text/cover, export cancellation, and finite duration/seeking. A four-second square WebM export was decoded to verify clip order, 48kHz audio, a silent muted segment, an audible following segment, and the selected cover.

## Deployment

Deploy the Next.js application/API and the changed `firestore.rules` together. Use the existing Firebase operations workflow with operation `deploy-firestore-rules`, targeting the merged branch and its existing production confirmation. The existing `FIREBASE_SERVICE_ACCOUNT` configuration is reused. No backfill or destructive data migration is required. Refresh older client sessions after deployment.
