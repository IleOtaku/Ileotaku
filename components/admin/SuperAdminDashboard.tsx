"use client";

import AdminAntiCheatTab from "./AdminAntiCheatTab";
import AdminAgeTab from "./AdminAgeTab";
import { collection, limit, onSnapshot, query, where } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { Shield } from "lucide-react";
import { useUiText } from "@/lib/uiCopy";
import { getAllUsers } from "@/lib/firestore";
import { getFeedback, subscribeToPendingAppealCount, sweepInactiveVerifiedAccounts } from "@/lib/admin";
import { subscribeToGroupReports } from "@/lib/groupReports";
import { getAllApplications } from "@/lib/verification";
import { Skeleton, Tabs } from "@/components/ui";
import type { UserProfile } from "@/types";

// Sprint 10 perf audit: eight tabs' worth of admin UI were all bundled into /admin's initial
// load even though only one is ever visible at a time — dynamically importing each keeps the
// other seven out of the bundle until their tab is actually clicked. ssr:false is safe here:
// this whole dashboard only ever renders for a signed-in admin, well past first paint.
const AdminAnnouncementsTab = dynamic(() => import("./AdminAnnouncementsTab"), { ssr: false });
const AdminChallengesTab = dynamic(() => import("./AdminChallengesTab"), { ssr: false });
const AdminAppealsTab = dynamic(() => import("./AdminAppealsTab"), { ssr: false });
const AdminFeedbackTab = dynamic(() => import("./AdminFeedbackTab"), { ssr: false });
const AdminFeedTab = dynamic(() => import("./AdminFeedTab"), { ssr: false });
const AdminFinanceTab = dynamic(() => import("./AdminFinanceTab"), { ssr: false });
const AdminAdsTab = dynamic(() => import("./AdminAdsTab"), { ssr: false });
const AdminModerationTab = dynamic(() => import("./AdminModerationTab"), { ssr: false });
const PaystackRecoveryTab = dynamic(() => import("./PaystackRecoveryTab"), { ssr: false });
const AdminGroupReportsTab = dynamic(() => import("./AdminGroupReportsTab"), { ssr: false });
const AdminOverviewTab = dynamic(() => import("./AdminOverviewTab"), { ssr: false });
const AdminUsageTab = dynamic(() => import("./AdminUsageTab"), { ssr: false });
const AdminReportsTab = dynamic(() => import("./AdminReportsTab"), { ssr: false });
const AdminWorksTab = dynamic(() => import("./AdminWorksTab"), { ssr: false });
const AdminAnimationReview = dynamic(() => import("./AdminAnimationReview"), { ssr: false });
const AdminVerificationTab = dynamic(() => import("./AdminVerificationTab"), { ssr: false });
const UsersTable = dynamic(() => import("./UsersTable"), { ssr: false });
const SuperRoleManager = dynamic(() => import("./SuperRoleManager"), { ssr: false });
const PendingPayoutCard = dynamic(() => import("./PendingPayoutCard"), { ssr: false });
const PayoutSwitchCard = dynamic(() => import("./PayoutSwitchCard"), { ssr: false });
const PaymentIssuesTab = dynamic(() => import("./accountant/PaymentIssuesTab"), { ssr: false });

type SuperAdminTab =
  | "overview"
  | "usage"
  | "users"
  | "works"
  | "animation"
  | "feed"
  | "reports"
  | "groupReports"
  | "announcements"
  | "challenges"
  | "finance"
  | "recovery"
  | "feedback"
  | "appeals"
  | "verification"
  | "anticheat"
  | "age"
  | "ads"
  | "moderation";

export interface SuperAdminDashboardProps {
  adminName: string;
  /** Sub-Admin reuses this whole component, hiding Finance/Announcements and admin-management
   * actions — passed false only from SubAdminDashboard. */
  isSuperAdmin?: boolean;
}

/** Full admin console: Overview / Users / Works / Feed / Reports / Announcements / Finance /
 * Feedback. SubAdminDashboard renders this same component with isSuperAdmin=false, which hides
 * the Finance and Announcements tabs and the admin-role-management actions. */
