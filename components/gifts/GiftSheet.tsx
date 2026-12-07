"use client";

import { useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { Coins, EyeOff, Gift, Loader2 } from "lucide-react";
import { Modal } from "@/components/ui";
import { Avatar } from "@/components/ui/Avatar";
import { useAuth } from "@/hooks/useAuth";
import { useCreatorCanEarn } from "@/hooks/useCreatorCanEarn";
import { getCoinBalances } from "@/lib/coinBalances";
import {
  BIG_GIFT_COINS, BIG_GIFT_MIN_ACCOUNT_DAYS, GIFT_NOTE_MAX, GIFTS, maxQuantity,
  type GiftContext, type GiftDef, type GiftStamp,
} from "@/lib/gifts";
import { sendGift } from "@/lib/giftsClient";
import { isSuspended, suspensionMessage } from "@/lib/suspension";
import { playGift } from "./GiftFx";
import { unlockSecret } from "@/lib/secrets";

export interface GiftSheetProps {
  open: boolean;
  onClose: () => void;
  recipient: { uid: string; name: string; photoURL?: string | null };
  context: GiftContext;
  /** Fired after a gift is sent, with the stamp the server wrote. */
  onSent?: (stamp: GiftStamp) => void;
}

const COMBOS = [1, 5, 10, 99];
const TIER_RING: Record<GiftDef["tier"], string> = {
  spark: "ring-white/10",
  glow: "ring-pink-300/30",
  blaze: "ring-amber-300/40",
  legend: "ring-emerald-300/50",
  mythic: "ring-gold/70",
};

/** The gift picker: every gift with its coin price, combos for the small ones, an optional note,
 * and "secret admirer" mode. Sends via app/api/gifts/send and plays the animation on success. */
export default function GiftSheet({ open, onClose, recipient, context, onSent }: GiftSheetProps) {
  const { user, profile } = useAuth();
  const canReceive = useCreatorCanEarn(recipient.uid);
  const [selected, setSelected] = useState<GiftDef>(GIFTS[0]);
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState("");
  const [anonymous, setAnonymous] = useState(false);
  const [sending, setSending] = useState(false);
  // When the sheet was opened; good enough for the "account age" hint (the server re-checks).
  const [openedAt] = useState(() => Date.now());

  const balance = getCoinBalances(profile).purchased;
  const qty = Math.min(quantity, maxQuantity(selected));
  const total = selected.coins * qty;
  const short = total > balance;
  const accountDays = profile?.createdAt ? (openedAt - Date.parse(profile.createdAt)) / 86_400_000 : 0;
  const tooNewForBig = total >= BIG_GIFT_COINS && accountDays < BIG_GIFT_MIN_ACCOUNT_DAYS;

  async function handleSend() {
    if (!user || sending || short || tooNewForBig) return;
    if (isSuspended(profile)) {
      toast.error(suspensionMessage(profile));
      return;
    }
    setSending(true);
    const result = await sendGift({
      toUid: recipient.uid, giftId: selected.id, quantity: qty, context,
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(anonymous && context.type !== "dm" ? { anonymous: true } : {}),
    });
    setSending(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    const stamp: GiftStamp = {
      id: selected.id, name: selected.name, emoji: selected.emoji, coins: selected.coins, quantity: qty, tier: selected.tier,
      toUid: recipient.uid, gifterLevel: result.gifterLevel ?? 0, ...(note.trim() ? { note: note.trim() } : {}),
    };
    playGift(stamp, anonymous ? "A secret admirer" : profile?.displayName ?? "You", recipient.name);
    onSent?.(stamp);
    void unlockSecret("first-gift");
    setNote("");
    setQuantity(1);
    onClose();
  }

  return (
    <Modal open={open} onClose={onClose} title="Send a gift" widthClass="sm:max-w-lg" zIndex={260}>
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <Avatar uid={recipient.uid} displayName={recipient.name} photoURL={recipient.photoURL ?? undefined} size={40} />
          <div className="min-w-0 flex-1">
            <p className="truncate font-syne text-sm font-semibold text-text">{recipient.name}</p>
            <p className="font-noto text-xs text-muted">Gifts go to the creator&apos;s earnings.</p>
          </div>
          <Link href="/pricing#coins" onClick={onClose} className="flex items-center gap-1 rounded-full bg-gold/15 px-3 py-1.5 font-syne text-xs font-bold text-gold2">
            <Coins className="h-3.5 w-3.5" /> {balance.toLocaleString()}
          </Link>
        </div>

        {!canReceive ? (
          <p className="rounded-xl border border-bg4 bg-bg3 p-4 font-noto text-sm text-muted">
            {recipient.name} can&apos;t receive gifts yet. Gifts open once a creator qualifies for monetisation
            (an approved creator badge, 100 followers and 100 readers or viewers).
          </p>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {GIFTS.map((g) => {
                const active = g.id === selected.id;
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => { setSelected(g); if (maxQuantity(g) === 1) setQuantity(1); }}
                    className={`group relative flex flex-col items-center gap-1 rounded-2xl p-2.5 ring-1 transition ${TIER_RING[g.tier]} ${active ? "scale-[1.03] bg-bg3 ring-2 ring-gold" : "bg-bg2 hover:bg-bg3"}`}
                    style={active ? { boxShadow: `0 0 24px ${g.colors[1]}55` } : undefined}
                  >
                    <span className={`text-4xl transition-transform ${active ? "animate-[float_2.4s_ease-in-out_infinite]" : "group-hover:scale-110"}`}>{g.emoji}</span>
                    <span className="line-clamp-1 font-syne text-[11px] font-semibold text-text">{g.name}</span>
                    <span className="flex items-center gap-0.5 font-noto text-[11px] text-gold2">
                      <Coins className="h-3 w-3" />{g.coins.toLocaleString()}
                    </span>
                    {(g.tier === "legend" || g.tier === "mythic") && (
                      <span className="absolute right-1.5 top-1.5 rounded-full bg-gold px-1.5 text-[8px] font-black uppercase text-bg">{g.tier}</span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="rounded-2xl p-3" style={{ background: `linear-gradient(135deg, ${selected.colors[0]}33, ${selected.colors[1]}22)` }}>
              <p className="font-syne text-sm font-semibold text-text">{selected.emoji} {selected.name}</p>
              <p className="font-noto text-xs text-muted">{selected.blurb}</p>
              {maxQuantity(selected) > 1 && (
                <div className="mt-2 flex gap-1.5">
                  {COMBOS.map((n) => (
                    <button key={n} type="button" onClick={() => setQuantity(n)}
                      className={`rounded-full px-3 py-1 font-syne text-xs font-bold ${qty === n ? "bg-gold text-bg" : "bg-bg3 text-text"}`}>
                      ×{n}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <input
              value={note}
              onChange={(e) => setNote(e.target.value.slice(0, GIFT_NOTE_MAX))}
              placeholder="Add a note (optional)"
              className="input-base w-full"
              maxLength={GIFT_NOTE_MAX}
            />
            {context.type !== "dm" && (
              <label className="flex cursor-pointer items-center gap-2 font-noto text-xs text-muted">
                <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} className="accent-gold" />
                <EyeOff className="h-3.5 w-3.5" /> Send as a secret admirer (your name stays hidden)
              </label>
            )}

            {tooNewForBig && (
              <p className="font-noto text-xs text-clay2">Gifts this big open once your account is {BIG_GIFT_MIN_ACCOUNT_DAYS} days old.</p>
            )}
            {short ? (
              <Link href="/pricing#coins" onClick={onClose} className="btn-primary w-full justify-center">
                <Coins className="h-4 w-4" /> Get {(total - balance).toLocaleString()} more coins
              </Link>
            ) : (
              <button type="button" onClick={handleSend} disabled={!user || sending || tooNewForBig} className="btn-primary w-full justify-center">
                {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Gift className="h-4 w-4" />}
                Send {qty > 1 ? `${selected.name} ×${qty}` : selected.name} · {total.toLocaleString()} coins
              </button>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
