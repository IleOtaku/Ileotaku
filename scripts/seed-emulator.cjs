"use strict";
/**
 * Seeds the LOCAL Firebase emulators with a small, realistic dataset for clicking through the app:
 * readers (one with Purchased Coins, one with Platinum), a verified creator with a prose series and
 * a manga series (free chapters 1–5, paid 6+), plus finance roles. Refuses to run unless both
 * emulator hosts are set, so it can never touch a real project. See docs/local-development.md.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
 *     node scripts/seed-emulator.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  console.error("Refusing to seed: FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST must point at local emulators.");
  process.exit(1);
}

const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const PROJECT = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "demo-ileotaku";
initializeApp({ projectId: PROJECT });
const auth = getAuth();
const db = getFirestore();
const PASSWORD = "password123";
const now = new Date();
const iso = (daysAgo = 0) => new Date(now.getTime() - daysAgo * 86400000).toISOString();

/** Solid-colour PNG covers/pages written to public/dev-seed (git-ignored), so next/image can load them. */
async function makeImages() {
  const sharp = require("sharp");
  const dir = path.join(__dirname, "..", "public", "dev-seed");
  fs.mkdirSync(dir, { recursive: true });
  const make = async (name, w, h, colour, label) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${colour}"/><text x="50%" y="50%" font-size="${Math.round(w / 9)}" fill="#fff" text-anchor="middle" font-family="sans-serif" dominant-baseline="middle">${label}</text></svg>`;
    await sharp(Buffer.from(svg)).png().toFile(path.join(dir, name));
    return `/dev-seed/${name}`;
  };
  const covers = {};
  for (const [id, colour, label] of [["lagos", "#7a2e12", "Lagos Shadows"], ["orisha", "#1f4d3a", "Orisha Rising"], ["kano", "#3b2a6b", "Kano Nights"], ["accra", "#8a6a12", "Accra Code"]]) {
    covers[id] = await make(`cover-${id}.png`, 600, 900, colour, label);
  }
  const pages = [];
  for (let i = 1; i <= 3; i++) pages.push(await make(`page-${i}.png`, 800, 1200, ["#2b2b2b", "#3d3d3d", "#4a4a4a"][i - 1], `Page ${i}`));
  return { covers, pages };
}

/** An 8-second test clip with a tone, if ffmpeg is installed (git-ignored under public/dev-seed). */
function makeClip() {
  const out = path.join(__dirname, "..", "public", "dev-seed", "clip.mp4");
  if (fs.existsSync(out)) return "/dev-seed/clip.mp4";
  const r = require("node:child_process").spawnSync("ffmpeg", [
    "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=720x1280:rate=24:duration=8",
    "-f", "lavfi", "-i", "sine=frequency=330:duration=8", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", out,
  ]);
  return r.status === 0 ? "/dev-seed/clip.mp4" : null;
}

async function user(uid, email, displayName, { noAge = false, ...extra } = {}) {
  await auth.deleteUser(uid).catch(() => {});
  await auth.createUser({ uid, email, password: PASSWORD, displayName, emailVerified: true });
  await db.doc(`users/${uid}`).set({
    uid, displayName, displayNameLower: displayName.toLowerCase(), email, photoURL: "",
    role: "reader", tier: "free", coins: 0, paidCoins: 0, bonusCoins: 0,
    favorites: [], following: [], followers: [], isCreator: false, isAdmin: false, isPlatinum: false,
    referralStats: { referred: [], totalCoins: 0 },
    // Age protection: everyone but the brand-new account has a (locked) adult date of birth on
    // record; nobody is ID-verified, so explicit works stay hidden until an admin approves one.
    ...(noAge ? {} : { ageConfirmedAt: iso(30), adultFrom: "2013-01-01T00:00:00.000Z" }),
    createdAt: iso(60), updatedAt: iso(), lastActiveAt: iso(),
    hasSeenWelcomeTour: true, onboardingComplete: true, onboardingVersion: 1,
    ...extra,
  });
  if (!noAge) await db.doc(`ageRecords/${uid}`).set({ uid, birthDate: "1995-01-01", setAt: iso(30), setBy: uid, source: "self" });
}

