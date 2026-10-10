#!/usr/bin/env node
/**
 * Part B cleanup: report then optionally reset out-of-policy paid chapter prices.
 *
 * npm: node scripts/backfill-chapter-pricing.js       # read-only audit
 *      node scripts/backfill-chapter-pricing.js --apply # writes only coinPrice=0
 *
 * Uses Application Default Credentials, not browser credentials. Does not
 * delete previous unlock records, transaction history, tips, or ad earnings.
 */
const { initializeApp, applicationDefault } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");

const apply = process.argv.includes("--apply");
const app = initializeApp({ credential: applicationDefault() });
const db = getFirestore(app);
const verified = (user) => user?.isFounder === true || user?.isAdmin === true ||
  (user?.isVerified === true && ["creator", "publisher"].includes(user?.verifiedType));

async function main() {
  const all = await db.collection("publishedSeries").get();
  const problems = [];
  let examined = 0, priced = 0, minimum = null, maximum = null, countWorks = 0;
  const authorCache = new Map();
  for (const work of all.docs) {
    const series = work.data();
    if (series.isClassic === true || series.source === "public_domain") continue;
    if (series.source !== "creator") continue;
    countWorks++;
    const authorId = series.authorId || "";
    if (!authorCache.has(authorId)) {
      const author = authorId ? await db.collection("users").doc(authorId).get() : null;
      authorCache.set(authorId, author?.exists ? author.data() : null);
    }
    const canCharge = verified(authorCache.get(authorId));
    const chapters = await db.collection("series").doc(work.id).collection("chapters").get();
    for (const chapter of chapters.docs) {
      examined++;
      const c = chapter.data();
      const price = c.coinPrice;
      const number = c.chapterNumber;
      if (typeof price === "number") {
        minimum = minimum === null ? price : Math.min(minimum, price);
        maximum = maximum === null ? price : Math.max(maximum, price);
      }
      if (typeof price !== "number" || price <= 0) continue;
      priced++;
      let cause = "";
      if (!Number.isInteger(number) || number <= 5) cause = "first five chapters must be free";
      else if (!canCharge) cause = "author lacks approved Creator/Publisher badge";
      else if (!Number.isInteger(price) || price > 15) cause = "price outside 1–15 coins";
      if (cause) problems.push({ path: chapter.ref.path, authorId, chapterNumber: number, oldCoinPrice: price, reason: cause });
    }
  }
  console.log(JSON.stringify({
    mode: apply ? "APPLY" : "DRY RUN", creatorWorks: countWorks, chaptersExamined: examined,
    pricedChapters: priced, observedMinCoinPrice: minimum, observedMaxCoinPrice: maximum,
    resetToFree: problems.length, affectedChapters: problems
  }, null, 2));
  if (!apply) return;
  for (let index = 0; index < problems.length; index += 400) {
    const batch = db.batch();
    for (const entry of problems.slice(index,index+400)) {
      batch.update(db.doc(entry.path), { coinPrice: 0 });
    }
    await batch.commit();
  }
  console.log("Reset",problems.length,"chapter prices to 0; past unlocks preserved.");
}
main().catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(async () => { await app.delete(); });
