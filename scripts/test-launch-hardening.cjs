"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const read = p => fs.readFileSync(p, "utf8");
const ticks = read("components/messages/MessageTicks.tsx");
const dms = read("lib/dms.ts");
const screen = read("components/messages/MessagesClient.tsx");
const rules = read("firestore.rules");
const backend = read("app/api/waitlist/route.ts");
const form = read("components/explore/EmailSignupForm.tsx");
const earnings = read("lib/earningsConfig.ts");
const tips = read("app/api/tip-creator/route.ts");
const agreement = read("app/creator-agreement/page.tsx");
assert.ok(ticks.includes("seen = seenUids.size > 0;"));
assert.ok(!ticks.includes("delivered = !!isOtherOnline;"), "Online must not count as delivered.");
assert.ok(!ticks.includes("seen = isSenderPlatinum"), "Read ticks should not depend on sender subscription.");
assert.ok(dms.includes("shouldRecordSeen(m, viewerUid, viewerSendsReceipts)"));
assert.ok(screen.includes('document.visibilityState === "visible") markDMRead'), "Background tab cannot clear unread.");
assert.ok(rules.includes("request.resource.data.seenBy[request.resource.data.seenBy.size() - 1].uid == request.auth.uid"), "Cannot forge others' read receipts.");
assert.ok(backend.includes("launchWaitlist") && backend.includes("tx.create(subscriber"), "Waitlist must persist.");
assert.ok(form.includes('fetch("/api/waitlist"') && !form.includes("setTimeout(resolve, 500)"));
assert.ok(tips.includes("shareOfKobo(ngnToKobo(senderWallet.netBasisSpentNGN), CREATOR_SHARE_BPS.tip)"), "Tip route must apply the published split only to the verified net value (after VAT and fees) of Purchased Coins actually spent.");
for (const [label, value] of [["chapterUnlock", "7000"], ["tip", "8500"], ["platinum", "6000"], ["adRevenue", "0"]]) {
  assert.ok(earnings.includes(label + ": " + value), label + " mismatch.");
}
// The Agreement renders its split table from the same config the ledger uses, so they can't drift.
assert.ok(agreement.includes('from "@/lib/earningsConfig"'));
for (const key of ["CREATOR_SPLITS.coinUnlocks", "CREATOR_SPLITS.tips", "CREATOR_SPLITS.platinum", "MIN_PAYOUT_KOBO"]) {
  assert.ok(agreement.includes(key), key + " must drive the published agreement.");
}
assert.ok(agreement.includes('creator: "0%"'));
assert.ok(!agreement.includes("no minimum payout"), "The agreement must not promise what the ledger does not do.");
console.log("Read receipts, genuine waitlist and published creator split regression checks passed.");
