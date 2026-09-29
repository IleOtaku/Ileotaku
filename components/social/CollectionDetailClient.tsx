"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import toast from "react-hot-toast";
import { ArrowLeft, GripVertical, Loader2, Lock, Users } from "lucide-react";
import { Skeleton } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import {
  followCollection,
  getCollection,
  isFollowingCollection,
  reorderCollection,
  subscribeToCollectionFollowerCount,
  unfollowCollection,
} from "@/lib/collections";
import { useMangaSummaries } from "@/hooks/useMangaSummaries";
import { proxyImg } from "@/lib/manga-api";
import type { Collection } from "@/types";

export interface CollectionDetailClientProps {
  collectionId: string;
}

/** Missing Features sprint, Part 2 — public collection landing page. The owner can drag-reorder
 * works by their grip handle (native HTML5 drag events — no extra dependency, matching this
 * codebase's "pure CSS/no library" preference elsewhere); any signed-in viewer of a PUBLIC
 * collection can Follow it. */
export default function CollectionDetailClient({ collectionId }: CollectionDetailClientProps) {
  const { user } = useAuth();
  const [collectionDoc, setCollectionDoc] = useState<Collection | null | undefined>(undefined);
  const [order, setOrder] = useState<string[]>([]);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [following, setFollowing] = useState(false);
  const [followerCount, setFollowerCount] = useState(0);
  const [savingOrder, setSavingOrder] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getCollection(collectionId).then((c) => {
      if (cancelled) return;
      setCollectionDoc(c);
      setOrder(c?.workIds ?? []);
    });
    return () => {
      cancelled = true;
    };
  }, [collectionId]);

  useEffect(() => subscribeToCollectionFollowerCount(collectionId, setFollowerCount), [collectionId]);

  useEffect(() => {
    if (!user) {
      setFollowing(false);
      return;
    }
    isFollowingCollection(collectionId, user.uid).then(setFollowing);
  }, [collectionId, user]);

  const { items, loading } = useMangaSummaries(order);
  const isOwner = !!user && !!collectionDoc && user.uid === collectionDoc.uid;

  if (collectionDoc === null) notFound();

  async function toggleFollow() {
    if (!user) return;
    const was = following;
    setFollowing(!was);
    try {
      if (was) await unfollowCollection(collectionId, user.uid);
      else await followCollection(collectionId, user.uid);
    } catch {
      setFollowing(was);
      toast.error("Couldn't update that follow.");
    }
  }

  function handleDrop(targetIndex: number) {
    if (dragIndex === null || dragIndex === targetIndex) return;
    setOrder((prev) => {
      const next = [...prev];
      const [moved] = next.splice(dragIndex, 1);
      next.splice(targetIndex, 0, moved);
      persistOrder(next);
      return next;
    });
    setDragIndex(null);
  }

  async function persistOrder(next: string[]) {
    setSavingOrder(true);
    try {
      await reorderCollection(collectionId, next);
    } catch {
      toast.error("Couldn't save that order.");
    } finally {
      setSavingOrder(false);
    }
  }

  if (collectionDoc === undefined) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8">
        <Skeleton className="h-8 w-1/3" />
        <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="aspect-[3/4] rounded-xl" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <Link href="/profile" className="mb-4 flex items-center gap-1.5 font-noto text-sm text-muted hover:text-text">
        <ArrowLeft className="h-4 w-4" /> Back to profile
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 font-cinzel text-2xl text-gold">
            {collectionDoc!.name}
            {!collectionDoc!.isPublic && <Lock className="h-5 w-5 text-muted" />}
          </h1>
          {collectionDoc!.description && <p className="mt-1 font-noto text-sm text-muted">{collectionDoc!.description}</p>}
          <p className="mt-1 flex items-center gap-1.5 font-noto text-xs text-muted">
            {order.length} work{order.length === 1 ? "" : "s"}
            {followerCount > 0 && (
              <>
                <Users className="h-3 w-3" /> {followerCount} follower{followerCount === 1 ? "" : "s"}
              </>
            )}
          </p>
        </div>
        {collectionDoc!.isPublic && user && !isOwner && (
          <button
            type="button"
            onClick={toggleFollow}
            className={`shrink-0 rounded-full px-4 py-2 font-syne text-xs font-semibold transition-colors ${
              following ? "border border-bg4 text-muted hover:border-clay hover:text-clay" : "bg-clay text-ivory hover:bg-clay2"
            }`}
          >
            {following ? "Following" : "Follow Collection"}
          </button>
        )}
      </div>

      {isOwner && order.length > 1 && (
        <p className="mt-4 font-noto text-xs text-muted">Drag the grip handle to reorder. {savingOrder && "Saving…"}</p>
      )}

      <div className="mt-6">
        {loading ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="aspect-[3/4] rounded-xl" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <p className="py-16 text-center font-noto text-sm text-muted">This collection is empty.</p>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {order.map((id, i) => {
              const item = items.find((x) => x.id === id);
              if (!item) return null;
              return (
                <div
                  key={id}
                  draggable={isOwner}
                  onDragStart={() => setDragIndex(i)}
                  onDragOver={(e) => isOwner && e.preventDefault()}
                  onDrop={() => handleDrop(i)}
                  className="group relative"
                >
                  {isOwner && (
                    <span className="absolute left-1.5 top-1.5 z-10 flex h-6 w-6 cursor-grab items-center justify-center rounded-full bg-black/60 text-ivory active:cursor-grabbing">
                      <GripVertical className="h-3.5 w-3.5" />
                    </span>
                  )}
                  <Link href={`/manga/${encodeURIComponent(id)}`}>
                    <div className="aspect-[3/4] overflow-hidden rounded-xl border border-bg4 bg-bg2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        loading="lazy"
                        src={proxyImg(item.image)}
                        alt={item.title}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    </div>
                    <p className="mt-2 truncate font-syne text-xs font-semibold text-text">{item.title}</p>
                  </Link>
                </div>
              );
            })}
          </div>
        )}
      </div>
      {savingOrder && (
        <div className="fixed bottom-6 right-6 flex items-center gap-2 rounded-full bg-bg2 px-4 py-2 shadow-xl">
          <Loader2 className="h-4 w-4 animate-spin text-clay" />
          <span className="font-noto text-xs text-text">Saving order…</span>
        </div>
      )}
    </div>
  );
}
