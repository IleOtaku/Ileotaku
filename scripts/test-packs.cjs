"use strict";
// Flair packs and the Christmas 2026 season: sale windows (limited, vaulted, re-release), prices
// (creator packs all the same, only admins raise them), creator draft validation (no exclusive
// styles, Ileotaku's own shapes only, never emoji), what renders (pack items forever, Oba effects while paid), and the REAL buy,
// equip, submit, admin and Oba-flair routes against an in-memory Firestore.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");

const packs = loadTs("lib/packs.ts");
const art = loadTs("lib/fxArt.ts");
const seasons = loadTs("lib/seasons.ts");
const config = loadTs("lib/earningsConfig.ts");
const read = (p) => fs.readFileSync(p, "utf8");
const DAY = 86_400_000;
const T = (iso) => Date.parse(iso);

/* ----------------------------------------------------------- windows */
const xmas = packs.officialPack("christmas-2026");
assert.ok(xmas, "Christmas 2026 pack exists");
assert.equal(xmas.official, true);
assert.equal(xmas.items.entrance.banner, "Merry Christmas 2026");
assert.equal(packs.packOnSale(xmas, T("2026-12-07T12:00:00Z")), true);
assert.equal(packs.packOnSale(xmas, T("2026-11-30T22:59:59Z")), false, "not before 1 Dec (Lagos)");
assert.equal(packs.packOnSale(xmas, T("2027-01-05T22:59:59Z")), true, "still on sale the last minute of 5 Jan, Lagos");
assert.equal(packs.packOnSale(xmas, T("2027-01-05T23:00:00Z")), false, "gone at midnight 6 Jan, Lagos");
assert.equal(packs.packVaulted(xmas, T("2027-02-01T00:00:00Z")), true);
assert.equal(packs.daysLeft(xmas, T("2026-12-07T12:00:00Z")), 30);
// A Legendary Classics re-release is just another window.
const reissued = { ...xmas, windows: [...xmas.windows, { from: "2029-12-01T00:00:00+01:00", until: "2030-01-06T00:00:00+01:00", label: "Legendary Classics" }] };
assert.equal(packs.packOnSale(reissued, T("2028-06-01T00:00:00Z")), false);
assert.equal(packs.packOnSale(reissued, T("2029-12-20T00:00:00Z")), true, "re-released");

/* ------------------------------------------------------------ season */
assert.equal(seasons.activeSeason(T("2026-12-07T12:00:00Z")).id, "christmas-2026");
assert.equal(seasons.activeSeason(T("2027-01-05T23:00:00Z")), null, "theme gone at midnight 6 Jan, Lagos");
assert.equal(seasons.activeSeason(T("2026-11-15T00:00:00Z")), null);
assert.equal(seasons.SEASONS[0].until, xmas.windows[0].until, "theme and pack end together");

/* ------------------------------------------------------------ prices */
assert.equal(packs.packPrice({ official: false, priceCoins: 1 }), packs.CREATOR_PACK_PRICE_COINS, "never below standard");
assert.equal(packs.packPrice({ official: false, priceCoins: NaN }), packs.CREATOR_PACK_PRICE_COINS);
assert.equal(packs.packPrice({ official: false, priceCoins: 900 }), 900, "admin-raised price holds");
assert.equal(packs.validAdminPrice(packs.CREATOR_PACK_PRICE_COINS - 1), null);
assert.equal(packs.validAdminPrice(750.5), null);
assert.equal(packs.validAdminPrice(packs.MAX_PACK_PRICE_COINS + 1), null);
assert.equal(packs.validAdminPrice(750), 750);
assert.equal(config.CREATOR_SHARE_BPS.flairPackSale, 7000);
assert.match(read("app/creator-agreement/page.tsx"), /Flair-pack sales/);

