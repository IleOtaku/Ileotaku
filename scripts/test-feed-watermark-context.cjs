"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const read = file => fs.readFileSync(file, "utf8");
const globalMenu = read("components/layout/SiteContextMenu.tsx");
const slide = read("components/feed/TikTokFeedItem.tsx");
const card = read("components/feed/FeedPostCard.tsx");
const hook = read("hooks/usePostDownload.ts");
const watermark = read("lib/videoDownload.ts");
const share = read("components/feed/FeedShareSheet.tsx");
const settings = read("components/profile/SettingsTab.tsx");

assert.match(globalMenu, /\[data-ileotaku-feed-video\]/, "The global context menu must not stack over Feed video menus.");
assert.match(slide, /data-ileotaku-feed-video=\{isVideo \? "true" : undefined\}/);
assert.match(card, /data-ileotaku-feed-video="true"/);
assert.match(slide, /e\.preventDefault\(\); e\.stopPropagation\(\); setOptionsOpen\(true\)/, "Right-click opens the slides own options sheet, not the site menu.");
assert.match(card, /e\.preventDefault\(\);\s+e\.stopPropagation\(\);\s+setMenuOpen\(true\);/);

assert.match(slide, /usePostDownload\(post\)/, "All TikTok Feed downloads must go through the shared permission and branding hook.");
assert.doesNotMatch(slide, /downloadMediaDirect|videoUrl!, "ileotaku-video/, "No direct/unwatermarked Feed video download should survive.");
assert.match(slide, /\{canDownload && \(/, "The options sheet (press-and-hold, right-click and …) respects the author's download setting.");
assert.match(slide, /downloadPost\(\)/);
assert.match(card, /usePostDownload\(post\)/);
assert.match(share, /usePostDownload\(post\)/);
assert.match(share, /getWatermarkedVideoUrl\(post\.videoUrl, Math\.min\(/);
assert.match(hook, /post\.videoDuration,/, "Timed watermark must use the video's real duration.");
assert.doesNotMatch(hook, /downloading the original instead/, "No clean fallback when watermark generation fails.");

assert.match(watermark, /BRAND_ICON_URL.*icon\.png/, "Use the existing genuine ÍléOtaku icon.");
assert.match(watermark, /l_fetch:/, "Cloudinary must burn the icon into exported video frames.");
assert.match(watermark, /l_text:Arial_18_bold:/, "The text must appear as a second overlay under the icon.");
assert.match(watermark, /const BRAND_NAME = "ÍLÉOTAKU"/);
assert.match(watermark, /g_south_east.*g_south_west|right \? "g_south_east" : "g_south_west"/);
assert.match(watermark, /so_\$\{start\}/);
assert.match(watermark, /eo_\$\{end\}/);
assert.match(watermark, /f_mp4/, "MP4 export is required.");
assert.match(watermark, /blob\.size < 1024/, "Reject 0-byte and error-page downloads.");
assert.doesNotMatch(watermark, /co_rgb:d4a843|encodeURIComponent\("ILEOTAKU"\)/, "Remove the old gold/text-only watermark.");
const browser = read("lib/browserWatermarkExport.ts");
assert.ok(browser.includes("canvas.captureStream(30)"));
assert.ok(browser.includes("createMediaStreamDestination()"));
assert.ok(browser.includes("drawImage(icon,"));
assert.ok(watermark.includes("exportVideoInBrowser(videoUrl, filename, mixSound, handle, onProgress)"), "A different soundtrack is mixed in by the browser export, with the creator's @handle.");
assert.ok(watermark.includes("exportVideoInBrowser(videoUrl, filename, undefined, handle, onProgress)"), "The browser fallback keeps the creator's @handle.");
// Phone galleries cut streaming recordings short: WebM first with its real duration written in.
assert.ok(browser.indexOf('"video/webm;codecs=vp9,opus"') < browser.indexOf('"video/mp4;codecs=avc1.42E01E,mp4a.40.2"'));
assert.ok(browser.includes("finalizeStudioWebm(blob, elapsedMs)"));
assert.ok(hook.includes("post.soundUrl ?"));
assert.ok(watermark.includes('.replace(/\\+/g, "-")'));
assert.match(settings, /the ÍléOtaku icon and name are/);
// TikTok-style: logo, name and the creator's @handle, on videos and photos alike.
const { loadTs } = require("./ts-loader.cjs");
const W = loadTs("lib/videoDownload.ts", {}, { process: { env: {} }, btoa });
// A video's own audio (saved as its sound at upload) must not force the live re-recording path,
// whose streaming files phone galleries cut off after a second or two.
{
  const v = "https://res.cloudinary.com/demo/video/upload/v1712/ileotaku/feed/abc123.mp4";
  assert.equal(W.isOwnSoundtrack(v, undefined), true);
  assert.equal(W.isOwnSoundtrack(v, v), true);
  assert.equal(W.isOwnSoundtrack(v, "https://res.cloudinary.com/demo/video/upload/f_mp3/v1712/ileotaku/feed/abc123.mp3"), true);
  assert.equal(W.isOwnSoundtrack(v, "https://res.cloudinary.com/demo/video/upload/f_mp3/v1712/ileotaku/feed/other.mp3"), false);
  assert.equal(W.isOwnSoundtrack(v, "https://res.cloudinary.com/demo/video/upload/v9/ileotaku/sounds/song.mp3"), false);
  assert.equal(W.isOwnSoundtrack("/dev-seed/clip.mp4", "https://example.com/a.mp3"), false);
}

const vurl = W.getWatermarkedVideoUrl("https://res.cloudinary.com/demo/video/upload/v1/clip.mp4", 12, "adaeze");
assert.match(vurl, /l_text:Arial_15_bold:%40adaeze\/co_rgb:ffffff,o_85\/fl_layer_apply,g_south_west,x_20,y_16/, "the @handle sits under the name");
assert.match(vurl, /g_south_east/, "and the mark still switches corners");
assert.doesNotMatch(W.getWatermarkedVideoUrl("https://res.cloudinary.com/demo/video/upload/v1/clip.mp4", 12, "../etc"), /\.\.%2F/, "handles are sanitised");
const iurl = W.getWatermarkedImageUrl("https://res.cloudinary.com/demo/image/upload/v1/photo.jpg", "adaeze");
assert.match(iurl, /l_fetch:.*l_text:Arial_34_bold:.*l_text:Arial_28_bold:%40adaeze.*f_jpg,q_90\/v1\/photo\.jpg$/, "photos get the same mark");
assert.equal(W.getWatermarkedImageUrl("https://evil.example/p.jpg", "x"), "https://evil.example/p.jpg");
assert.match(hook, /downloadWatermarkedImage\(mediaUrl/, "photo downloads are branded");
console.log("One Feed right-click menu, consistent gated downloads and stacked moving watermark: checks passed.");
