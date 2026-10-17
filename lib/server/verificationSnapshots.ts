import { syncVerificationSnapshots as sync } from "./syncVerificationSnapshots";

/** Shared by both moderation endpoints; partial failures remain retryable. */
export async function syncVerificationSnapshots(uid: string) {
  if (!await sync(uid)) throw new Error("Some historical badge snapshots could not be refreshed.");
}