/* ------------------------------------------------------------ drafts */
const goodDraft = {
  name: "Midnight Bloom", tagline: "Purple petals",
  items: {
    name: { label: "Violet Flow", style: "flow", colors: ["#9B6BFF", "#4da3ff"] },
    aura: { label: "Night Petals", ring: ["#9b6bff", "#3fe0b0"], particles: ["petal", "sparkle", "blossom"], motion: "orbit" },
    entrance: { label: "Bloom", style: "burst", emojis: ["petal", "moon"], banner: "The night arrives" },
  },
};
const ok = packs.validCreatorPackDraft(goodDraft);
assert.equal(ok.ok, true, JSON.stringify(ok));
assert.equal(ok.draft.items.name.colors[0], "#9b6bff", "colours normalised");
assert.equal(ok.draft.accent, "#9b6bff");
const bad = (patch) => packs.validCreatorPackDraft(JSON.parse(JSON.stringify({ ...goodDraft, ...patch })));
assert.equal(bad({ items: { ...goodDraft.items, name: { ...goodDraft.items.name, style: "lights" } } }).ok, false, "official-only name style refused");
assert.equal(bad({ items: { ...goodDraft.items, aura: { ...goodDraft.items.aura, motion: "snow" } } }).ok, false, "official-only motion refused");
assert.equal(bad({ items: { ...goodDraft.items, entrance: { ...goodDraft.items.entrance, style: "sleigh" } } }).ok, false, "official-only entrance refused");
assert.equal(bad({ items: { ...goodDraft.items, aura: { ...goodDraft.items.aura, particles: ["abc"] } } }).ok, false, "only known shapes");
assert.equal(bad({ items: { ...goodDraft.items, aura: { ...goodDraft.items.aura, particles: ["🌸"] } } }).ok, false, "emoji are refused");
assert.equal(bad({ items: { ...goodDraft.items, entrance: { ...goodDraft.items.entrance, emojis: ["✨"] } } }).ok, false, "emoji are refused in entrances too");
assert.equal(bad({ items: { ...goodDraft.items, aura: { ...goodDraft.items.aura, particles: ["sleigh"] } } }).ok, false, "official-only shapes are refused");
assert.equal(bad({ items: { ...goodDraft.items, aura: { ...goodDraft.items.aura, particles: ["<b>"] } } }).ok, false);
assert.equal(bad({ items: { ...goodDraft.items, name: { ...goodDraft.items.name, colors: ["red", "#fff"] } } }).ok, false, "hex colours only");
assert.equal(bad({ name: "<script>" }).ok, false);
assert.equal(bad({ items: { ...goodDraft.items, entrance: { ...goodDraft.items.entrance, banner: "x".repeat(41) } } }).ok, false);
assert.equal(packs.isPackSprite("spark"), true);
assert.equal(packs.isPackSprite("❄️"), false);

