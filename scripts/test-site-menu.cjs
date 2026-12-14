"use strict";
/** Unit tests for lib/siteMenu.ts: the right-click menu differs per page and only offers page
 * controls that are actually on screen. Run: node scripts/test-site-menu.cjs */
const assert = require("node:assert/strict");
const { loadTs } = require("./ts-loader.cjs");
const m = loadTs("lib/siteMenu.ts", {}, { URL, URLSearchParams });

// Arrays built inside the loader's sandbox have another prototype, so compare as JSON.
const same = (a, b, msg) => assert.equal(JSON.stringify(a), JSON.stringify(b), msg);
const ORIGIN = "https://ileotaku.com";
function menu(pathname, extra = {}) {
  const search = extra.search ?? "";
  return m.buildSiteMenu({
    pageUrl: ORIGIN + pathname + search, pathname, search, pageTitle: "t", signedIn: true,
    actions: [], tabs: [], link: null, media: null, selection: "", editable: false,
    fullscreen: false, scrolled: false, ...extra,
  });
}
const ids = (mn) => mn.sections.flatMap((s) => s.items.map((i) => i.id));
const labels = (mn) => mn.sections.flatMap((s) => s.items.map((i) => i.label));

// Page kinds
const kinds = {
  "/feed": "feed", "/feed/tag/art": "feed", "/sound/abc": "feed", "/feed/abc123": "post",
  "/messages": "messages", "/messages/x/media": "messages", "/reader": "reader", "/story/w/read/3": "reader",
  "/manga/one": "work", "/story/w": "work", "/animation": "animation", "/animation/s/watch/e1": "watch",
  "/creator/ada": "profile", "/profile": "myProfile", "/profile/u1": "profile", "/creator": "studio",
  "/creator/studio/w1": "studio", "/admin": "admin", "/advertise/new": "ads", "/advertise/policy": "document",
  "/terms": "document", "/explore": "discover", "/": "discover", "/banned": "general",
};
for (const [path, kind] of Object.entries(kinds)) assert.equal(m.pageKind(path), kind, path);

// Every page gets the Back / Forward / Reload row.
same(menu("/feed").nav.map((i) => i.id), ["back", "forward", "reload"]);

// Feed: feed switcher with the current tab marked, post navigation, create, search, saved.
const feed = menu("/feed", { search: "?tab=following" });
assert.equal(feed.title, "Feed");
const feedItems = feed.sections.flatMap((s) => s.items);
assert.equal(feedItems.find((i) => i.id === "feed-following").current, true);
assert.equal(feedItems.find((i) => i.id === "feed-foryou").current, false);
for (const id of ["feed-ai", "feed-next", "feed-prev", "feed-create", "feed-search", "feed-saved"]) assert.ok(ids(feed).includes(id), id);
assert.ok(!ids(feed).includes("print"), "no print on the feed");
// Signed out: no create / saved.
const feedOut = menu("/feed", { signedIn: false });
assert.ok(!ids(feedOut).includes("feed-create") && !ids(feedOut).includes("feed-saved"));
// When the page's own create button is present, the menu presses it instead of navigating.
const feedPress = menu("/feed", { actions: [{ id: "feed-create" }] });
assert.equal(feedPress.sections.flatMap((s) => s.items).find((i) => i.id === "feed-create").command.type, "press");

// Messages: entirely different from the feed, built from the controls on screen.
const inbox = menu("/messages", { actions: [{ id: "dm-new" }, { id: "dm-search" }, { id: "dm-filter-unread" }] });
assert.equal(inbox.title, "Messages");
same(inbox.sections[0].items.map((i) => i.id), ["dm-new", "dm-search", "dm-filter-unread"]);
assert.ok(!ids(inbox).some((id) => id.startsWith("feed-") && id !== "dm-feed"));
assert.ok(!ids(inbox).includes("page-share"), "private chats aren't shared");
const thread = menu("/messages", { actions: [{ id: "dm-new" }, { id: "dm-voice-call" }, { id: "dm-latest" }] });
assert.equal(thread.sections[0].title, "This chat");
same(thread.sections[0].items.map((i) => i.label), ["Voice call", "Jump to latest"]);

