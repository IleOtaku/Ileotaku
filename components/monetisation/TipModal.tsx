"use client";

import { useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { Coins, Loader2 } from "lucide-react";
import { Modal } from "@/components/ui";
import { Avatar } from "@/components/ui/Avatar";
import { useAuth } from "@/hooks/useAuth";
import { getCoinBalances } from "@/lib/coinBalances";
import { getUserProfile } from "@/lib/firestore";
import { tipCreator } from "@/lib/payments";
import { isSuspended, suspensionMessage } from "@/lib/suspension";

export interface TipModalProps {
  open: boolean;
  onClose: () => void;
  /** The real ÍléOtaku uid to credit. Null only if the work's author lookup somehow failed — the
   * modal still opens but tipping is disabled with an explanation. */
  creatorId: string | null;
  creatorName: string;
  mangaId?: string;
  /** Missing Features sprint, Part 8: when set, this tip is scoped to one feed post — it bumps
   * that post's own tip counter and the recipient's notification says "on your post". */
  postId?: string;
  /** Fired with the coin amount once the tip succeeds — lets a caller update its own local tip
   * count/UI immediately instead of waiting on a fresh read. */
  onTipped?: (coins: number) => void;
}

const PRESET_AMOUNTS = [5, 10, 25, 50, 100];

/** Tipping modal: preset/custom coin amount, balance check, calls tipCreator on send. */
export default function TipModal({ open, onClose, creatorId, creatorName, mangaId, postId, onTipped }: TipModalProps) {
  const { user, profile } = useAuth();
  const [amount, setAmount] = useState(10);
  const [customAmount, setCustomAmount] = useState("");
  const [sending, setSending] = useState(false);

  const balance = getCoinBalances(profile).purchased;
  // Whole coins only — the server rejects fractional tips.
  const effectiveAmount = customAmount ? Math.floor(Number(customAmount)) || 0 : amount;
  const insufficientBalance = effectiveAmount > balance;

  async function handleSend() {
    if (!user || !creatorId || effectiveAmount <= 0) return;
    if (isSuspended(profile)) {
      toast.error(suspensionMessage(profile));
      return;
    }
    setSending(true);
    try {
      const result = await tipCreator(user, creatorId, effectiveAmount, mangaId, postId);
      if (result.success) {
        toast.success("Creator has been tipped! 🎉");
        const fresh = await getUserProfile(user.uid);
        useAuth.getState().setProfile(fresh);
        onTipped?.(effectiveAmount);
        onClose();
      } else {
        toast.error(result.message ?? "Couldn't send this tip.");
      }
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Send a Tip">
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <Avatar uid={creatorId ?? undefined} displayName={creatorName} size={40} />
          <div>
            <p className="font-syne text-sm font-semibold text-text">{creatorName}</p>
            <p className="font-noto text-xs text-muted">Your tip goes straight to this creator.</p>
          </div>
        </div>

        {!creatorId ? (
          <p className="rounded-lg border border-dashed border-muted2 bg-bg3 p-3 font-noto text-xs text-muted">
            This creator hasn&apos;t set up direct tips yet — check back once they join ÍléOtaku.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {PRESET_AMOUNTS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setAmount(preset);
                    setCustomAmount("");
                  }}
                  className={`rounded-full border px-3 py-1.5 font-noto text-xs transition-colors ${
                    !customAmount && amount === preset
                      ? "border-clay bg-clay text-ivory"
                      : "border-muted2 bg-bg3 text-muted"
                  }`}
                >
                  {preset} 🪙
                </button>
              ))}
            </div>

            <div>
              <label className="mb-1.5 block font-syne text-xs font-semibold text-muted">
                Custom amount
              </label>
              <input
                type="number"
                min={1}
                value={customAmount}
                onChange={(e) => setCustomAmount(e.target.value)}
                placeholder="Enter coin amount"
                className="input-base"
              />
            </div>

            <div className="flex items-center justify-between font-noto text-xs text-muted">
              <span>Purchased Coins</span>
              <span className="flex items-center gap-1 text-gold2">
                <Coins className="h-3.5 w-3.5" /> {balance.toLocaleString()}
              </span>
            </div>

            {insufficientBalance && (
              <p className="rounded-lg border border-clay/30 bg-clay/10 p-3 font-noto text-xs text-clay2">
                Not enough Purchased Coins for this tip. Phantom Coins cannot be tipped.{" "}
                <Link href="/pricing#coins" className="underline">
                  Get more coins
                </Link>
                .
              </p>
            )}

            {isSuspended(profile) && (
              <p className="rounded-lg border border-clay/30 bg-clay/10 p-3 font-noto text-xs text-clay2">
                {suspensionMessage(profile)}.
              </p>
            )}
            <button
              type="button"
              onClick={handleSend}
              disabled={sending || insufficientBalance || effectiveAmount <= 0 || !user || isSuspended(profile)}
              className="btn-primary w-full justify-center disabled:cursor-not-allowed disabled:opacity-50"
            >
              {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : `Send ${effectiveAmount} 🪙 Tip`}
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}
