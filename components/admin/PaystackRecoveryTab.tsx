"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { useAuth } from "@/hooks/useAuth";

type Result = {
  action: "preview" | "apply"; page: number; pageCount: number; total: number; hasMore: boolean;
  summary: { scanned: number; eligible: number; credited: number; alreadySettled: number; failed: number };
};

export default function PaystackRecoveryTab() {
  const { user } = useAuth();
  const [page, setPage] = useState(1);
  const [preview, setPreview] = useState<Result | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: "preview" | "apply") {
    if (!user || busy) return;
    setBusy(true);
    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/admin/paystack-recovery", {
        method: "POST", cache: "no-store",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ page, action }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.message || "Recovery request failed.");
      if (action === "preview") { setPreview(data as Result); setResult(null); }
      else { setResult(data as Result); setPreview(null); }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Recovery request failed.");
    } finally { setBusy(false); }
  }

  const shown = result ?? preview;
  return (
    <section className="mx-auto flex max-w-2xl flex-col gap-4 rounded-2xl border border-bg4 bg-bg2 p-4 sm:p-6">
      <div>
        <h2 className="font-cinzel text-lg text-text">Paystack coin recovery</h2>
        <p className="mt-2 font-noto text-sm text-muted">
          Scans successful Paystack transactions in pages of 25. Only valid ÍléOtaku coin-pack purchases are considered.
          Every payment is re-verified, and previously credited references are skipped.
        </p>
      </div>
      <div className="rounded-xl border border-bg4 bg-bg3 p-3">
        <p className="font-syne text-sm font-semibold text-text">Page {page}{shown?.pageCount ? ` of ${shown.pageCount}` : ""}</p>
        {shown && <p className="mt-2 font-noto text-xs text-muted">
          Scanned: {shown.summary.scanned} · Eligible: {shown.summary.eligible}
          {shown.action === "apply" && <> · Credited: {shown.summary.credited} · Already settled: {shown.summary.alreadySettled} · Failed: {shown.summary.failed}</>}
        </p>}
      </div>
      {preview && <p className="font-noto text-xs text-gold2">Preview only. No coins have been credited on this page.</p>}
      {result && <p className="font-noto text-xs text-green2">Page processed. {result.summary.credited} new purchase(s) credited.</p>}
      <div className="flex flex-wrap gap-2">
        <button disabled={busy} onClick={() => run("preview")} className="rounded-full border border-muted2 px-4 py-2 font-noto text-sm text-text disabled:opacity-50">{busy ? "Working…" : "Preview page"}</button>
        <button disabled={busy || !preview || preview.summary.eligible === 0} onClick={() => run("apply")} className="rounded-full bg-clay px-4 py-2 font-noto text-sm font-semibold text-ivory disabled:opacity-50">Recover this page</button>
        {shown?.hasMore && <button disabled={busy} onClick={() => { setPage(p => p + 1); setPreview(null); setResult(null); }} className="rounded-full border border-muted2 px-4 py-2 font-noto text-sm text-text disabled:opacity-50">Next page</button>}
        {page > 1 && <button disabled={busy} onClick={() => { setPage(p => p - 1); setPreview(null); setResult(null); }} className="rounded-full border border-muted2 px-4 py-2 font-noto text-sm text-muted disabled:opacity-50">Previous page</button>}
      </div>
      <p className="font-noto text-[11px] text-muted">Preview, recover, then move to the next page. Repeating a page is safe.</p>
    </section>
  );
}
