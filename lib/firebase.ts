import { getApps, initializeApp, type FirebaseApp } from "firebase/app";
import { GoogleAuthProvider, connectAuthEmulator, getAuth, type Auth } from "firebase/auth";
import { connectFirestoreEmulator, getFirestore, type Firestore } from "firebase/firestore";
import { getStorage, type FirebaseStorage } from "firebase/storage";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

const app: FirebaseApp = getApps().length
  ? getApps()[0]
  : initializeApp(firebaseConfig);

export const auth: Auth = getAuth(app);
export const db: Firestore = getFirestore(app);

// Local development only: `NEXT_PUBLIC_FIREBASE_EMULATORS=true` points the app at the Firebase
// Auth + Firestore emulators (see docs/local-development.md). Never set in production.
const emulatorFlag = globalThis as { __ileotakuEmulatorsConnected?: boolean };
if (process.env.NEXT_PUBLIC_FIREBASE_EMULATORS === "true" && !emulatorFlag.__ileotakuEmulatorsConnected) {
  emulatorFlag.__ileotakuEmulatorsConnected = true;
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
}
// Firebase Storage kept for reference but all uploads now use Cloudinary (see lib/cloudinary.ts)
// — this project's Firebase plan has never actually had a Storage bucket provisioned (it
// requires the paid Blaze plan, with no billing account attached), so every call through this
// export has always failed; Cloudinary's own free tier needs no such upgrade.
export const storage: FirebaseStorage = getStorage(app);

export const googleProvider = new GoogleAuthProvider();

export default app;
