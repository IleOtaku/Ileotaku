"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useUiText } from "@/lib/uiCopy";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import {
  BadgeCheck,
  Eye,
  FileStack,
  LineChart,
  Loader2,
  Plus,
  ShieldCheck,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { isSuspended, suspensionMessage } from "@/lib/suspension";
import { getCreatorWorks, getUserProfile, subscribeToCreatorWorks } from "@/lib/firestore";
import CreatorFeedTab from "@/components/creator/CreatorFeedTab";
import CreatorStickerPacksTab from "@/components/creator/CreatorStickerPacksTab";
import CreatorStoriesTab from "@/components/creator/CreatorStoriesTab";
import WorkCard from "@/components/creator/WorkCard";
import UploadModal from "@/components/creator/UploadModal";
import AnimationStudio from "@/components/creator/AnimationStudio";
import ChapterDraftsModal from "@/components/creator/ChapterDraftsModal";
import DeleteWorkModal from "@/components/creator/DeleteWorkModal";
import ManageChaptersModal from "@/components/creator/ManageChaptersModal";
import EditSeriesModal from "@/components/creator/EditSeriesModal";
import TransferOwnershipModal from "@/components/creator/TransferOwnershipModal";
import AnalyticsTab from "@/components/creator/AnalyticsTab";
import EarningsChart from "@/components/creator/EarningsChart";
import PayoutTab from "@/components/creator/PayoutTab";
import MonetizationCard from "@/components/creator/MonetizationCard";
import { EmptyState, SectionEyebrow, Skeleton, Tabs } from "@/components/ui";
import { getPendingTransfersFor, respondToOwnershipTransfer } from "@/lib/publishedSeries";
import { verificationRequest } from "@/lib/verification";
import type { CreatorWork, OwnershipTransferRequest } from "@/types";
import { callApi } from "@/lib/payouts";
import { MIN_PAYOUT_KOBO, formatKobo, formatNGN } from "@/lib/earningsConfig";

const FEATURE_CHIPS = [
  {
    icon: ShieldCheck,
    label: "Copyright Protection",
    text: "Every submission is fingerprinted and monitored across the web.",
  },
  {
    icon: LineChart,
    label: "Analytics",
    text: "Real-time reads, retention and revenue insight for every chapter.",
  },
  {
    icon: Wallet,
    label: "Revenue Share",
    text: "Cash earnings come from paid chapter unlocks, tips and your Platinum readers.",
  },
  {
    icon: BadgeCheck,
    label: "Editorial Support",
    text: "Our team helps polish your series before it goes live.",
  },
];

const GUIDELINES = [
  { title: "Original Work", text: "Only submit work you created or hold full rights to publish." },
  {
    title: "Content Standards",
    text: "No hate speech, harassment, or content that violates our community guidelines.",
  },
  {
    title: "Review Process",
    text: "Submissions are reviewed within 5-7 business days by our editorial team.",
  },
  {
    title: "Copyright",
    text: "You retain full copyright — ÍléOtaku only holds a license to distribute.",
  },
  {
    title: "Revenue Timeline",
    text: "Earnings land in your balance instantly; payouts go out monthly once you have ₦1,000 or more.",
  },
  {
    title: "Removal Policy",
    text: "Repeated violations or plagiarism reports may result in the work being removed.",
  },
];

type TabValue = "works" | "animation" | "feed" | "stories" | "analytics" | "earnings" | "payout" | "stickers" | "guidelines";

function StatCard({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-bg4 bg-bg2 p-4">
      <Icon className="h-5 w-5 text-gold" />
      <p className="mt-3 font-cinzel text-xl text-text">{value}</p>
      <p className="font-noto text-xs text-muted">{label}</p>
    </div>
  );
}

