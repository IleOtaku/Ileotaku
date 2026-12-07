"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { collection, doc, getDoc, getDocs, limit, query, where } from "firebase/firestore";
import { Archive, Check, Clock3, Coins, Crown, Gem, Loader2, Lock, Paintbrush, Sparkles, Users } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { db } from "@/lib/firebase";
import { platinumActiveNow } from "@/lib/earlyAccess";
import { useFlairRecord } from "@/lib/flairClient";
import { buyPack, equipPack } from "@/lib/packsClient";
import {
  OFFICIAL_PACKS, PACK_SLOTS, SLOT_FIELD, STYLE_LABELS, daysLeft, packOnSale, packPrice, packVaulted, wellFormedItems,
  type FlairPack, type PackSlot,
} from "@/lib/packs";
import PackPreview from "./PackPreview";

interface Owned { packId: string; edition?: number; creatorCopy?: boolean }

/** A creator pack document, or null if it isn't a complete pack (never crash the store on one). */
function fromDoc(id: string, d: Record<string, unknown>): FlairPack | null {
  if (!wellFormedItems(d.items)) return null;
  return {
    id, name: String(d.name ?? "Pack"), tagline: String(d.tagline ?? ""), official: false,
    priceCoins: Number(d.priceCoins), accent: String(d.accent ?? "#d4a843"), items: d.items as FlairPack["items"],
    creatorUid: d.creatorUid as string, creatorName: d.creatorName as string | undefined,
    status: d.status as FlairPack["status"], sales: typeof d.sales === "number" ? d.sales : 0,
  };
}

const SLOT_LABEL: Record<PackSlot, string> = { name: "Name", aura: "Aura", entrance: "Entrance" };

/**
 * The flair pack store (lib/packs.ts): limited official packs with their countdown, vaulted ones
 * (owners only), creators' packs, and everything you own with a way to wear it.
 */
