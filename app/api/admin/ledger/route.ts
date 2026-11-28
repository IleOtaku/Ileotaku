import { NextResponse } from "next/server";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { CREATOR_BALANCES, LEDGER_ENTRIES, readBalance } from "@/lib/server/creatorLedger";
import { bankHoldReason } from "@/lib/server/payoutRuns";

export const dynamic = "force-dynamic";

/** GET → every creator balance (with names), largest owed first.
 *  GET ?uid= → one creator's balance, bank status and latest 200 ledger entries. */
export async function GET(request: Request) {
  return handle(async () => {
    await authenticate(request, "accountant");
    const db = adminDb();
    const uid = new URL(request.url).searchParams.get("uid");
    if (uid !== null) {
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) throw new HttpError(400, "Unknown creator.");
      const userRef = db.collection("users").doc(uid);
      const [balanceSnap, entriesSnap, profileSnap, bankSnap] = await Promise.all([
        db.collection(CREATOR_BALANCES).doc(uid).get(),
        db.collection(CREATOR_BALANCES).doc(uid).collection(LEDGER_ENTRIES).orderBy("createdAt", "desc").limit(200).get(),
        userRef.get(),
        userRef.collection("payoutDetails").doc("bank").get(),
      ]);
      const profile = profileSnap.data() ?? {};
      const bank = bankSnap.data();
      return NextResponse.json({
        success: true,
        creator: { uid, displayName: profile.displayName ?? "Unknown", handle: profile.handle ?? null },
        balance: readBalance(uid, balanceSnap.data()),
        bank: bank ? { bankName: bank.bankName ?? "", accountLast4: String(bank.accountNumber ?? "").slice(-4), accountName: bank.accountName ?? "", hold: bankHoldReason(bank) } : null,
        entries: entriesSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      }, { headers: { "Cache-Control": "no-store" } });
    }
    const snap = await db.collection(CREATOR_BALANCES).orderBy("lifetimeEarnedKobo", "desc").limit(500).get();
    const balances = snap.docs.map((d) => readBalance(d.id, d.data()));
    const profiles = new Map<string, Record<string, unknown>>();
    for (let i = 0; i < balances.length; i += 100) {
      const refs = balances.slice(i, i + 100).map((b) => db.collection("users").doc(b.uid));
      if (refs.length) (await db.getAll(...refs)).forEach((s) => profiles.set(s.id, s.data() ?? {}));
    }
    return NextResponse.json({
      success: true,
      balances: balances
        .map((b) => ({ ...b, displayName: profiles.get(b.uid)?.displayName ?? "Unknown", handle: profiles.get(b.uid)?.handle ?? null, photoURL: profiles.get(b.uid)?.photoURL ?? null }))
        .sort((a, b) => b.availableKobo + b.reservedKobo - (a.availableKobo + a.reservedKobo)),
    }, { headers: { "Cache-Control": "no-store" } });
  });
}
