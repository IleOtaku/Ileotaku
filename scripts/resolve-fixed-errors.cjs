#!/usr/bin/env node
/**
 * Marks open error logs as resolved once the bug behind them has shipped a fix — the same
 * `status: "resolved"` the admin panel's "Resolve error" button writes, applied to every
 * matching log at once instead of one tap per log.
 *
 * The dry run also prints the most common open error types (see `signature`) so the next fixes
 * can be picked by volume. Ids, emails, links and numbers are masked before anything is printed.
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

/**
 * One line per kind of error, safe for a public log: where it came from plus the message with
 * anything that could name a person or a document (emails, links, ids, numbers) masked.
 */
function redact(text) {
  return String(text)
    .replace(/\S+@\S+\.\S+/g, "<email>")
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "<url>")
    .replace(/\b(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{8,}\b/g, "<id>")
    // Auto ids without a digit: long, and two capitals in a row, which camelCase names never have.
    .replace(/\b(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*[A-Z]{2})[A-Za-z0-9_-]{20,}\b/g, "<id>")
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .trim();
}

function signature(data) {
  const where = data.component ?? data.context?.operation;
  const origin = typeof where === "string" && where ? redact(where).slice(0, 40) : "-";
  const message = redact(typeof data.message === "string" ? data.message : "(no message)");
  return `[${origin}] ${message.length > 140 ? `${message.slice(0, 140)}…` : message}`;
}

function breakdown(docs, limit = 30) {
  const counts = new Map();
  for (const data of docs) {
    const key = signature(data);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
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
  const remaining = [];
  for (const doc of open.docs) {
    const entry = fixFor(doc.data().message);
    if (!entry) {
      remaining.push(doc.data());
      continue;
    }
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
  return { open: open.size, counts, total: targets.length, remaining: breakdown(remaining) };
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
  if (!args.apply) {
    console.log(`Most common other open errors (top ${result.remaining.length}, ids masked):`);
    for (const [line, count] of result.remaining) console.log(`${String(count).padStart(5)}  ${line}`);
  }
  console.log(args.apply ? `Marked ${result.total} as resolved.` : `Dry run: ${result.total} would be marked resolved. Nothing was written.`);
}

module.exports = { FIXED, fixFor, redact, signature, breakdown, parseArgs, resolveFixed, run };

if (require.main === module) {
  run().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
