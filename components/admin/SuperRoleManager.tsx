"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { useAuth } from "@/hooks/useAuth";
import type { UserProfile } from "@/types";

export default function SuperRoleManager({
  users,
  onChange,
}: {
  users: UserProfile[];
  onChange: (uid: string, patch: Partial<UserProfile>) => void;
}) {
  const { user, profile } = useAuth();
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState("");
  // Authenticated super-admin privileges are required even for Founder-badged users.
  // A Founder who is a sub-admin is an appointment candidate, not a primary manager.
  const isPrimary = profile?.isAdmin === true &&
    (profile.adminType === undefined || (profile.isFounder === true && profile.adminType === "super"));
  if (!isPrimary) return null;
  const candidates = users.filter((u) => u.isAdmin === true && u.adminType === "sub" && u.uid !== user?.uid);
  const appointed = users.filter((u) => u.isAdmin === true && u.adminType === "super");
  async function changeRole(uid: string, action: "promote" | "demote") {
    if (!user) return;
    const target = action === "promote" ? candidates.find((u) => u.uid === uid) : appointed.find((u) => u.uid === uid);
    if (!target) {
      toast.error("This account is no longer eligible for the selected role change.");
      return;
    }
    if (!window.confirm(`Are you sure you want to ${action} ${target.displayName || target.email || target.uid}?`)) return;
    setBusy(uid);
    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/admin/super-role", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ targetUid: uid, action }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message || "Role change failed.");
      onChange(uid, { adminType: body.adminType });
      toast.success(action === "promote" ? "Super-admin appointed." : "Admin demoted to sub-admin.");
      setSelected("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update role.");
    } finally {
      setBusy(null);
    }
  }
  return (
    <section className="mb-6 rounded-2xl border border-gold/20 bg-surface p-5">
      <h2 className="font-cinzel text-lg text-text">Super-admin appointments</h2>
      <p className="mt-1 font-noto text-sm text-muted">Appoint up to two sub-admins as additional super-admins. Demotion restores sub-admin permissions.</p>
      <p className="mt-3 text-sm text-gold">{appointed.length} / 2 appointments used</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <select aria-label="Select sub-admin to promote" value={selected} onChange={(e) => setSelected(e.target.value)}
          className="min-w-0 flex-1 rounded-xl border border-gold/25 bg-background p-3 text-text">
          <option value="">Choose a sub-admin</option>
          {candidates.map((u) => <option key={u.uid} value={u.uid}>{u.displayName || u.email || u.uid}{u.isFounder ? " (Founder)" : ""}</option>)}
        </select>
        <button type="button" disabled={!candidates.some((u) => u.uid === selected) || appointed.length >= 2 || busy !== null}
          onClick={() => changeRole(selected, "promote")}
          className="rounded-xl bg-gold px-4 py-2 font-semibold text-background disabled:opacity-50">Promote</button>
      </div>
      {candidates.length === 0 && <p className="mt-2 font-noto text-xs text-muted">No eligible sub-admins are available. Assign the sub-admin role to a user before making an appointment.</p>}
      <div className="mt-4 space-y-2">
        {appointed.map((u) => (
          <div key={u.uid} className="flex items-center justify-between gap-3 rounded-xl border border-gold/15 p-3">
            <span className="min-w-0 truncate text-sm text-text">{u.displayName || u.email || u.uid}</span>
            <button type="button" disabled={busy !== null} onClick={() => changeRole(u.uid, "demote")}
              className="rounded-lg border border-red-500/40 px-3 py-1.5 text-sm text-red-400 disabled:opacity-50">Demote</button>
          </div>
        ))}
      </div>
    </section>
  );
}
