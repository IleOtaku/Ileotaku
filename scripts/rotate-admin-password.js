#!/usr/bin/env node
"use strict";
/**
 * One-account production password rotation. The password is read only from a
 * protected GitHub Actions environment secret, NEVER from workflow inputs.
 * No password, service account or token is ever logged.
 */
const { initializeApp, cert } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");

async function run() {
  const uid = (process.env.EXPECTED_ADMIN_UID || "").trim();
  const password = process.env.ILEOTAKU_ADMIN_NEW_PASSWORD || "";
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) {
    throw new Error("Missing/invalid admin_uid workflow input. Do not use an email as the account UID.");
  }
  if (password.length < 16 || password.length > 128) {
    throw new Error("Set ILEOTAKU_ADMIN_NEW_PASSWORD as a protected GitHub production environment secret (16–128 characters).");
  }
  const secret = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!secret) throw new Error("Missing FIREBASE_SERVICE_ACCOUNT.");
  const credentials = JSON.parse(secret);
  if (credentials.project_id !== "ileotaku-17a2d") throw new Error("Wrong Firebase project.");
  const app = initializeApp({ credential: cert(credentials) });
  try {
    const auth = getAuth(app);
    const record = await auth.getUser(uid);
    if (record.email?.toLowerCase() !== "admin@ileotaku.com") {
      throw new Error("UID does not belong to admin@ileotaku.com. No password changed.");
    }
    await auth.updateUser(uid, { password });
    // Sign out other sessions after rotation.
    await auth.revokeRefreshTokens(uid);
    console.log("Admin Firebase Auth password updated and existing refresh sessions revoked for verified UID.");
    console.log("Sign in at /auth/login with the new password. Delete the one-time GitHub password secret after success.");
  } finally { await app.delete(); }
}
run().catch(err => {
  console.error("Admin password rotation failed:", String(err?.message || err));
  process.exitCode = 1;
});
