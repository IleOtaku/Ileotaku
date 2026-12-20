"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { BarChart3, BookOpenCheck, Clock3, Crown, Download, Gem, Image as ImageIcon, Mic, Palette, ShieldOff, Sparkles, Timer, Eye, Headphones, CalendarClock, Ghost } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { platinumActiveNow } from "@/lib/earlyAccess";
import { MEMBERSHIP_LIMITS, obaActiveNow } from "@/lib/oba";
import { usePlatinumCredits } from "@/lib/platinumCredits";
import FlairStudio from "@/components/oba/FlairStudio";

/**
 * The members hub: what your membership is, what's left this month, and every perk with a way to
 * use it right now. Oba members pick their flair here.
 */
export default function MembersHub() {
  const { user, profile, loading } = useAuth();
  const platinum = platinumActiveNow(profile);
  const oba = obaActiveNow(profile);
  const complimentary = platinum && (profile?.isFounder === true || profile?.isAdmin === true);
  const { credits } = usePlatinumCredits(profile);
  const limits = oba ? MEMBERSHIP_LIMITS.oba : MEMBERSHIP_LIMITS.platinum;

  if (loading) return <div className="mx-auto min-h-[60vh] max-w-5xl px-4 py-16" />;

  if (!user || !platinum) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-20 text-center">
        <Gem className="mx-auto h-10 w-10 text-plat" />
        <h1 className="mt-4 font-cinzel text-3xl text-text">The members hub</h1>
        <p className="mt-3 font-noto text-muted">
          Platinum and Oba members manage everything here: monthly chapter credits, early access, offline reading,
          premium covers and, for Oba, the flair that makes people look twice.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link href="/pricing" className="btn-gold">See Platinum</Link>
          <Link href="/pricing#oba" className="btn-ghost"><Crown className="h-4 w-4" /> Meet Oba</Link>
        </div>
      </div>
    );
  }

  const until = oba ? profile?.obaUntil : profile?.platinumUntil;
  const used = credits ? Math.min(credits.used, credits.allowance) : 0;
  const pct = credits && credits.allowance > 0 ? Math.round((used / credits.allowance) * 100) : 0;

  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <div className="relative overflow-hidden rounded-3xl border border-gold/30 bg-bg3 p-6 sm:p-8">
        <div className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-gold/10 blur-3xl" />
        <p className="font-syne text-xs uppercase tracking-[0.3em] text-muted">Your membership</p>
        <h1 className="mt-2 flex items-center gap-3 font-cinzel text-3xl font-bold sm:text-4xl">
          {oba ? <><Crown className="oba-crown h-8 w-8 text-gold" /><span className="oba-name oba-name-gold">Oba</span></> : <><Gem className="h-8 w-8 text-plat" /><span className="text-plat2">Platinum</span></>}
        </h1>
        <p className="mt-2 font-noto text-sm text-muted">
          {complimentary ? "Complimentary staff membership." : until ? `Paid through ${new Date(until).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}.` : null}
          {!complimentary && <> <Link href={oba ? "/pricing#oba" : "/pricing"} className="text-gold underline">Add time</Link></>}
        </p>

        {credits && (
          <div className="mt-6">
            <div className="flex items-baseline justify-between font-noto text-sm">
              <span className="text-text"><strong className="font-syne text-2xl">{credits.left.toLocaleString()}</strong> chapter credits left this month</span>
              <span className="text-muted">{used} / {credits.allowance} used</span>
            </div>
            <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-bg4">
              <div className="h-full rounded-full bg-gradient-to-r from-gold to-gold2 transition-all" style={{ width: `${pct}%` }} />
            </div>
            <p className="mt-1.5 font-noto text-xs text-muted">Credits refresh on the 1st. Chapters you unlock with them are yours for good, and your credits pay the creators you read.</p>
          </div>
        )}
      </div>

      {oba ? (
        <section className="mt-10">
          <h2 className="font-cinzel text-2xl text-text">Your flair</h2>
          <p className="mb-5 mt-1 font-noto text-sm text-muted">Pick how you show up. Changes appear for everyone right away.</p>
          <FlairStudio mode="own" />
        </section>
      ) : (
        <section className="mt-10 rounded-3xl border border-gold/30 bg-[radial-gradient(ellipse_at_top,rgba(212,168,67,0.16),transparent_70%)] p-6 text-center sm:p-8">
          <Crown className="oba-crown mx-auto h-8 w-8 text-gold" />
          <h2 className="mt-2 font-cinzel text-2xl"><span className="oba-name oba-name-gold">Want to be seen?</span></h2>
          <p className="mx-auto mt-2 max-w-xl font-noto text-sm text-muted">
            Oba is everything here plus {MEMBERSHIP_LIMITS.oba.credits.toLocaleString()} credits a month, an animated name,
            an aura around your picture, and an entrance when people open your profile.
          </p>
          <Link href="/pricing#oba" className="btn-gold mt-4 inline-flex">Try the effects</Link>
        </section>
      )}

      <section className="mt-10">
        <h2 className="mb-4 font-cinzel text-2xl text-text">Your perks</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Perk icon={<BookOpenCheck />} title={`${limits.credits.toLocaleString()} credits a month`} href="/explore" cta="Find something to read">
            Unlock premium chapters without spending coins.
          </Perk>
          <Perk icon={<Clock3 />} title="Early access" href="/explore" cta="Browse">
            Read new chapters before everyone else when creators release them early.
          </Perk>
          <Perk icon={<Download />} title="Offline library" href="/offline.html" cta="Open offline library">
            Download chapters and read them with no connection.
          </Perk>
          <Perk icon={<ShieldOff />} title="No ads, anywhere">
            No ads on any page or in the reader, for as long as you&apos;re a member.
          </Perk>
          <Perk icon={<Palette />} title="Reader themes" href="/explore" cta="Open a chapter">
            Midnight, Sakura, Matrix and more, from the reader&apos;s settings.
          </Perk>
          <Perk icon={<ImageIcon />} title="Every premium cover" href="/profile" cta="Tap your cover to change it">
            All premium profile covers are included while you&apos;re a member.
          </Perk>
          <Perk icon={<BarChart3 />} title="Reading stats" href="/profile" cta="See your stats">
            Your streaks, pages and favourite genres in detail.
          </Perk>
          <Perk icon={<Timer />} title={`${duration(limits.storySeconds)} stories`} href="/feed" cta="Post a story">
            Longer stories than free accounts ({MEMBERSHIP_LIMITS.free.storySeconds}s).
          </Perk>
          <Perk icon={<Mic />} title={`${duration(limits.voiceSeconds)} voice notes`} href="/messages" cta="Open messages">
            Say it all in one voice note.
          </Perk>
          <Perk icon={<Eye />} title="Who viewed your profile" href="/profile" cta="See your visitors">
            Names and times for everyone who stopped by your profile. Free accounts only see a count.
          </Perk>
          <Perk icon={<Headphones />} title="Listen mode" href="/classics" cta="Pick a book">
            Tap the headphones in any prose chapter to have it read aloud, at the speed you like.
          </Perk>
          <Perk icon={<CalendarClock />} title={`${limits.scheduled} scheduled messages`} href="/messages" cta="Open messages">
            Long-press Send in the app to schedule. Free accounts can have {MEMBERSHIP_LIMITS.free.scheduled} waiting.
          </Perk>
          <Perk icon={<Gem />} title="Flair packs" href="/packs" cta="Open the pack store">
            Limited packs like Christmas 2026, and packs made by creators. Yours to wear for good.
          </Perk>
          {oba && (
            <Perk icon={<Ghost />} title="Ghost mode" href="/profile" cta="Turn it on in Settings">
              Watch stories without appearing in anyone&apos;s viewer list.
            </Perk>
          )}
          {oba && (
            <Perk icon={<Sparkles />} title="Presence" cta="Preview above">
              Your animated name, aura, crown, profile entrance and live-comment arrivals.
            </Perk>
          )}
        </div>
      </section>
    </div>
  );
}

function duration(seconds: number): string {
  return seconds % 60 === 0 ? `${seconds / 60}-minute` : `${seconds}-second`;
}

function Perk({ icon, title, children, href, cta }: { icon: ReactNode; title: string; children: ReactNode; href?: string; cta?: string }) {
  return (
    <div className="flex flex-col rounded-2xl border border-bg4 bg-bg2 p-4">
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gold/15 text-gold [&>svg]:h-5 [&>svg]:w-5">{icon}</span>
      <p className="mt-3 font-syne text-sm font-semibold text-text">{title}</p>
      <p className="mt-1 flex-1 font-noto text-xs text-muted">{children}</p>
      {href && cta && <Link href={href} className="mt-3 font-syne text-xs font-semibold text-gold hover:underline">{cta} →</Link>}
    </div>
  );
}
