#!/usr/bin/env node
/**
 * Read-only summary of what the admin panel's Technical tabs show (Error Logs, Bug Reports), so
 * the team can triage production problems from the release workflow.
 *
 * This repository's Actions logs are public, so the output is aggregated and redacted: no user
 * ids, names, emails, phone numbers, tokens, document ids or URL query strings. Nothing is written.
 *
 *   node scripts/diagnostics-report.cjs --project-id ileotaku-17a2d [--days 30]
 */
"use strict";

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE = /\+?\d[\d\s-]{8,}\d/g;
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;
const QUERY = /(https?:\/\/[^\s?"')]+)\?[^\s"')]*/g;
const LONG_ID = /\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{16,}\b/g;
const HEX = /\b[0-9a-f]{12,}\b/gi;

/** Removes anything that could identify a person or unlock an account. */
function scrub(value, max = 300) {
  if (typeof value !== "string") return "";
  return value
    .replace(JWT, "<token>")
    .replace(EMAIL, "<email>")
    .replace(QUERY, "$1?<query>")
    .replace(HEX, "<hex>")
    .replace(LONG_ID, "<id>")
    .replace(PHONE, "<number>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** The first stack frame in the app's own code ("file:line"), which is usually where to look. */
function topFrame(stack) {
  if (typeof stack !== "string") return "";
  for (const line of stack.split("\n").slice(1, 12)) {
    const match = line.match(/((?:app|components|lib|hooks|src)\/[^\s:()]+):(\d+)/) || line.match(/\/_next\/static\/chunks\/([^\s:()?]+):(\d+)/);
    if (match) return scrub(`${match[1]}:${match[2]}`, 120);
  }
  return "";
}

/** Context keys only plus a few safe values (operation, route, status code), never ids. */
function contextSummary(context) {
  if (!context || typeof context !== "object") return "";
  const safe = [];
  for (const key of ["operation", "component", "route", "path", "action", "status", "code", "kind"]) {
    const value = context[key];
    if (typeof value === "string" || typeof value === "number") safe.push(`${key}=${scrub(String(value), 80)}`);
  }
  return safe.join(" ");
}

/** Groups open errors by what went wrong and where, newest problems first. */
function summarizeErrors(rows, now = Date.now(), days = 30) {
  const since = now - days * 86_400_000;
  const groups = new Map();
  for (const row of rows) {
    const created = Date.parse(row.createdAt ?? "") || 0;
    const message = scrub(row.message, 220) || "(no message)";
    const where = contextSummary(row.context) || scrub(row.component, 80);
    const frame = topFrame(row.stack);
    const key = `${message}|${where}|${frame}`;
    const group = groups.get(key) ?? { message, where, frame, count: 0, recent: 0, users: new Set(), firstSeen: row.createdAt ?? "", lastSeen: row.createdAt ?? "" };
    group.count += 1;
    if (created >= since) group.recent += 1;
    if (typeof row.uid === "string") group.users.add(row.uid);
    if ((row.createdAt ?? "") < group.firstSeen) group.firstSeen = row.createdAt;
    if ((row.createdAt ?? "") > group.lastSeen) group.lastSeen = row.createdAt;
    groups.set(key, group);
  }
  return [...groups.values()]
    .map(({ users, ...group }) => ({ ...group, affectedAccounts: users.size }))
    .sort((a, b) => b.recent - a.recent || b.count - a.count || (b.lastSeen > a.lastSeen ? 1 : -1));
}

/** Bug reports without who sent them. */
function summarizeBugs(rows) {
  return rows
    .map((row) => ({
      status: row.status,
      createdAt: row.createdAt,
      title: scrub(row.title, 120),
      description: scrub(row.description, 400),
      steps: scrub(row.stepsToReproduce, 300),
      expected: scrub(row.expectedBehavior, 200),
      actual: scrub(row.actualBehavior, 200),
      browser: scrub(row.browserInfo, 160),
    }))
    .sort((a, b) => ((b.createdAt ?? "") > (a.createdAt ?? "") ? 1 : -1));
}

function parseArgs(argv) {
  const args = { projectId: "", days: 30, limit: 60 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--project-id") args.projectId = argv[++i] ?? "";
    else if (argv[i] === "--days") args.days = Math.max(1, Math.min(365, Number(argv[++i]) || 30));
    else if (argv[i] === "--limit") args.limit = Math.max(1, Math.min(200, Number(argv[++i]) || 60));
  }
  return args;
}

async function run(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.projectId !== "ileotaku-17a2d") throw new Error("Pass --project-id ileotaku-17a2d.");
  const { initializeApp, applicationDefault, getApps } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");
  const app = getApps()[0] ?? initializeApp({ credential: applicationDefault(), projectId: args.projectId });
  const db = getFirestore(app);

  const [errors, bugs] = await Promise.all([
    db.collection("errors").where("status", "==", "open").get(),
    db.collection("bugReports").where("status", "in", ["open", "in_progress"]).get(),
  ]);
  const groups = summarizeErrors(errors.docs.map((doc) => doc.data()), Date.now(), args.days);
  const reports = summarizeBugs(bugs.docs.map((doc) => doc.data()));

  console.log(`Open error logs: ${errors.size} in ${groups.length} groups (${groups.reduce((n, g) => n + g.recent, 0)} in the last ${args.days} days)`);
  console.log(`Open bug reports: ${reports.length}`);
  console.log("\n=== Error groups (most recent activity first) ===");
  for (const group of groups.slice(0, args.limit)) console.log(JSON.stringify(group));
  if (groups.length > args.limit) console.log(`… ${groups.length - args.limit} more groups`);
  console.log("\n=== Bug reports ===");
  for (const report of reports.slice(0, args.limit)) console.log(JSON.stringify(report));
}

module.exports = { scrub, topFrame, contextSummary, summarizeErrors, summarizeBugs, parseArgs, run };

if (require.main === module) {
  run().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
