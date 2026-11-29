# Local development against Firebase emulators

You can run the whole app (reader, checkout screens, creator studio, finance dashboards) locally against the Firebase **Auth** and **Firestore** emulators, using the real `firestore.rules`. No production data or credentials are involved.

## 1. Start the emulators

```sh
npx firebase-tools@14.23.0 emulators:start --only auth,firestore --project demo-ileotaku
```

The ports are set in `firebase.json`: Auth on 9099, Firestore on 8080. Java 21 or newer is required.

## 2. Seed sample data

```sh
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
  node scripts/seed-emulator.cjs
```

This creates readers (one with Purchased Coins, one with Platinum, one brand-new account), a verified creator with a prose series and a manga series (chapters 1–5 free, 6+ paid), and finance roles. Every account's password is `password123`:

| Email | Who |
|---|---|
| `reader@test.dev` | Reader with 100 Purchased Coins |
| `platinum@test.dev` | Active Platinum member |
| `newbie@test.dev` | Brand-new account (sees onboarding) |
| `creator@test.dev` | Verified creator, author of every seeded series |
| `accountant@test.dev` | Finance dashboard |
| `admin@test.dev` | Super Admin |

The script refuses to run unless both emulator hosts are set, so it can't touch a real project. It writes placeholder cover and page images to `public/dev-seed/`, which is git-ignored.

## 3. Run the app

Create `.env.emulator.local` (git-ignored):

```sh
NEXT_PUBLIC_FIREBASE_EMULATORS=true
NEXT_PUBLIC_FIREBASE_API_KEY=demo-api-key
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=demo-ileotaku.firebaseapp.com
NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-ileotaku
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=demo-ileotaku.appspot.com
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=1234567890
NEXT_PUBLIC_FIREBASE_APP_ID=1:1234567890:web:demo
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
```

Then:

```sh
set -a && . ./.env.emulator.local && set +a && npm run dev
```

`NEXT_PUBLIC_FIREBASE_EMULATORS=true` connects the browser SDK to the emulators (`lib/firebase.ts`). With `FIRESTORE_EMULATOR_HOST` also set and no `FIREBASE_SERVICE_ACCOUNT`, the server's Admin SDK runs credential-free against them (`lib/server/firebaseAdmin.ts`). Never set either flag in production.

Paystack, Cloudinary, Spotify and LiveKit stay unconfigured locally, so those buttons show their "not configured" messages.