const LOREM = [
  "The generator coughed twice and died, and the whole street of Ojuelegba fell into a dark that smelled of rain and diesel.",
  "Ada counted the steps from the bus stop to her mother's shop the way other people counted prayers.",
  "Somewhere behind the market, a phone rang that nobody had paid for in eleven years.",
  "She had promised herself she would never come back to Lagos, and Lagos, as always, had not listened.",
];
const prose = (n) => Array.from({ length: 14 }, (_, i) => LOREM[(i + n) % LOREM.length]).join("\n\n");

async function series(id, data, chapters) {
  await db.doc(`publishedSeries/${id}`).set(data);
  await db.doc(`creatorWorks/${id}`).set({
    creatorId: data.authorId, title: data.title, description: data.description, coverURL: data.coverImage,
    genres: data.genres, status: "published", views: data.totalReads, earnings: 0, format: data.format,
    authorName: data.authorName, authorHandle: data.authorHandle, authorVerified: true, authorVerifiedType: "creator",
    createdAt: data.publishedAt, updatedAt: data.publishedAt, publishedAt: data.publishedAt,
  });
  for (const ch of chapters) await db.doc(`series/${id}/chapters/${ch.id}`).set(ch);
}

(async () => {
  const { covers, pages } = await makeImages();

  await user("reader", "reader@test.dev", "Tolu Reader", { handle: "tolureader", coins: 100, paidCoins: 100, bonusCoins: 0 });
  // 100 Purchased Coins bought at ₦4.375 each (the 800-coin pack rate) → ₦437.50 verified cost basis.
  await db.doc("coinWalletControls/reader").set({ pricedPaidCoins: 100, paidCoinCostBasisNGN: 437.5 });
  await user("platinum", "platinum@test.dev", "Kemi Platinum", {
    handle: "kemiplat", following: ["reader"], isPlatinum: true, platinumTier: "monthly", platinumUntil: new Date(now.getTime() + 20 * 86400000).toISOString(),
  });
  await user("newbie", "newbie@test.dev", "Brand New Reader", { handle: "newbie", hasSeenWelcomeTour: false, onboardingComplete: false, onboardingVersion: 0, noAge: true });
  await user("creator", "creator@test.dev", "Adaeze Okafor", {
    handle: "adaeze", isCreator: true, role: "creator", isVerified: true, verifiedType: "creator", followers: ["reader", "platinum"],
    bio: "Lagos-born storyteller. Afrofuturist noir.",
  });
  await user("accountant", "accountant@test.dev", "Finance Desk", { isAdmin: true, adminType: "accountant" });
  await user("admin", "admin@test.dev", "Super Admin", { isAdmin: true, adminType: "super" });
  for (const [h, uid] of [["tolureader", "reader"], ["kemiplat", "platinum"], ["newbie", "newbie"], ["adaeze", "creator"]]) {
    await db.doc(`handles/${h}`).set({ uid });
  }

  const author = { authorId: "creator", authorName: "Adaeze Okafor", authorHandle: "adaeze", authorVerified: true, authorVerifiedType: "creator" };
  const base = { source: "creator", language: "en", contentRating: "teen", ageRating: "PG-13", updateSchedule: "Weekly", totalBookmarks: 12, averageRating: 0, isHidden: false };

  await series("lagos-shadows", {
    ...base, ...author, title: "The Lagos Shadows", format: "prose", coverImage: covers.lagos,
    description: "A city that never sleeps keeps a secret that never dies. Afrofuturist noir in eight chapters.",
    genres: ["Mystery", "Afrofuturism", "Thriller"], totalReads: 1840, chapterCount: 8, publishedAt: iso(30), isFeatured: true,
    pricingMode: "fixed", fixedChapterPrice: 5, totalWordCount: 8 * 900,
  }, Array.from({ length: 8 }, (_, i) => ({
    id: `ch${i + 1}`, chapterNumber: i + 1, title: ["The Dark", "Mother's Shop", "The Phone", "Third Mainland", "The Offer", "Paid in Silence", "Night Market", "Dawn"][i],
    images: [], coinPrice: i + 1 > 5 ? 5 : 0, status: "published", publishedAt: iso(30 - i * 3),
    content: prose(i), wordCount: 900, estimatedReadTime: 5, readCount: 300 - i * 20,
  })));

  await series("orisha-rising", {
    ...base, ...author, title: "Orisha Rising", format: "manga", coverImage: covers.orisha,
    description: "When the old gods wake up in modern Ibadan, a schoolgirl has to choose a side.",
    genres: ["Fantasy", "Action"], totalReads: 920, chapterCount: 7, publishedAt: iso(20),
    pricingMode: "per_chapter",
  }, Array.from({ length: 7 }, (_, i) => ({
    id: `m${i + 1}`, chapterNumber: i + 1, title: `Chapter ${i + 1}`, images: pages,
    coinPrice: i + 1 > 5 ? 3 : 0, status: "published", publishedAt: iso(20 - i * 2), readCount: 150 - i * 10,
  })));

  for (const [id, title, cover, genres] of [["kano-nights", "Kano Nights", covers.kano, ["Romance"]], ["accra-code", "Accra Code", covers.accra, ["Sci-Fi"]]]) {
    await series(id, {
      ...base, ...author, title, format: "prose", coverImage: cover, description: `${title} — a short serial.`,
      genres, totalReads: 210, chapterCount: 2, publishedAt: iso(10), pricingMode: "free",
    }, [1, 2].map((n) => ({ id: `ch${n}`, chapterNumber: n, title: `Part ${n}`, images: [], coinPrice: 0, status: "published", publishedAt: iso(10 - n), content: prose(n), wordCount: 900, estimatedReadTime: 5 })));
  }

  // Feed posts: a short video (generated with ffmpeg when it's installed), a photo carousel and a text post.
  const clip = makeClip();
  const feedBase = {
    displayName: "Adaeze Okafor", handle: "adaeze", uid: "creator", likes: ["reader"], commentCount: 0, viewCount: 0,
    watchTime: 0, boostLevel: 0, boostExpiresAt: null, forYouScore: 0, forYouEligible: true, isDraft: false,
    isVerified: true, verifiedType: "creator", isAdmin: false, isFounder: false, isPublisher: false,
  };
  if (clip) {
    await db.doc("sounds/seed-sound").set({
      title: "original sound - @adaeze", titleLower: "original sound - @adaeze", url: clip, source: "video_upload",
      postId: "seed-video", usageCount: 1, duration: 8, isPublic: true, uploadedBy: "creator",
      uploaderName: "Adaeze Okafor", uploaderHandle: "adaeze", createdAt: iso(0.05),
    });
    await db.doc("creatorFeed/seed-video").set({
      ...feedBase, type: "update", mediaType: "video", videoUrl: clip, videoDuration: 8, attachments: [],
      soundId: "seed-sound", soundTitle: "original sound - @adaeze", soundUrl: clip, soundSource: "video_upload",
      content: "Behind the scenes on chapter 8 — the Third Mainland Bridge at night #afrofuturism #lagos",
      hashtags: ["afrofuturism", "lagos"], createdAt: iso(0.05),
    });
  }
  await db.doc("creatorFeed/seed-photos").set({
    ...feedBase, type: "fan_art", mediaType: "images", attachments: Object.values(covers),
    content: "Four covers, one universe. Which one do you read first? #covers", hashtags: ["covers"], createdAt: iso(0.1),
  });
  await db.doc("creatorFeed/seed-text").set({
    ...feedBase, uid: "reader", displayName: "Tolu Reader", handle: "tolureader", isVerified: false, verifiedType: null,
    type: "update", mediaType: "none", attachments: [], likes: [], content: "Chapter 6 of The Lagos Shadows broke me. Who else?",
    hashtags: [], createdAt: iso(0.2),
  });

  console.log(`Seeded project ${PROJECT}. Sign in with any of reader@ / platinum@ / newbie@ / creator@ / accountant@ / admin@test.dev — password "${PASSWORD}".`);
})().catch((e) => { console.error(e); process.exit(1); });
