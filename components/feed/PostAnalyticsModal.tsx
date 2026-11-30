"use client";

import { useEffect, useState } from "react";
import { BarChart3, Bookmark, Coins, Eye, Heart, Loader2, MessageCircle, Repeat2, Share2, UserRound } from "lucide-react";
import { Modal } from "@/components/ui";
import { getPost } from "@/lib/creatorFeed";
import { formatCount } from "@/lib/formatCount";
import { postAnalytics } from "@/lib/postAnalytics";
import type { CreatorPost } from "@/types";

const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;
const secs = (v: number) => (v >= 60 ? `${Math.floor(v / 60)}m ${Math.round(v % 60)}s` : `${Math.round(v * 10) / 10}s`);

/** Creator analytics for one post: reach, watch-through and every engagement, from the server's counters. */
export default function PostAnalyticsModal({ post, open, onClose, zIndex }: { post: CreatorPost; open: boolean; onClose: () => void; zIndex?: number }) {
  const [fresh, setFresh] = useState<CreatorPost | null>(null);
  useEffect(() => {
    if (!open) return;
    let active = true;
    void getPost(post.id).then((p) => active && setFresh(p));
    return () => { active = false; };
  }, [open, post.id]);

  const a = postAnalytics(fresh ?? post);
  const tiles: Array<{ label: string; value: string; icon: typeof Eye }> = [
    { label: "Likes", value: formatCount(a.likes), icon: Heart },
    { label: "Comments", value: formatCount(a.comments), icon: MessageCircle },
    { label: "Shares", value: formatCount(a.shares), icon: Share2 },
    { label: "Reposts", value: formatCount(a.reposts), icon: Repeat2 },
    { label: "Saves", value: formatCount(a.saves), icon: Bookmark },
    { label: "Profile visits", value: formatCount(a.profileVisits), icon: UserRound },
    { label: "Tips", value: formatCount(a.tips), icon: Coins },
  ];

  return (
    <Modal open={open} onClose={onClose} title="Post analytics" zIndex={zIndex}>
      {!fresh && <div className="flex justify-center pb-2"><Loader2 className="h-4 w-4 animate-spin text-muted" /></div>}
      <div className="grid grid-cols-2 gap-2">
        <div className="col-span-2 rounded-xl bg-bg3 p-3">
          <p className="flex items-center gap-1.5 font-noto text-xs text-muted"><Eye className="h-3.5 w-3.5" /> Viewers</p>
          <p className="font-syne text-2xl font-bold tabular-nums text-gold">{formatCount(a.viewers)}</p>
          <p className="font-noto text-[11px] text-muted">Each person counts once.</p>
        </div>
        <div className="rounded-xl bg-bg3 p-3">
          <p className="flex items-center gap-1.5 font-noto text-xs text-muted"><BarChart3 className="h-3.5 w-3.5" /> Engagement</p>
          <p className="font-syne text-lg font-semibold">{Math.round(a.engagementRate * 100)}</p>
          <p className="font-noto text-[11px] text-muted">likes, comments, shares, reposts and saves per 100 viewers</p>
        </div>
        {a.completionRate !== null ? (
          <div className="rounded-xl bg-bg3 p-3">
            <p className="font-noto text-xs text-muted">Watched to the end</p>
            <p className="font-syne text-lg font-semibold">{pct(a.completionRate)}</p>
            <p className="font-noto text-[11px] text-muted">Average watch {secs(a.avgWatchSeconds ?? 0)}</p>
          </div>
        ) : <div className="rounded-xl bg-bg3 p-3 font-noto text-[11px] text-muted">Watch-through applies to videos.</div>}
        {tiles.map(({ label, value, icon: Icon }) => (
          <div key={label} className="flex items-center justify-between rounded-xl bg-bg3 px-3 py-2.5">
            <span className="flex items-center gap-1.5 font-noto text-xs text-muted"><Icon className="h-3.5 w-3.5" /> {label}</span>
            <span className="font-syne text-sm font-semibold">{value}</span>
          </div>
        ))}
      </div>
    </Modal>
  );
}
