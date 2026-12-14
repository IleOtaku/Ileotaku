"use client";

import { useEffect, useState } from "react";
import {
  BadgeCheck,
  Banknote,
  FileClock,
  Megaphone,
  RefreshCw,
  ShieldAlert,
  ShieldPlus,
  Sparkles,
  UserPlus,
  Users as UsersIcon,
  Wrench,
  Crown,
  type LucideIcon,
} from "lucide-react";
import toast from "react-hot-toast";
import {
  getAdminOverviewStats,
  getRecentSignups,
  getRevenueLast7Days,
  getTopCreatorsByEarningsThisMonth,
  getTopSeriesByReadsThisWeek,
  type AdminOverviewStats,
  type DailyRevenuePoint,
  type TopCreatorEntry,
  type TopSeriesEntry,
} from "@/lib/admin";
import { subscribeToPendingWorkCount } from "@/lib/firestore";
import { Avatar } from "@/components/ui/Avatar";
import { Skeleton } from "@/components/ui";
import type { UserProfile } from "@/types";
import AddAdminModal from "./AddAdminModal";
import AdminMaintenanceTab from "./AdminMaintenanceTab";
import RevenueBarChart from "./RevenueBarChart";

export interface AdminOverviewTabProps {
  canManageAdmins: boolean;
  canSendAnnouncements: boolean;
  onNavigateToAnnouncements: () => void;
}

function StatCard({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-bg4 bg-bg2 p-4">
      <Icon className="h-5 w-5 text-gold" />
      <p className="mt-3 font-cinzel text-xl text-text">{value}</p>
      <p className="font-noto text-xs text-muted">{label}</p>
    </div>
  );
}

/** Super/Sub-Admin Overview tab: live stats strip, 7-day revenue chart, weekly/monthly
 * leaderboards, recent signups, and the quick-action shortcuts (Add Admin / Send Announcement
 * / Maintenance Mode — the last one expands the same submit-and-approve panel Technical staff
 * use, so Super/Sub-Admins can activate a window directly or approve one Technical submitted). */