export default function SuperAdminDashboard({ adminName, isSuperAdmin = true }: SuperAdminDashboardProps) {
  const ui = useUiText();
  const [tab, setTab] = useState<SuperAdminTab>("overview");
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [usersLoading, setUsersLoading] = useState(true);
  const [unresolvedFeedback, setUnresolvedFeedback] = useState(0);
  const [pendingAppeals, setPendingAppeals] = useState(0);
  const [pendingApplications, setPendingApplications] = useState(0);
  const [pendingGroupReports, setPendingGroupReports] = useState(0);
  const [openCheatCases, setOpenCheatCases] = useState(0);
  const [pendingAgeChecks, setPendingAgeChecks] = useState(0);
  const [pendingRatings, setPendingRatings] = useState(0);

  useEffect(() => {
    getAllUsers()
      .then(setUsers)
      .catch(() => setUsers([]))
      .finally(() => setUsersLoading(false));
    // Beta feedback: "Verification should also automatically remove after 6 months of...
    // inactivity" — see sweepInactiveVerifiedAccounts' own doc comment for why this lazy,
    // on-dashboard-load sweep stands in for real cron infrastructure this project doesn't have.
    sweepInactiveVerifiedAccounts().catch(() => {});
  }, []);

  useEffect(() => {
    getFeedback()
      .then((entries) => setUnresolvedFeedback(entries.filter((e) => !e.resolved).length))
      .catch(() => setUnresolvedFeedback(0));
  }, [tab]);

  useEffect(() => {
    if (!isSuperAdmin) return;
    return subscribeToPendingAppealCount(setPendingAppeals);
  }, [isSuperAdmin]);

  // Open anti-cheat cases (the tab's badge), and /admin?tab=anticheat from the admin alert.
  useEffect(() => onSnapshot(query(collection(db, "cheatCases"), where("status", "==", "open"), limit(200)),
    (s) => setOpenCheatCases(s.size), () => setOpenCheatCases(0)), []);
  // Rated posts waiting for review (the Moderation tab's badge).
  useEffect(() => onSnapshot(query(collection(db, "creatorFeed"), where("maturityReview", "==", "pending"), limit(200)),
    (s) => setPendingRatings(s.size), () => setPendingRatings(0)), []);
  useEffect(() => onSnapshot(query(collection(db, "ageRecords"), where("verification.status", "==", "pending"), limit(200)),
    (s) => setPendingAgeChecks(s.size), () => setPendingAgeChecks(0)), []);
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("tab");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the URL after mount
    if (wanted === "usage" || wanted === "anticheat" || wanted === "age" || wanted === "ads" || wanted === "moderation" || (wanted === "finance" && isSuperAdmin)) setTab(wanted);
  }, [isSuperAdmin]);

  useEffect(
    () =>
      subscribeToGroupReports((reports) =>
        setPendingGroupReports(reports.filter((r) => r.status === "pending" || r.status === "escalated").length)
      ),
    []
  );

  useEffect(() => {
    getAllApplications()
      .then((apps) => setPendingApplications(apps.filter((a) => a.status === "pending").length))
      .catch(() => setPendingApplications(0));
  }, [tab]);

  const TABS: { label: string; value: SuperAdminTab }[] = [
    { label: "Overview", value: "overview" },
    { label: "Usage", value: "usage" },
    { label: "Users", value: "users" },
    { label: "Works", value: "works" },
    { label: "Animation", value: "animation" },
    { label: "Feed", value: "feed" },
    { label: pendingRatings > 0 ? `Moderation (${pendingRatings})` : "Moderation", value: "moderation" },
    { label: "Reports", value: "reports" },
    { label: openCheatCases > 0 ? `Anti-cheat (${openCheatCases})` : "Anti-cheat", value: "anticheat" },
    { label: pendingAgeChecks > 0 ? `Age checks (${pendingAgeChecks})` : "Age checks", value: "age" },
    { label: pendingGroupReports > 0 ? `Group Reports (${pendingGroupReports})` : "Group Reports", value: "groupReports" },
    { label: "Ads", value: "ads" },
    { label: "Announcements", value: "announcements" },
    { label: "Challenges", value: "challenges" },
    { label: "Finance", value: "finance" },
    { label: "Payment Recovery", value: "recovery" },
    { label: unresolvedFeedback > 0 ? `Feedback (${unresolvedFeedback})` : "Feedback", value: "feedback" },
    { label: pendingAppeals > 0 ? `Appeals (${pendingAppeals})` : "Appeals", value: "appeals" },
    {
      label: pendingApplications > 0 ? `Verification (${pendingApplications})` : "Verification",
      value: "verification",
    },
  ];
  const visibleTabs = isSuperAdmin
    ? TABS
    : TABS.filter(
        (t) => t.value !== "finance" && t.value !== "announcements" && t.value !== "appeals" && t.value !== "verification"
      );

  function handleUserUpdated(uid: string, patch: Partial<UserProfile>) {
    setUsers((prev) => prev.map((u) => (u.uid === uid ? { ...u, ...patch } : u)));
  }

  function handleUserDeleted(uid: string) {
    setUsers((prev) => prev.filter((u) => u.uid !== uid));
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-6xl px-3 py-8 sm:px-6 sm:py-16">
      <div className="kente-bar mb-6 rounded-full" />
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-gold/15 text-gold">
          <Shield className="h-5 w-5" />
        </span>
        <div>
          <h1 className="font-cinzel text-2xl text-text">{ui("Admin Panel")}</h1>
          <p className="font-noto text-sm text-muted">{ui("Welcome back")}, {adminName}.</p>
        </div>
      </div>

      <section className="mt-10">
        <Tabs data-menu-tabs tabs={visibleTabs.map(item => ({ ...item, label: ui(item.label) }))} value={tab} onChange={(v) => setTab(v as SuperAdminTab)} />

        <div className="mt-8">
          {tab === "overview" && (
            <>
              {/* Creator payouts an accountant has submitted — Super Admin only; renders nothing
                  when there's nothing waiting on approval. */}
              {isSuperAdmin && <PendingPayoutCard />}
              <AdminOverviewTab
                canManageAdmins={isSuperAdmin}
                canSendAnnouncements={isSuperAdmin}
                onNavigateToAnnouncements={() => setTab("announcements")}
              />
            </>
          )}

          {tab === "users" && isSuperAdmin && !usersLoading && (
            <SuperRoleManager users={users} onChange={handleUserUpdated} />
          )}

          {tab === "users" &&
            (usersLoading ? (
              <div className="flex flex-col gap-2">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-14 w-full rounded-xl" />
                ))}
              </div>
            ) : (
              <UsersTable
                users={users}
                loading={false}
                canManageAdmins={isSuperAdmin}
                onUserUpdated={handleUserUpdated}
                onUserDeleted={handleUserDeleted}
              />
            ))}

          {tab === "usage" && <AdminUsageTab />}
          {tab === "works" && <AdminWorksTab users={users} />}
          {tab === "animation" && <AdminAnimationReview />}

          {tab === "feed" && <AdminFeedTab />}

          {tab === "reports" && <AdminReportsTab />}

          {tab === "groupReports" && <AdminGroupReportsTab isSuperAdmin={isSuperAdmin} />}

          {isSuperAdmin && tab === "announcements" && <AdminAnnouncementsTab />}

          {tab === "challenges" && <AdminChallengesTab />}

          {isSuperAdmin && tab === "finance" && (
            <div className="flex flex-col gap-6">
              <PayoutSwitchCard />
              <PaymentIssuesTab canReconcile />
              <AdminFinanceTab />
            </div>
          )}

          {isSuperAdmin && tab === "recovery" && <PaystackRecoveryTab />}

          {tab === "feedback" && <AdminFeedbackTab />}

          {isSuperAdmin && tab === "appeals" && <AdminAppealsTab />}
          {tab === "anticheat" && <AdminAntiCheatTab />}
          {tab === "age" && <AdminAgeTab users={users} />}
          {tab === "ads" && <AdminAdsTab isSuperAdmin={isSuperAdmin} />}
          {tab === "moderation" && <AdminModerationTab />}

          {isSuperAdmin && tab === "verification" && <AdminVerificationTab />}
        </div>
      </section>
    </div>
  );
}
