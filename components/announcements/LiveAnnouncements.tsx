"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { collection, limit, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { AlertTriangle, Megaphone, X } from "lucide-react";
import { Modal } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { inAudience, type LiveAnnouncement } from "@/lib/announcements";
import { db } from "@/lib/firebase";

const DISMISSED = "ann-dismissed";
const ACKED = "ann-acked";

function readSet(key: string): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(key) ?? "[]") as string[]); } catch { return new Set(); }
}
function addToSet(key: string, id: string) {
  try {
    const set = readSet(key);
    set.add(id);
    localStorage.setItem(key, JSON.stringify([...set].slice(-100)));
  } catch { /* private mode */ }
}

/** Live banners/modals (server-written by /api/admin/announcements) for the signed-in audience. */
function useLiveAnnouncements(): { items: LiveAnnouncement[]; hidden: Set<string>; hide: (key: string, id: string) => void } {
  const { profile } = useAuth();
  const [all, setAll] = useState<LiveAnnouncement[]>([]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  useEffect(() => {
    const q = query(collection(db, "liveAnnouncements"), where("expiresAt", ">", new Date().toISOString()), orderBy("expiresAt", "desc"), limit(10));
    return onSnapshot(q, (snap) => {
      // What this browser already dismissed or acknowledged (localStorage: read outside render).
      setHidden((prev) => new Set([...prev, ...readSet(DISMISSED), ...readSet(ACKED)]));
      setAll(snap.docs.map((d) => ({ ...(d.data() as Omit<LiveAnnouncement, "id">), id: d.id })).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    }, () => setAll([]));
  }, []);
  const items = all.filter((a) => inAudience(profile as unknown as Record<string, unknown> | null, a.target));
  return {
    items,
    hidden,
    hide: (key, id) => {
      addToSet(key, id);
      setHidden((prev) => new Set(prev).add(id));
    },
  };
}

/** The home-page banner: the newest live announcement for you, until you dismiss it. */
export function AnnouncementBanner() {
  const { items, hidden, hide } = useLiveAnnouncements();
  const a = items.find((x) => x.banner && !hidden.has(x.id));
  if (!a) return null;
  return (
    <div className="mx-auto max-w-7xl px-4 pt-4 sm:px-6">
      <div className="relative flex items-start gap-3 overflow-hidden rounded-2xl border border-gold/40 bg-gradient-to-r from-gold/20 via-bg3 to-bg3 p-4 pr-10 shadow-lg" role="status">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gold/20 text-gold"><Megaphone className="h-4.5 w-4.5" /></span>
        <div className="min-w-0 flex-1">
          <p className="font-syne text-sm font-bold text-text">{a.title}</p>
          <p className="mt-0.5 line-clamp-3 whitespace-pre-line font-noto text-xs text-muted">{a.body}</p>
          {a.link && <Link href={a.link} className="mt-2 inline-block font-syne text-xs font-semibold text-gold hover:underline">Open →</Link>}
        </div>
        <button type="button" aria-label="Dismiss announcement" onClick={() => hide(DISMISSED, a.id)} className="absolute right-2 top-2 rounded-full p-1.5 text-muted hover:bg-bg4 hover:text-text">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

/** A critical announcement interrupts once, anywhere in the app, until acknowledged. */
export function CriticalAnnouncementModal() {
  const { items, hidden, hide } = useLiveAnnouncements();
  const a = items.find((x) => x.modal && !hidden.has(x.id));
  if (!a) return null;
  return (
    <Modal open onClose={() => hide(ACKED, a.id)} title="Important" widthClass="sm:max-w-md" zIndex={300}>
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-5 w-5 shrink-0 text-gold" />
          <p className="font-syne text-base font-bold text-text">{a.title}</p>
        </div>
        <p className="whitespace-pre-line font-noto text-sm text-muted">{a.body}</p>
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          {a.link && <Link href={a.link} onClick={() => hide(ACKED, a.id)} className="btn-ghost text-sm">Open</Link>}
          <button type="button" onClick={() => hide(ACKED, a.id)} className="btn-primary text-sm">Got it</button>
        </div>
      </div>
    </Modal>
  );
}
