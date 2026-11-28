"use strict";
/** Pure planner for scripts/migrate-creator-ledger.cjs (tested by scripts/test-creator-ledger-backfill.cjs). */

const CHAPTER_UNLOCK_BPS = 7000; // must equal CREATOR_SHARE_BPS.chapterUnlock in lib/earningsConfig.ts

const earnsMoney = (u) => !!u && (u.isFounder === true || u.isAdmin === true || u.isCreator === true || u.isPublisher === true);

function planLedgerBackfill({ transactions, series, users, legacyRuns = [], includeLegacyPayouts = false }) {
  const entries = [];
  const excludedByReason = {};
  const exclude = (reason) => { excludedByReason[reason] = (excludedByReason[reason] ?? 0) + 1; };

  for (const tx of transactions) {
    if (tx.category !== "chapter_unlock" || tx.type !== "spend") continue;
    if (tx.creatorLedgerEntryId || typeof tx.creatorEarningKobo === "number") { exclude("already_on_ledger"); continue; }
    if (tx.serverVerified !== true) { exclude("not_server_verified"); continue; }
    if (tx.coinAccountingVersion !== 2) { exclude("legacy_unpriced_no_cash_proof"); continue; }
    const basisKobo = typeof tx.cashEligibleValueNGN === "number" && Number.isFinite(tx.cashEligibleValueNGN) && tx.cashEligibleValueNGN > 0
      ? Math.round(tx.cashEligibleValueNGN * 100) : 0;
    if (basisKobo === 0) { exclude("no_verified_cost_basis"); continue; }
    const work = series[tx.relatedMangaId];
    if (!work || work.isClassic === true || typeof work.authorId !== "string") { exclude("unknown_or_unowned_series"); continue; }
    if (work.authorId === tx.userId) { exclude("self_unlock"); continue; }
    if (!earnsMoney(users[work.authorId])) { exclude("author_cannot_earn"); continue; }
    if (typeof tx.createdAt !== "string" || Number.isNaN(Date.parse(tx.createdAt))) { exclude("bad_timestamp"); continue; }
    const amountKobo = Math.floor((basisKobo * CHAPTER_UNLOCK_BPS) / 10000);
    if (amountKobo <= 0) { exclude("rounds_to_zero"); continue; }
    entries.push({
      uid: work.authorId,
      entryId: `backfill_unlock_${tx.id}`.replace(/[^A-Za-z0-9_.:-]/g, "_"),
      type: "chapter_unlock",
      amountKobo,
      period: tx.createdAt.slice(0, 7),
      description: `Chapter unlock (pre-ledger) — ${work.title ?? "your series"}`,
      refs: { workId: tx.relatedMangaId ?? null, chapterId: tx.relatedChapterId ?? null, backfill: true },
      createdAt: tx.createdAt,
    });
  }

  let legacyPaidKobo = 0, legacyPaidLines = 0;
  for (const run of legacyRuns) {
    for (const line of Array.isArray(run.creators) ? run.creators : []) {
      if (line.status !== "paid" || !(line.finalPayoutNGN > 0)) continue;
      const kobo = Math.round(line.finalPayoutNGN * 100);
      legacyPaidKobo += kobo;
      legacyPaidLines++;
      if (includeLegacyPayouts) {
        entries.push({
          uid: line.uid,
          entryId: `backfill_legacy_payout_${run.id}_${line.uid}`.replace(/[^A-Za-z0-9_.:-]/g, "_"),
          type: "payout_direct",
          amountKobo: -kobo,
          period: typeof run.period === "string" ? run.period : String(line.paidAt ?? "").slice(0, 7),
          description: `Payout by the previous system (${run.period ?? run.id})`,
          refs: { legacyRunId: run.id, transferReference: line.paystackReference ?? null, backfill: true },
          createdAt: line.paidAt ?? run.updatedAt ?? new Date().toISOString(),
        });
      }
    }
  }

  const byCreator = {};
  for (const e of entries) byCreator[e.uid] = (byCreator[e.uid] ?? 0) + e.amountKobo;
  return {
    entries,
    excludedByReason,
    summary: {
      unlockEntries: entries.filter((e) => e.type === "chapter_unlock").length,
      unlockKobo: entries.filter((e) => e.type === "chapter_unlock").reduce((s, e) => s + e.amountKobo, 0),
      legacyPaidLines,
      legacyPaidKobo,
      legacyPayoutsIncluded: includeLegacyPayouts,
      creators: Object.keys(byCreator).length,
      negativeBalances: Object.entries(byCreator).filter(([, v]) => v < 0).map(([uid, kobo]) => ({ uid, kobo })),
    },
  };
}

module.exports = { planLedgerBackfill, CHAPTER_UNLOCK_BPS };
