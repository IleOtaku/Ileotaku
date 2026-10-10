"use client";

import { useSyncExternalStore } from "react";
import { subscribeToStories } from "@/lib/stories";
import type { Story } from "@/types";
import StoryViewer from "@/components/stories/StoryViewer";

// One live Firestore subscription shared by all avatars, not one query per comment.
let snapshot = new Map<string, Story[]>();
const subscribers = new Set<() => void>();
let stop: (() => void) | null = null;
function subscribe(callback: () => void) {
  subscribers.add(callback);
  if (!stop) stop = subscribeToStories((next) => {
    snapshot = next;
    for (const listener of subscribers) listener();
  });
  return () => {
    subscribers.delete(callback);
    if (subscribers.size === 0 && stop) {
      stop(); stop = null; snapshot = new Map();
    }
  };
}
const empty = new Map<string, Story[]>();
function getSnapshot() { return snapshot; }
function getServerSnapshot() { return empty; }

export function useAvatarStories(uid?: string) {
  const all = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const now = Date.now();
  return uid ? (all.get(uid) ?? []).filter((s) => new Date(s.expiresAt).getTime() > now) : [];
}

export function AvatarStoryViewer({ uid, onClose }: { uid: string; onClose: () => void }) {
  const all = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const stories = all.get(uid) ?? [];
  if (!stories.some((s) => Date.parse(s.expiresAt) > Date.now())) return null;
  return <StoryViewer uids={[uid]} startUid={uid} storiesByUid={all} onClose={onClose} onAddYourOwn={onClose} />;
}
