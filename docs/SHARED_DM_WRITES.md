# Shared mobile/web message writes

The native application uses the existing `conversations/{id}/messages` contract. Message creation now commits together with the conversation preview and unread counters. Optional client message IDs make retries idempotent; concurrent first-contact sends cannot both become unsolicited openers. The write layer checks the current session, account restrictions and mutual blocks.

Reaction changes now use Firestore transactions to preserve simultaneous updates. Direct-thread creation checks existence inside a transaction so it cannot reset a thread another client just created. Personal history clearing pages through every message instead of stopping at the first 500.

Presence updating after delivery is best-effort: a failed last-active write cannot mark a successfully delivered message as failed or suppress its recipient notification.

These changes preserve existing field names, ISO date strings, attachment/private-media contracts, read receipts, group notifications and push proofs. Existing clients can keep reading the same documents. No schema migration or new Firestore-rules deployment is required for this patch.

`node --test scripts/dm-writes.test.cjs` exercises atomic commits, failed-commit recovery, idempotency, first-reply limits including concurrent openers, stale sessions, reaction preservation and existing-thread safety with an in-memory transaction harness. The tests run in the existing Master sprint CI alongside the repository's full TypeScript, lint, build and security checks. They perform no production writes.

