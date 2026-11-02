"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const files = {
  upload: fs.readFileSync("app/api/dms/private-media/upload/route.ts","utf8"),
  open: fs.readFileSync("app/api/dms/private-media/open/route.ts","utf8"),
  client: fs.readFileSync("lib/privateDMMedia.ts","utf8"),
  send: fs.readFileSync("components/messages/MessagesClient.tsx","utf8"),
  view: fs.readFileSync("components/messages/ViewControlledMedia.tsx","utf8"),
  rules: fs.readFileSync("firestore.rules","utf8"),
};
assert.match(files.upload, /authenticate\(request\)/);
assert.match(files.upload, /convo\.participants\.includes\(uid\)/);
assert.match(files.upload, /type: "authenticated"/);
assert.match(files.upload, /cloudSignature\(params, secret\)/);
assert.match(files.upload, /overwrite: "false"/);
assert.match(files.client, /form\.append\("type", "authenticated"\)/);
assert.match(files.client, /getIdToken\(\)/);
assert.doesNotMatch(files.client, /upload_preset/);
assert.match(files.send, /viewSettings\?\.mode === "view_once"/);
assert.match(files.send, /uploadPrivateDM\(images\[i\]\.file/);
assert.match(files.send, /uploadPrivateDM\(video\.file/);
assert.match(files.send, /privateMedia: \[protectedVideo\]/);
assert.match(files.open, /authenticate\(request\)/);
assert.match(files.open, /tx\.create\(receipt/);
assert.match(files.open, /if \(viewed\.exists\) tx\.update\(receipt/);\nassert.match(files.open, /else tx\.create\(receipt/);
assert.match(files.open, /tx\.update\(msgRef/);
assert.match(files.open, /"viewSettings\.viewedBy": FieldValue\.arrayUnion/);
assert.match(files.open, /"Cache-Control": "private, no-store"/);
assert.match(files.open, /type: "authenticated"/);
assert.match(files.open, /expires_at:/);
assert.match(files.view, /await openPrivateDM\(conversationId, m\.id\)/);
assert.match(files.view, /setPrivateUrls\(result\.urls\)/);
assert.match(files.view, /if \(!isOwn\) onRevealed\?\./);
assert.match(files.rules, /match \/privateViewReceipts\/\{viewerId\}/);
assert.match(files.rules, /allow read, write: if false/);
assert.match(files.rules, /resource\.data\.get\("privateMedia", null\) == null/);
assert.match(files.rules, /request\.resource\.data\.get\("mediaUrl", ""\) == ""/);
const profile = fs.readFileSync("components/profile/ProfileClient.tsx","utf8");
const publicProfile=fs.readFileSync("app/profile/[uid]/page.tsx","utf8");
const dms=files.send;
for (const token of ["sm:h-auto sm:aspect-[3/1]", "break-words", "min-[420px]:grid-cols-3","lg:grid-cols-[minmax(0,1fr)_280px]", "scrollbar-hide"]) assert.ok(profile.includes(token));
assert.match(publicProfile, /min-\[420px\]:grid-cols-3/);
assert.match(dms, /grid-cols-\[minmax\(0,1fr\)\]/);
console.log("DM private authenticated upload, server-only one-time receipts, and key mobile layout contracts passed.");
