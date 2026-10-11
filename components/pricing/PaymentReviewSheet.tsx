"use client";

import { ShieldCheck, X, ArrowRight, Loader2, Coins, CreditCard } from "lucide-react";
import { useEffect } from "react";
import { useTranslations } from "next-intl";

export interface PaymentReviewSheetProps {
  open: boolean;
  title: string;
  description: string;
  amountNGN: number;
  icon?: "coins" | "platinum";
  loading: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

/** ÍléOtaku-owned in-page checkout review. Payment credentials stay entirely in
 * Paystack's PCI-managed hosted checkout; neither card numbers nor PINs enter our DOM. */
export default function PaymentReviewSheet({
  open, title, description, amountNGN, icon = "coins", loading, onClose, onConfirm,
}: PaymentReviewSheetProps) {
  const tPricing = useTranslations("pricing");
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !loading) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, loading, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[290] flex items-end justify-center bg-black/75 p-0 backdrop-blur-md sm:items-center sm:p-5" role="presentation"
      onMouseDown={e => { if (e.target === e.currentTarget && !loading) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="payment-review-title"
        className="w-full max-w-lg rounded-t-3xl border border-gold/25 bg-bg2 p-6 shadow-[0_30px_90px_rgba(0,0,0,.7)] sm:rounded-3xl sm:p-8">
        <div className="flex items-start justify-between gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-gold/30 bg-gold/10 text-gold">
            {icon === "coins" ? <Coins className="h-5 w-5" /> : <CreditCard className="h-5 w-5" />}
          </div>
          <button type="button" disabled={loading} onClick={onClose} aria-label="Close checkout" className="rounded-full p-2 text-muted hover:bg-bg4 hover:text-text"><X className="h-5 w-5" /></button>
        </div>
        <p className="mt-5 font-syne text-[11px] uppercase tracking-[.2em] text-gold">ÍléOtaku · {tPricing("checkout")}</p>
        <h2 id="payment-review-title" className="mt-1 font-cinzel text-xl text-text sm:text-2xl">{title}</h2>
        <p className="mt-2 font-noto text-sm leading-relaxed text-muted">{description}</p>
        <div className="mt-6 rounded-2xl border border-bg4 bg-bg p-5">
          <div className="flex justify-between font-noto text-xs text-muted"><span>{tPricing("total")}</span><span>NGN</span></div>
          <p className="mt-1 font-cinzel text-3xl font-semibold text-gold">₦{amountNGN.toLocaleString("en-NG")}</p>
          <div className="mt-4 flex items-center gap-2 border-t border-bg4 pt-4 font-noto text-xs text-muted">
            <ShieldCheck className="h-4 w-4 shrink-0 text-green-500" /> {tPricing("paymentSecure")}
          </div>
        </div>
        <p className="mt-4 font-noto text-xs leading-relaxed text-muted">
          Your selected payment method and card details are entered only in Paystack&apos;s secure checkout. Your wallet or membership is updated after server-side payment verification.
        </p>
        <button type="button" onClick={onConfirm} disabled={loading}
          className="btn-gold mt-5 flex w-full items-center justify-center gap-2 py-3 text-sm" data-testid="payment-review-confirm">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <><span>{tPricing("continuePaystack")}</span><ArrowRight className="h-4 w-4" /></>}
        </button>
        <button type="button" onClick={onClose} disabled={loading} className="mt-3 w-full py-2 font-noto text-xs text-muted hover:text-text">{tPricing("notNow")}</button>
      </section>
    </div>
  );
}