export default function CreatorDashboardClient() {
  const { user, profile, loading } = useAuth();
  const ui = useUiText();
  const router = useRouter();
  const [activating, setActivating] = useState(false);
  const [works, setWorks] = useState<CreatorWork[]>([]);
  const [worksLoading, setWorksLoading] = useState(true);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [tab, setTab] = useState<TabValue>("works");
  const [editingWork, setEditingWork] = useState<CreatorWork | null>(null);
  const [deletingWork, setDeletingWork] = useState<CreatorWork | null>(null);
  const [draftsWorkId, setDraftsWorkId] = useState<string | null>(null);
  const [manageChaptersWorkId, setManageChaptersWorkId] = useState<string | null>(null);
  const [transferringWork, setTransferringWork] = useState<CreatorWork | null>(null);
  const [pendingTransfers, setPendingTransfers] = useState<OwnershipTransferRequest[]>([]);
  const [cashEarningsNGN, setCashEarningsNGN] = useState(0);
  const [workEarnedKobo, setWorkEarnedKobo] = useState<Record<string, number>>({});

  // Beta feedback: suspended accounts "cannot upload works or chapters" — every entry point into
  // an upload flow below checks this first instead of ever opening the modal.
  function openIfNotSuspended(open: () => void) {
    if (isSuspended(profile)) {
      toast.error(suspensionMessage(profile));
      return;
    }
    open();
  }

  const isCreator = profile?.isCreator === true || profile?.isPublisher === true;

  // The headline uses the same server-side, cash-backed calculation as the Payout tab.
  // Work-card counters are engagement metadata, not a financial ledger.
  useEffect(() => {
    let cancelled = false;
    if (!user || !isCreator) {
      setCashEarningsNGN(0);
      return;
    }
    callApi<{ balance: { lifetimeEarnedKobo: number }; workEarnedKobo?: Record<string, number> }>(user, "/api/creator/earnings")
      .then((result) => {
        if (cancelled) return;
        setCashEarningsNGN((Number(result.balance.lifetimeEarnedKobo) || 0) / 100);
        setWorkEarnedKobo(result.workEarnedKobo ?? {});
      })
      .catch(() => {
        if (!cancelled) setCashEarningsNGN(0);
      });
    return () => { cancelled = true; };
  }, [user, isCreator]);

  const refreshWorks = useCallback(async () => {
    if (!user) return;
    setWorksLoading(true);
    try {
      const list = await getCreatorWorks(user.uid);
      setWorks(list);
    } catch {
      toast.error("Couldn't load your works.");
    } finally {
      setWorksLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (isCreator) {
      refreshWorks();
    }
  }, [isCreator, refreshWorks]);

  // Real-time on top of the initial fetch above — a work's `earnings` (bumped whenever a reader
  // unlocks one of its chapters) and `views` now update live instead of only refreshing on the
  // specific actions (upload, add chapter) that happen to call refreshWorks() themselves.
  useEffect(() => {
    if (!user || !isCreator) return;
    return subscribeToCreatorWorks(user.uid, setWorks);
  }, [user, isCreator]);

  const refreshPendingTransfers = useCallback(async () => {
    if (!user) return;
    try {
      setPendingTransfers(await getPendingTransfersFor(user.uid));
    } catch {
      setPendingTransfers([]);
    }
  }, [user]);

  useEffect(() => {
    if (isCreator) refreshPendingTransfers();
  }, [isCreator, refreshPendingTransfers]);

  async function handleTransferResponse(requestId: string, accept: boolean) {
    try {
      await respondToOwnershipTransfer(requestId, accept);
      toast.success(accept ? "Series transferred to you!" : "Request declined.");
      setPendingTransfers((prev) => prev.filter((r) => r.id !== requestId));
    } catch {
      toast.error("Couldn't process this request.");
    }
  }

  async function handleActivate() {
    if (!user || profile?.creatorAccessRevoked) return;
    setActivating(true);
    try {
      await verificationRequest("/api/creator/account", {});
      const fresh = await getUserProfile(user.uid);
      useAuth.getState().setProfile(fresh);
      toast.success("Creator account activated!");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Something went wrong. Please try again.");
    } finally {
      setActivating(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto w-full min-w-0 max-w-7xl px-3 py-12 sm:px-6 sm:py-20">
        <Skeleton className="h-40 w-full rounded-2xl" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-md px-4 py-24 sm:px-6">
        <EmptyState
          title="Sign in to access the Creator Studio"
          description="Create a free ÍléOtaku account to start publishing your work."
          action={
            <Link href="/auth/signup" className="btn-primary">
              Create Account
            </Link>
          }
        />
      </div>
    );
  }

  const totalWorks = works.length;
  const totalViews = works.reduce((sum, w) => sum + (Number.isFinite(w.views) ? Math.max(0, w.views) : 0), 0);
  const published = works.filter((w) => w.status === "published").length;
  const totalEarned = cashEarningsNGN;

  if (profile?.creatorAccessRevoked) return (
    <div className="mx-auto max-w-xl px-4 py-20">
      <div className="rounded-3xl border border-gold/20 bg-bg2 p-8">
        <ShieldCheck className="mb-4 h-8 w-8 text-gold" />
        <h1 className="font-syne text-2xl text-text">Your account is in reader mode</h1>
        <p className="mt-3 text-sm text-muted">{profile.creatorAccessReason || "A Super Admin removed creator access."}</p>
        <p className="mt-3 text-sm text-muted">Your existing work, purchases and balance are preserved. Contact support to appeal this change.</p>
        <div className="mt-6 flex flex-wrap gap-3"><Link href="/contact" className="btn-primary">Appeal to support</Link><Link href="/profile?tab=settings" className="btn-ghost">Account settings</Link></div>
      </div>
    </div>
  );

  return (
    <div className="mx-auto w-full min-w-0 max-w-7xl px-3 py-7 sm:px-6 sm:py-14">
      {isCreator && !profile?.isVerified && <Link href="/profile?tab=settings" className="mb-6 flex items-center justify-between gap-4 rounded-2xl border border-gold/20 bg-gradient-to-r from-gold/10 to-transparent p-4 text-sm text-text"><span><span className="font-semibold">Ready for creator verification?</span><span className="mt-1 block text-xs text-muted">Check your eligibility and apply for a free, permanent badge.</span></span><BadgeCheck className="h-5 w-5 shrink-0 text-gold" /></Link>}
      <section className="flex flex-col items-start justify-between gap-6 border-b border-bg4 pb-10 sm:flex-row sm:items-end">
        <div>
          <SectionEyebrow>{ui("Creator Studio")}</SectionEyebrow>
          <h1 className="font-cinzel text-3xl text-text">
            {isCreator ? "Your creator dashboard" : "Publish your stories on ÍléOtaku"}
          </h1>
          <p className="mt-2 max-w-xl font-noto text-sm text-muted">
            {isCreator
              ? "Track every series, its earnings and where it stands in review."
              : "Publish chapters for free. Approved Creator/Publisher verification lets you price chapters 6+ at 1–15 coins; tips and Platinum read earnings remain available to unverified creators."}
          </p>
        </div>

        {isCreator ? (
          <button
            type="button"
            onClick={() => openIfNotSuspended(() => setUploadOpen(true))}
            disabled={isSuspended(profile)}
            title={isSuspended(profile) ? suspensionMessage(profile) : undefined}
            className="btn-primary disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-4 w-4" /> Upload New Work
          </button>
        ) : (
          <button
            type="button"
            onClick={handleActivate}
            disabled={activating || profile?.creatorAccessRevoked}
            className="btn-primary"
          >
            {activating ? <Loader2 className="h-4 w-4 animate-spin" /> : "Become a Creator"}
          </button>
        )}
      </section>

      {profile?.creatorAccessRevoked && <section className="mt-6 space-y-6"><p className="rounded-2xl border border-clay/30 bg-clay/10 p-4 text-sm text-text">Your account is in reader mode following an admin review. Contact <Link href="/contact" className="text-gold underline">support</Link> to request creator access again. Your published work and earnings remain on your account.</p><details className="rounded-2xl border border-bg4 bg-bg2 p-5"><summary className="cursor-pointer font-syne text-sm text-gold">Your existing earnings and payout details</summary><div className="mt-5"><PayoutTab /></div></details></section>}
      {!isCreator ? (
        <section className="mt-12 grid gap-10 lg:grid-cols-2">
          <div>
            <h2 className="font-syne text-lg font-semibold text-text">{ui("Why publish with us")}</h2>
            <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {FEATURE_CHIPS.map((chip) => (
                <div key={ui(chip.label)} className="rounded-xl border border-bg4 bg-bg2 p-4">
                  <chip.icon className="h-5 w-5 text-gold" />
                  <p className="mt-2 font-syne text-sm font-semibold text-text">{chip.label}</p>
                  <p className="mt-1 font-noto text-xs text-muted">{chip.text}</p>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={handleActivate}
              disabled={activating || profile?.creatorAccessRevoked}
              className="btn-primary mt-8"
            >
              {activating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                "Activate Creator Account"
              )}
            </button>
          </div>

          <div className="glass rounded-2xl p-6">
            <p className="font-syne text-xs uppercase tracking-[0.2em] text-muted">
              Creator share by income source
            </p>
            <EarningsChart />
          </div>
        </section>
      ) : (
        <>
          <section className="mt-10 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <StatCard icon={FileStack} label="Total Works" value={totalWorks.toString()} />
            <StatCard icon={Eye} label="Total Views" value={totalViews.toLocaleString()} />
            <StatCard icon={BadgeCheck} label="Published" value={published.toString()} />
            <StatCard icon={Wallet} label="Lifetime earnings" value={formatNGN(totalEarned)} />
          </section>

          <MonetizationCard />

          {pendingTransfers.length > 0 && (
            <section className="mt-8 flex flex-col gap-3">
              {pendingTransfers.map((req) => (
                <div
                  key={req.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gold/40 bg-gold/10 p-4"
                >
                  <p className="font-noto text-sm text-text">
                    <span className="font-semibold">{req.fromDisplayName}</span> wants to transfer{" "}
                    <span className="font-semibold text-gold">{req.workTitle}</span> to you.
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => handleTransferResponse(req.id, false)}
                      className="btn-ghost text-xs"
                    >
                      Decline
                    </button>
                    <button
                      type="button"
                      onClick={() => handleTransferResponse(req.id, true)}
                      className="btn-primary text-xs"
                    >
                      Accept
                    </button>
                  </div>
                </div>
              ))}
            </section>
          )}

          <section className="mt-10">
            <Tabs
              tabs={[
                { label: "Works", value: "works" },
                { label: "Animation", value: "animation" },
                { label: "Feed", value: "feed" },
                { label: "Stories", value: "stories" },
                { label: "Analytics", value: "analytics" },
                { label: "Earnings", value: "earnings" },
                { label: "Payout", value: "payout" },
                // PART 6 — sticker packs: Platinum-only, per spec.
                ...(profile?.isPlatinum ? [{ label: "Sticker Packs", value: "stickers" }] : []),
                { label: "Guidelines", value: "guidelines" },
              ].map(item => ({ ...item, label: ui(item.label) }))}
              value={tab}
              onChange={(v) => setTab(v as TabValue)}
            />

            <div className="mt-8">
              {tab === "animation" && <AnimationStudio />}
              {tab === "works" &&
                (worksLoading ? (
                  <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                    {[0, 1, 2].map((i) => (
                      <Skeleton key={i} className="h-72 w-full rounded-2xl" />
                    ))}
                  </div>
                ) : works.length === 0 ? (
                  <div className="mx-auto max-w-md py-16">
                    <EmptyState
                      icon={<span className="text-4xl">🎨</span>}
                      title="No Works Yet"
                      description="Submit your first series to get started."
                      action={
                        <button
                          type="button"
                          onClick={() => openIfNotSuspended(() => setUploadOpen(true))}
                          disabled={isSuspended(profile)}
                          title={isSuspended(profile) ? suspensionMessage(profile) : undefined}
                          className="btn-primary disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Plus className="h-4 w-4" /> Upload New Work
                        </button>
                      }
                    />
                  </div>
                ) : (
                  <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                    {works.map((work) => (
                      <WorkCard
                        key={work.id}
                        work={work}
                        earnedKobo={workEarnedKobo[work.id] ?? 0}
                        onAddChapter={() => openIfNotSuspended(() => router.push("/creator/studio/" + encodeURIComponent(work.id)))}
                        onEditSeries={() => setEditingWork(work)}
                        onDeleteWork={() => setDeletingWork(work)}
                        onViewDrafts={() => setDraftsWorkId(work.id)}
                        onTransferOwnership={() => setTransferringWork(work)}
                        onManageChapters={
                          work.status === "published" ? () => setManageChaptersWorkId(work.id) : undefined
                        }
                      />
                    ))}
                  </div>
                ))}

              {tab === "feed" && <CreatorFeedTab uid={user.uid} />}

              {tab === "stories" && <CreatorStoriesTab uid={user.uid} />}

              {tab === "analytics" && <AnalyticsTab uid={user.uid} />}

              {tab === "payout" && <PayoutTab />}

              {tab === "earnings" && (
                <div className="max-w-lg rounded-2xl border border-bg4 bg-bg2 p-6">
                  <p className="font-syne text-xs uppercase tracking-[0.2em] text-muted">
                    Total earned
                  </p>
                  <p className="mt-1 font-cinzel text-3xl text-gold">{formatNGN(totalEarned)}</p>
                  <EarningsChart />
                  <p className="mt-6 font-noto text-xs text-muted">
                    Once monetisation is on, earnings are added as readers unlock chapters, tip you or buy
                    your sticker packs, and from Platinum readers each month. They are paid to your verified bank account once your
                    balance reaches {formatKobo(MIN_PAYOUT_KOBO)}. See the Payout tab for your balance.
                  </p>
                </div>
              )}

              {tab === "stickers" && profile?.isPlatinum && (
                <CreatorStickerPacksTab creatorUid={user.uid} creatorName={profile.displayName} />
              )}

              {tab === "guidelines" && (
                <div className="flex flex-col gap-6">
                  <div className="rounded-2xl border border-clay/40 bg-clay/5 p-5">
                    <h3 className="font-syne text-sm font-semibold text-clay2">
                      How Feed monetization works
                    </h3>
                    <ul className="mt-3 flex flex-col gap-2 font-noto text-xs text-muted">
                      <li>
                        <span className="font-semibold text-text">Resolution costs coins.</span>{" "}
                        Posting a photo or video above the free base resolution (Standard for
                        photos, 480p for video) spends coins per post — Platinum members post at
                        every resolution for free.
                      </li>
                      <li>
                        <span className="font-semibold text-text">Boosts are optional and paid.</span>{" "}
                        Spending coins to boost a post multiplies its For You ranking score for a
                        limited window; it never guarantees placement on its own — a boosted post
                        with no real engagement still ranks low once the boost expires.
                      </li>
                      <li>
                        <span className="font-semibold text-text">For You ranks on engagement, not payment.</span>{" "}
                        Likes, comments, views, and watch time (weighted against how recently you
                        posted) are what earn a spot in For You for every eligible creator — coins
                        only ever amplify a score that already exists.
                      </li>
                      <li>
                        <span className="font-semibold text-text">Coins you spend on Feed boosts go to the platform</span>
                        — they are separate from what your published works earn from chapter unlocks,
                        tips, sticker sales and Platinum readers.
                      </li>
                    </ul>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {GUIDELINES.map((g) => (
                      <div key={g.title} className="rounded-xl border border-bg4 bg-bg2 p-4">
                        <h3 className="font-syne text-sm font-semibold text-text">{g.title}</h3>
                        <p className="mt-1.5 font-noto text-xs text-muted">{g.text}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </section>
        </>
      )}

      <UploadModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        creatorId={user.uid}
        onUploaded={refreshWorks}
      />

      <EditSeriesModal
        open={editingWork !== null}
        onClose={() => setEditingWork(null)}
        work={editingWork}
        // No manual state patch needed — works is a live subscribeToCreatorWorks() listener
        // (see the effect above), so the edit reflects here the moment Firestore confirms it.
        onSaved={() => {}}
      />

      <DeleteWorkModal
        open={deletingWork !== null}
        onClose={() => setDeletingWork(null)}
        work={deletingWork}
        onDeleted={() => {}}
      />

      <ChapterDraftsModal
        open={draftsWorkId !== null}
        onClose={() => setDraftsWorkId(null)}
        workId={draftsWorkId}
        canPublish={works.some(w => w.id === draftsWorkId && w.status === "published")}
        onPublished={refreshWorks}
      />

      <ManageChaptersModal
        open={manageChaptersWorkId !== null}
        onClose={() => setManageChaptersWorkId(null)}
        workId={manageChaptersWorkId}
        onChanged={refreshWorks}
      />

      <TransferOwnershipModal
        open={transferringWork !== null}
        onClose={() => setTransferringWork(null)}
        work={transferringWork}
        fromUid={user.uid}
        fromDisplayName={profile?.displayName ?? user.displayName ?? "A creator"}
      />
    </div>
  );
}
