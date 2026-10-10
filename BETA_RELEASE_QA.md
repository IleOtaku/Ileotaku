# ÍléOtaku beta regression acceptance test

This is a **release checklist**, not proof that browser/user-identity tests have
already been performed. GitHub CI checks TypeScript, lint, Next.js build,
Firestore emulator access policies, Revenue math, Gutenberg and open-comic
read-only importer smoke tests. A signed-in staging run is still required.

## Creator submission → admin review
- Creator A creates manga with valid cover/metadata; submits for review.
- While status is **pending**, uploads two chapter drafts through Writing Room:
  reorder images, reopen saved draft, overwrite existing draft (no duplicates).
- Creator B cannot read A's pending chapters, add chapters to A's work, or see
  sample image URLs through the public chapter API.
- Creator A creates a pending **prose** work, adds and re-edits a sample chapter.
- Admin reviewer opens each pending work and reads the sample before selecting
  a content rating and approving, rejecting or requesting changes.
- Verify approval creates the public summary *without auto-publishing* review
  samples; author can publish the approved chapters afterwards.
- Verify empty sample submissions cannot pass the ordinary moderation UI.
- Rejected work remains editable by its owner but never appears in Explore.
- Existing published creator works remain editable and chapter pricing still
  respects first five chapters free and revoked verification.

## Reader and catalog
- Test prose detail and actual chapter URLs using chapter numbers with gaps,
  mobile view, free and paid unlock, adult age gate, signed-out reader.
- Confirm manga pages render in correct order after image uploads.
- Classics import is **separate** from app deployment. After explicit approval,
  import 50 Gutenberg titles, run `audit-classics`, then open five title pages,
  first and last chapters; no author payouts.
- The openly licensed Pepper&Carrot import is separate, also **create-only**
  and requires explicit release approval. Verify episode 1, middle, and last
  episode plus CC BY 4.0 attribution on title and reader views.
- Do not mirror commercial scanlations or MangaDex's API on the monetized
  site without the necessary distribution rights.

## Admin finances
- Authenticate as super-admin, sub-admin, and accountant and confirm only
  intended roles can access `/api/admin/revenue` and admin screens.
- Test 7-day display with Paystack test settlements issued by the test flow.
  Check refunds, duplicates, browser-spoofed entries, and non-payment coin
  rewards do not inflate the revenue chart.
- Validate admin overview's same-day revenue against Paystack dashboard and
  trace any historical payments absent from the verified ledger separately.
- If no real verified payments happened in the selected period, a truthful
  zero/empty-state is correct, not broken.
- Verify payout ledger and transfer guards, especially older unverified payouts.

## Accounts, DMs and uploads
- Sign in/out using email and Google; test restricted admin access; rotate old
  seeded admin password because it existed in Git history.
- Test DM private/group membership, attachments, voice messages, read/typing
  receipts, block/unblock, archive/unarchive, and notifications. A nonparticipant
  must never be able to read or mutate a private conversation.
- Test group invite invalidation and restricted notification sender APIs.
- Test new creator work upload, missing or corrupt cover, interrupted chapter
  upload, retry, draft persistence, and cancellation.
- Test 2-account referral one-time bonus (30/10 coins) and verify repeat
  redemption yields zero additional coins.
- Test paid chapter access as owner, free reader, coin purchaser, Platinum user
  and unauthorized viewer. Content URLs must not leak before unlock.

## Release boundary
- Do not run `wipe-beta-data` on the existing beta.
- Never expose Firebase service-account JSON or Paystack secrets in PR comments.
- PR remains draft while production credentials, deployed rules and end-to-end
  staging remain unverified. Production data imports and password resets must
  be explicitly authorized and coordinated.
