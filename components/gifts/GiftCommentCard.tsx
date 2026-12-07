"use client";

import { giftById, giftLabel, gifterLevel, GIFTER_LEVELS, type GiftStamp } from "@/lib/gifts";

/** Gifter level chip ("Lv 3 · Patron"), shown wherever a gift appears. */
export function GifterLevelChip({ level }: { level: number }) {
  if (!level) return null;
  const title = GIFTER_LEVELS.find((l) => l.level === level)?.title ?? gifterLevel(0).title;
  const hot = level >= 6;
  return (
    <span className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-px font-syne text-[9px] font-black uppercase tracking-wide ${hot ? "bg-gradient-to-r from-amber-400 to-yellow-200 text-black" : "bg-white/10 text-gold"}`}>
      Lv {level} · {title}
    </span>
  );
}

/** How a gift looks inside a comment thread or chat: the gift's colours, its emoji, the combo and
 * the sender's note. */
export default function GiftCommentCard({ gift, compact = false }: { gift: GiftStamp; compact?: boolean }) {
  const def = giftById(gift.id);
  const [c1, c2] = def?.colors ?? ["#b8860b", "#ffd76a"];
  const big = gift.tier === "legend" || gift.tier === "mythic";
  return (
    <div
      className={`relative mt-1 flex items-center gap-3 overflow-hidden rounded-2xl border border-white/15 ${compact ? "p-2" : "p-2.5"}`}
      style={{ background: `linear-gradient(120deg, ${c1}cc, ${c2}88)` }}
    >
      {big && <span className="pointer-events-none absolute inset-0 animate-[skeleton-shimmer_2.4s_linear_infinite] bg-[linear-gradient(110deg,transparent_30%,rgba(255,255,255,0.25)_50%,transparent_70%)] bg-[length:200%_100%]" />}
      <span className={`${compact ? "text-3xl" : "text-4xl"} drop-shadow-[0_4px_10px_rgba(0,0,0,0.45)]`}>{gift.emoji}</span>
      <div className="relative min-w-0 flex-1">
        <p className="font-syne text-sm font-bold text-white drop-shadow">
          sent {giftLabel(gift, gift.quantity)}
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-noto text-[11px] text-white/85">🪙 {(gift.coins * gift.quantity).toLocaleString()}</span>
          <GifterLevelChip level={gift.gifterLevel} />
        </div>
        {gift.note && <p className="mt-1 break-words font-noto text-xs italic text-white/90">&ldquo;{gift.note}&rdquo;</p>}
      </div>
    </div>
  );
}
