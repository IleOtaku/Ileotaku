"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { ArrowLeft, Bookmark, Link2, Loader2, Music2, Pause, Play } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { useAuth } from "@/hooks/useAuth";
import { loginHref } from "@/lib/authRedirect";
import { getPostVideoPoster } from "@/lib/feedMedia";
import { formatCount } from "@/lib/formatCount";
import { getFavoriteSoundIds, getPostsUsingSound, getSound, setSoundFavorite } from "@/lib/sounds";
import { getUserProfile } from "@/lib/firestore";
import { getUserProfileUrl } from "@/lib/utils";
import type { CreatorPost, Sound, UserProfile } from "@/types";

/** TikTok-style sound page: the sound, every post that uses it, and "Use this sound". */
export default function SoundPageClient({ soundId }: { soundId: string }) {
  const router = useRouter();
  const { user } = useAuth();
  const [sound, setSound] = useState<Sound | null | undefined>(undefined);
  const [uploader, setUploader] = useState<UserProfile | null>(null);
  const [posts, setPosts] = useState<CreatorPost[] | null>(null);
  const [favorite, setFavorite] = useState(false);
  const [favoritePending, setFavoritePending] = useState(false);
  const [playing, setPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    let active = true;
    void getSound(soundId).then((s) => {
      if (!active) return;
      setSound(s);
      if (s?.uploadedBy) void getUserProfile(s.uploadedBy).then((u) => active && setUploader(u)).catch(() => {});
    });
    void getPostsUsingSound(soundId).then((p) => active && setPosts(p));
    return () => { active = false; };
  }, [soundId]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    void getFavoriteSoundIds(user.uid).then((ids) => active && setFavorite(ids.includes(soundId)));
    return () => { active = false; };
  }, [user, soundId]);

  function togglePreview() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) void audio.play().then(() => setPlaying(true)).catch(() => toast.error("This sound can't be played right now."));
    else { audio.pause(); setPlaying(false); }
  }

  async function toggleFavorite() {
    if (!user) { router.push(loginHref(`/sound/${soundId}`)); return; }
    setFavoritePending(true);
    try {
      await setSoundFavorite(user.uid, soundId, !favorite);
      setFavorite(!favorite);
      toast.success(favorite ? "Removed from Favourites" : "Added to Favourites");
    } catch {
      toast.error("Couldn't update Favourites.");
    } finally {
      setFavoritePending(false);
    }
  }

  function useSound() {
    const target = `/feed?create=1&sound=${encodeURIComponent(soundId)}`;
    router.push(user ? target : loginHref(target));
  }

  if (sound === undefined) {
    return <div className="flex min-h-[60vh] items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-gold" /></div>;
  }
  if (sound === null) {
    return (
      <div className="mx-auto max-w-md px-6 py-24 text-center">
        <Music2 className="mx-auto mb-3 h-8 w-8 text-muted" />
        <h1 className="font-cinzel text-xl">This sound isn&apos;t available</h1>
        <Link href="/feed" className="btn-primary mt-6 inline-flex">Back to the feed</Link>
      </div>
    );
  }

  const useCount = Math.max(sound.usageCount ?? 0, posts?.length ?? 0);

  return (
    <div className="mx-auto max-w-3xl pb-28">
      <div className="sticky top-0 z-10 flex items-center gap-3 bg-bg/90 px-4 py-3 backdrop-blur">
        <button type="button" onClick={() => router.back()} aria-label="Back" className="rounded-full p-1.5 hover:bg-bg3"><ArrowLeft className="h-5 w-5" /></button>
        <span className="font-syne text-sm font-semibold">Sound</span>
      </div>

      <div className="flex gap-4 px-4 pt-2">
        <button
          type="button"
          onClick={togglePreview}
          aria-label={playing ? "Pause sound" : "Play sound"}
          className="relative flex h-28 w-28 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[conic-gradient(from_0deg,#141414,#2c2c2c,#141414,#2c2c2c,#141414)]"
        >
          <span className="animate-[spin_5s_linear_infinite]" style={{ animationPlayState: playing ? "running" : "paused" }}>
            <Avatar uid={sound.uploadedBy} photoURL={uploader?.photoURL} displayName={sound.uploaderName} size={56} />
          </span>
          <span className="absolute inset-0 flex items-center justify-center bg-black/25">
            {playing ? <Pause className="h-8 w-8 fill-white text-white" /> : <Play className="ml-1 h-8 w-8 fill-white text-white" />}
          </span>
        </button>
        <audio ref={audioRef} src={sound.url} preload="none" onEnded={() => setPlaying(false)} />
        <div className="min-w-0 flex-1">
          <h1 className="line-clamp-2 font-syne text-lg font-bold leading-snug">{sound.title}</h1>
          <Link href={getUserProfileUrl({ uid: sound.uploadedBy, isCreator: uploader?.isCreator ?? true, handle: uploader?.handle ?? sound.uploaderHandle })} className="mt-1 block truncate font-noto text-sm text-muted hover:text-text">
            @{sound.uploaderHandle || sound.uploaderName}
          </Link>
          <p className="mt-1 font-noto text-xs text-muted">{formatCount(useCount)} {useCount === 1 ? "post" : "posts"}</p>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={toggleFavorite} disabled={favoritePending} aria-pressed={favorite}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-noto text-xs font-semibold ${favorite ? "border-gold/50 text-gold" : "border-bg4 text-text"}`}>
              <Bookmark className={`h-3.5 w-3.5 ${favorite ? "fill-gold" : ""}`} /> {favorite ? "Favourited" : "Add to Favourites"}
            </button>
            <button type="button" aria-label="Copy link to this sound"
              onClick={() => void navigator.clipboard.writeText(window.location.href).then(() => toast.success("Link copied")).catch(() => toast.error("Couldn't copy link."))}
              className="inline-flex items-center rounded-lg border border-bg4 px-2.5 py-1.5"><Link2 className="h-3.5 w-3.5" /></button>
          </div>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-3 gap-0.5 px-0.5">
        {posts === null
          ? Array.from({ length: 6 }, (_, i) => <div key={i} className="aspect-[3/4] animate-pulse bg-bg3" />)
          : posts.map((p) => {
              const thumb = p.videoUrl ? getPostVideoPoster(p) : p.attachments?.[0];
              return (
                <Link key={p.id} href={`/feed/${p.id}`} className="relative block aspect-[3/4] overflow-hidden bg-bg3">
                  {thumb ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={thumb} alt="" className="h-full w-full object-cover" loading="lazy" />
                  ) : (
                    <span className="flex h-full items-center justify-center p-2 text-center font-noto text-[11px] text-muted line-clamp-4">{p.content}</span>
                  )}
                  {p.id === sound.postId && (
                    <span className="absolute left-1 top-1 rounded bg-clay px-1.5 py-0.5 font-syne text-[10px] font-semibold text-white">Original</span>
                  )}
                  <span className="absolute bottom-1 left-1 flex items-center gap-0.5 font-noto text-[11px] font-semibold text-white drop-shadow">
                    <Play className="h-3 w-3 fill-white" /> {formatCount(p.viewCount)}
                  </span>
                </Link>
              );
            })}
      </div>
      {posts?.length === 0 && <p className="px-4 py-10 text-center font-noto text-sm text-muted">No posts use this sound yet. Be the first.</p>}

      <div className="fixed inset-x-0 bottom-0 z-20 bg-gradient-to-t from-bg via-bg/95 to-transparent px-4 pb-5 pt-6">
        <button type="button" onClick={useSound} className="btn-primary mx-auto flex w-full max-w-md items-center justify-center gap-2">
          <Music2 className="h-4 w-4" /> Use this sound
        </button>
      </div>
    </div>
  );
}
