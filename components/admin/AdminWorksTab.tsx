"use client";

import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { getApprovedSeriesForAdmin, getWorksByStatus } from "@/lib/admin";
import { Skeleton, Tabs } from "@/components/ui";
import { matchesAdminSearch } from "@/lib/adminSearch";
import AdminSearchField from "./AdminSearchField";
import type { CreatorWork, PublishedSeries, UserProfile } from "@/types";
import ApprovedWorkCard from "./ApprovedWorkCard";
import PendingWorkCard from "./PendingWorkCard";
import RejectedWorkCard from "./RejectedWorkCard";

export interface AdminWorksTabProps {
  users: UserProfile[];
}

type WorksSubTab = "pending" | "approved" | "rejected";

const SUB_TABS: { label: string; value: WorksSubTab }[] = [
  { label: "Pending", value: "pending" },
  { label: "Approved", value: "approved" },
  { label: "Rejected", value: "rejected" },
];

/** Works review queue with Pending/Approved/Rejected sub-tabs, each independently loaded.
 * Approved is sourced from `publishedSeries` (see getApprovedSeriesForAdmin's doc comment) —
 * every other sub-tab still reads `creatorWorks`, which IS where pending/rejected submissions
 * actually live. */
export default function AdminWorksTab({ users }: AdminWorksTabProps) {
  const { user } = useAuth();
  const [catalog, setCatalog] = useState<{ classicsImported: number; openLicensedComicsImported: number; totalPublishedSeries: number } | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [sub, setSub] = useState<WorksSubTab>("pending");
  const [works, setWorks] = useState<CreatorWork[]>([]);
  const [approvedSeries, setApprovedSeries] = useState<PublishedSeries[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(false);
    const load =
      sub === "approved"
        ? getApprovedSeriesForAdmin().then((s) => {
            if (!cancelled) setApprovedSeries(s);
          })
        : getWorksByStatus(sub).then((w) => {
            if (!cancelled) setWorks(w);
          });
    load
      .catch(() => {
        if (cancelled) return;
        setLoadError(true);
        if (sub === "approved") setApprovedSeries([]);
        else setWorks([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sub]);

  async function refreshCatalog() {
    if (!user) return;
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/admin/catalog-audit", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Library inventory unavailable.");
      const result = await response.json() as {
        classicsImported: number;
        openLicensedComicsImported: number;
        totalPublishedSeries: number;
      };
      setCatalog(result);
    } catch (error) {
      setCatalogError(error instanceof Error ? error.message : "Could not load library counts.");
    } finally {
      setCatalogLoading(false);
    }
  }

  useEffect(() => {
    if (sub !== "approved" || !user?.uid) return;
    void refreshCatalog();
    // Fetch when opening Approved; refresh handles subsequent rechecks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sub, user?.uid]);

  const authorLookup = useMemo(() => new Map(users.map((u) => [u.uid, u.displayName])), [users]);

  function handleResolved(workId: string) {
    setWorks((prev) => prev.filter((w) => w.id !== workId));
  }

  function handleSeriesUpdated(workId: string, patch: Partial<PublishedSeries>) {
    setApprovedSeries((prev) => prev.map((s) => (s.id === workId ? { ...s, ...patch } : s)));
  }

  function handleSeriesDeleted(workId: string) {
    setApprovedSeries((prev) => prev.filter((s) => s.id !== workId));
  }

  const filteredWorks = useMemo(() => works.filter(w =>
    matchesAdminSearch(search, w.title, w.description, w.id, w.creatorId,
      authorLookup.get(w.creatorId), w.authorName, w.authorHandle, w.format, w.genres),
  ), [works, search, authorLookup]);
  const filteredSeries = useMemo(() => approvedSeries.filter(s =>
    matchesAdminSearch(search, s.title, s.description, s.id, s.authorId,
      s.authorName, s.authorHandle, s.format, s.source, s.registrationNumber, s.genres),
  ), [approvedSeries, search]);
  const total = sub === "approved" ? approvedSeries.length : works.length;
  const visible = sub === "approved" ? filteredSeries.length : filteredWorks.length;
  const isEmpty = total === 0;

  return (
    <div className="flex flex-col gap-6">
      <Tabs tabs={SUB_TABS} value={sub} onChange={(v) => setSub(v as WorksSubTab)} />
      <AdminSearchField label="Search works" placeholder="Search title, author, genre, work ID or certificate…"
        value={search} onChange={setSearch} matches={visible} total={total} />
      {sub === "approved" && (
        <section className="rounded-2xl border border-bg4 bg-bg2 p-4" aria-label="Library inventory">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-syne text-sm font-semibold text-text">Live library inventory</h3>
              <p className="mt-1 font-noto text-xs text-muted">Actual Firestore records, not importer dry runs.</p>
            </div>
            <button type="button" onClick={() => void refreshCatalog()} disabled={catalogLoading || !user}
              className="rounded-lg border border-bg4 px-3 py-2 font-noto text-xs text-text hover:border-gold disabled:opacity-50">
              {catalogLoading ? "Checking…" : "Refresh counts"}
            </button>
          </div>
          {catalogError && <p role="alert" className="mt-3 text-xs text-clay2">{catalogError}</p>}
          {catalog && (
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              {[
                { label: "Public-domain prose", amount: catalog.classicsImported },
                { label: "Open-licensed comics", amount: catalog.openLicensedComicsImported },
                { label: "Total published works", amount: catalog.totalPublishedSeries },
              ].map((item) => (
                <div key={item.label} className="rounded-xl bg-bg3 p-3">
                  <p className="font-syne text-xl font-bold text-gold">{item.amount.toLocaleString()}</p>
                  <p className="mt-1 font-noto text-xs text-muted">{item.label}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <div className="flex flex-col gap-4">
        {loading ? (
          [0, 1].map((i) => <Skeleton key={i} className="h-40 w-full rounded-2xl" />)
        ) : loadError ? (
          <p role="alert" className="font-noto text-sm text-clay2">Could not load the {sub} works. Switch tabs to retry.</p>
        ) : isEmpty ? (
          <p className="font-noto text-sm text-muted">No {sub} works right now.</p>
        ) : visible === 0 ? (
          <div className="rounded-2xl border border-bg4 bg-bg2 p-6 text-center">
            <p className="font-noto text-sm text-text">No {sub} works match “{search.trim()}”.</p>
            <button type="button" onClick={() => setSearch("")} className="btn-ghost mt-3 text-sm">Clear search</button>
          </div>
        ) : sub === "pending" ? (
          filteredWorks.map((w) => (
            <PendingWorkCard
              key={w.id}
              work={w}
              authorName={authorLookup.get(w.creatorId) ?? "Unknown creator"}
              onResolved={handleResolved}
            />
          ))
        ) : sub === "approved" ? (
          filteredSeries.map((s) => (
            <ApprovedWorkCard
              key={s.id}
              series={s}
              onUpdated={handleSeriesUpdated}
              onDeleted={handleSeriesDeleted}
            />
          ))
        ) : (
          filteredWorks.map((w) => (
            <RejectedWorkCard
              key={w.id}
              work={w}
              authorName={authorLookup.get(w.creatorId) ?? "Unknown creator"}
              onResolved={handleResolved}
            />
          ))
        )}
      </div>
    </div>
  );
}
