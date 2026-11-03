import { NextResponse } from "next/server";
import { authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { paystack } from "@/lib/server/paystackServer";
import { settlePaystackReference, SettlementError } from "@/lib/server/settlePaystackCharge";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type ListedTransaction = { status?: string; reference?: string; metadata?: Record<string, unknown> | null };
type ListMeta = { total?: number; pageCount?: number };

export async function POST(request: Request) {
  return handle(async () => {
    await authenticate(request, "super");
    const body = (await request.json().catch(() => ({}))) as { page?: unknown; action?: unknown };
    const page = Number(body.page ?? 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 10000) throw new HttpError(400, "Invalid recovery page.");
    if (body.action !== "preview" && body.action !== "apply") throw new HttpError(400, "Choose preview or apply.");

    const response = await paystack<ListedTransaction[]>(`/transaction?status=success&perPage=25&page=${page}`);
    const rows = Array.isArray(response.data) ? response.data : [];
    const meta = (response as typeof response & { meta?: ListMeta }).meta;
    const candidates = rows.filter(tx =>
      tx.status === "success" &&
      typeof tx.reference === "string" &&
      /^[A-Za-z0-9_.-]{6,160}$/.test(tx.reference) &&
      typeof tx.metadata?.uid === "string" &&
      tx.metadata.type === "coin_purchase" &&
      typeof tx.metadata.packId === "string"
    );
    const summary = { scanned: rows.length, eligible: candidates.length, credited: 0, alreadySettled: 0, failed: 0 };
    const failedReferences: string[] = [];
    if (body.action === "apply") {
      for (const tx of candidates) {
        try {
          const settled = await settlePaystackReference(String(tx.metadata!.uid), tx.reference!);
          if (settled.alreadySettled) summary.alreadySettled++;
          else summary.credited++;
        } catch (error) {
          summary.failed++;
          failedReferences.push(tx.reference!);
          if (error instanceof SettlementError && error.status === 502) break;
        }
      }
    }
    const pageCount = Number(meta?.pageCount ?? 0);
    const total = Number(meta?.total ?? 0);
    return NextResponse.json({
      success: true, action: body.action, page, pageCount, total,
      hasMore: pageCount > 0 ? page < pageCount : rows.length === 25,
      summary, failedReferences,
    });
  });
}
