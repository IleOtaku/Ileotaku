"use client";

import { useEffect } from "react";
import { initAuthListener, useAuth } from "@/hooks/useAuth";
import { startNowPlayingSync } from "@/lib/nowPlaying";
import UsernamePrompt from "@/components/auth/UsernamePrompt";
import GlobalSpotifyPlayer from "@/components/spotify/GlobalSpotifyPlayer";

/** Boots the Firebase auth listener on the client so the Zustand auth store stays in sync app-wide. */
export default function AuthProvider({ children }: { children: React.ReactNode }) {
  const { user, profile } = useAuth();
  useEffect(() => {
    initAuthListener();
  }, []);

  // One owner-side poller on every ÍléOtaku route. Visitors subscribe to its public snapshot.
  useEffect(() => {
    if (!user || !profile?.spotifyConnected || profile.showNowPlaying === false) return;
    return startNowPlayingSync(user.uid);
  }, [user?.uid, profile?.spotifyConnected, profile?.showNowPlaying]);

  return <>{children}<UsernamePrompt /><GlobalSpotifyPlayer /></>;
}
