# ÍléOtaku — Setup Guide

## Production admin login and licensed catalog setup

These operations use **GitHub Actions → Firebase release operations → Run workflow**
on the **main** branch, after the relevant changes are merged. They require
the `production` environment secret `FIREBASE_SERVICE_ACCOUNT` for project
`ileotaku-17a2d`.

The GitHub Actions service account may need additional narrowly scoped IAM
permissions: **Cloud Datastore User** (`roles/datastore.user`) to read/write
library records, and **Firebase Authentication Admin**
(`roles/firebaseauth.admin`) to create or look up the admin Auth user.
Firestore Rules Admin alone does not grant these rights. For a read-only
library audit, the narrower Datastore Viewer role is sufficient.

### Existing Firebase Auth admin account without an email inbox

If Firebase Authentication already has `admin@ileotaku.com`, **do not**
create another account or seed a random replacement. A working mailbox is
not required to rotate the password via Firebase Admin SDK.

1. In Google Cloud IAM for project `ileotaku-17a2d`, grant the dedicated
   GitHub Actions service account **Firebase Authentication Admin**
   (`roles/firebaseauth.admin`) if it does not already have this permission.
2. In GitHub repository **Settings → Environments → production → Secrets**,
   save your privately chosen, strong 16–128-character new password as
   `ILEOTAKU_ADMIN_NEW_PASSWORD`. Never put it in workflow inputs, chat,
   PR comments, logs or Git history.
3. After merging, run **Firebase release operations** on `main`, operation
   `rotate-admin-password`, setting `admin_uid` to the UID shown in Firebase
   Authentication for the existing `admin@ileotaku.com` user. Enter
   `CONFIRM-ILEOTAKU-PRODUCTION` as confirmation.
4. The operation verifies that the given UID belongs to the admin email,
   changes only that user's Firebase Auth password, and revokes its old
   refresh tokens. Sign in at `/auth/login` with your new password.
5. Delete the temporary `ILEOTAKU_ADMIN_NEW_PASSWORD` GitHub secret
   after successful rotation.

### Diagnose inaccessible or missing chapters

Run **Firebase release operations → inspect-book-chapters** with
`work_id` equal to the book ID from its URL. This reads public-series
summary metadata and counts chapter documents/drafts but **does not
delete, republish, overwrite, or print chapter text**.

A GitHub Actions `library-status` error of `PERMISSION_DENIED` is a
**Google Cloud IAM** issue, not an empty catalog: that exact service account
needs at least **Cloud Datastore Viewer** (`roles/datastore.viewer`) for
data reads on `ileotaku-17a2d`. Future imports additionally require
**Cloud Datastore User** (`roles/datastore.user`). Firestore Security Rules
Admin only deploys rules; it cannot read data. Your Vercel Firebase Admin
service account may be a different account and independently needs data-read
IAM permissions for the public chapter-list API.

---

### Create the admin@ileotaku.com login

1. In Firebase Console → Authentication → Users, choose **Add user**, enter
   `admin@ileotaku.com`, and choose a **new unique strong password**. Keep it
   in a password manager. The repository does **not** contain a predefined
   admin password, and the seed script never logs it.
2. In GitHub Actions, run `seed-admin` with confirmation
   `CONFIRM-ILEOTAKU-PRODUCTION`. It attaches the expected Firestore admin
   profile to the existing Firebase Auth user. If the user already exists,
   the operation **preserves its password**.
3. Alternatively, without creating the Firebase user first, store a **unique
   16+ character password** in the protected production GitHub Actions
   secret `ILEOTAKU_ADMIN_INITIAL_PASSWORD`, then run `seed-admin`.
   The script uses that secret only when the Auth user does not yet exist.
   Don't write passwords in workflow inputs, logs, issues, or chat.
4. Sign in at `/auth/login`. If the job returns a permission error for
   Firebase Auth, grant the service account the narrowly required Firebase
   Authentication admin privilege before retrying.

### Import publicly reusable books and comics

1. Run `library-status` first. It prints the real count of imported
   public-domain prose and openly licensed comics, without writing.
2. If there are no open-licensed comics, run `import-open-comic` with
   `CONFIRM-ILEOTAKU-PRODUCTION`. This imports the 39-episode English
   **Pepper&Carrot** comic by David Revoy (CC BY 4.0) into a single work.
   The importer intentionally refuses to overwrite existing imported work.
3. If the classic-prose count is below 50, run `import-classics` with the
   same confirmation. The importer fetches and validates eligible public
   domain Project Gutenberg English/French works and creates up to 50 works.
   This can take time and external sources may become unavailable.
4. Run `library-status` again, then `audit-classics` to verify at least
   50 complete classic works and sampled readable, free chapters.
5. Verify the works under Browse/All Works and Browse/Prose and inspect
   several chapters, cover images, license credits, and the reader UI.

**Never run an unlicensed manga/manhwa scraping importer** or manually insert
books from a publisher that hasn't granted redistribution rights.

---

Follow these steps in order to get the project running locally against a real Firebase backend.

## 1. Install dependencies

```bash
npm install
```

## 2. Create a Firebase project

