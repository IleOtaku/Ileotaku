"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { Check, ExternalLink, Loader2 } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { loginHref } from "@/lib/authRedirect";
import { connectSpotify, isTrackSavedOnSpotify, saveTrackToSpotify, spotifyTrackUrl } from "@/lib/spotify";

/** Spotify's mark: a green disc with three sound arcs. */
export function SpotifyMark({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="12" fill="#1DB954" />
      <path d="M6.2 9.3c3.9-1.2 8.3-.8 11.6 1.1M6.8 12.4c3.2-.9 6.6-.6 9.4 1M7.4 15.3c2.5-.7 5-.5 7.2.8" stroke="#000" strokeWidth="1.6" strokeLinecap="round" fill="none" />
    </svg>
  );
}

/**
 * "Add to Spotify" for a sound recognised as a released song. Connected listeners save it to
 * their Liked Songs in one tap; anyone else gets the choice to connect Spotify or open the song
 * there (where Spotify's own + adds it). Spotify's Development Mode only lets a handful of
 * accounts connect, so opening the song is the path most listeners take until the app has
 * extended access.
 */
export default function AddToSpotifyButton({
  trackId,
  variant = "pill",
  className = "",
}: {
  trackId: string;
  variant?: "pill" | "overlay";
  className?: string;
}) {
  const router = useRouter();
  const { user, profile } = useAuth();
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const connected = !!profile?.spotifyConnected;

  useEffect(() => {
    if (!user || !connected) return;
    let active = true;
    void isTrackSavedOnSpotify(user.uid, trackId).then((saved) => active && saved && setState("saved"));
    return () => { active = false; };
  }, [user, connected, trackId]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: PointerEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [menuOpen]);

  async function add(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (state === "saved") { window.open(spotifyTrackUrl(trackId), "_blank", "noopener"); return; }
    if (!user || !connected) { setMenuOpen((v) => !v); return; }
    setState("saving");
    const result = await saveTrackToSpotify(user.uid, trackId);
    if (result === "saved") {
      setState("saved");
      toast.success("Added to your Liked Songs on Spotify");
      return;
    }
    setState("idle");
    if (result === "reconnect" || result === "not-connected") {
      setMenuOpen(true);
      toast("Reconnect Spotify so we can save songs for you.");
    } else toast.error("Spotify didn't respond. Try again.");
  }

  function connect() {
    if (!user) { router.push(loginHref(window.location.pathname)); return; }
    try { connectSpotify(user.uid); } catch (err) { toast.error(err instanceof Error ? err.message : "Spotify isn't available."); }
  }

  const base = variant === "overlay"
    ? "bg-black/45 text-white backdrop-blur hover:bg-black/60"
    : "border border-bg4 bg-bg2 text-text hover:border-[#1DB954]/60";
  return (
    <div ref={menuRef} className={`relative inline-flex ${className}`} onPointerDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={add}
        disabled={state === "saving"}
        aria-label={state === "saved" ? "Saved on Spotify. Open in Spotify" : "Add to Spotify"}
        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-noto text-[11px] font-semibold ${base}`}
      >
        {state === "saving" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <SpotifyMark className="h-3.5 w-3.5" />}
        {state === "saved" ? <>Saved <Check className="h-3 w-3" /></> : "Add to Spotify"}
      </button>
      {menuOpen && (
        <div role="menu" className="absolute bottom-full left-0 z-40 mb-2 w-60 rounded-xl border border-bg4 bg-bg2 p-1.5 text-text shadow-xl">
          <button type="button" role="menuitem" onClick={connect} className="flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-bg3">
            <SpotifyMark className="mt-0.5 h-4 w-4 shrink-0" />
            <span><span className="block font-noto text-xs font-semibold">{connected ? "Reconnect Spotify" : "Connect Spotify"}</span>
              <span className="block font-noto text-[11px] text-muted">Save songs to your Liked Songs in one tap</span></span>
          </button>
          <a role="menuitem" href={spotifyTrackUrl(trackId)} target="_blank" rel="noopener noreferrer" onClick={() => setMenuOpen(false)}
            className="flex w-full items-start gap-2 rounded-lg px-2.5 py-2 hover:bg-bg3">
            <ExternalLink className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
            <span><span className="block font-noto text-xs font-semibold">Open in Spotify</span>
              <span className="block font-noto text-[11px] text-muted">Listen to the full song and add it there</span></span>
          </a>
        </div>
      )}
    </div>
  );
}
