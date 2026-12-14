"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { collection, limit, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { CheckCircle2, Eye, Loader2, ShieldCheck, XCircle } from "lucide-react";
import BirthDateFields from "@/components/auth/BirthDateFields";
import { db } from "@/lib/firebase";
import { ageOn, parseBirthDate } from "@/lib/agePolicy";
import { adminDecideAdultId, adminSetBirthDate, adminViewAdultId } from "@/lib/ageClient";
import { useAuth } from "@/hooks/useAuth";
import type { UserProfile } from "@/types";

interface PendingId {
  uid: string;
  birthDate?: string;
  verification?: { submittedAt?: string; displayName?: string; handle?: string };
}
interface AuditEntry { id: string; uid: string; action: string; byName?: string; at?: string; note?: string; from?: string | null; to?: string }

const when = (iso?: string) => (iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
const ACTIONS: Record<string, string> = { view: "Viewed ID", approve: "Approved 18+", reject: "Rejected ID", setBirthDate: "Corrected date of birth" };

/**
 * Age protection (lib/agePolicy.ts), admin side: check ID photos for explicit-content access, and
 * correct a date of birth when someone contacts support. No paid ID service; every action is
 * audited, and photos are deleted as soon as you decide.
 */
export default function AdminAgeTab({ users }: { users: UserProfile[] }) {
  const { user } = useAuth();
  const [pending, setPending] = useState<PendingId[] | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [target, setTarget] = useState<UserProfile | null>(null);
  const [newDate, setNewDate] = useState("");
  const [reason, setReason] = useState("");

  useEffect(() => {
    const offPending = onSnapshot(query(collection(db, "ageRecords"), where("verification.status", "==", "pending"), limit(200)),
      (s) => setPending(s.docs.map((d) => ({ ...(d.data() as PendingId), uid: d.id }))
        .sort((a, b) => String(a.verification?.submittedAt ?? "").localeCompare(String(b.verification?.submittedAt ?? "")))),
      () => setPending([]));
    const offAudit = onSnapshot(query(collection(db, "ageAudit"), orderBy("at", "desc"), limit(30)),
      (s) => setAudit(s.docs.map((d) => ({ ...(d.data() as Omit<AuditEntry, "id">), id: d.id }))), () => setAudit([]));
    return () => { offPending(); offAudit(); };
  }, []);

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/^@/, "");
    if (q.length < 2) return [];
    return users.filter((u) => [u.displayName, u.handle, u.email, u.uid].some((v) => typeof v === "string" && v.toLowerCase().includes(q))).slice(0, 8);
  }, [search, users]);

  async function view(p: PendingId) {
    setBusy(`${p.uid}-view`);
    try {
      const { url } = await adminViewAdultId(p.uid);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't open it.");
    } finally {
      setBusy(null);
    }
  }

  async function decide(p: PendingId, approve: boolean) {
    const note = window.prompt(approve
      ? "Approve as 18+? The photo will be deleted. Optional note (kept on record):"
      : "Reject? Tell them why (they'll see this), e.g. \"The photo was blurry\" or \"The date of birth didn't match\".", "");
    if (note === null) return;
    if (!approve && !note.trim()) { toast.error("Give a reason so they can fix it."); return; }
    setBusy(`${p.uid}-${approve ? "approve" : "reject"}`);
    try {
      const r = await adminDecideAdultId(p.uid, approve, note.trim());
      toast.success(approve ? "Approved." : "Rejected.");
      if (!r.photoDeleted) toast.error("The photo couldn't be deleted from storage. Tell the tech admin.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save that.");
    } finally {
      setBusy(null);
    }
  }

  async function correct() {
    if (!target || !newDate || !reason.trim()) { toast.error("Pick the account, the date and a reason."); return; }
    const birth = parseBirthDate(newDate);
    if (!birth) { toast.error("That date doesn't exist."); return; }
    if (!window.confirm(`Set ${target.displayName || target.uid}'s date of birth to ${newDate} (age ${ageOn(birth)})?`)) return;
    setBusy("correct");
    try {
      const r = await adminSetBirthDate(target.uid, newDate, reason.trim());
      toast.success(r.ageBlocked ? "Saved. They're under 13, so the account is now blocked." : r.adult ? "Saved." : "Saved. They're under 18, so explicit access was removed.");
      setTarget(null); setSearch(""); setReason("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save that.");
    } finally {
      setBusy(null);
    }
  }

  if (pending === null) return <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-muted" /></div>;

  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-2xl border border-bg4 bg-bg2 p-5">
        <h2 className="flex items-center gap-2 font-syne text-base font-semibold text-text"><ShieldCheck className="h-5 w-5 text-gold" /> Age checks</h2>
        <p className="mt-1 max-w-2xl font-noto text-xs leading-relaxed text-muted">
          Explicit (R) works are only shown to people whose ID you&apos;ve checked here and who have switched explicit content on.
          Open the photo, check the name matches the account and the date of birth matches the one on record, then approve or reject.
          The photo is deleted either way. Under-13s who signed up are blocked automatically: check them below and delete the account if needed.
        </p>
        <span className="mt-3 inline-block rounded-full bg-gold/15 px-3 py-1 font-noto text-xs font-semibold text-gold2">{pending.length} waiting</span>
      </div>

      {pending.length === 0 && (
        <p className="flex items-center gap-2 rounded-2xl border border-bg4 bg-bg2 p-5 font-noto text-sm text-muted"><ShieldCheck className="h-4 w-4 text-green2" /> No IDs to check.</p>
      )}

      <div className="grid gap-3 lg:grid-cols-2">
        {pending.map((p) => {
          const birth = parseBirthDate(p.birthDate);
          const mine = p.uid === user?.uid;
          return (
            <div key={p.uid} data-testid="age-check" className="flex flex-col gap-3 rounded-2xl border border-gold/30 bg-bg2 p-4">
              <div className="min-w-0">
                <p className="truncate font-syne text-sm font-semibold text-text">
                  {p.verification?.displayName || "Unnamed"} {p.verification?.handle && <span className="font-noto text-xs text-muted">@{p.verification.handle}</span>}
                </p>
                <p className="font-noto text-[11px] text-muted">
                  Sent {when(p.verification?.submittedAt)} · date of birth on record {p.birthDate ?? "?"}{birth ? ` (age ${ageOn(birth)})` : ""}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" disabled={!!busy || mine} onClick={() => view(p)} className="btn-ghost text-xs">
                  {busy === `${p.uid}-view` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />} View ID (5 min link)
                </button>
                <button type="button" disabled={!!busy || mine} onClick={() => decide(p, true)}
                  className="inline-flex items-center gap-1 rounded-full bg-green-600 px-3 py-1.5 font-syne text-xs font-semibold text-white disabled:opacity-50">
                  {busy === `${p.uid}-approve` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />} Approve 18+
                </button>
                <button type="button" disabled={!!busy || mine} onClick={() => decide(p, false)}
                  className="inline-flex items-center gap-1 rounded-full border border-red-500/40 px-3 py-1.5 font-syne text-xs font-semibold text-red-300 disabled:opacity-50">
                  {busy === `${p.uid}-reject` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <XCircle className="h-3.5 w-3.5" />} Reject
                </button>
                <Link href={`/profile/${p.uid}`} target="_blank" className="ml-auto font-noto text-xs text-gold hover:underline">View profile</Link>
              </div>
              {mine && <p className="font-noto text-[11px] text-muted">This is your own request: another admin has to check it.</p>}
            </div>
          );
        })}
      </div>

      <div className="rounded-2xl border border-bg4 bg-bg2 p-5">
        <h3 className="font-syne text-sm font-semibold text-text">Correct a date of birth</h3>
        <p className="mt-1 font-noto text-xs text-muted">Only when someone contacts support with proof. A reason is required and kept on record.</p>
        {target ? (
          <div className="mt-3 flex flex-col gap-3">
            <p className="font-noto text-sm text-text">
              {target.displayName || target.uid} {target.handle && <span className="text-muted">@{target.handle}</span>}
              <button type="button" className="ml-2 font-noto text-xs text-gold hover:underline" onClick={() => setTarget(null)}>Change</button>
            </p>
            <BirthDateFields onChange={setNewDate} disabled={busy === "correct"} />
            <input className="input-base" placeholder="Reason, e.g. passport shows 2001-04-12 (support ticket 123)" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
            <button type="button" className="btn-primary w-fit text-sm disabled:opacity-50" disabled={busy === "correct" || target.uid === user?.uid} onClick={correct}>
              {busy === "correct" ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save date of birth"}
            </button>
            {target.uid === user?.uid && <p className="font-noto text-[11px] text-muted">Another admin has to change your own.</p>}
          </div>
        ) : (
          <div className="mt-3">
            <input className="input-base" placeholder="Search by name, @username or email" value={search} onChange={(e) => setSearch(e.target.value)} />
            {matches.length > 0 && (
              <ul className="mt-2 divide-y divide-bg4 rounded-xl border border-bg4">
                {matches.map((u) => (
                  <li key={u.uid}>
                    <button type="button" className="w-full px-3 py-2 text-left font-noto text-sm text-text hover:bg-bg3" onClick={() => setTarget(u)}>
                      {u.displayName || u.uid} {u.handle && <span className="text-muted">@{u.handle}</span>}
                      {u.ageBlocked && <span className="ml-2 text-xs text-clay2">blocked: under 13</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {audit.length > 0 && (
        <div className="rounded-2xl border border-bg4 bg-bg2 p-5">
          <h3 className="mb-3 font-syne text-sm font-semibold text-text">Recent actions</h3>
          <ul className="divide-y divide-bg4">
            {audit.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2 font-noto text-xs">
                <span className="text-text">{ACTIONS[a.action] ?? a.action} <span className="text-muted">· {a.uid}{a.action === "setBirthDate" ? ` · ${a.from ?? "none"} → ${a.to}` : ""}</span></span>
                <span className="text-muted">{a.byName ?? "Admin"} · {when(a.at)}{a.note ? ` · “${a.note}”` : ""}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