1. Go to the [Firebase Console](https://console.firebase.google.com/) and click **Add project**.
2. Name it (e.g. `ileotaku`) and finish the wizard (Google Analytics is optional).
3. In the project, click the **Web** icon (`</>`) to register a web app and copy the config
   values shown — you'll need them for step 6.

## 3. Enable Authentication methods

In the Firebase Console, go to **Build → Authentication → Sign-in method** and enable:

- **Email/Password**
- **Google**
- **Apple**
- **Twitter (X)** — requires an API key/secret from the [X Developer Portal](https://developer.twitter.com/)

## 4. Create the Firestore database

1. Go to **Build → Firestore Database → Create database**.
2. Choose **Production mode** (the security rules below lock it down properly).
3. Pick a location close to your users.

## 5. Deploy the security rules

Install the Firebase CLI if you don't have it, then log in and deploy `firestore.rules`:

```bash
npm install -g firebase-tools
firebase login
firebase init firestore   # select your project, keep firestore.rules as the rules file
firebase deploy --only firestore:rules
```

## 6. Fill in `.env.local`

Open `.env.local` in the project root and replace the placeholders with the values from
step 2 (Project Settings → General → Your apps → SDK setup and configuration):

```bash
NEXT_PUBLIC_FIREBASE_API_KEY=...
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=...
NEXT_PUBLIC_FIREBASE_PROJECT_ID=...
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=...
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=...
NEXT_PUBLIC_FIREBASE_APP_ID=...
```

## 7. Run the admin seed script

The seed script creates the ÍléOtaku admin account in both Firebase Auth and Firestore. For a **new** admin account only, provide a unique 16+ character `ILEOTAKU_ADMIN_INITIAL_PASSWORD` through a local environment variable. Never commit it. The script does not overwrite passwords of existing accounts.

1. In the Firebase Console, go to **Project Settings → Service Accounts → Generate new
   private key**. Save the downloaded file as `serviceAccountKey.json` in the project root
   (it's already covered by `.gitignore` — never commit it).
2. Run:

   ```bash
   npm run seed:admin
   ```

3. The script prints the admin credentials to the console when it finishes:

   ```
   Email:    admin@ileotaku.com\n    Password: set privately via ILEOTAKU_ADMIN_INITIAL_PASSWORD on first creation only
   ```

   Sign in with these at `/auth/login` to reach the admin console. **Change this password**
   before using the account anywhere beyond local development.

## 8. Run the dev server

```bash
npm run dev
```

Visit **http://localhost:3000**. Key pages:

- `/` — landing page
- `/auth/login`, `/auth/signup` — authentication
- `/creator` — creator dashboard (sign in first)
- `/creator/[handle]` — public creator profiles
- `/pricing` — plans

## 9. Spotify integration (optional)

Now Playing / Listen Along and the SoundPicker's real search need a Spotify app:

1. Create an app at the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard).
2. In its settings, add a Redirect URI that exactly matches `NEXT_PUBLIC_SPOTIFY_REDIRECT_URI`
   below (`http://localhost:3000/auth/spotify/callback` for local dev) — Spotify rejects the
   OAuth callback outright if this doesn't match character-for-character.
3. Copy the Client ID and Client Secret into `.env.local`:

   ```bash
   NEXT_PUBLIC_SPOTIFY_CLIENT_ID=...
   SPOTIFY_CLIENT_SECRET=...
   NEXT_PUBLIC_SPOTIFY_REDIRECT_URI=http://localhost:3000/auth/spotify/callback
   ```

Without these set, "Connect Spotify" in Settings fails gracefully (an error screen, not a
crash) and the SoundPicker's Spotify tab falls back to the app-level search that needs no
per-user connection at all.

## 10. Account auto-deletion sweep

`scripts/check-inactive-accounts.js` warns, then deletes, accounts inactive past their chosen
`inactivityDeleteAfter` threshold. It's a manual script for now — **run it weekly** (a real
Cloud Function scheduled job is planned for Sprint 11):

```bash
node scripts/check-inactive-accounts.js            # live run
node scripts/check-inactive-accounts.js --dry-run  # prints what it would do, changes nothing
```

Needs `serviceAccountKey.json` (same one from step 7). To actually send the warning email, set
`RESEND_API_KEY` or `SENDGRID_API_KEY` in the environment the script runs in — without either,
it logs what it would have sent instead of failing the sweep.

## Pre-Launch

Run `node scripts/wipe-beta-data.js` before public launch. This permanently deletes every beta
tester's account, posts, and platform activity (keeping only the seeded admin account, reset to a
clean baseline) so real users aren't signing up into a database full of test data. See the script's
own header comment for exactly what it does and doesn't touch — it needs `serviceAccountKey.json`
(same one from step 7), and there is no confirmation prompt, so only run it once you mean it.

## Admin credentials (reference)

| Field    | Value                     |
| -------- | ------------------------- |
| Email    | `admin@ileotaku.com`      |
| Password | Set privately during initial seeding. Never committed. |

These are seeded by `npm run seed:admin` (step 7) — they don't exist until you run it against
your own Firebase project.

## Security note

The original seed script and previous documentation included an old plaintext credential. It must be considered compromised, including in Git history. Rotate the account password through Firebase Authentication and do not reuse the former value. Existing credentials are never reset by the repaired seeder.
