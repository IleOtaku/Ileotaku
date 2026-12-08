"use client";

import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Eye, Image as ImageIcon, UserRound, X } from "lucide-react";
import { AvatarStoryViewer, useAvatarStories } from "@/components/stories/AvatarStories";
import { cn, initials, stringToColor } from "@/lib/utils";
import { AuraFrame } from "@/components/oba/AuraFrame";
import { useFlair } from "@/lib/flairClient";

export interface AvatarProps {
  /** Used (over displayName) to seed the fallback color when there's no photo, so the same
   * person's initials circle is always the same color everywhere, even across a rename. */
  uid?: string;
  photoURL?: string;
  displayName?: string;
  /** Pixel size of both the image and the fallback circle. */
  size?: number;
  className?: string;
  /** Navbar/menu avatars must never hijack their parent click. Elsewhere,
   * offer a clear story/photo/profile choice instead of opening a story. */
  storyInteraction?: "chooser" | "none";
  /** Set false where the parent already draws its own story ring (the stories bar), so the
   * avatar doesn't add a second one inside it. */
  storyRing?: boolean;
}

/** The one avatar this app renders anywhere a user/creator's picture shows up — a real photo
 * when they have one, else initials on a color generated from their uid (falling back to their
 * name, then a fixed "user" seed) so it's stable rather than random. Centralizing this ends the
 * drift of a dozen near-identical photoURL-or-initials blocks (Navbar, DM lists, comments, feed
 * cards, search results, admin tables, ...) each handling the no-photo case slightly differently.
 *
 * Universal profile-picture fix: a Google OAuth photoURL (lh3.googleusercontent.com) 404s/errors
 * without `referrerPolicy="no-referrer"` — Google's image CDN rejects the request entirely when
 * it sees a Referer header from a third-party origin, which every browser sends by default.
 * `crossOrigin="anonymous"` similarly avoids CORS failures on other externally-hosted photos
 * (this app's own Cloudinary uploads don't need it, but a photoURL can also be a raw Google/other
 * OAuth url that predates any Cloudinary migration). Explicit `width`/`height` in `style` (not
 * just the width/height attributes, which Tailwind's own classes can override) guarantees the
 * rendered box is actually `size` pixels regardless of what className brings in.
 *
 * A broken/404ing photoURL falls back to the initials circle (via `imgError` below) rather than
 * just hiding the <img> on error and leaving a blank circle-shaped hole — the same visual outcome
 * as never having had a photoURL at all, which is what a viewer actually wants to see. */
