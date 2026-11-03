"use client";

import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import {
  getChapterUnlockCounts,
  getCompletionCountsForChapters,
  getDailyReads,
  getFollowerGainStats,
  mergeDailyReads,
  type DailyReadPoint,
} from "@/lib/analytics";
import { getPostsByCreator } from "@/lib/creatorFeed";
import { getPublishedSeriesByAuthor, getSeriesChapters } from "@/lib/publishedSeries";
import type { CreatorPost, PublishedChapter, PublishedSeries } from "@/types";
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  Film,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  Share2,
  Trophy,
  Type,
  Users,
  Wallet,
} from "lucide-react";

type ChartRange = "7" | "30" | "all";

interface EarningsSnapshot {
  totalNetNGN: number;
}

function pctChange(current: number, previous: number): number | null {
  if (previous === 0) return current > 0 ? 100 : null;
  return Math.round(((current - previous) / previous) * 100);
}

function ChangeBadge({ pct }: { pct: number | null }) {
  if (pct === null) return <span className="font-noto text-[11px] text-muted">—</span>;
  const up = pct >= 0;
  return (
    <span className={`flex items-center gap-0.5 font-noto text-[11px] font-semibold ${up ? "text-green2" : "text-clay2"}`}>
      {up ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}
      {Math.abs(pct)}%
    </span>
  );
}

function OverviewCard({
  icon: Icon,
  label,
  value,
  pct,
}: {
  icon: typeof Wallet;
  label: string;
  value: string;
  pct?: number | null;
}) {
  return (
    <div className="rounded-2xl border border-bg4 bg-bg2 p-4">
      <div className="flex items-center justify-between">
        <Icon className="h-4 w-4 text-gold" />
        {pct !== undefined && <ChangeBadge pct={pct} />}
      </div>
      <p className="mt-3 font-cinzel text-2xl text-text">{value}</p>
      <p className="mt-1 font-noto text-xs text-muted">{label}</p>
    </div>
  );
}

/** Missing Features sprint, Part 3 — a real creator analytics dashboard: overview cards, a Reads
 * Over Time bar chart, a sortable Chapter Performance table, and Feed Analytics (which needed no
 * new tracking at all — viewCount/likes/commentCount/shareCount/profileVisitsFromPost already live
 * on every CreatorPost). Audience referral-source breakdown and a true reader-retention curve are
 * NOT included — both need every browse/explore/search link across the app tagged with a referrer
 * and a multi-month reading-session cohort log this app doesn't keep; see the sprint report for
 * that scope note instead of faking numbers here. */
