import { adminDb, authenticate, handle } from "@/lib/server/firebaseAdmin";
import { aggregateVerifiedRevenue } from "@/lib/server/revenue";

export const dynamic = "force-dynamic";

/** Authenticated admin-only finance analytics. No client collection-group
 * transaction queries, no silent fallback to a false zero.
 */
export async function GET(request: Request) {
  return handle(async () => {
    // Finance figures are for the finance roles only (Accountant, Super Admin) — same boundary as
    // firestore.rules' isAccountant()/isSuperAdmin().
    await authenticate(request, "accountant");
    // The beta currently has a small transaction ledger. Query it server-side
    // with Admin SDK (Firestore user rules cannot hang a collection-group read).
    // Replace the full scan with materialized aggregates as volume grows.
    const snapshot = await adminDb().collectionGroup("transactions").get();
    const report = aggregateVerifiedRevenue(snapshot.docs.map(doc => doc.data()));
    return Response.json(report, { headers: { "Cache-Control": "private, no-store" } });
  });
}
