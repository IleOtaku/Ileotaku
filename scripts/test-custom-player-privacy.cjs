"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");

const player = fs.readFileSync("components/animation/CinematicPlayer.tsx", "utf8");
const animation = fs.readFileSync("components/animation/AnimationWatchClient.tsx", "utf8");
assert.match(animation, /<CinematicPlayer\s+key=\{`\$\{episode\.id\}:/, "animation player must be custom");
assert.match(animation, /onProgressWatch\(episode\.id, seconds\)/, "paid-pool receipt callback must survive");
assert.match(animation, /watermark=\{watermark\}/, "signed-in viewers carry a watermark");
assert.match(animation, /e\.key\.toLowerCase\(\) === "s"\) e\.preventDefault\(\)/, "Save-page shortcut is disabled on the watch page");
// Streams, not files: viewers never receive the uploaded video URL.
const episodesApi = fs.readFileSync("app/api/animation/episodes/route.ts", "utf8");
assert.match(episodesApi, /const \{ videoUrl, publicId, rightsEvidenceUrl, reviewNote, (?:[A-Za-z]+, )*\.\.\.rest \} = data;/);
assert.match(player, /import\("hls\.js"\)/, "adaptive HLS through MSE");
assert.match(player, /onContextMenu=\{\(event\) => event\.preventDefault\(\)\}/);
assert.match(player, /onDragStart=\{\(event\) => event\.preventDefault\(\)\}/);
for (const label of ["Skip intro", "Up next", "Autoplay next", "Quality", "Subtitles", "Next episode", "Start over"])
  assert.ok(player.includes(label), "missing Screen player feature: " + label);
assert.match(player, /controlsList="nodownload noplaybackrate noremoteplayback"/);
assert.match(player, /disablePictureInPicture/);
assert.match(player, /disableRemotePlayback/);
assert.doesNotMatch(player, /<video[^>]* controls(?:\s|=|>)/, "no native playback controls");
for (const label of ["Seek video", "Back 10 seconds", "Forward 10 seconds", "Playback speed", "Fullscreen", "Volume"])
  assert.ok(player.includes(label), "missing custom control: " + label);
assert.match(player, /handleKeys\(event: React\.KeyboardEvent/);
assert.match(player, /const SPEEDS = \[/);

const globalMenu = fs.readFileSync("components/layout/SiteContextMenu.tsx", "utf8");
const dm = fs.readFileSync("components/messages/MessagesClient.tsx", "utf8");
assert.match(globalMenu, /event\.preventDefault\(\);/);
assert.match(globalMenu, /addEventListener\("contextmenu", onContextMenu, true\)/);
assert.match(globalMenu, /data-ileotaku-dm-area/);
assert.match(globalMenu, /data-ileotaku-private-media/);
assert.match(globalMenu, /data-ileotaku-no-media-menu/);
assert.match(dm, /data-ileotaku-dm-area/);
assert.match(dm, /data-ileotaku-dm-bubble/);
assert.match(dm, /onContextMenu=\{\(e\) => handleContextMenu\(e, m\.id\)\}/);

const privateMedia = fs.readFileSync("components/messages/ViewControlledMedia.tsx", "utf8");
const viewer = fs.readFileSync("components/messages/ImageViewer.tsx", "utf8");
const dmVideo = fs.readFileSync("components/messages/DMVideoMessage.tsx", "utf8");
assert.doesNotMatch(privateMedia, /<img loading="lazy" src=\{m\.mediaUrls/, "no private preview before opening");
assert.match(privateMedia, /await recordMessageView/, "must record view before rendering");
// The capture guard (blur, visibility, screenshot and print shortcuts) covers every private mode.
const guard = fs.readFileSync("lib/captureGuard.ts", "utf8");
assert.match(guard, /addEventListener\("blur", hideNow\)/);
assert.match(guard, /addEventListener\("visibilitychange", check\)/);
assert.match(privateMedia, /useCaptureGuard\(revealed && !!settings\)/);
assert.match(privateMedia, /privacyViewerUid=\{viewerUid\}/);
assert.match(privateMedia, /PRIVATE · \{viewerUid/);
assert.match(viewer, /privacyViewerUid && privateHidden/);
assert.match(viewer, /data-ileotaku-private-media/);
assert.match(dmVideo, /\{allowDownload && \(\s*<button type="button" onClick=\{fullscreen\}/);
assert.match(dm, /!m\.isSystem && !m\.viewSettings\?\.mode/);
assert.match(dm, /!captionInMedia && \(!m\.viewSettings \|\| isOwn\)/, "locked text must not be rendered in message bubble");
assert.match(dm, /!m\.viewSettings && m\.text\?/, "locked text must not enter DM search");
assert.match(privateMedia, /m\.mediaType !== "image" && m\.mediaType !== "video"/, "locked text should show only after reveal");
console.log("Custom anime player, context routing, and view-once UI/privacy contracts verified. Browser screenshot prevention is not possible.");
