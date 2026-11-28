import type { Caller } from "./firebaseAdmin";
import type { Actor } from "./payoutRuns";

export function actorOf(caller: Caller): Actor {
  return {
    uid: caller.uid,
    ...(typeof caller.profile.displayName === "string" ? { displayName: caller.profile.displayName } : {}),
    isSuperAdmin: caller.isSuperAdmin,
    isAccountant: caller.isAccountant,
  };
}
