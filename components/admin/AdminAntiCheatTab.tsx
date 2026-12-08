"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { collection, limit, onSnapshot, query, where } from "firebase/firestore";
import { Ban, CheckCircle2, Loader2, ShieldAlert, ShieldCheck } from "lucide-react";
import { db } from "@/lib/firebase";
import { SIGNALS, isSignalKind, type CheatEvent } from "@/lib/antiCheat";
import { reviewCheatCase } from "@/lib/antiCheatClient";
import { useAuth } from "@/hooks/useAuth";

interface CheatCase {
  id: string;
  uid: string;
  status: "open" | "banned" | "cleared";
  displayName?: string;
  handle?: string;
  trigger?: string;
  score?: number;
  held?: boolean;
  staff?: boolean;
  openedBy?: string;
  openedAt?: string;
  signals?: CheatEvent[];
  resolvedByName?: string;
  resolvedAt?: string;
  resolutionNote?: string;
}

const when = (iso?: string) => (iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
const label = (kind?: string) => (isSignalKind(kind) ? SIGNALS[kind].label : kind ?? "Unknown");

/**
 * Anti-cheat review (lib/antiCheat.ts). Accounts the system put on hold land here: look at what
 * set it off, then BAN, or CLEAR it as a mistake so the person can carry on.
 */
export default function AdminAntiCheatTab() {
  const { user } = useAuth();
  const [open, setOpen] = useState<CheatCase[] | null>(null);
  const [closed, setClosed] = useState<CheatCase[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const cases = collection(db, "cheatCases");
    const toRows = (docs: { id: string; data: () => unknown }[]) =>
      docs.map((d) => ({ ...(d.data() as Omit<CheatCase, "id">), id: d.id }))
        .sort((a, b) => String(b.openedAt ?? "").localeCompare(String(a.openedAt ?? "")));
    const offOpen = onSnapshot(query(cases, where("status", "==", "open"), limit(200)), (s) => setOpen(toRows(s.docs)), () => setOpen([]));
    const offClosed = onSnapshot(query(cases, where("status", "in", ["banned", "cleared"]), limit(40)), (s) => setClosed(toRows(s.docs)), () => setClosed([]));
    return () => { offOpen(); offClosed(); };
  }, []);

  async function act(c: CheatCase, action: "ban" | "clear") {
    const note = window.prompt(action === "ban"
      ? `Ban ${c.displayName || c.uid} permanently? Say why (kept on record).`
      : `Clear ${c.displayName || c.uid} as a mistake? They'll be told sorry and can carry on. Optional note:`, "");
    if (note === null) return;
    if (action === "ban" && !note.trim()) { toast.error("Give a reason for the ban."); return; }
    setBusy(`${c.id}-${action}`);
    const result = await reviewCheatCase(c.id, action, note.trim());
    setBusy(null);
    if (!result.ok) { toast.error(result.message); return; }
    toast.success(action === "ban" ? "Banned." : "Cleared. They're back to normal.");
  }

  const totals = useMemo(() => ({
    open: open?.length ?? 0,
    held: open?.filter((c) => c.held).length ?? 0,
  }), [open]);

  if (open === null) return <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-muted" /></div>;

  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-2xl border border-bg4 bg-bg2 p-5">
        <h2 className="flex items-center gap-2 font-syne text-base font-semibold text-text"><ShieldAlert className="h-5 w-5 text-red-400" /> Anti-cheat</h2>
        <p className="mt-1 max-w-2xl font-noto text-xs leading-relaxed text-muted">
          The app watches for bots, tampered requests, coin and gift exploits and payment fraud. Repeat offenders get a warning; serious
          or repeated ones are put on hold automatically (no spending, posting or messaging) and land here. Review each one: ban it, or
          clear it as a mistake and they carry on as normal. Staff accounts are never held automatically; their cases still come here.
        </p>
        <div className="mt-3 flex flex-wrap gap-2 font-noto text-xs">
          <span className="rounded-full bg-red-500/15 px-3 py-1 font-semibold text-red-300">{totals.open} open</span>
          <span className="rounded-full bg-gold/15 px-3 py-1 font-semibold text-gold2">{totals.held} on hold</span>
        </div>
      </div>

      {open.length === 0 && (
        <p className="flex items-center gap-2 rounded-2xl border border-bg4 bg-bg2 p-5 font-noto text-sm text-muted"><ShieldCheck className="h-4 w-4 text-green2" /> Nothing to review.</p>
      )}

      <div className="grid gap-3 lg:grid-cols-2">
        {open.map((c) => (
          <div key={c.id} data-testid="cheat-case" className="flex flex-col gap-3 rounded-2xl border border-red-500/30 bg-red-500/5 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate font-syne text-sm font-semibold text-text">{c.displayName || "Unnamed"} {c.handle && <span className="font-noto text-xs text-muted">@{c.handle}</span>}</p>
                <p className="font-noto text-[11px] text-muted">Opened {when(c.openedAt)} · {c.openedBy === "system" ? "automatically" : "by an admin"} · score {c.score ?? 0}</p>
              </div>
              <div className="flex flex-wrap gap-1">
                {c.held && <span className="rounded-full bg-gold/15 px-2 py-0.5 font-noto text-[10px] font-semibold text-gold2">On hold</span>}
                {c.staff && <span className="rounded-full bg-plat/15 px-2 py-0.5 font-noto text-[10px] font-semibold text-plat2">Staff</span>}
              </div>
            </div>
            <p className="font-noto text-xs text-text"><span className="text-muted">Set off by:</span> {label(c.trigger)}</p>
            <ol className="max-h-48 space-y-1.5 overflow-y-auto rounded-xl bg-bg3 p-3">
              {[...(c.signals ?? [])].reverse().map((s, i) => (
                <li key={`${s.at}-${i}`} className="font-noto text-[11px] leading-snug">
                  <span className="text-muted">{when(s.at)}</span> · <span className="text-text">{label(s.kind)}</span>
                  <span className="text-muted"> · {s.route}{s.detail ? ` · ${s.detail}` : ""}</span>
                </li>
              ))}
            </ol>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" disabled={!!busy || c.uid === user?.uid} onClick={() => act(c, "ban")}
                className="inline-flex items-center gap-1 rounded-full bg-red-500 px-3 py-1.5 font-syne text-xs font-semibold text-white disabled:opacity-50">
                {busy === `${c.id}-ban` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />} Ban
              </button>
              <button type="button" disabled={!!busy || c.uid === user?.uid} onClick={() => act(c, "clear")}
                className="inline-flex items-center gap-1 rounded-full border border-green-500/40 px-3 py-1.5 font-syne text-xs font-semibold text-green2 disabled:opacity-50">
                {busy === `${c.id}-clear` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />} Clear: it was a mistake
              </button>
              <Link href={`/profile/${c.uid}`} target="_blank" className="ml-auto font-noto text-xs text-gold hover:underline">View profile</Link>
            </div>
            {c.uid === user?.uid && <p className="font-noto text-[11px] text-muted">This case is about you: another admin has to review it.</p>}
          </div>
        ))}
      </div>

      {closed.length > 0 && (
        <div className="rounded-2xl border border-bg4 bg-bg2 p-5">
          <h3 className="mb-3 font-syne text-sm font-semibold text-text">Recently closed</h3>
          <ul className="divide-y divide-bg4">
            {closed.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2 font-noto text-xs">
                <span className="text-text">{c.displayName || c.uid} <span className="text-muted">· {label(c.trigger)}</span></span>
                <span className={c.status === "banned" ? "text-red-300" : "text-green2"}>
                  {c.status === "banned" ? "Banned" : "Cleared"} by {c.resolvedByName ?? "an admin"} · {when(c.resolvedAt)}{c.resolutionNote ? ` · “${c.resolutionNote}”` : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
