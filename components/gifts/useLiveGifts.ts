"use client";

import { useEffect } from "react";
import { collection, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { FeedComment } from "@/types";
import { playGift } from "./GiftFx";

/** While a post is on screen, play every gift other people send on it, live (the TikTok-live
 * feeling: you see someone's Thunder Dragon land while you're watching). Only gifts sent after
 * the post came on screen; the viewer's own gifts already played when they sent them. */
export function useLiveGifts(postId: string, enabled: boolean, viewerUid: string | null | undefined) {
  useEffect(() => {
    if (!enabled || !viewerUid) return;
    const since = new Date().toISOString();
    const q = query(collection(db, "creatorFeed", postId, "comments"), where("createdAt", ">", since), orderBy("createdAt", "asc"));
    return onSnapshot(q, (snap) => {
      snap.docChanges().forEach((change) => {
        if (change.type !== "added") return;
        const c = change.doc.data() as FeedComment;
        if (!c.gift || c.uid === viewerUid) return;
        playGift(c.gift, c.displayName || "Someone", undefined, `post-${postId}-${change.doc.id}`);
      });
    }, () => {});
  }, [postId, enabled, viewerUid]);
}
