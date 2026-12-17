#!/usr/bin/env node
/**
 * Marks open error logs as resolved once the bug behind them has shipped a fix — the same
 * `status: "resolved"` the admin panel's "Resolve error" button writes, applied to every
 * matching log at once instead of one tap per log.
 *
 * Only errors whose message matches an entry in FIXED below are touched; anything else stays
 * open. Without --apply it only counts. Output is counts only (this repository's logs are public).
 *
 *   node scripts/resolve-fixed-errors.cjs --project-id ileotaku-17a2d [--apply --confirm-resolve-fixed]
 */
"use strict";

/** Each entry: a shipped fix and the exact error messages it removes. Add new ones as fixes ship. */
const FIXED = [
  {
    id: "nowplaying-undefined-field",
    fix: "Spotify sync drops missing fields before writing (web PR #122)",
    matches: (message) =>
      /Unsupported field value: undefined/.test(message) && /\/nowPlaying\//.test(message),
  },
];

function fixFor(message) {
  if (typeof message !== "string") return null;
  return FIXED.find((entry) => entry.matches(message)) ?? null;
}

function parseArgs(argv) {
  const args = { projectId: "", apply: false, confirmed: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--project-id") args.projectId = argv[++i] ?? "";
    else if (argv[i] === "--apply") args.apply = true;
    else if (argv[i] === "--confirm-resolve-fixed") args.confirmed = true;
  }
  return args;
}

async function resolveFixed(db, { apply, now = new Date().toISOString() }) {
  const open = await db.collection("errors").where("status", "==", "open").get();
  const counts = Object.fromEntries(FIXED.map((entry) => [entry.id, 0]));
  const targets = [];
  for (const doc of open.docs) {
    const entry = fixFor(doc.data().message);
    if (!entry) continue;
    counts[entry.id] += 1;
    targets.push({ ref: doc.ref, entry });
  }
  if (apply) {
    for (let i = 0; i < targets.length; i += 400) {
      const batch = db.batch();
      for (const { ref, entry } of targets.slice(i, i + 400))
        batch.update(ref, { status: "resolved", resolvedAt: now, resolvedNote: entry.fix });
      await batch.commit();
    }
  }
  return { open: open.size, counts, total: targets.length };
}

async function run(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.projectId !== "ileotaku-17a2d") throw new Error("Pass --project-id ileotaku-17a2d.");
  if (args.apply && !args.confirmed) throw new Error("Writing needs --confirm-resolve-fixed.");
  const { initializeApp, applicationDefault, getApps } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");
  const app = getApps()[0] ?? initializeApp({ credential: applicationDefault(), projectId: args.projectId });
  const result = await resolveFixed(getFirestore(app), { apply: args.apply });
  console.log(`Open error logs: ${result.open}`);
  for (const entry of FIXED) console.log(`${entry.id}: ${result.counts[entry.id]} matching — ${entry.fix}`);
  console.log(args.apply ? `Marked ${result.total} as resolved.` : `Dry run: ${result.total} would be marked resolved. Nothing was written.`);
}

module.exports = { FIXED, fixFor, parseArgs, resolveFixed, run };

if (require.main === module) {
  run().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
