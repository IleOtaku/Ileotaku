"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { collection, getDocs, limit, query, where } from "firebase/firestore";
import { Check, Coins, EyeOff, Loader2, RotateCcw, X } from "lucide-react";
import { db } from "@/lib/firebase";
import { reviewPack } from "@/lib/packsClient";
import { FxSprite } from "@/components/oba/FxSprite";
import { CREATOR_PACK_PRICE_COINS, MAX_PACK_PRICE_COINS, wellFormedItems, type FlairPack } from "@/lib/packs";
import PackPreview from "@/components/packs/PackPreview";

type Row = FlairPack & { id: string };

/**
 * Admin review of creator flair packs (lib/packs.ts): approve or reject what's waiting, delist or
 * relist what's on sale, and raise a pack's price. Only admins can change prices; never below the
 * standard creator-pack price.
 */
export default function AdminFlairPacksSection() {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [reload, setReload] = useState(0);

  useEffect(() => {
    Promise.all(["pending", "approved", "delisted"].map((status) =>
      getDocs(query(collection(db, "flairPacks"), where("status", "==", status), limit(100))).then((s) => s.docs.map((d) => ({ ...(d.data() as FlairPack), id: d.id, official: false })).filter((p) => wellFormedItems(p.items)))))
      .then((lists) => setRows(lists.flat()))
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  }, [reload]);

  async function act(row: Row, action: "approve" | "reject" | "delist" | "relist" | "price") {
    const extra: { reason?: string; priceCoins?: number } = {};
    if (action === "reject") {
      const reason = window.prompt(`Why is "${row.name}" being rejected? The creator sees this.`)?.trim();
      if (!reason) return;
      extra.reason = reason;
    }
    if (action === "price") {
      const value = Number(prices[row.id]);
      if (!Number.isSafeInteger(value) || value < CREATOR_PACK_PRICE_COINS || value > MAX_PACK_PRICE_COINS) {
        toast.error(`Price must be ${CREATOR_PACK_PRICE_COINS.toLocaleString()}–${MAX_PACK_PRICE_COINS.toLocaleString()} coins.`);
        return;
      }
      extra.priceCoins = value;
    }
    setBusy(`${row.id}-${action}`);
    const result = await reviewPack(row.id, action, extra);
    setBusy(null);
    if (!result.ok) { toast.error(result.message); return; }
    toast.success(action === "price" ? "Price updated." : `Pack ${action === "approve" ? "approved and on sale" : action + "ed"}.`);
    setReload((n) => n + 1);
  }

  if (loading) return null;
  const pending = rows.filter((r) => r.status === "pending");
  const live = rows.filter((r) => r.status !== "pending");

  return (
    <div className="rounded-2xl border border-gold/30 bg-gold/5 p-5">
      <h3 className="mb-1 font-syne text-sm font-semibold text-gold2">Creator flair packs</h3>
      <p className="mb-4 font-noto text-xs text-muted">
        Every creator pack sells for {CREATOR_PACK_PRICE_COINS.toLocaleString()} coins unless an admin raises it. Check names, emoji and banner text before approving.
      </p>
      {rows.length === 0 && <p className="font-noto text-sm text-muted">No creator packs yet.</p>}
      {pending.length > 0 && <p className="mb-2 font-syne text-xs font-semibold uppercase tracking-wide text-text">Waiting for review ({pending.length})</p>}
      <div className="grid gap-3 md:grid-cols-2">
        {[...pending, ...live].map((row) => (
          <div key={row.id} className="flex flex-col gap-3 rounded-xl border border-bg4 bg-bg2 p-4">
            <PackPreview pack={row} name={row.creatorName ?? "Creator"} size={56} />
            <div className="font-noto text-xs text-muted">
              <p className="font-syne text-sm font-semibold text-text">{row.name} <span className="font-noto text-[10px] uppercase text-muted">· {row.status}</span></p>
              <p>by {row.creatorName ?? row.creatorUid} · {row.sales ?? 0} sold · {(row.priceCoins ?? CREATOR_PACK_PRICE_COINS).toLocaleString()} coins</p>
              {row.tagline && <p className="mt-1 text-text/80">{row.tagline}</p>}
              <p className="mt-1 flex flex-wrap items-center gap-1">Particles {row.items.aura.particles.map((t, i) => <FxSprite key={i} token={t} accent={row.items.aura.ring[0]} second={row.items.aura.ring[1]} size={16} />)} · entrance {row.items.entrance.emojis.map((t, i) => <FxSprite key={i} token={t} accent={row.items.aura.ring[0]} second={row.items.aura.ring[1]} size={16} />)}{row.items.entrance.banner ? ` · banner “${row.items.entrance.banner}”` : ""}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {row.status === "pending" && (
                <>
                  <Btn onClick={() => act(row, "approve")} busy={busy === `${row.id}-approve`} icon={<Check className="h-3.5 w-3.5" />} label="Approve" gold />
                  <Btn onClick={() => act(row, "reject")} busy={busy === `${row.id}-reject`} icon={<X className="h-3.5 w-3.5" />} label="Reject" />
                </>
              )}
              {row.status === "approved" && <Btn onClick={() => act(row, "delist")} busy={busy === `${row.id}-delist`} icon={<EyeOff className="h-3.5 w-3.5" />} label="Delist" />}
              {row.status === "delisted" && <Btn onClick={() => act(row, "relist")} busy={busy === `${row.id}-relist`} icon={<RotateCcw className="h-3.5 w-3.5" />} label="Relist" />}
              <span className="ml-auto flex items-center gap-1">
                <input type="number" min={CREATOR_PACK_PRICE_COINS} max={MAX_PACK_PRICE_COINS} step={50} aria-label="New price in coins"
                  placeholder={String(row.priceCoins ?? CREATOR_PACK_PRICE_COINS)} value={prices[row.id] ?? ""}
                  onChange={(e) => setPrices((p) => ({ ...p, [row.id]: e.target.value }))}
                  className="w-24 rounded-lg border border-bg4 bg-bg3 px-2 py-1 font-noto text-xs text-text" />
                <Btn onClick={() => act(row, "price")} busy={busy === `${row.id}-price`} icon={<Coins className="h-3.5 w-3.5" />} label="Set price" />
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Btn({ onClick, busy, icon, label, gold }: { onClick: () => void; busy: boolean; icon: React.ReactNode; label: string; gold?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={busy}
      className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 font-syne text-xs font-semibold ${gold ? "bg-gold text-bg" : "border border-bg4 text-text hover:border-muted2"}`}>
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : icon} {label}
    </button>
  );
}