// Reader: chapter controls only when the page offers them; full screen; share chapter.
const reader = menu("/story/w/read/2", { actions: [{ id: "reader-next" }, { id: "reader-theme", label: "Switch to light mode" }], scrolled: true });
assert.ok(labels(reader).includes("Next chapter") && !labels(reader).includes("Previous chapter"));
assert.ok(labels(reader).includes("Switch to light mode"), "state-dependent label from the page");
for (const id of ["fullscreen", "top", "page-share"]) assert.ok(ids(reader).includes(id), id);
assert.equal(menu("/reader", { fullscreen: true }).sections.flatMap((s) => s.items).find((i) => i.id === "fullscreen").label, "Exit full screen");

// Admin: the tab list becomes a "Go to" section; copy link to this tab.
const admin = menu("/admin", { tabs: [{ label: "Overview", selected: false }, { label: "Moderation", selected: true }], actions: [{ id: "admin-refresh" }] });
assert.equal(admin.sections[0].title, "Go to");
same(admin.sections[0].items.map((i) => [i.label, i.current]), [["Overview", false], ["Moderation", true]]);
same(admin.sections[0].items[1].command, { type: "tab", index: 1 });
assert.ok(ids(admin).includes("admin-refresh") && ids(admin).includes("page-copy"));

// Series and profile pages
const work = menu("/manga/one", { actions: [{ id: "work-read" }, { id: "work-library" }, { id: "profile-follow", label: "Follow" }] });
same(work.sections[0].items.map((i) => i.label), ["Start reading", "Add to library", "Follow creator"]);
assert.ok(labels(work).includes("Share series"));
const profile = menu("/creator/ada", { actions: [{ id: "profile-follow", label: "Unfollow" }] });
assert.equal(profile.sections[0].items[0].label, "Unfollow");
assert.ok(labels(profile).includes("Copy profile link"));

// Documents print; discover pages don't.
assert.ok(ids(menu("/terms")).includes("print"));
assert.ok(!ids(menu("/explore")).includes("print"));

// What's under the pointer comes first.
const onLink = menu("/explore", { link: ORIGIN + "/manga/one" });
same(onLink.sections[0].items.map((i) => i.label), ["Open series", "Open in new tab", "Copy link"]);
assert.equal(onLink.sections[0].items[0].command.type, "go");
const external = menu("/explore", { link: "https://example.com/x" });
same(external.sections[0].items.map((i) => i.id), ["link-open", "link-copy"]);
assert.equal(external.sections[0].items[0].command.type, "newTab");
assert.equal(m.linkLabel(ORIGIN + "/creator/ada", ORIGIN).label, "View profile");
assert.equal(m.linkLabel(ORIGIN + "/feed/p1", ORIGIN).label, "Open post");

const video = menu("/explore", { media: { url: ORIGIN + "/v.mp4", kind: "video", paused: true } });
assert.equal(video.sections[0].items[0].label, "Play");
const sel = menu("/explore", { selection: "a very long selected phrase that keeps going" });
const search = sel.sections[0].items.find((i) => i.id === "sel-search");
assert.ok(search.label.startsWith("Search ÍléOtaku for “") && search.label.includes("…"));
assert.equal(search.command.href, "/search?q=" + encodeURIComponent("a very long selected phrase that keeps going"));
const field = menu("/explore", { editable: true, selection: "abc" });
assert.ok(!ids(field).includes("sel-search"), "no search from inside a text box");
assert.ok(ids(field).includes("edit-paste") && ids(field).includes("edit-select"));

// No empty sections.
for (const path of Object.keys(kinds)) for (const s of menu(path).sections) assert.ok(s.items.length > 0, path);

console.log("Site menu tests passed.");
