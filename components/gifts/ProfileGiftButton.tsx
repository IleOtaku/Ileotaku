"use client";

import { useState } from "react";
import { Gift } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useCreatorCanEarn } from "@/hooks/useCreatorCanEarn";
import type { GiftContext } from "@/lib/gifts";
import GiftSheet from "./GiftSheet";

/** "Send a gift" for profiles and work pages. Shown only for creators who can receive gifts, and
 * never on your own profile. */
export default function ProfileGiftButton({ uid, name, photoURL, context = { type: "profile" }, className = "" }: {
  uid: string; name: string; photoURL?: string | null; context?: GiftContext; className?: string;
}) {
  const { user } = useAuth();
  const canReceive = useCreatorCanEarn(uid);
  const [open, setOpen] = useState(false);
  if (!canReceive || user?.uid === uid) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={!user}
        title={user ? "Send a gift" : "Sign in to send gifts"}
        className={`inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-amber-500 via-yellow-400 to-amber-500 px-4 py-2 font-syne text-xs font-bold text-black shadow-[0_0_18px_rgba(212,168,67,0.45)] transition hover:scale-105 disabled:opacity-60 ${className}`}
      >
        <Gift className="h-4 w-4" /> Gift
      </button>
      <GiftSheet open={open} onClose={() => setOpen(false)} recipient={{ uid, name, photoURL }} context={context} />
    </>
  );
}
