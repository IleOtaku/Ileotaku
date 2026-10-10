/**
 * Seeds the ÍléOtaku admin account: creates (or updates) the Firebase Auth user and
 * writes/merges the matching Firestore profile with full admin + Platinum privileges.
 *
 * Usage:
 *   1. In the Firebase Console, go to Project Settings → Service Accounts →
 *      "Generate new private key" and save the downloaded file as `serviceAccountKey.json`
 *      in the project root (it's already covered by .gitignore — never commit it).
 *   2. Create admin@ileotaku.com under Firebase Authentication > Users with a private password.
 *   3. Run: node scripts/seed-admin.js (or Firebase release operations > seed-admin).
 *   Optional: ILEOTAKU_ADMIN_INITIAL_PASSWORD=... may create a missing account automatically.
 *
 * Requires serviceAccountKey.json — see the error message below if it's missing.
 */

const fs = require("fs");
const path = require("path");
// firebase-admin@14 only exports app lifecycle + credential helpers from the package root
// (initializeApp, cert, applicationDefault, ...) — admin.credential/admin.auth()/
// admin.firestore() from the older "namespace" API no longer exist there, so auth and
// firestore have to come from their own subpath modules.
const { initializeApp, cert } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const ADMIN_EMAIL = "admin@ileotaku.com";
const ADMIN_PASSWORD = process.env.ILEOTAKU_ADMIN_INITIAL_PASSWORD;
const EXPECTED_ADMIN_UID = (process.env.EXPECTED_ADMIN_UID || "").trim();
const ADMIN_DISPLAY_NAME = "ÍléOtaku Admin";

function initAdminApp() {
  // Production GitHub Actions uses its protected FIREBASE_SERVICE_ACCOUNT
  // environment secret. Local development may instead use the ignored JSON file.
  const secret = process.env.FIREBASE_SERVICE_ACCOUNT;
  const serviceAccountPath = path.join(__dirname, "..", "serviceAccountKey.json");
  let serviceAccount;
  if (secret) {
    serviceAccount = JSON.parse(secret);
  } else if (fs.existsSync(serviceAccountPath)) {
    serviceAccount = JSON.parse(fs.readFileSync(serviceAccountPath, "utf8"));
  } else {
    throw new Error("Missing FIREBASE_SERVICE_ACCOUNT or local serviceAccountKey.json.");
  }
  if (serviceAccount.project_id !== "ileotaku-17a2d") {
    throw new Error("Refusing to seed an admin account in the wrong Firebase project.");
  }
  return initializeApp({ credential: cert(serviceAccount) });
}

async function seedAdmin() {
  const app = initAdminApp();
  const auth = getAuth(app);
  const db = getFirestore(app);

  let userRecord;
  try {
    userRecord = await auth.getUserByEmail(ADMIN_EMAIL);
    if (EXPECTED_ADMIN_UID && userRecord.uid !== EXPECTED_ADMIN_UID)
      throw new Error("Admin email belongs to a different Firebase Auth UID. Refusing to change roles.");
    console.log(`ℹ️  Admin auth user already exists (${userRecord.uid}); preserving its existing password.`);
    // Never reset a live admin's password when re-seeding account metadata.
    await auth.updateUser(userRecord.uid, {
      displayName: ADMIN_DISPLAY_NAME,
    });
  } catch (error) {
    if (error.code !== "auth/user-not-found") throw error;
    if (EXPECTED_ADMIN_UID) throw new Error("Expected existing admin UID but no matching account exists for admin@ileotaku.com. Refusing to create a replacement.");
    if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 16) {
      throw new Error("Set ILEOTAKU_ADMIN_INITIAL_PASSWORD (16+ characters) only when creating a brand-new admin.");
    }
    userRecord = await auth.createUser({
      email: ADMIN_EMAIL,
      password: ADMIN_PASSWORD,
      displayName: ADMIN_DISPLAY_NAME,
      emailVerified: true,
    });
    console.log(`✅ Created admin auth user (${userRecord.uid}).`);
  }

  const now = new Date();
  const platinumUntil = new Date(now);
  platinumUntil.setFullYear(platinumUntil.getFullYear() + 100);

  const profileRef = db.collection("users").doc(userRecord.uid);
  const existingProfile = await profileRef.get();
  await profileRef.set(
      {
        uid: userRecord.uid,
        displayName: ADMIN_DISPLAY_NAME,
        email: ADMIN_EMAIL,
        role: "admin",
        tier: "platinum",
        isAdmin: true,
        isCreator: true,
        isPlatinum: true,
        platinumUntil: platinumUntil.toISOString(),
        // Avoid modifying balances, social data or original creation time
        // when re-running this workflow on an existing admin account.
        ...(!existingProfile.exists ? {
          photoURL: "",
          bio: "",
          handle: "ileotaku-admin",
          coins: 0,
          favorites: [],
          following: [],
          followers: [],
          createdAt: now.toISOString(),
        } : {}),
        updatedAt: now.toISOString(),
      },
      { merge: true }
    );

  console.log("\n✅ Admin account is ready.\n");
  console.log("──────────────────────────────────────────");
  console.log("  ÍléOtaku Admin Login");
  console.log("──────────────────────────────────────────");
  console.log(`  Email:    ${ADMIN_EMAIL}`);
  console.log("  Password: your private Firebase Auth password; never printed.");
  console.log(`  UID:      ${userRecord.uid}`);
  console.log("──────────────────────────────────────────");
  console.log("  Sign in at /auth/login with these credentials.");
  console.log("  Protect the account with a unique password and safe recovery methods.\n");
}

seedAdmin()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("❌ Failed to seed admin account:\n", error);
    process.exit(1);
  });
