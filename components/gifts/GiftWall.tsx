"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Crown, Gift } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { GIFTS } from "@/lib/gifts";
import { subscribeGiftStats, topSupporters, type GiftStats, type GiftSupporter } from "@/lib/giftsClient";
import { GifterLevelChip } from "./GiftCommentCard";

/** A creator's gift wall: what they've been sent (by gift) and their top supporters, ranked.
 * Renders nothing until they've received a gift. */
export default function GiftWall({ uid }: { uid: string }) {
  const [stats, setStats] = useState<GiftStats | null>(null);
  const [supporters, setSupporters] = useState<GiftSupporter[]>([]);
  useEffect(() => subscribeGiftStats(uid, setStats), [uid]);
  const received = stats?.receivedCount ?? 0;
  useEffect(() => {
    if (!received) return;
    let active = true;
    void topSupporters(uid, 10).then((s) => active && setSupporters(s)).catch(() => {});
    return () => { active = false; };
  }, [uid, received]);

  if (!received) return null;
  const shelf = GIFTS.filter((g) => (stats?.byGift?.[g.id] ?? 0) > 0).reverse();
  return (
    <section className="mt-8 rounded-2xl border border-gold/25 bg-gradient-to-br from-bg2 to-bg3 p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="flex items-center gap-2 font-cinzel text-base text-gold"><Gift className="h-4 w-4" /> Gift wall</h2>
        <span className="font-noto text-xs text-muted">{received.toLocaleString()} gifts · 🪙 {(stats?.receivedCoins ?? 0).toLocaleString()}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {shelf.map((g) => (
          <span key={g.id} className="flex items-center gap-1 rounded-full px-2.5 py-1 font-syne text-xs text-white" style={{ background: `linear-gradient(120deg, ${g.colors[0]}, ${g.colors[1]})` }} title={g.name}>
            <span className="text-base">{g.emoji}</span> ×{(stats?.byGift?.[g.id] ?? 0).toLocaleString()}
          </span>
        ))}
      </div>
      {supporters.length > 0 && (
        <>
          <h3 className="mb-2 mt-4 font-syne text-xs font-semibold uppercase tracking-wider text-muted">Top supporters</h3>
          <ol className="flex flex-col gap-1.5">
            {supporters.map((s, i) => {
              const row = (
                <>
                  <span className={`w-5 text-center font-cinzel text-sm ${i === 0 ? "text-gold" : i < 3 ? "text-plat" : "text-muted"}`}>
                    {i === 0 ? <Crown className="mx-auto h-4 w-4" /> : i + 1}
                  </span>
                  <Avatar uid={s.uid ?? s.id} photoURL={s.photoURL ?? undefined} displayName={s.displayName} size={28} storyInteraction="none" />
                  <span className="min-w-0 flex-1 truncate font-noto text-sm text-text">{s.displayName}</span>
                  <GifterLevelChip level={s.gifterLevel} />
                  <span className="font-noto text-xs text-gold2">🪙 {s.coins.toLocaleString()}</span>
                </>
              );
              return (
                <li key={s.id}>
                  {s.uid ? (
                    <Link href={`/profile/${s.uid}`} className="flex items-center gap-2 rounded-lg px-1 py-1 hover:bg-white/5">{row}</Link>
                  ) : (
                    <div className="flex items-center gap-2 px-1 py-1">{row}</div>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}
