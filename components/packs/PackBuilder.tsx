"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { collection, getDocs, query, where } from "firebase/firestore";
import { ArrowLeft, Loader2, Paintbrush, Send, X } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { db } from "@/lib/firebase";
import { submitPack } from "@/lib/packsClient";
import {
  CREATOR_AURA_MOTIONS, CREATOR_ENTRANCE_STYLES, CREATOR_NAME_STYLES, CREATOR_PACK_PRICE_COINS, STYLE_LABELS,
  validCreatorPackDraft, type FlairPack, type PackAuraMotion, type PackEntranceStyle, type PackNameStyle,
} from "@/lib/packs";
import { CREATOR_SPLITS } from "@/lib/earningsConfig";
import PackPreview from "./PackPreview";
import { FxSprite } from "@/components/oba/FxSprite";
import { CREATOR_FX_SPRITES, FX_SPRITES } from "@/lib/fxArt";

const SWATCHES = ["#ff3b3b", "#ff8a3d", "#ffd76a", "#2ecc71", "#3fe0b0", "#4da3ff", "#9b6bff", "#ff6bd6", "#ffffff", "#c9d6e8"];

interface Mine { id: string; name: string; status: string; rejectionReason?: string; sales?: number; priceCoins?: number }

/**
 * Monetised creators build a flair pack, see it live on their own name, and send it for review.
 * It sells at the standard price; the creator earns their share of every sale.
 */
