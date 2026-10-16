# Creator controls, verification, and Clip Studio

Super admins can switch a creator/publisher to a normal reader account from **Admin → Users → account actions → Switch to Normal Account**. A reason and confirmation are required. Creator access can be restored through the same menu; restoration does not grant a verification badge.

The API verifies the caller's current role. Account flags, pending verification status, notification, and audit entry change in one transaction. A server-owned `creatorAccess/{uid}` restriction also prevents a profile reset from bypassing the downgrade. Published works, subscriptions, balances, and existing earnings are preserved. The creator landing screen keeps access to existing payout details after a downgrade. Existing post/work badge snapshots are refreshed in batches.

## Free creator/publisher verification

Applicants must have:

- An active creator or publisher account in good standing.
- A username, profile photo, and bio of at least 20 characters.
- A verified email and an account at least 7 days old, checked against Firebase Auth.
- At least 1 published work, or 3 public posts across at least 2 UTC calendar days.
- No pending application and at least 7 days since a rejection.
- A 50–1,500 character explanation, a valid category, and 1–3 portfolio/work links.

There is no follower threshold, subscription requirement, or fee. Admin review remains manual. Existing creator/publisher badges are not re-evaluated or expired. Platinum creators can apply for the blue/purple badge without their white badge blocking the form.

Submission and review use `/api/verification/application` and `/api/verification/review`; direct Firestore application writes are denied. Review is transactional so a stale approval cannot revive an account after a downgrade. Settings display the checklist, support sending an email-verification link, and link to profile editing, posting, and the Creator Studio.

## Welcome tour

First-time guests and accounts created within the last 30 days are offered a dismissible walkthrough. Guest completion is stored per browser; account completion is additionally saved on the user's profile. A guest completion does not suppress a new account's tour. Replay is available from feed Help and Profile → Settings. The spotlight follows navigation and the feed pauses while the tour is visible.

## Clip Studio

Feed composer → Video → **Open Clip Studio** supports up to 8 clips and a 3-minute final timeline:

- Trim, split, remove, and reorder clips.
- Per-clip speed, original audio volume, filters, text, and text position.
- Portrait, square, or landscape output; fill or fit; 720p or 1080p.
- Local device drafts containing source files and edits, stored per account in IndexedDB.
- A shared canvas drawing routine for preview and the encoded upload.
- WebM duration metadata is repaired without rewriting encoded clusters, preserving playback and seeking across clip joins.
- Export progress, cancellation, size limits, decoder errors, and tab-visibility interruption handling.

CapCut, Alight Motion, After Effects, and other editors are supported through exported MP4/MOV/WebM files, with in-product export instructions and official help links. Native project timelines, plug-ins, and editable effect layers are not imported. A finished-video upload path remains available on browsers that cannot encode local edits. Browser encoding runs in real time and requires the tab to remain visible. A selected feed sound replaces original clip audio, as stated in the composer.

## Release

Deploy the application and the updated Firestore rules together. After merge, run the existing **Firebase Release Operations** workflow against `main` with Firestore rules enabled. No new environment variables, indexes, migration, or content import is required. Existing `FIREBASE_SERVICE_ACCOUNT` configuration is used by the new APIs.

## Validation

The change adds behavioral policy and API regression tests to CI, plus Firestore emulator cases for forged verification, creator-role downgrade bypasses, sub-admin permissions, and profile recreation. Local checks cover TypeScript, lint, a production build using CI placeholder Firebase settings, and all 27 deterministic regression scripts. Browser QA uses synthetic local media and an isolated harness to exercise clip editing, draft restoration, real encoded video and audio, portrait/square output, finite duration, cancellation, visibility interruption, resource cleanup, tutorial navigation, and a 390px mobile layout. Live Firebase/Cloudinary credentials are not used.
