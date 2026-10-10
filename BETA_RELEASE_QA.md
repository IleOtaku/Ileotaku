# ÍléOtaku beta release QA: creator reviews, finance, messaging and open comics

**Scope:** code fixes + GitHub CI + Firestore emulator. **Not equivalent to a full
live manual pass.** Production credentials, live Paystack charge verification,
moderator personas and deployed Firebase access are not available to this PR.
The code remains on a draft PR until accepted.

## Before deployment

- Rotate the legacy exposed admin password and invalidate old login sessions.
  Changing source files cannot erase Git history.
- Deploy the **matching Firestore rules and app code together**. Do not publish
  new rules ahead of the matching Vercel backend.
- Confirm `FIREBASE_SERVICE_ACCOUNT` exists and belongs to the real project.
- Back up Firestore before any data write operations. Never run a beta data wipe.

## Moderation and upload manual matrix

- [ ] Creator submits new prose work with title, cover and genre. Status pending.
- [ ] While pending, creator opens **Add Review Chapter**, saves prose, reloads
      and edits the same draft without creating duplicates.
- [ ] While pending, creator uploads comic art, rearranges and saves a draft.
- [ ] Unrelated reader / signed-out visitor cannot read pending submission
      details or sample prose/images from Firestore.
- [ ] Admin opens pending work and previews actual prose and comic pages.
- [ ] Without a sample/age rating, approval remains blocked.
- [ ] Admin requests changes: creator can edit/re-upload sample while pending.
- [ ] Admin rejects work: creator can continue editing private samples.
- [ ] Admin approves: series catalog becomes public but drafts stay private
      until creator explicitly publishes. Confirm publication increments count.
- [ ] Existing published work can still add, edit, delete and price chapters.
- [ ] A creator cannot self-grant featured status or forge revenue/view counts.

## Admin and finance

- [ ] Super Admin and Sub-Admin overview loads with Revenue (7 UTC days).
- [ ] Accountant finance totals match settled Paystack transaction references.
- [ ] Verified test charge appears once in correct month/category/day.
- [ ] Duplicate settlement reference never doubles reported gross revenue.
- [ ] Gifted coins, tips, roulette and self-written ledger receipts do not
      count as Paystack sales.
- [ ] Missing/invalid service credentials show an error, **not** ₦0 revenue.
- [ ] Finance transaction table, recent signups, pending works and reports.
- [ ] Admin role changes, moderation, appeal and payout permission isolation.

## Messaging and notifications

- [ ] Normal 1:1 DM sent/received, unread badge, read state, reply, emoji,
      reactions, photo/voice/file upload and link previews.
- [ ] Offline push fires only for the actual registered recipient token.
- [ ] Unauthorized request to /api/notifications/send returns 401/403.
- [ ] Group admin edits info, invites members, promotes members.
- [ ] Non-admin member cannot change adminUids or remove other users.
- [ ] Member can leave own group; system activity notices still work.
- [ ] Nonparticipant cannot forge conversation message/system message.
- [ ] Mute, archive, deletion and disappearing message flows still function.

## Readers, catalog and payments

- [ ] Prose page, chapter deep link and previous/next navigation work (Next16
      async route params hotfix from prior PR).
- [ ] Public chapter 1-5 free, verified creator chapters 6+ price 0-15 coins.
- [ ] Paid chapter prose and image URLs do not leak via chapter-index API.
- [ ] Existing unlocked buyers, Platinum, adult-age gate and author previews.
- [ ] Classic prose chapter reader and catalog after separate 50-book import.
- [ ] Verify `/explore#open-comics` shelf and license/creator credits after
      explicitly confirmed open-comic import.
- [ ] Open comic is free and has no creator payout or African Original badge.

## CI (required)

`Master sprint CI` must pass: TypeScript, ESLint 9, Next.js build,
Firestore rules emulator (privacy/group/admin/referral policies), dependency
audit, 50-book Gutenberg dry run, 39-episode open-comic art dry run.
All import jobs are **read-only** in CI.

## Production writes (manual only)

`Firebase release operations` workflow exposes:
`classics-dry-run`, `import-classics`,
`open-comic-dry-run`, `import-open-comic`, etc. Production writes require
`CONFIRM-ILEOTAKU-PRODUCTION`, GitHub environment approval if configured,
and a correctly scoped Firebase service account.

No imported books, comics, payouts or production rules deployments are
performed by opening or merging this PR. Merge deploys app code only
if Vercel tracks main; Firestore rules and data imports are separate.