export default function PackBuilder() {
  const { user, profile } = useAuth();
  const [name, setName] = useState("");
  const [tagline, setTagline] = useState("");
  const [nameLabel, setNameLabel] = useState("");
  const [nameStyle, setNameStyle] = useState<PackNameStyle>("flow");
  const [nameColors, setNameColors] = useState<string[]>(["#9b6bff", "#4da3ff", "#3fe0b0"]);
  const [auraLabel, setAuraLabel] = useState("");
  const [ring, setRing] = useState<string[]>(["#9b6bff", "#3fe0b0"]);
  const [particles, setParticles] = useState<string[]>(["sparkle", "blossom"]);
  const [motion, setMotion] = useState<PackAuraMotion>("orbit");
  const [entLabel, setEntLabel] = useState("");
  const [entStyle, setEntStyle] = useState<PackEntranceStyle>("burst");
  const [entEmojis, setEntEmojis] = useState<string[]>(["sparkle", "petal", "star"]);
  const [banner, setBanner] = useState("");
  const [sending, setSending] = useState(false);
  const [mine, setMine] = useState<Mine[]>([]);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!user) return;
    getDocs(query(collection(db, "flairPacks"), where("creatorUid", "==", user.uid)))
      .then((snap) => setMine(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Mine, "id">) }))))
      .catch(() => setMine([]));
  }, [user, reload]);

  const draft = {
    name, tagline,
    items: {
      name: { label: nameLabel, style: nameStyle, colors: nameColors },
      aura: { label: auraLabel, ring, particles, motion },
      entrance: { label: entLabel, style: entStyle, emojis: entEmojis, banner },
    },
  };
  const preview: FlairPack = {
    id: "draft", name: name || "Your pack", tagline, official: false, priceCoins: CREATOR_PACK_PRICE_COINS, accent: nameColors[0],
    items: {
      name: { label: nameLabel || "Name", style: nameStyle, colors: nameColors },
      aura: { label: auraLabel || "Aura", ring, particles: particles.length ? particles : ["sparkle"], motion },
      entrance: { label: entLabel || "Preview entrance", style: entStyle, emojis: entEmojis.length ? entEmojis : ["sparkle"], ...(banner ? { banner } : {}) },
    },
  };

  async function handleSubmit() {
    const checked = validCreatorPackDraft(draft);
    if (!checked.ok) { toast.error(checked.message); return; }
    setSending(true);
    const result = await submitPack(checked.draft);
    setSending(false);
    if (!result.ok) { toast.error(result.message); return; }
    toast.success("Sent for review. We'll let you know when it's live.");
    setReload((n) => n + 1);
  }

  if (!user) {
    return <div className="mx-auto max-w-xl px-4 py-20 text-center font-noto text-muted">Sign in to build a pack.</div>;
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <Link href="/packs" className="inline-flex items-center gap-1 font-noto text-sm text-muted hover:text-text"><ArrowLeft className="h-4 w-4" /> Packs</Link>
      <h1 className="mt-3 flex items-center gap-2 font-cinzel text-3xl text-text"><Paintbrush className="h-6 w-6 text-gold" /> Make a flair pack</h1>
      <p className="mt-2 max-w-3xl font-noto text-sm text-muted">
        Design a name effect, an aura and an entrance. Platinum and Oba members buy it for {CREATOR_PACK_PRICE_COINS.toLocaleString()} coins, the same as every creator pack,
        and you earn {Math.round(CREATOR_SPLITS.flairPackSales * 100)}% of each sale after VAT and fees. Selling packs is for monetised creators; every pack is checked before it goes on sale.
      </p>

      <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-6">
          <Card title="The pack">
            <Text label="Pack name" value={name} onChange={setName} max={40} placeholder="Midnight Bloom" />
            <Text label="One line about it (optional)" value={tagline} onChange={setTagline} max={120} placeholder="Purple petals for the night readers." />
          </Card>

          <Card title="Name effect">
            <Text label="Title" value={nameLabel} onChange={setNameLabel} max={24} placeholder="Violet Flow" />
            <Choices label="Style" options={CREATOR_NAME_STYLES} value={nameStyle} onChange={(v) => setNameStyle(v as PackNameStyle)} />
            <Colours label="Colours (2 to 4)" value={nameColors} onChange={setNameColors} min={2} max={4} />
          </Card>

          <Card title="Aura">
            <Text label="Title" value={auraLabel} onChange={setAuraLabel} max={24} placeholder="Night Petals" />
            <Colours label="Ring colours (2)" value={ring} onChange={setRing} min={2} max={2} />
            <Shapes label="Particles (1 to 4 shapes)" value={particles} onChange={setParticles} max={4} accent={ring[0]} second={ring[1]} />
            <Choices label="Motion" options={CREATOR_AURA_MOTIONS} value={motion} onChange={(v) => setMotion(v as PackAuraMotion)} />
          </Card>

          <Card title="Entrance">
            <Text label="Title" value={entLabel} onChange={setEntLabel} max={24} placeholder="Bloom Burst" />
            <Choices label="Style" options={CREATOR_ENTRANCE_STYLES} value={entStyle} onChange={(v) => setEntStyle(v as PackEntranceStyle)} />
            <Shapes label="Shapes (1 to 5)" value={entEmojis} onChange={setEntEmojis} max={5} accent={ring[0]} second={ring[1]} />
            <Text label="Banner (optional)" value={banner} onChange={setBanner} max={40} placeholder="The night has arrived" />
          </Card>
        </div>

        <div className="flex flex-col gap-6 lg:sticky lg:top-24 lg:self-start">
          <div className="rounded-3xl border border-gold/25 p-8" style={{ background: `radial-gradient(circle at 50% 35%, ${nameColors[0]}33, transparent 70%)` }}>
            <PackPreview pack={preview} name={profile?.displayName || "Your name"} photoURL={profile?.photoURL} size={104} />
          </div>
          <button type="button" onClick={handleSubmit} disabled={sending} className="btn-gold justify-center">
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send for review
          </button>

          {mine.length > 0 && (
            <div className="rounded-2xl border border-bg4 bg-bg2 p-4">
              <p className="font-syne text-xs font-semibold uppercase tracking-wide text-muted">Your packs</p>
              <ul className="mt-2 flex flex-col gap-2">
                {mine.map((p) => (
                  <li key={p.id} className="font-noto text-sm">
                    <span className="text-text">{p.name}</span>{" "}
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      p.status === "approved" ? "bg-green/15 text-green2" : p.status === "rejected" ? "bg-red-500/15 text-red-400" : "bg-bg4 text-muted"}`}>
                      {p.status === "approved" ? "on sale" : p.status}
                    </span>
                    {p.status === "approved" && <span className="ml-1 text-xs text-muted">{p.sales ?? 0} sold · {(p.priceCoins ?? CREATOR_PACK_PRICE_COINS).toLocaleString()} coins</span>}
                    {p.status === "rejected" && p.rejectionReason && <p className="text-xs text-muted">{p.rejectionReason}</p>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
      <h2 className="mb-3 font-syne text-sm font-semibold uppercase tracking-wide text-gold">{title}</h2>
      <div className="flex flex-col gap-4">{children}</div>
    </section>
  );
}

function Text({ label, value, onChange, max, placeholder }: { label: string; value: string; onChange: (v: string) => void; max: number; placeholder?: string }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="font-noto text-xs text-muted">{label}</span>
      <input value={value} maxLength={max} placeholder={placeholder} onChange={(e) => onChange(e.target.value)}
        className="rounded-xl border border-bg4 bg-bg3 px-3 py-2 font-noto text-sm text-text outline-none focus:border-gold" />
    </label>
  );
}

function Choices({ label, options, value, onChange }: { label: string; options: readonly string[]; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <p className="mb-1 font-noto text-xs text-muted">{label}</p>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button key={o} type="button" onClick={() => onChange(o)} aria-pressed={value === o}
            className={`rounded-full border px-3 py-1.5 font-syne text-sm font-semibold transition ${value === o ? "border-gold bg-gold/15 text-text" : "border-bg4 bg-bg3 text-muted hover:border-muted2"}`}>
            {STYLE_LABELS[o] ?? o}
          </button>
        ))}
      </div>
    </div>
  );
}

function Colours({ label, value, onChange, min, max }: { label: string; value: string[]; onChange: (v: string[]) => void; min: number; max: number }) {
  const [active, setActive] = useState(0);
  const setAt = (i: number, c: string) => onChange(value.map((v, j) => (j === i ? c : v)));
  return (
    <div>
      <p className="mb-1 font-noto text-xs text-muted">{label}</p>
      <div className="flex flex-wrap items-center gap-2">
        {value.map((c, i) => (
          <span key={i} className="relative">
            <button type="button" onClick={() => setActive(i)} aria-label={`Colour ${i + 1}`}
              className={`h-9 w-9 rounded-full ring-2 ring-offset-2 ring-offset-bg2 ${active === i ? "ring-white" : "ring-transparent"}`} style={{ background: c }} />
            {value.length > min && (
              <button type="button" aria-label="Remove colour" onClick={() => { onChange(value.filter((_, j) => j !== i)); setActive(0); }}
                className="absolute -right-1 -top-1 rounded-full bg-bg4 p-0.5 text-muted"><X className="h-3 w-3" /></button>
            )}
          </span>
        ))}
        {value.length < max && (
          <button type="button" onClick={() => { onChange([...value, "#ffffff"]); setActive(value.length); }} className="h-9 rounded-full border border-dashed border-bg4 px-3 font-noto text-xs text-muted">+ colour</button>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {SWATCHES.map((c) => (
          <button key={c} type="button" aria-label={`Use ${c}`} onClick={() => setAt(active, c)} className="h-6 w-6 rounded-full border border-white/10" style={{ background: c }} />
        ))}
        <input type="color" aria-label="Any colour" value={value[active] ?? "#ffffff"} onChange={(e) => setAt(active, e.target.value)} className="h-7 w-9 cursor-pointer rounded bg-transparent" />
      </div>
    </div>
  );
}

/** Pick shapes from Ileotaku's own art (lib/fxArt.ts). Tap a chosen one to remove it. */
function Shapes({ label, value, onChange, max, accent, second }: { label: string; value: string[]; onChange: (v: string[]) => void; max: number; accent?: string; second?: string }) {
  const add = (id: string) => {
    if (value.length >= max) { toast.error(`Up to ${max}.`); return; }
    onChange([...value, id]);
  };
  return (
    <div>
      <p className="mb-1 font-noto text-xs text-muted">{label}</p>
      <div className="flex min-h-[40px] flex-wrap items-center gap-1.5">
        {value.map((id, i) => (
          <button key={`${id}-${i}`} type="button" onClick={() => onChange(value.filter((_, j) => j !== i))} title={`Remove ${FX_SPRITES[id]?.label ?? "shape"}`}
            aria-label={`Remove ${FX_SPRITES[id]?.label ?? "shape"}`}
            className="rounded-xl border border-gold/40 bg-gold/10 p-1.5"><FxSprite token={id} accent={accent} second={second} size={24} /></button>
        ))}
        {!value.length && <span className="font-noto text-xs text-muted">Pick at least one below.</span>}
      </div>
      {value.length < max && (
        <div className="mt-2 flex flex-wrap gap-1">
          {CREATOR_FX_SPRITES.map((id) => (
            <button key={id} type="button" onClick={() => add(id)} title={FX_SPRITES[id].label} aria-label={`Add ${FX_SPRITES[id].label}`}
              className="rounded-lg p-1.5 hover:bg-bg4"><FxSprite token={id} accent={accent} second={second} size={22} /></button>
          ))}
        </div>
      )}
    </div>
  );
}