export default function AdminOverviewTab({
  canManageAdmins,
  canSendAnnouncements,
  onNavigateToAnnouncements,
}: AdminOverviewTabProps) {
  const [stats, setStats] = useState<AdminOverviewStats | null>(null);
  const [revenue, setRevenue] = useState<DailyRevenuePoint[]>([]);
  const [revenueError, setRevenueError] = useState<string | null>(null);
  const [topSeries, setTopSeries] = useState<TopSeriesEntry[]>([]);
  const [topCreators, setTopCreators] = useState<TopCreatorEntry[]>([]);
  const [recentSignups, setRecentSignups] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [addAdminOpen, setAddAdminOpen] = useState(false);
  const [maintenanceOpen, setMaintenanceOpen] = useState(false);
  // Overrides stats.pendingReviews once the live listener below reports in — the rest of
  // `stats` stays a one-shot fetch (a full live-stats overview is a bigger rearchitecture than
  // this one card needs), but this specific number is exactly the one admins watch to know
  // whether there's new triage work waiting, so it's worth being instant.
  const [livePendingCount, setLivePendingCount] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => subscribeToPendingWorkCount(setLivePendingCount), []);

  // Beta feedback: "The admin graph doesn't work" — every card here is a one-shot Promise.all
  // fetch with no retry path besides a full page reload, so a single slow query (each guarded by
  // its own 8s-now-20s timeout in lib/admin.ts, degrading to an empty/zero result rather than an
  // error) left the revenue chart looking permanently broken. Factored into its own function,
  // callable from both the initial mount and the refresh button below, so a bad load recovers
  // with one click.
  useEffect(() => {
    const controller = { cancelled: false };
    void load(setLoading, controller);
    return () => {
      controller.cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function load(setBusy: (v: boolean) => void, controller?: { cancelled: boolean }) {
    setBusy(true);
    const [s, r, ts, tc, rs] = await Promise.allSettled([
      getAdminOverviewStats(),
      getRevenueLast7Days(),
      getTopSeriesByReadsThisWeek(),
      getTopCreatorsByEarningsThisMonth(),
      getRecentSignups(10),
    ] as const);
    if (controller?.cancelled) return;
    if (s.status === "fulfilled") setStats(s.value);
    else {
      setStats(prev => prev ?? {
        totalUsers: 0, platinumUsers: 0, obaUsers: 0, activeCreators: 0, publishers: 0,
        pendingReviews: 0, openReports: 0, revenueThisMonthNGN: 0, todaySignups: 0,
      });
      toast.error("Admin overview stats could not load. Use Refresh to retry.");
    }
    if (r.status === "fulfilled") {
      setRevenue(r.value);
      setRevenueError(null);
    } else {
      setRevenueError(r.reason instanceof Error ? r.reason.message : "Revenue unavailable.");
    }
    if (ts.status === "fulfilled") setTopSeries(ts.value);
    if (tc.status === "fulfilled") setTopCreators(tc.value);
    if (rs.status === "fulfilled") setRecentSignups(rs.value);
    setBusy(false);
  }

  async function handleRefresh() {
    if (refreshing) return;
    await load(setRefreshing);
  }

  if (loading || !stats) {
    return (
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="h-24 w-full rounded-2xl" />
        ))}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <section className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <StatCard icon={UsersIcon} label="Total Users" value={stats.totalUsers.toLocaleString()} />
        <StatCard icon={BadgeCheck} label="Platinum Users" value={stats.platinumUsers.toLocaleString()} />
        <StatCard icon={Crown} label="Oba Members" value={(stats.obaUsers ?? 0).toLocaleString()} />
        <StatCard icon={Sparkles} label="Active Creators" value={stats.activeCreators.toLocaleString()} />
        <StatCard icon={ShieldPlus} label="Publishers" value={stats.publishers.toLocaleString()} />
        <StatCard icon={FileClock} label="Pending Reviews" value={(livePendingCount ?? stats.pendingReviews).toLocaleString()} />
        <StatCard icon={ShieldAlert} label="Open Reports" value={stats.openReports.toLocaleString()} />
        <StatCard icon={Banknote} label="Revenue This Month" value={`₦${stats.revenueThisMonthNGN.toLocaleString()}`} />
        <StatCard icon={UserPlus} label="Today's Signups" value={stats.todaySignups.toLocaleString()} />
      </section>

      <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="font-syne text-sm font-semibold text-text">Revenue — Last 7 Days</h3>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            aria-label="Refresh overview data"
            data-menu-action="admin-refresh"
            className="flex items-center gap-1.5 rounded-full border border-bg4 px-2.5 py-1 font-noto text-[11px] text-muted transition-colors hover:text-text disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`} /> Refresh
          </button>
        </div>
        {revenueError ? (
          <div role="alert" className="rounded-xl border border-clay/40 bg-clay/10 p-5 font-noto text-sm text-text">
            <p className="font-syne font-semibold">Revenue data unavailable</p>
            <p className="mt-2 text-xs text-muted">{revenueError}</p>
            <p className="mt-2 text-xs text-muted">Check Firebase Admin service credentials or use Refresh. Zero revenue is not assumed when a query fails.</p>
          </div>
        ) : <RevenueBarChart data={revenue} />}
      </section>

      <section className="grid gap-6 sm:grid-cols-2">
        <div className="rounded-2xl border border-bg4 bg-bg2 p-5">
          <h3 className="mb-3 font-syne text-sm font-semibold text-text">Top Series This Week</h3>
          {topSeries.length === 0 ? (
            <p className="font-noto text-xs text-muted">No reads recorded this week yet.</p>
          ) : (
            <ol className="flex flex-col gap-2">
              {topSeries.map((s, i) => (
                <li key={s.mangaId} className="flex items-center justify-between gap-2 font-noto text-sm">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="font-cinzel text-xs text-gold">{i + 1}</span>
                    <span className="truncate text-text">{s.title}</span>
                  </span>
                  <span className="shrink-0 text-xs text-muted">{s.reads} reads</span>
                </li>
              ))}
            </ol>
          )}
        </div>

        <div className="rounded-2xl border border-bg4 bg-bg2 p-5">
          <h3 className="mb-3 font-syne text-sm font-semibold text-text">Top Earning Creators</h3>
          {topCreators.length === 0 ? (
            <p className="font-noto text-xs text-muted">No payout records for this month yet.</p>
          ) : (
            <ol className="flex flex-col gap-2">
              {topCreators.map((c, i) => (
                <li key={c.creatorId} className="flex items-center justify-between gap-2 font-noto text-sm">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="font-cinzel text-xs text-gold">{i + 1}</span>
                    <span className="truncate text-text">{c.creatorName}</span>
                  </span>
                  <span className="shrink-0 text-xs text-muted">₦{c.amount.toLocaleString()}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </section>

      <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
        <h3 className="mb-3 font-syne text-sm font-semibold text-text">Recent Signups</h3>
        {recentSignups.length === 0 ? (
          <p className="font-noto text-xs text-muted">No signups yet.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {recentSignups.map((u) => (
              <div key={u.uid} className="flex items-center gap-2.5">
                <Avatar uid={u.uid} photoURL={u.photoURL} displayName={u.displayName} size={32} />
                <span className="min-w-0 flex-1 truncate font-noto text-sm text-text">{u.displayName}</span>
                <span className="shrink-0 font-noto text-xs text-muted">
                  {u.createdAt && !Number.isNaN(new Date(u.createdAt).getTime())
                    ? new Date(u.createdAt).toLocaleDateString()
                    : "—"}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
        <h3 className="mb-3 font-syne text-sm font-semibold text-text">Quick Actions</h3>
        <div className="flex flex-wrap items-center gap-3">
          {canManageAdmins && (
            <button type="button" onClick={() => setAddAdminOpen(true)} className="btn-ghost flex items-center gap-2 text-sm">
              <UserPlus className="h-4 w-4" /> Add Admin
            </button>
          )}
          {canSendAnnouncements && (
            <button type="button" onClick={onNavigateToAnnouncements} className="btn-ghost flex items-center gap-2 text-sm">
              <Megaphone className="h-4 w-4" /> Send Announcement
            </button>
          )}
          <button
            type="button"
            onClick={() => setMaintenanceOpen((o) => !o)}
            className="btn-ghost flex items-center gap-2 text-sm"
          >
            <Wrench className="h-4 w-4" /> {maintenanceOpen ? "Hide Maintenance Mode" : "Maintenance Mode"}
          </button>
        </div>

        {maintenanceOpen && (
          <div className="mt-5 border-t border-bg4 pt-5">
            <AdminMaintenanceTab canApprove />
          </div>
        )}
      </section>

      {canManageAdmins && <AddAdminModal open={addAdminOpen} onClose={() => setAddAdminOpen(false)} />}
    </div>
  );
}
