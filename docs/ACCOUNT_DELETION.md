# Account deletion operation

The native and browser forms queue a **manual** account/content deletion request with a 30-day deadline. They do not pretend that submitting a form immediately erases data. This operation must be staffed and tested before store submission.

## Intake

- Public entry point: `/delete-account`; native entry: Settings → Account & security → Account deletion.
- `POST /api/account/deletion` derives the UID from a verified Firebase token, requires a sign-in within five minutes and the literal confirmation `DELETE`. Caller-supplied target IDs confer no authority. Apple accounts revoke their Apple grant before intake; the code/access token is never stored in the request.
- One `accountDeletionRequests/{uid}` record and one stable `contactMessages/account-deletion-{uid}` task are created atomically. Repeating a request does not create duplicates. Requests are visible in the existing Admin Contact inbox. Status polling is private, authenticated and `no-store`.
- The account stays available during the pending period. The owner can cancel a `requested` request from the native screen. Cancellation and a staff claim must both use a transaction on the request document; a `processing`/`completed` request is not cancellable from the app.

## Staff processing — required, not automated

Check the contact inbox regularly and complete every verified request by `dueAt`. With privileged Firebase Admin tooling, transact on `accountDeletionRequests/{uid}`: read it and change `status: requested` to `processing`, recording `processingAt` and the operator. Abort if cancelled; never act on a cached task alone. Treat the UID in the server-created request as authoritative, not an email someone types into a contact form.

1. Verify the account and associated records. Inventory all nested `users/{uid}` data, owned collections and followers, handles, personal challenges, creator feed/posts/comments, stories, stickers, creator works/chapters and published series, animation content, own messages/reactions and participant metadata, follow relations, reports/feedback containing personal data, and owned uploads. Preserve other people's content; remove/anonymize the departing account's associated content and identity as appropriate. Resolve joint ownership explicitly.
2. Remove the associated Cloudinary assets as well as their Firestore references, including protected DM media, avatars/covers, stories, feed media, wallpapers, comic pages, animations and attachments. Public CDN caches, backups, third-party exports and legal retention require an accurate policy; do not claim erasure merely because a profile document disappeared. Delete only assets verified to belong to this account; a URL pasted into a post is not proof of ownership.
3. Erase nested data recursively or in bounded batches, with retries that are safe after interruption. Keep only records actually required for legal/financial reasons, with their purpose, access controls and retention schedule documented. Cancel/manage billing through the relevant provider; deleting an app login does not cancel an external subscription.
4. Remove Firebase Authentication credentials and revoke active sessions. Confirm that signing in cannot resurrect a stale profile or orphaned content. For Apple accounts, require `appleGrantRevokedAt` or complete provider revocation with authorized Apple tooling before final completion.
5. Verify the inventory is cleared and required exceptions are recorded. Send the owner a completion confirmation through the staffed support channel. Only then mark the request `completed`, set `completedAt` and record the staff operator. Resolve the contact task after completion. Retain only a minimal deletion audit for the justified retention period.

The existing admin delete-user endpoint removes Auth, the user subtree and creatorFeed records; it does **not** alone implement the complete inventory above. Do not substitute that button for this operation. A future automated erasure worker should implement the full inventory with durable retries before replacing this manual process.

## Apple configuration

Configure server secrets `APPLE_CLIENT_ID` (native bundle identifier), `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY`. Set `APPLE_WEB_CLIENT_ID` separately if web Apple OAuth uses a Services ID. The native code exchange verifies Apple's returned identity against the Apple identity linked to the requesting Firebase account. Do not enable the native Apple sign-in flag until provider login, linking and revocation are tested on the real owner application.

## Validation

Run `node --test scripts/account-deletion.test.cjs scripts/private-view-policy.test.cjs`. The tests cover identity binding, stale/revoked sessions, explicit confirmation, duplicate/concurrent requests, cancellation after claim, private status and Apple failure before enqueue. Full Vercel preview build and an owner-operated disposable-account deletion drill are remaining release gates.