export default function PacksStore() {
  const { user, profile, loading } = useAuth();
  const premium = platinumActiveNow(profile);
  const myFlair = useFlairRecord(user?.uid);
  const [community, setCommunity] = useState<FlairPack[]>([]);
  const [owned, setOwned] = useState<Owned[]>([]);
  const [extra, setExtra] = useState<FlairPack[]>([]);
  const [sold, setSold] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    getDocs(query(collection(db, "flairPacks"), where("status", "==", "approved"), limit(60)))
      .then((snap) => setCommunity(snap.docs.map((d) => fromDoc(d.id, d.data())).filter((p): p is FlairPack => !!p).sort((a, b) => (b.sales ?? 0) - (a.sales ?? 0))))
      .catch(() => setCommunity([]));
    Promise.all(OFFICIAL_PACKS.map((p) => getDoc(doc(db, "packStats", p.id)).then((s) => [p.id, Number(s.data()?.sold ?? 0)] as const).catch(() => [p.id, 0] as const)))
      .then((pairs) => setSold(Object.fromEntries(pairs)));
  }, [refresh]);

  useEffect(() => {
    if (!user) return;
    getDocs(collection(db, "users", user.uid, "packs"))
      .then((snap) => setOwned(snap.docs.map((d) => ({ packId: d.id, edition: d.data().edition, creatorCopy: d.data().creatorCopy === true }))))
      .catch(() => setOwned([]));
  }, [user, refresh]);

  // Owned creator packs that are no longer in the store (delisted) still need their details.
  const known = useMemo(() => new Map([...OFFICIAL_PACKS, ...community, ...extra].map((p) => [p.id, p])), [community, extra]);
  useEffect(() => {
    const missing = owned.filter((o) => !known.has(o.packId)).map((o) => o.packId);
    if (!missing.length) return;
    Promise.all(missing.map((id) => getDoc(doc(db, "flairPacks", id)).then((s) => (s.exists() ? fromDoc(s.id, s.data()) : null)).catch(() => null)))
      .then((packs) => setExtra((prev) => [...prev, ...packs.filter((p): p is FlairPack => !!p)]));
  }, [owned, known]);

  const ownedIds = new Set(owned.map((o) => o.packId));
  const name = profile?.displayName || "Your name";
  const photo = profile?.photoURL ?? null;
  const limitedOnSale = OFFICIAL_PACKS.filter((p) => packOnSale(p, now));
  const vaulted = OFFICIAL_PACKS.filter((p) => packVaulted(p, now));

  async function handleBuy(pack: FlairPack) {
    if (!user) { toast.error("Sign in to buy packs."); return; }
    setBusy(pack.id);
    const result = await buyPack(pack.id);
    if (!result.ok) { setBusy(null); toast.error(result.message); return; }
    const wear = await equipPack(pack.id, "all");
    setBusy(null);
    toast.success(result.edition ? `${pack.name} is yours. Edition #${result.edition.toLocaleString()} 🎉` : `${pack.name} is yours 🎉`);
    if (!wear.ok) toast.error(wear.message);
    setRefresh((n) => n + 1);
  }

  async function handleEquip(pack: FlairPack | null, slot: PackSlot | "all", key: string) {
    setBusy(key);
    const result = await equipPack(pack?.id ?? null, slot);
    setBusy(null);
    if (!result.ok) toast.error(result.message);
    else toast.success(pack ? `Wearing ${pack.name}${slot === "all" ? "" : ` (${SLOT_LABEL[slot as PackSlot].toLowerCase()})`}.` : "Taken off.");
  }

  const wearing = (pack: FlairPack, slot: PackSlot) => {
    const item = myFlair?.[SLOT_FIELD[slot]] as { packId?: string } | undefined;
    return item?.packId === pack.id;
  };

  function BuyButton({ pack }: { pack: FlairPack }) {
    if (ownedIds.has(pack.id)) return <span className="inline-flex items-center gap-1 rounded-full bg-green/15 px-3 py-1.5 font-syne text-xs font-semibold text-green2"><Check className="h-3.5 w-3.5" /> Owned</span>;
    if (!loading && !premium) {
      return (
        <Link href="/pricing" className="btn-ghost text-sm"><Lock className="h-4 w-4" /> Platinum or Oba to buy</Link>
      );
    }
    return (
      <button type="button" onClick={() => handleBuy(pack)} disabled={busy !== null} className="btn-gold text-sm">
        {busy === pack.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Coins className="h-4 w-4" />} {packPrice(pack).toLocaleString()} coins
      </button>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <header className="text-center">
        <p className="font-noto text-[11px] font-semibold uppercase tracking-[0.3em] text-gold">Flair packs</p>
        <h1 className="mt-2 font-cinzel text-3xl text-text sm:text-5xl">Be seen, your way</h1>
        <p className="mx-auto mt-3 max-w-2xl font-noto text-sm text-muted">
          Each pack is a name effect, an aura round your picture and an entrance, everywhere you appear. Platinum and Oba members can buy them.
          Once a pack is yours, it&apos;s yours for good, even after it leaves the store.
        </p>
        {!loading && !premium && (
          <div className="mx-auto mt-5 flex max-w-xl flex-wrap items-center justify-center gap-3 rounded-2xl border border-plat/30 bg-plat/10 p-4">
            <Gem className="h-5 w-5 text-plat" />
            <p className="font-noto text-sm text-text">Packs are a members&apos; thing.</p>
            <Link href="/pricing" className="btn-gold text-sm">Get Platinum</Link>
            <Link href="/pricing#oba" className="btn-ghost text-sm"><Crown className="h-4 w-4" /> Oba</Link>
          </div>
        )}
      </header>

      {limitedOnSale.map((pack) => {
        const days = daysLeft(pack, now);
        return (
          <section key={pack.id} className="relative mt-10 overflow-hidden rounded-3xl border border-red-500/30 p-6 sm:p-8"
            style={{ background: "linear-gradient(130deg, rgba(192,57,43,0.32), rgba(31,138,76,0.28) 55%, rgba(10,10,20,0.6))" }}>
            <div className="xmas-lights absolute inset-x-0 top-0" aria-hidden />
            <div className="grid items-center gap-8 md:grid-cols-[1fr_1.2fr]">
              <PackPreview pack={pack} name={name} photoURL={photo} size={112} />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-red-500/80 px-2.5 py-1 font-syne text-[10px] font-bold uppercase tracking-widest text-white">Limited edition</span>
                  {days !== null && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-black/40 px-2.5 py-1 font-syne text-[11px] font-semibold text-white">
                      <Clock3 className="h-3.5 w-3.5" /> Leaves the store in {days} day{days === 1 ? "" : "s"}
                    </span>
                  )}
                  {(sold[pack.id] ?? 0) > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-black/40 px-2.5 py-1 font-syne text-[11px] text-white/85"><Users className="h-3.5 w-3.5" /> {sold[pack.id].toLocaleString()} owned</span>
                  )}
                </div>
                <h2 className="mt-3 font-cinzel text-3xl font-bold"><span className="xmas-banner">{pack.name}</span></h2>
                <p className="mt-2 font-noto text-sm text-white/85">{pack.tagline}</p>
                <ul className="mt-4 grid gap-1.5 font-noto text-sm text-white/90">
                  <li>✨ <strong>{pack.items.name.label}</strong>: your name strung with twinkling fairy lights, plus a 🎄 badge</li>
                  <li>❄️ <strong>{pack.items.aura.label}</strong>: snow drifting round your picture in a red-and-green wreath</li>
                  <li>🛷 <strong>{pack.items.entrance.label}</strong>: a sleigh crosses the screen and announces you with &quot;{pack.items.entrance.banner}&quot;</li>
                </ul>
                <div className="mt-5 flex flex-wrap items-center gap-3">
                  <BuyButton pack={pack} />
                  {ownedIds.has(pack.id) && <WearButtons pack={pack} busy={busy} wearing={wearing} onEquip={handleEquip} />}
                </div>
                <p className="mt-3 font-noto text-[11px] text-white/65">
                  Sold until 6 January 2027, then never again. It might come back one day in a Legendary Classics drop, but if you have it, you keep it.
                </p>
              </div>
            </div>
          </section>
        );
      })}

      {owned.length > 0 && (
        <section className="mt-12">
          <h2 className="flex items-center gap-2 font-cinzel text-2xl text-text"><Sparkles className="h-5 w-5 text-gold" /> Your packs</h2>
          <p className="mt-1 font-noto text-sm text-muted">Wear a whole pack, or mix: a name from one, an aura from another.</p>
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {owned.map((o) => {
              const pack = known.get(o.packId);
              if (!pack) return null;
              return (
                <div key={o.packId} className="flex flex-col gap-4 rounded-2xl border border-bg4 bg-bg2 p-5">
                  <PackPreview pack={pack} name={name} photoURL={photo} size={64} />
                  <div className="text-center">
                    <p className="font-syne text-sm font-semibold text-text">{pack.name}</p>
                    <p className="font-noto text-[11px] text-muted">
                      {o.creatorCopy ? "Your own pack" : o.edition ? `Edition #${o.edition.toLocaleString()}` : "Owned"}
                      {packVaulted(pack, now) && " · vaulted"}
                    </p>
                  </div>
                  <WearButtons pack={pack} busy={busy} wearing={wearing} onEquip={handleEquip} />
                </div>
              );
            })}
          </div>
        </section>
      )}

      {vaulted.length > 0 && (
        <section className="mt-12">
          <h2 className="flex items-center gap-2 font-cinzel text-2xl text-text"><Archive className="h-5 w-5 text-muted" /> The vault</h2>
          <p className="mt-1 font-noto text-sm text-muted">Limited packs that have left the store. Only the people who got them wear them now.</p>
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {vaulted.map((pack) => (
              <div key={pack.id} className="rounded-2xl border border-dashed border-bg4 bg-bg2 p-5 text-center opacity-80">
                <PackPreview pack={pack} name={pack.name} size={56} />
                <p className="mt-3 font-noto text-xs text-muted">{(sold[pack.id] ?? 0).toLocaleString()} people own this.</p>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="mt-12">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 font-cinzel text-2xl text-text"><Paintbrush className="h-5 w-5 text-gold" /> Made by creators</h2>
            <p className="mt-1 font-noto text-sm text-muted">Packs built by ÍléOtaku creators. Every one costs the same; creators earn from each sale.</p>
          </div>
          <Link href="/packs/create" className="btn-ghost text-sm"><Paintbrush className="h-4 w-4" /> Make a pack</Link>
        </div>
        {community.length === 0 ? (
          <p className="mt-6 rounded-2xl border border-dashed border-bg4 p-8 text-center font-noto text-sm text-muted">
            No creator packs yet. Be the first: monetised creators can <Link href="/packs/create" className="text-gold underline">build one</Link>.
          </p>
        ) : (
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {community.map((pack) => (
              <div key={pack.id} className="flex flex-col gap-4 rounded-2xl border border-bg4 bg-bg2 p-5">
                <PackPreview pack={pack} name={name} photoURL={photo} size={64} />
                <div className="text-center">
                  <p className="font-syne text-sm font-semibold text-text">{pack.name}</p>
                  <p className="font-noto text-[11px] text-muted">by {pack.creatorName ?? "a creator"} · {STYLE_LABELS[pack.items.name.style]} name · {STYLE_LABELS[pack.items.aura.motion]} aura</p>
                  {pack.tagline && <p className="mt-1 font-noto text-xs text-text/75">{pack.tagline}</p>}
                </div>
                <div className="mt-auto flex justify-center"><BuyButton pack={pack} /></div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function WearButtons({ pack, busy, wearing, onEquip }: {
  pack: FlairPack;
  busy: string | null;
  wearing: (pack: FlairPack, slot: PackSlot) => boolean;
  onEquip: (pack: FlairPack | null, slot: PackSlot | "all", key: string) => void;
}) {
  const allOn = PACK_SLOTS.every((s) => wearing(pack, s));
  return (
    <div className="flex flex-wrap justify-center gap-1.5">
      {allOn ? (
        <button type="button" disabled={busy !== null} onClick={() => onEquip(null, "all", `${pack.id}-off`)} className="btn-ghost px-3 py-1.5 text-xs">
          {busy === `${pack.id}-off` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Take off
        </button>
      ) : (
        <button type="button" disabled={busy !== null} onClick={() => onEquip(pack, "all", `${pack.id}-all`)} className="btn-gold px-3 py-1.5 text-xs">
          {busy === `${pack.id}-all` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />} Wear all
        </button>
      )}
      {PACK_SLOTS.map((slot) => {
        const on = wearing(pack, slot);
        return (
          <button key={slot} type="button" disabled={busy !== null}
            onClick={() => onEquip(on ? null : pack, slot, `${pack.id}-${slot}`)}
            className={`rounded-full border px-2.5 py-1 font-syne text-[11px] font-semibold transition ${on ? "border-gold bg-gold/15 text-text" : "border-bg4 text-muted hover:border-muted2"}`}
            aria-pressed={on}>
            {on && <Check className="mr-0.5 inline h-3 w-3" />}{SLOT_LABEL[slot]}
          </button>
        );
      })}
    </div>
  );
}
