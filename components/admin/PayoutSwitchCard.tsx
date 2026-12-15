"use client";

import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Loader2, Power, ShieldAlert } from "lucide-react";
import { Modal } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { getPayoutSwitch, setPayoutSwitch, type PayoutSwitchInfo } from "@/lib/payouts";

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

/** The creator-payout switch. Everyone in finance sees it; only a Super Admin can flip it.
 * Off is one click. On needs a reason and a typed phrase. Every change is logged. */
export default function PayoutSwitchCard({ onChange }: { onChange?: (enabled: boolean) => void }) {
  const { user, profile } = useAuth();
  const canToggle = profile?.isAdmin === true && (profile.adminType === undefined || profile.adminType === "super");
  const [info, setInfo] = useState<PayoutSwitchInfo | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState("");
  const [phrase, setPhrase] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!user) return;
    getPayoutSwitch(user).then((next) => { setInfo(next); onChange?.(next.enabled); }).catch(() => setInfo(null));
  }, [user, onChange]);
  useEffect(() => { load(); }, [load]);

  async function flip(enabled: boolean) {
    if (!user) return;
    setBusy(true);
    try {
      const next = await setPayoutSwitch(user, enabled, note.trim(), phrase.trim());
      toast.success(next.enabled ? "Creator payouts are ON. Runs can now be sent." : "Creator payouts are OFF. Nothing can be sent.");
      setConfirming(false); setNote(""); setPhrase("");
      load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't change the payout switch.");
    } finally {
      setBusy(false);
    }
  }

  if (!info) return null;
  const on = info.enabled;
  return (
    <section className={`rounded-2xl border p-5 ${on ? "border-emerald-500/40 bg-emerald-500/[0.06]" : "border-gold/40 bg-gold/[0.06]"}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Power className={`h-6 w-6 ${on ? "text-emerald-400" : "text-gold"}`} />
          <div>
            <p className="font-syne text-base font-semibold text-text">Creator payouts are {on ? "ON" : "OFF"}</p>
            <p className="font-noto text-xs text-muted">
              {info.updatedAt ? `Last changed by ${info.updatedByName ?? "a Super Admin"} · ${when(info.updatedAt)}` : "Never switched on."}
              {info.note ? ` · “${info.note}”` : ""}
            </p>
          </div>
        </div>
        {canToggle && (on
          ? <button type="button" onClick={() => void flip(false)} disabled={busy} className="btn-ghost flex items-center gap-1.5 text-sm text-clay2 disabled:opacity-40">{busy && <Loader2 className="h-4 w-4 animate-spin" />} Switch off now</button>
          : <button type="button" onClick={() => setConfirming(true)} disabled={busy || info.forcedOff} className="btn-primary text-sm disabled:opacity-40">Switch on…</button>)}
      </div>
      {info.forcedOff && (
        <p className="mt-3 flex items-start gap-2 font-noto text-xs text-clay2"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />The server&apos;s emergency override (CREATOR_PAYOUTS_FORCE_OFF) is holding payouts off. Remove it on the host to use this switch.</p>
      )}
      <p className="mt-3 font-noto text-xs text-muted">
        The switch only controls sending money. Earnings keep building up, runs can still be prepared and reviewed, and every run still needs a second person to send it.
        {!canToggle && " Only a Super Admin can change it."}
      </p>
      {info.history.length > 0 && (
        <ul className="mt-3 space-y-1 font-noto text-[11px] text-dim">
          {info.history.slice(0, 5).map((h) => <li key={h.id}>{when(h.at)} · {h.byName} switched {h.enabled ? "on" : "off"}{h.note ? ` — ${h.note}` : ""}</li>)}
        </ul>
      )}

      <Modal open={confirming} onClose={() => !busy && setConfirming(false)} title="Switch creator payouts on?">
        <div className="flex flex-col gap-3 font-noto text-sm text-muted">
          <p>Once on, a Super Admin who didn&apos;t prepare a run can send it, and real money leaves the Paystack balance. Check that Paystack Transfers are enabled and the balance covers the run first.</p>
          <label className="flex flex-col gap-1">
            <span className="text-xs">Why are you switching it on?</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className="input-base" placeholder="e.g. December payouts, Paystack transfers checked" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs">Type <b className="text-text">{info.confirmPhrase}</b> to confirm</span>
            <input value={phrase} onChange={(e) => setPhrase(e.target.value)} className="input-base" autoComplete="off" />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setConfirming(false)} disabled={busy} className="btn-ghost text-sm">Cancel</button>
            <button type="button" onClick={() => void flip(true)} disabled={busy || note.trim().length < 5 || phrase.trim() !== info.confirmPhrase} className="btn-primary flex items-center gap-1.5 text-sm disabled:opacity-40">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} Switch on
            </button>
          </div>
        </div>
      </Modal>
    </section>
  );
}
