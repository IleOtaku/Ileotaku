"use strict";

/**
 * One-off: gives the founder (Zamyilton) Oba that never runs out, at the owner's request.
 *
 * Oba is normally bought, and lib/oba.ts deliberately doesn't hand it to founders or admins for
 * free, so this is an explicit grant: obaUntil (and platinumUntil, since Oba includes Platinum)
 * set to OBA_PERMANENT_UNTIL, plus the public flair/{uid} record so the name and avatar effects
 * show. Chosen effects already on the flair record are kept.
 *
 * Safety: the target must be the ONE account with isFounder:true AND the handle "zamyilton";
 * anything else refuses. DRY RUN BY DEFAULT. With --apply the write is a transaction that re-reads
 * the profile, and an audit row goes to adminGrants/.
 *
 *   node scripts/grant-founder-oba.cjs --project-id ileotaku-17a2d --confirm-project ileotaku-17a2d [--apply]
 */

/** Must equal OBA_PERMANENT_UNTIL in lib/oba.ts (scripts/test-founder-oba.cjs checks). */
const OBA_PERMANENT_UNTIL = "9999-12-31T23:59:59.999Z";
const FOUNDER_HANDLE = "zamyilton";
const DEFAULT_FLAIR = { name: "gold", aura: "halo", entrance: "crown", accent: "#d4a843" };

/** Pure: pick the founder from the isFounder:true query results, or explain why not. */
function pickFounder(docs) {
  if (docs.length !== 1) return { error: `Expected exactly one founder account, found ${docs.length}.` };
  const { id, data } = docs[0];
  const handle = String(data.handleLower ?? data.handle ?? "").toLowerCase();
  if (handle !== FOUNDER_HANDLE) return { error: "The founder account's handle is not zamyilton. Refusing." };
  return { uid: id };
}

/** Pure: the profile patch and flair record for the grant. */
function planGrant(uid, profile, flair, nowIso) {
  const patch = {
    isPlatinum: true,
    obaUntil: OBA_PERMANENT_UNTIL,
    platinumUntil: OBA_PERMANENT_UNTIL,
    obaGrant: { kind: "founder", grantedAt: nowIso },
  };
  const flairDoc = {
    uid,
    until: OBA_PERMANENT_UNTIL,
    name: flair?.name ?? DEFAULT_FLAIR.name,
    aura: flair?.aura ?? DEFAULT_FLAIR.aura,
    entrance: flair?.entrance ?? DEFAULT_FLAIR.entrance,
    accent: flair?.accent ?? DEFAULT_FLAIR.accent,
    ...(typeof profile.displayName === "string" ? { displayName: profile.displayName } : {}),
    updatedAt: nowIso,
  };
  const already = profile.obaUntil === OBA_PERMANENT_UNTIL && profile.platinumUntil === OBA_PERMANENT_UNTIL && flair?.until === OBA_PERMANENT_UNTIL;
  return { patch, flairDoc, already };
}

async function main() {
  const args = { apply: false };
  for (let i = 2; i < process.argv.length; i++) {
    const a = process.argv[i];
    if (a === "--project-id") args.projectId = process.argv[++i];
    else if (a === "--confirm-project") args.confirmProject = process.argv[++i];
    else if (a === "--apply") args.apply = true;
    else throw new Error("Unknown argument: " + a);
  }
  if (!args.projectId || args.projectId !== args.confirmProject) {
    throw new Error("Refusing to run: --project-id and --confirm-project must both be supplied and match exactly.");
  }
  const { initializeApp, applicationDefault, getApps } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");
  const app = getApps()[0] ?? initializeApp({ credential: applicationDefault(), projectId: args.projectId });
  if (app.options.projectId !== args.projectId) throw new Error("Firebase Admin resolved a different project. Refusing to continue.");
  const db = getFirestore(app);

  const founders = await db.collection("users").where("isFounder", "==", true).get();
  const picked = pickFounder(founders.docs.map((d) => ({ id: d.id, data: d.data() })));
  if (picked.error) throw new Error(picked.error);
  const userRef = db.collection("users").doc(picked.uid);
  const flairRef = db.collection("flair").doc(picked.uid);
  const nowIso = new Date().toISOString();

  const preview = planGrant(picked.uid, founders.docs[0].data(), (await flairRef.get()).data(), nowIso);
  console.log(JSON.stringify({
    mode: args.apply ? "APPLY" : "DRY RUN",
    project: args.projectId,
    founderFound: true,
    alreadyGranted: preview.already,
    willSet: { obaUntil: OBA_PERMANENT_UNTIL, platinumUntil: OBA_PERMANENT_UNTIL, flair: { until: OBA_PERMANENT_UNTIL, name: preview.flairDoc.name, aura: preview.flairDoc.aura, entrance: preview.flairDoc.entrance } },
  }, null, 2));
  if (!args.apply) {
    console.log("Dry run only. Re-run with --apply to grant.");
    return;
  }

  await db.runTransaction(async (tx) => {
    const [userSnap, flairSnap] = await Promise.all([tx.get(userRef), tx.get(flairRef)]);
    const profile = userSnap.data();
    if (!profile || profile.isFounder !== true) throw new Error("Founder changed during the run. Refusing.");
    const { patch, flairDoc } = planGrant(picked.uid, profile, flairSnap.data(), nowIso);
    tx.set(userRef, patch, { merge: true });
    tx.set(flairRef, flairDoc, { merge: true });
    tx.set(db.collection("adminGrants").doc(), { kind: "founder_oba", uid: picked.uid, until: OBA_PERMANENT_UNTIL, at: nowIso, by: "firebase-release-workflow" });
  });
  console.log("✅ Founder now has Oba with no end date.");
}

module.exports = { OBA_PERMANENT_UNTIL, pickFounder, planGrant };

if (require.main === module) {
  main().catch((e) => { console.error(e.message || e); process.exit(1); });
}
