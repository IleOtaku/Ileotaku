"use strict";
const assert = require("node:assert/strict");
const { loadTs } = require("./ts-loader.cjs");
const S = loadTs("lib/postStickers.ts", {}, {});

const img = "https://res.cloudinary.com/demo/image/upload/v1700/feed/cover.jpg";
assert.equal(S.stickerFromImageUrl(img), "https://res.cloudinary.com/demo/image/upload/c_fill,g_auto,w_512,h_512,r_48/f_png,q_auto/v1700/feed/cover.jpg");
assert.equal(S.stickerFromImageUrl("https://evil.example/a.jpg"), null, "only our own Cloudinary media");
assert.equal(S.stickerFromImageUrl("/dev-seed/cover.png"), null);

const vid = "https://res.cloudinary.com/demo/video/upload/v1700/feed/clip.mp4";
assert.equal(S.gifStickerFromVideoUrl(vid, 4.26, 20), "https://res.cloudinary.com/demo/video/upload/so_4.3,eo_7.3/c_fill,g_auto,w_320,h_320,r_40/fps_12,e_loop/v1700/feed/clip.gif");
assert.match(S.gifStickerFromVideoUrl(vid, 19, 20), /so_17,eo_20\//, "clamped so the clip doesn't run past the end");
assert.match(S.gifStickerFromVideoUrl(vid, NaN, 20), /so_0,eo_3\//);
assert.equal(S.gifStickerFromVideoUrl(img, 1, 5), null, "images aren't videos");
assert.equal(S.stillStickerFromVideoUrl(vid, 4.26), "https://res.cloudinary.com/demo/video/upload/so_4.3/c_fill,g_auto,w_512,h_512,r_48/f_png,q_auto/v1700/feed/clip.png");
assert.match(S.stillStickerFromVideoUrl(vid, -3), /so_0\//);
assert.equal(S.stillStickerFromVideoUrl(img, 1), null);
console.log("Post stickers: Cloudinary-only rounded photo crops, still frames and 3-second looping GIFs from videos.");