export default function AnalyticsTab({ uid }: { uid: string }) {
  const { profile } = useAuth();
  const [works, setWorks] = useState<PublishedSeries[] | null>(null);
  const [selectedWorkId, setSelectedWorkId] = useState<string>("all");
  const [chaptersByWork, setChaptersByWork] = useState<Record<string, PublishedChapter[]>>({});
  const [dailyByWork, setDailyByWork] = useState<Record<string, DailyReadPoint[]>>({});
  const [range, setRange] = useState<ChartRange>("30");
  const [completionCounts, setCompletionCounts] = useState<Record<string, number>>({});
  const [unlockCounts, setUnlockCounts] = useState<Record<string, number>>({});
  const [sortCol, setSortCol] = useState<"reads" | "completion" | "unlocks" | "date">("reads");
  const [followerStats, setFollowerStats] = useState({ thisMonth: 0, lastMonth: 0 });
  const [earningsThisMonth, setEarningsThisMonth] = useState<EarningsSnapshot | null>(null);
  const [earningsLastMonth, setEarningsLastMonth] = useState<EarningsSnapshot | null>(null);
  const [posts, setPosts] = useState<CreatorPost[] | null>(null);
  const [loading, setLoading] = useState(true);

  // Load the creator's works + every work's full chapter list + full read history, once.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      const myWorks = await getPublishedSeriesByAuthor({ uid });
      if (cancelled) return;
      setWorks(myWorks);

      const [chapterEntries, dailyEntries] = await Promise.all([
        Promise.all(myWorks.map(async (w) => [w.id, await getSeriesChapters(w.id)] as const)),
        Promise.all(myWorks.map(async (w) => [w.id, await getDailyReads(w.id, null)] as const)),
      ]);
      if (cancelled) return;
      setChaptersByWork(Object.fromEntries(chapterEntries));
      setDailyByWork(Object.fromEntries(dailyEntries));
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [uid]);

  useEffect(() => {
    getFollowerGainStats(uid).then(setFollowerStats);
    getPostsByCreator(uid).then(setPosts);
    fetch("/api/creator/earnings")
      .then((r) => r.json())
      .then((d) => d.success && setEarningsThisMonth(d.earnings))
      .catch(() => {});
    const now = new Date();
    const last = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lastPeriod = `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, "0")}`;
    fetch(`/api/creator/earnings?period=${lastPeriod}`)
      .then((r) => r.json())
      .then((d) => d.success && setEarningsLastMonth(d.earnings))
      .catch(() => {});
  }, [uid]);

  const chapters = useMemo(
    () => (selectedWorkId === "all" ? Object.values(chaptersByWork).flat() : chaptersByWork[selectedWorkId] ?? []),
    [selectedWorkId, chaptersByWork]
  );

  useEffect(() => {
    if (chapters.length === 0) return;
    const workId = selectedWorkId === "all" ? undefined : selectedWorkId;
    if (!workId) return;
    getCompletionCountsForChapters(workId, chapters.map((c) => c.id)).then((m) => setCompletionCounts((prev) => ({ ...prev, ...m })));
    getChapterUnlockCounts(workId, chapters.map((c) => c.id)).then((m) => setUnlockCounts((prev) => ({ ...prev, ...m })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedWorkId, chapters.length]);

  const chartPoints = useMemo(() => {
    const merged =
      selectedWorkId === "all" ? mergeDailyReads(Object.values(dailyByWork)) : dailyByWork[selectedWorkId] ?? [];
    if (range === "all") return merged;
    const days = range === "7" ? 7 : 30;
    return merged.slice(-days);
  }, [dailyByWork, selectedWorkId, range]);

  const maxRead = Math.max(1, ...chartPoints.map((p) => p.reads));

  const { thisMonthReads, lastMonthReads } = useMemo(() => {
    const all = mergeDailyReads(Object.values(dailyByWork));
    const now = new Date();
    const thisKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const last = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lastKey = `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, "0")}`;
    let thisMonthReads = 0;
    let lastMonthReads = 0;
    all.forEach((p) => {
      if (p.date.startsWith(thisKey)) thisMonthReads += p.reads;
      else if (p.date.startsWith(lastKey)) lastMonthReads += p.reads;
    });
    return { thisMonthReads, lastMonthReads };
  }, [dailyByWork]);

  const bestChapter = useMemo(() => {
    const all = Object.entries(chaptersByWork).flatMap(([workId, chs]) => chs.map((c) => ({ workId, ...c })));
    if (all.length === 0) return null;
    return all.reduce((best, c) => ((c.readCount ?? 0) > (best.readCount ?? 0) ? c : best));
  }, [chaptersByWork]);

  const sortedChapters = useMemo(() => {
    const rows = chapters.map((c) => ({
      chapter: c,
      reads: c.readCount ?? 0,
      completion: (c.readCount ?? 0) > 0 ? ((completionCounts[c.id] ?? 0) / (c.readCount ?? 1)) * 100 : 0,
      unlocks: unlockCounts[c.id] ?? 0,
    }));
    return [...rows].sort((a, b) => {
      switch (sortCol) {
        case "completion":
          return b.completion - a.completion;
        case "unlocks":
          return b.unlocks - a.unlocks;
        case "date":
          return new Date(b.chapter.publishedAt).getTime() - new Date(a.chapter.publishedAt).getTime();
        default:
          return b.reads - a.reads;
      }
    });
  }, [chapters, completionCounts, unlockCounts, sortCol]);

  const postStats = useMemo(() => {
    if (!posts) return null;
    const byType: Record<string, number> = {};
    posts.forEach((p) => {
      const key = p.mediaType === "video" ? "Video" : p.mediaType === "image" || p.mediaType === "images" ? "Image" : "Text";
      byType[key] = (byType[key] ?? 0) + (p.viewCount ?? p.views ?? 0);
    });
    const best = Object.entries(byType).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "—";
    return { best };
  }, [posts]);

  if (loading || works === null) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-muted" />
      </div>
    );
  }

  if (works.length === 0) {
    return <p className="py-12 text-center font-noto text-sm text-muted">Publish a series to see analytics here.</p>;
  }

  return (
    <div className="flex flex-col gap-8">
      {/* Overview cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <OverviewCard
          icon={BarChart3}
          label="Reads this month"
          value={thisMonthReads.toLocaleString()}
          pct={pctChange(thisMonthReads, lastMonthReads)}
        />
        <OverviewCard
          icon={Users}
          label="Followers gained this month"
          value={followerStats.thisMonth.toLocaleString()}
          pct={pctChange(followerStats.thisMonth, followerStats.lastMonth)}
        />
        <OverviewCard
          icon={Wallet}
          label="Earnings this month"
          value={earningsThisMonth ? `₦${earningsThisMonth.totalNetNGN.toFixed(2)}` : "—"}
          pct={earningsThisMonth && earningsLastMonth ? pctChange(earningsThisMonth.totalNetNGN, earningsLastMonth.totalNetNGN) : undefined}
        />
        <div className="rounded-2xl border border-bg4 bg-bg2 p-4">
          <Trophy className="h-4 w-4 text-gold" />
          <p className="mt-3 truncate font-cinzel text-lg text-text">{bestChapter ? `Ch. ${bestChapter.chapterNumber}` : "—"}</p>
          <p className="mt-1 truncate font-noto text-xs text-muted">
            {bestChapter ? `${(bestChapter.readCount ?? 0).toLocaleString()} reads — best chapter` : "Best performing chapter"}
          </p>
        </div>
      </div>

      {/* Reads over time */}
      <div className="rounded-2xl border border-bg4 bg-bg2 p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="font-syne text-sm font-semibold text-text">Reads Over Time</p>
          <div className="flex items-center gap-2">
            <select value={selectedWorkId} onChange={(e) => setSelectedWorkId(e.target.value)} className="input-base w-auto py-1.5 text-xs">
              <option value="all">All series</option>
              {works.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.title}
                </option>
              ))}
            </select>
            <div className="flex overflow-hidden rounded-full border border-bg4">
              {(["7", "30", "all"] as ChartRange[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRange(r)}
                  className={`px-3 py-1.5 font-noto text-xs font-semibold ${range === r ? "bg-clay text-ivory" : "text-muted hover:bg-bg3"}`}
                >
                  {r === "7" ? "7d" : r === "30" ? "30d" : "All"}
                </button>
              ))}
            </div>
          </div>
        </div>
        {chartPoints.length === 0 ? (
          <p className="py-10 text-center font-noto text-sm text-muted">No reads recorded yet for this range.</p>
        ) : (
          <div className="flex h-40 items-end gap-[3px] overflow-x-auto">
            {chartPoints.map((p) => (
              <div key={p.date} className="group relative flex min-w-[6px] flex-1 flex-col items-center justify-end">
                <div
                  className="w-full rounded-t bg-clay transition-colors group-hover:bg-gold"
                  style={{ height: `${Math.max(2, (p.reads / maxRead) * 100)}%` }}
                />
                <div className="pointer-events-none absolute bottom-full mb-1 whitespace-nowrap rounded bg-black/80 px-1.5 py-0.5 font-noto text-[10px] text-ivory opacity-0 transition-opacity group-hover:opacity-100">
                  {p.date}: {p.reads}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Chapter performance */}
      <div className="rounded-2xl border border-bg4 bg-bg2 p-5">
        <p className="mb-4 font-syne text-sm font-semibold text-text">Chapter Performance</p>
        {selectedWorkId === "all" ? (
          <p className="font-noto text-xs text-muted">Pick a series above to see its per-chapter breakdown.</p>
        ) : sortedChapters.length === 0 ? (
          <p className="font-noto text-xs text-muted">No chapters published yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left font-noto text-sm">
              <thead>
                <tr className="border-b border-bg4 text-xs text-muted">
                  <th className="pb-2 pr-3 font-semibold">Chapter</th>
                  <th className="cursor-pointer pb-2 pr-3 font-semibold" onClick={() => setSortCol("reads")}>
                    Reads
                  </th>
                  <th className="cursor-pointer pb-2 pr-3 font-semibold" onClick={() => setSortCol("completion")}>
                    Completion
                  </th>
                  <th className="cursor-pointer pb-2 pr-3 font-semibold" onClick={() => setSortCol("unlocks")}>
                    Purchased Coin Unlocks
                  </th>
                  <th className="cursor-pointer pb-2 font-semibold" onClick={() => setSortCol("date")}>
                    Published
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedChapters.map(({ chapter, reads, completion, unlocks }) => (
                  <tr key={chapter.id} className="border-b border-bg4/50">
                    <td className="py-2 pr-3 text-text">
                      Ch. {chapter.chapterNumber}
                      {chapter.title ? ` — ${chapter.title}` : ""}
                    </td>
                    <td className="py-2 pr-3 text-muted">{reads.toLocaleString()}</td>
                    <td className="py-2 pr-3 text-muted">{completion.toFixed(0)}%</td>
                    <td className="py-2 pr-3 text-muted">{unlocks.toLocaleString()}</td>
                    <td className="py-2 text-muted">{new Date(chapter.publishedAt).toLocaleDateString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Feed analytics */}
      <div className="rounded-2xl border border-bg4 bg-bg2 p-5">
        <p className="mb-4 font-syne text-sm font-semibold text-text">Feed Analytics</p>
        {posts === null ? (
          <Loader2 className="h-4 w-4 animate-spin text-muted" />
        ) : posts.length === 0 ? (
          <p className="font-noto text-xs text-muted">No feed posts yet.</p>
        ) : (
          <>
            <p className="mb-3 flex items-center gap-1.5 font-noto text-xs text-muted">
              Best performing post type:
              <span className="flex items-center gap-1 font-semibold text-gold">
                {postStats?.best === "Video" ? <Film className="h-3.5 w-3.5" /> : postStats?.best === "Image" ? <ImageIcon className="h-3.5 w-3.5" /> : <Type className="h-3.5 w-3.5" />}
                {postStats?.best}
              </span>
            </p>
            <div className="flex flex-col gap-2">
              {posts.slice(0, 8).map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-3 rounded-xl border border-bg4 bg-bg px-3 py-2">
                  <p className="min-w-0 flex-1 truncate font-noto text-xs text-text">{p.content || "(no caption)"}</p>
                  <div className="flex shrink-0 items-center gap-3 font-noto text-[11px] text-muted">
                    <span>{(p.viewCount ?? p.views ?? 0).toLocaleString()} views</span>
                    <span>{p.likes.length} likes</span>
                    <span className="flex items-center gap-0.5">
                      <MessageCircle className="h-3 w-3" /> {p.commentCount}
                    </span>
                    <span className="flex items-center gap-0.5">
                      <Share2 className="h-3 w-3" /> {p.shareCount ?? 0}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <p className="font-noto text-[11px] text-muted">
        Signed in as {profile?.displayName ?? "you"}. Audience referral-source breakdown and reader-retention curves aren&apos;t
        available yet — they need referrer tagging across every link into a series and a multi-month reading-session log this
        app doesn&apos;t currently keep.
      </p>
    </div>
  );
}