/* ------------------------------------------------------------ art */
// Every drawing is well-formed vector data, and nothing stored as an emoji renders as one.
for (const [id, def] of Object.entries(art.FX_SPRITES)) {
  assert.equal(def.id, id);
  assert.ok(def.layers.length > 0, `${id} has layers`);
  for (const l of def.layers) {
    assert.match(l.d, /^M[-\d. MLCQZ]+$/, `${id}: absolute path commands only`);
    for (const paint of [l.fill, l.stroke].filter(Boolean)) {
      const ref = /^url\(#(.+)\)$/.exec(paint);
      if (ref) assert.ok(def.gradients?.some((g) => g.id === ref[1]), `${id}: gradient ${ref[1]} exists`);
      else assert.match(paint, /^(#[0-9a-f]{6}|\$a|\$b|none)$/i, `${id}: paint ${paint}`);
    }
    if (l.clip) assert.ok(def.clips?.some((c) => c.id === l.clip), `${id}: clip ${l.clip} exists`);
  }
}
for (const id of art.CREATOR_FX_SPRITES) assert.ok(art.FX_SPRITES[id], `${id} is drawn`);
for (const [emoji, id] of [["❄️", "snowflake"], ["❄", "snowflake"], ["🎄", "tree"], ["👑", "crown"], ["🌸", "petal"], ["⚡", "bolt"], ["✨", "sparkle"], ["🐉", "dragon"]]) {
  assert.equal(art.fxSpriteFor(emoji).id, id, `old ${emoji} draws as ${id}`);
}
assert.equal(art.fxSpriteFor("🦄").id, "spark", "anything unknown falls back to a spark, never the emoji");
assert.equal(art.fxSpriteFor(undefined).id, "spark");
// The official packs and Oba entrances point at real drawings.
for (const p of packs.OFFICIAL_PACKS) {
  for (const t of [...p.items.aura.particles, ...p.items.entrance.emojis, ...(p.items.name.badge ? [p.items.name.badge] : [])]) assert.ok(art.FX_SPRITES[t], `${p.id}: ${t} is a drawing`);
}
for (const e of loadTs("lib/oba.ts").ENTRANCES) assert.ok(art.FX_SPRITES[e.sprite], `${e.id} entrance crest`);
assert.match(art.lightningPath(1), /^M[\d. ]+( L[\d. ]+)+$/);

/* -------------------------------------------------------- rendering */
const now = Date.now();
const live = new Date(now + DAY).toISOString();
const gone = new Date(now - DAY).toISOString();
const item = packs.packItem(xmas, "name");
assert.equal(item.packId, "christmas-2026");
assert.equal(packs.resolveFlair({ uid: "a", until: gone }), null, "lapsed Oba, no packs: nothing");
let r = packs.resolveFlair({ uid: "a", until: gone, packName: item, packed: true });
assert.equal(r.oba, false, "no crown without Oba");
assert.equal(r.nameOn, true, "pack name forever");
assert.equal(r.auraOn, false);
r = packs.resolveFlair({ uid: "a", until: live, name: "fire", packAura: packs.packItem(xmas, "aura") });
assert.equal(r.oba && r.nameOn && r.auraOn && r.entranceOn, true);
assert.equal(r.packAura.motion, "snow");

/* ------------------------------------------------------- the routes */
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
function harness(initial) {
  const fake = createFakeFirestore(initial);
  const authenticate = async (request) => {
    const token = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
    if (!token) throw new HttpError(401, "Please sign in again.");
    const snap = await fake.db.collection("users").doc(token).get();
    if (!snap.exists) throw new HttpError(403, "Account not found.");
    return { uid: token, profile: snap.data(), isSuperAdmin: snap.data().isAdmin === true, isAccountant: false };
  };
  const handle = async (fn) => {
    try { return await fn(); } catch (e) {
      if (e instanceof HttpError) return Response.json({ success: false, message: e.message }, { status: e.status });
      throw e;
    }
  };
  const firebaseAdmin = { HttpError, adminDb: () => fake.db, authenticate, handle };
  const mocks = {
    "firebase-admin/firestore": { FieldValue },
    "firebase-admin/auth": { getAuth: () => ({ verifyIdToken: async (token) => ({ uid: token }) }) },
    "@/lib/server/firebaseAdmin": firebaseAdmin,
    "./firebaseAdmin": firebaseAdmin,
    "@/types": { NotificationType: { ANNOUNCEMENT: "ANNOUNCEMENT" } },
  };
  const globals = { process: { env: {} }, Response, Request };
  const routes = {
    buy: loadTs("app/api/packs/buy/route.ts", mocks, globals),
    equip: loadTs("app/api/packs/equip/route.ts", mocks, globals),
    submit: loadTs("app/api/packs/submit/route.ts", mocks, globals),
    admin: loadTs("app/api/admin/packs/route.ts", mocks, globals),
    flair: loadTs("app/api/oba/flair/route.ts", mocks, globals),
  };
  const post = (name, uid, body) => routes[name].POST(new Request(`https://t.local/${name}`, {
    method: "POST", headers: { "Content-Type": "application/json", ...(uid ? { Authorization: `Bearer ${uid}` } : {}) }, body: JSON.stringify(body),
  }));
  return { fake, post };
}

const wallet = (coins) => ({ coins, paidCoins: coins, bonusCoins: 0 });
const control = (coins) => ({ pricedPaidCoins: coins, paidCoinCostBasisNGN: coins * 4.375, paidCoinNetBasisNGN: coins * 4 });
const plat = { isPlatinum: true, platinumUntil: live };

(async () => {
  const h = harness({
    "users/plat": { displayName: "Plat", ...plat, ...wallet(5000) }, "coinWalletControls/plat": control(5000),
    "users/free": { displayName: "Free", ...wallet(5000) }, "coinWalletControls/free": control(5000),
    "users/lapsed": { displayName: "Lapsed", isPlatinum: true, platinumUntil: gone, ...wallet(5000) }, "coinWalletControls/lapsed": control(5000),
    "users/broke": { displayName: "Broke", ...plat, ...wallet(10) }, "coinWalletControls/broke": control(10),
    "users/oba": { displayName: "Oba", ...plat, obaUntil: live, ...wallet(5000) }, "coinWalletControls/oba": control(5000),
    "flair/oba": { uid: "oba", until: live, name: "gold", aura: "halo", entrance: "crown", accent: "#d4a843" },
    "users/ada": { displayName: "Ada", isCreator: true, createdAt: new Date(now - 90 * DAY).toISOString() },
    "creatorMonetization/ada": { status: "active" },
    "users/newbie": { displayName: "Newbie", isCreator: true },
    "users/admin": { displayName: "Admin", isAdmin: true },
  });
  const json = async (res, status) => { const j = await res.json(); assert.equal(res.status, status, JSON.stringify(j)); return j; };

  // Buying the Christmas pack: members only, enough coins, one copy each.
  await json(await h.post("buy", "free", { packId: "christmas-2026" }), 403);
  await json(await h.post("buy", "lapsed", { packId: "christmas-2026" }), 403);
  await json(await h.post("buy", "broke", { packId: "christmas-2026" }), 402);
  await json(await h.post("buy", "plat", { packId: "nope-pack" }), 404);
  await json(await h.post("buy", null, { packId: "christmas-2026" }), 401);
  let j = await json(await h.post("buy", "plat", { packId: "christmas-2026" }), 200);
  assert.equal(j.edition, 1, "first edition");
  assert.equal(h.fake.get("users/plat").paidCoins, 5000 - xmas.priceCoins);
  assert.equal(h.fake.get("users/plat/packs/christmas-2026").edition, 1);
  assert.equal(h.fake.get("packStats/christmas-2026").sold, 1);
  const spend = h.fake.paths("users/plat/transactions/").map((p) => h.fake.get(p));
  assert.equal(spend.length, 1);
  assert.equal(spend[0].category, "flair_pack");
  assert.equal(spend[0].creatorUid, undefined, "official pack is platform revenue");
  j = await json(await h.post("buy", "plat", { packId: "christmas-2026" }), 200);
  assert.equal(j.alreadyOwned, true);
  assert.equal(h.fake.get("users/plat").paidCoins, 5000 - xmas.priceCoins, "never charged twice");
  j = await json(await h.post("buy", "oba", { packId: "christmas-2026" }), 200);
  assert.equal(j.edition, 2);

  // Wearing it. A Platinum member (no Oba) gets the items, never the crown.
  await json(await h.post("equip", "free", { packId: "christmas-2026", slot: "all" }), 403);
  await json(await h.post("equip", "plat", { packId: "christmas-2026", slot: "hat" }), 400);
  j = await json(await h.post("equip", "plat", { packId: "christmas-2026", slot: "all" }), 200);
  let f = h.fake.get("flair/plat");
  assert.equal(f.packed, true);
  assert.equal(f.packName.style, "lights");
  assert.equal(f.packEntrance.style, "sleigh");
  assert.equal(f.until, undefined, "no Oba date invented");
  assert.equal(packs.resolveFlair(f).oba, false);
  await json(await h.post("equip", "plat", { packId: null, slot: "entrance" }), 200);
  f = h.fake.get("flair/plat");
  assert.equal(f.packEntrance, undefined);
  assert.equal(f.packed, true);
  await json(await h.post("equip", "plat", { packId: null, slot: "all" }), 200);
  assert.equal(h.fake.get("flair/plat").packed, false);

  // Oba member mixes: pack aura on, then picking a base aura takes it off; the pack name stays.
  await json(await h.post("equip", "oba", { packId: "christmas-2026", slot: "all" }), 200);
  const flairRes = await h.post("flair", "oba", { aura: "embers" });
  const fj = await flairRes.json();
  assert.equal(flairRes.status, 200, JSON.stringify(fj));
  f = h.fake.get("flair/oba");
  assert.equal(f.aura, "embers");
  assert.equal(f.packAura, undefined, "base aura replaces the pack aura");
  assert.equal(f.packName.packId, "christmas-2026", "pack name untouched");
  assert.equal(f.packed, true);
  assert.equal(f.until, live, "Oba date kept");

  // After the window: no one can buy; owners keep wearing.
  {
    const realNow = Date.now;
    Date.now = () => T("2027-01-10T12:00:00Z");
    try {
      const late = harness({
        "users/late": { displayName: "Late", isPlatinum: true, platinumUntil: "2027-06-01T00:00:00Z", ...wallet(5000) },
        "coinWalletControls/late": control(5000),
        "users/early": { displayName: "Early" },
        "users/early/packs/christmas-2026": { packId: "christmas-2026", edition: 7 },
      });
      const res = await late.post("buy", "late", { packId: "christmas-2026" });
      assert.equal(res.status, 410, "vaulted");
      assert.equal(late.fake.get("users/late").paidCoins, 5000);
      await json(await late.post("equip", "early", { packId: "christmas-2026", slot: "all" }), 200);
      assert.equal(late.fake.get("flair/early").packAura.motion, "snow", "owners keep using it, membership or not");
    } finally { Date.now = realNow; }
  }

  // Creator packs: monetised creators only, standard price, admin review.
  await json(await h.post("submit", "newbie", goodDraft), 403);
  await json(await h.post("submit", "ada", { ...goodDraft, items: { ...goodDraft.items, name: { ...goodDraft.items.name, style: "lights" } } }), 400);
  j = await json(await h.post("submit", "ada", { ...goodDraft, priceCoins: 5 }), 200);
  const packId = j.packId;
  let doc = h.fake.get(`flairPacks/${packId}`);
  assert.equal(doc.status, "pending");
  assert.equal(doc.priceCoins, packs.CREATOR_PACK_PRICE_COINS, "creators can't set the price");
  await json(await h.post("buy", "plat", { packId }), 410);
  await json(await h.post("admin", "ada", { packId, action: "approve" }), 403);
  await json(await h.post("admin", "admin", { packId, action: "price", priceCoins: 100 }), 400);
  await json(await h.post("admin", "admin", { packId, action: "approve" }), 200);
  assert.equal(h.fake.get(`flairPacks/${packId}`).status, "approved");
  assert.equal(h.fake.get(`users/ada/packs/${packId}`).creatorCopy, true, "creator gets their own pack");
  assert.ok(h.fake.paths("users/ada/notifications/").length >= 1);
  await json(await h.post("admin", "admin", { packId, action: "price", priceCoins: 800 }), 200);

  const before = h.fake.get("users/oba").paidCoins;
  j = await json(await h.post("buy", "oba", { packId }), 200);
  assert.equal(before - h.fake.get("users/oba").paidCoins, 800, "admin-raised price");
  const ledger = h.fake.paths("creatorBalances/ada/ledgerEntries/").map((p) => h.fake.get(p));
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].type, "flair_pack_sale");
  // 800 coins at ₦4 net each = ₦3,200 → 70% = ₦2,240.
  assert.equal(ledger[0].amountKobo, 224_000);
  assert.equal(h.fake.get(`flairPacks/${packId}`).sales, 1);
  assert.equal((await json(await h.post("buy", "ada", { packId }), 200)).alreadyOwned, true, "the creator already has their own pack");

  // Delisted: off the store, still wearable by owners.
  await json(await h.post("admin", "admin", { packId, action: "delist" }), 200);
  await json(await h.post("buy", "plat", { packId }), 410);
  await json(await h.post("equip", "oba", { packId, slot: "name" }), 200);
  assert.equal(h.fake.get("flair/oba").packName.packId, packId);

  // Rules: ownership and packs are server-written.
  const rules = read("firestore.rules");
  assert.match(rules, /match \/packs\/\{packId\} \{\s*allow read: if isOwner\(uid\);\s*allow write: if false;/);
  assert.match(rules, /match \/flairPacks\/\{packId\} \{[\s\S]*?allow write: if false;/);
  assert.match(rules, /match \/packStats\/\{packId\} \{\s*allow read: if true;\s*allow write: if false;/);
  // The client loads pack wearers as well as Oba members.
  assert.match(read("lib/flairClient.ts"), /where\("packed", "==", true\)/);
  console.log("packs: ok");
})().catch((e) => { console.error(e); process.exit(1); });
