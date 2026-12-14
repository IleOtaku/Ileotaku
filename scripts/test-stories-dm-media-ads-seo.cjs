"use strict";
const fs = require("node:fs");
const assert = require("node:assert/strict");

function read(name) { return fs.readFileSync(name,"utf8"); }
const gallery = read("lib/dms.ts");
const contact = read("components/messages/ContactInfoPanel.tsx");
const group = read("components/messages/GroupInfoPanel.tsx");
const full = read("components/messages/ConversationMediaClient.tsx");
const creator = read("components/stories/StoryCreateModal.tsx");
const viewer = read("components/stories/StoryViewer.tsx");
const avatar = read("components/ui/Avatar.tsx");
const navbar = read("components/layout/Navbar.tsx");
const bar = read("components/stories/StoriesBar.tsx");
const home = read("components/home/HomeClient.tsx");
const feed = read("components/feed/FeedClient.tsx");
const ad = read("components/ads/NativeAdCard.tsx");
const ads = read("components/ads/AdSlot.tsx");
const voice = read("lib/voiceRecorder.ts");
const webrtc = read("lib/webrtc.ts");
const seo = read("lib/server/publicSeo.ts");
const sitemap = read("app/sitemap.ts");

const mediaFn = gallery.slice(gallery.indexOf("export async function getConversationMedia"),gallery.indexOf("export function subscribeToConversation"));
assert.match(mediaFn, /startAfter\(cursor\)/, "Shared gallery pages the whole conversation.");
assert.match(mediaFn, /pageSize = 150/);
assert.match(mediaFn, /m\.viewSettings\?\.mode/);
assert.match(mediaFn, /m\.privateMedia\?\.length/);
assert.match(mediaFn, /m\.isDeleted/);
assert.match(mediaFn, /m\.deletedFor\?\.includes\(viewerUid\)/);
assert.match(mediaFn, /throw error/, "Do not claim fetch failure means no shared media.");
for(const [name,src] of [["Contact",contact],["Group",group],["FullGallery",full]]) {
  assert.match(src, /mediaError/, name + " should report media load failures.");
  assert.match(src, /getConversationMedia\(/, name + " must reuse paged media loader.");
}

assert.match(creator, /createPortal\(/);
assert.match(creator, /overflow-y-auto overscroll-contain/);
assert.match(creator, /Story duration \(Platinum\)/);
assert.match(creator, /min\(54dvh,510px\)/);
assert.match(viewer, /createPortal\(/);
assert.match(viewer, /h-\[100dvh\]/);
assert.match(viewer, /overflow-y-auto overscroll-contain whitespace-pre-wrap/);
assert.match(viewer, /\[overflow-wrap:anywhere\]/);
assert.match(avatar, /View story/);
assert.match(avatar, /View profile photo/);
assert.match(avatar, /Visit profile/);
assert.match(navbar, /storyInteraction="none"/);
assert.match(bar, /storyInteraction="none"/);

assert.match(home, /Your reading universe/);
assert.match(home, /NativeAdCard location="home"/);
assert.match(feed, /NativeAdCard location="feed"/);
assert.match(ad, /Advertisement/);
assert.match(ad, /isAdsFree\(profile\)/);
assert.match(read("components/ads/SponsoredAd.tsx"), /IntersectionObserver/, "Impressions need viewability.");
assert.match(ads, /SponsoredAd/, "Ad slots are served by ÍléOtaku Ads.");
assert.match(ads, /isAdsFree\(profile\)/);
assert.doesNotMatch(ads + ad, /PROPELLERADS|magsrv|MONETAG/i, "No third-party ad networks.");
assert.match(voice, /audioBitsPerSecond: VOICE_BITRATE/);
assert.match(voice, /new MediaRecorder\(stream, mimeType \? \{ mimeType \} : undefined\)/);
assert.match(webrtc, /sender\.setParameters\(params\)/);
assert.match(seo, /FieldPath\.documentId\(\)/);
assert.match(sitemap, /"\/animation"/);
console.log("Story portals, shared DM media, avatar actions, inline/video ads, audio and SEO contracts verified.");
