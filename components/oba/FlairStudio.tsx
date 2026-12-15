"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import toast from "react-hot-toast";
import { Loader2, Play, Save } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { saveFlair, useFlair } from "@/lib/flairClient";
import {
  ACCENTS, AURAS, DEFAULT_FLAIR, ENTRANCES, NAME_EFFECTS,
  type AuraEffect, type EntranceEffect, type FlairRecord, type NameEffect,
} from "@/lib/oba";
import { resolveFlair } from "@/lib/packs";
import { FxSprite } from "./FxSprite";
import { AuraFrame } from "./AuraFrame";
import { previewEntrance } from "./ObaFx";

type Choice = Pick<FlairRecord, "name" | "aura" | "entrance" | "accent">;

/**
 * Pick and preview Oba flair. `mode="demo"` (pricing page) lets anyone play with every effect on
 * their own name; `mode="own"` (members hub) saves the choice through app/api/oba/flair.
 */
export default function FlairStudio({ mode }: { mode: "demo" | "own" }) {
  const { user, profile } = useAuth();
  const mine = useFlair(mode === "own" ? user?.uid : null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [saving, setSaving] = useState(false);
  const current: Choice = choice ?? (mine ? { name: mine.name, aura: mine.aura, entrance: mine.entrance, accent: mine.accent } : DEFAULT_FLAIR);
  const set = (patch: Partial<Choice>) => setChoice({ ...current, ...patch });
  const name = profile?.displayName || "Your name";
  const photo = profile?.photoURL ?? null;
  const dirty = mode === "own" && choice !== null && (!mine || (["name", "aura", "entrance", "accent"] as const).some((k) => choice[k] !== mine[k]));

  async function handleSave() {
    setSaving(true);
    // Only what changed: a pack item worn in an untouched slot stays on.
    const changed = mine
      ? Object.fromEntries((["name", "aura", "entrance", "accent"] as const).filter((k) => current[k] !== mine[k]).map((k) => [k, current[k]]))
      : current;
    const result = await saveFlair(changed);
    setSaving(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    setChoice(null);
    toast.success("Flair saved. Everyone sees it now. 👑");
  }

  const previewRecord: FlairRecord = { uid: user?.uid ?? "preview", until: "9999-12-31T00:00:00.000Z", ...current };

  return (
    <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
      <div className="flex flex-col items-center justify-center gap-4 rounded-3xl border border-gold/25 p-8 text-center"
        style={{ background: `radial-gradient(circle at 50% 35%, ${current.accent}33, transparent 70%)` }}>
        <AuraFrame flair={current} size={104}>
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photo} alt="" referrerPolicy="no-referrer" className="rounded-full object-cover" style={{ width: 104, height: 104 }} />
          ) : (
            <div className="flex items-center justify-center rounded-full bg-bg3 font-cinzel text-4xl text-gold" style={{ width: 104, height: 104 }}>
              {name.trim()[0]?.toUpperCase() ?? "O"}
            </div>
          )}
        </AuraFrame>
        <p className="max-w-full truncate font-cinzel text-2xl font-bold">
          <span className={`oba-name oba-name-${current.name}`} style={{ "--oba-accent": current.accent } as CSSProperties}>{name}</span>
        </p>
        <p className="font-noto text-xs text-muted">This is how your name and picture look everywhere: feed, comments, DMs, search.</p>
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" onClick={() => { const r = resolveFlair(previewRecord); if (r) previewEntrance(r, name, photo); }} className="btn-ghost text-sm">
            <Play className="h-4 w-4" /> Preview entrance
          </button>
          {mode === "own" && (
            <button type="button" onClick={handleSave} disabled={!dirty || saving} className="btn-gold text-sm">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save flair
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-5">
        <Section title="Name effect">
          {NAME_EFFECTS.map((e) => (
            <Chip key={e.id} active={current.name === e.id} onClick={() => set({ name: e.id as NameEffect })} hint={e.hint}>
              <span className={`oba-name oba-name-${e.id}`} style={{ "--oba-accent": current.accent } as CSSProperties}>{e.label}</span>
            </Chip>
          ))}
        </Section>
        <Section title="Aura">
          {AURAS.map((a) => (
            <Chip key={a.id} active={current.aura === a.id} onClick={() => set({ aura: a.id as AuraEffect })} hint={a.hint}>
              <span className="mr-1 inline-flex align-middle">
                <AuraFrame flair={{ aura: a.id as AuraEffect, accent: current.accent }} size={18}>
                  <span className="block rounded-full bg-bg4" style={{ width: 18, height: 18 }} />
                </AuraFrame>
              </span>
              {a.label}
            </Chip>
          ))}
        </Section>
        <Section title="Entrance">
          {ENTRANCES.map((e) => (
            <Chip key={e.id} active={current.entrance === e.id} onClick={() => set({ entrance: e.id as EntranceEffect })} hint={e.hint}>
              <FxSprite token={e.sprite} accent={current.accent} size={20} /> {e.label}
            </Chip>
          ))}
        </Section>
        <Section title="Accent colour">
          {ACCENTS.map((c) => (
            <button key={c} type="button" aria-label={`Accent ${c}`} onClick={() => set({ accent: c })}
              className={`h-8 w-8 rounded-full ring-2 ring-offset-2 ring-offset-bg transition ${current.accent === c ? "ring-white" : "ring-transparent hover:ring-white/40"}`}
              style={{ background: c }} />
          ))}
        </Section>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-2 font-syne text-xs font-semibold uppercase tracking-wide text-muted">{title}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

function Chip({ active, onClick, hint, children }: { active: boolean; onClick: () => void; hint: string; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} title={hint}
      className={`rounded-full border px-3 py-1.5 font-syne text-sm font-semibold transition ${active ? "border-gold bg-gold/15 text-text" : "border-bg4 bg-bg3 text-muted hover:border-muted2"}`}>
      {children}
    </button>
  );
}