export function Avatar({ uid, photoURL, displayName, size = 36, className, storyInteraction = "chooser", storyRing = true }: AvatarProps) {
  const [imgError, setImgError] = useState(false);
  const [showStory, setShowStory] = useState(false);
  const [showActions, setShowActions] = useState(false);
  const [showPhoto, setShowPhoto] = useState(false);
  const stories = useAvatarStories(uid);
  // Oba members' avatars wear the aura they picked, and pack owners their pack aura, everywhere.
  const flair = useFlair(uid);
  const active = stories.length > 0;
  const aura = !!flair?.auraOn;
  // With an aura, the story ring goes outside the aura's own ring (on the frame) rather than on the
  // picture, where the two would sit on top of each other.
  const wrap = (node: ReactNode) => (aura && flair ? <AuraFrame flair={flair} size={size} storyRing={active && storyRing}>{node}</AuraFrame> : node);
  const ring = active && storyRing && !aura ? "ring-2 ring-gold ring-offset-2 ring-offset-bg" : "";
  const interactive = storyInteraction === "chooser" && !!uid && (active || !!photoURL);
  function openAvatarMenu(e: { preventDefault(): void; stopPropagation(): void }) {
    if (!interactive) return;
    e.preventDefault();
    e.stopPropagation();
    setShowActions(true);
  }
  const viewer = showStory && uid ? <AvatarStoryViewer uid={uid} onClose={() => setShowStory(false)} /> : null;
  const actions = typeof document !== "undefined" && (showActions || showPhoto) ? createPortal(
    <div className="fixed inset-0 z-[1250] flex items-center justify-center bg-black/80 px-4 backdrop-blur-md"
      role="dialog" aria-modal="true" aria-label={showPhoto ? "Profile photo" : "Choose profile action"}
      onClick={(event) => { event.stopPropagation(); setShowActions(false); setShowPhoto(false); }}>
      {showPhoto && photoURL ? (
        <div className="relative max-w-full" onClick={e => e.stopPropagation()}>
          <button type="button" aria-label="Close profile photo" onClick={() => { setShowPhoto(false); setShowActions(false); }}
            className="absolute -right-2 -top-12 rounded-full bg-white/10 p-2 text-white"><X className="h-5 w-5" /></button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photoURL} alt={displayName || "Profile photo"} className="max-h-[85dvh] max-w-[95vw] rounded-xl object-contain" />
        </div>
      ) : (
        <div className="w-full max-w-xs rounded-3xl border border-gold/20 bg-bg2 p-5 shadow-2xl"
          onClick={e => e.stopPropagation()}>
          <div className="mb-4 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate font-cinzel text-lg text-gold">{displayName || "Reader"}</p>
              <p className="font-noto text-xs text-muted">What would you like to see?</p>
            </div>
            <button type="button" onClick={() => setShowActions(false)} aria-label="Close" className="rounded-full p-1.5 text-muted hover:bg-bg3"><X className="h-4 w-4" /></button>
          </div>
          {active && <button type="button" onClick={() => { setShowActions(false); setShowStory(true); }}
            className="mb-2 flex w-full items-center gap-3 rounded-xl bg-bg3 p-3 text-left font-noto text-sm text-text hover:bg-gold/10"><Eye className="h-4 w-4 text-gold" /> View story</button>}
          {photoURL && <button type="button" onClick={() => { setShowActions(false); setShowPhoto(true); }}
            className="mb-2 flex w-full items-center gap-3 rounded-xl bg-bg3 p-3 text-left font-noto text-sm text-text hover:bg-gold/10"><ImageIcon className="h-4 w-4 text-gold" /> View profile photo</button>}
          <Link href={`/profile/${encodeURIComponent(uid || "")}`} onClick={() => setShowActions(false)}
            className="flex w-full items-center gap-3 rounded-xl bg-bg3 p-3 text-left font-noto text-sm text-text hover:bg-gold/10"><UserRound className="h-4 w-4 text-gold" /> Visit profile</Link>
        </div>
      )}
    </div>, document.body,
  ) : null;
  const color = stringToColor(uid || displayName || "user");
  const text = initials(displayName || "U");

  if (photoURL && !imgError) {
    return (
      <>
      {wrap(
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={photoURL}
        alt={displayName || ""}
        width={size}
        height={size}
        referrerPolicy="no-referrer"
        crossOrigin="anonymous"
        className={cn("rounded-full object-cover shrink-0", ring, interactive && "cursor-pointer", className)}
        onClick={openAvatarMenu}
        role={interactive ? "button" : undefined}
        tabIndex={interactive ? 0 : undefined}
        onKeyDown={(e) => { if (interactive && (e.key === "Enter" || e.key === " ")) openAvatarMenu(e); }}
        style={{ width: size, height: size }}
        onError={() => setImgError(true)}
      />)}
      {viewer}
      {actions}
      </>
    );
  }

  return (
    <>
    {wrap(<div
      onClick={openAvatarMenu}
      role={interactive ? "button" : undefined}
      tabIndex={interactive ? 0 : undefined}
      onKeyDown={(e) => { if (interactive && (e.key === "Enter" || e.key === " ")) openAvatarMenu(e); }}
      className={cn("flex shrink-0 items-center justify-center rounded-full font-bold text-white", ring, interactive && "cursor-pointer", className)}
      style={{ width: size, height: size, background: color, fontSize: size * 0.35 }}
    >
      {text}
    </div>)}
    {viewer}
    {actions}
    </>
  );
}
