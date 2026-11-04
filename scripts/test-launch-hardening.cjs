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
assert.ok(tips.includes("senderWallet.paidSpent * CREATOR_SPLITS.tips"), "Tip route must apply the published split only to Purchased Coins actually spent.");
for (const [label, value] of [["tips", "0.85"], ["adRevenue", "0"], ["platinumPool", "0.6"]]) {
  assert.ok(earnings.includes(label + ": " + value), label + " mismatch.");
}
assert.ok(agreement.includes('creator: "85%"'));
assert.ok(agreement.includes('creator: "60%"'));
assert.ok(agreement.includes('creator: "0%"'));
console.log("Read receipts, genuine waitlist and published creator split regression checks passed.");
