"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { AnimatePresence, motion } from "framer-motion";
import { BookImage, Check, Copy, Download, Link2, Loader2, Repeat2, Send, Users, X } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { useAuth } from "@/hooks/useAuth";
import { usePostDownload } from "@/hooks/usePostDownload";
import { getConversations, sendDM, startConversation } from "@/lib/dms";
import { searchUsers } from "@/lib/firestore";
import { createStory } from "@/lib/stories";
import { hasReposted, setRepost, trackShare } from "@/lib/creatorFeed";
import { recordFeedSignal } from "@/lib/feedPreferences";
import { getWatermarkedVideoUrl } from "@/lib/videoDownload";
import type { Conversation, CreatorPost, UserProfile } from "@/types";

export interface FeedShareSheetProps {
  post: CreatorPost;
  open: boolean;
  onClose: () => void;
}

/** TikTok-style share sheet: DMs (search + send), Share to Story, Copy Link, and the native Web
 * Share API on browsers that support it. Every option that completes calls trackShare() so the
 * share counts towards the post's For You ranking (lib/server/feedRanker.ts). */
export default function FeedShareSheet({ post, open, onClose }: FeedShareSheetProps) {
  const { user, profile } = useAuth();
  // TikTok's Repost: puts this post in your followers' Following feed with "you reposted".
  const [reposted, setReposted] = useState<boolean | null>(null);
  const [reposting, setReposting] = useState(false);
  const canRepost = !!user && user.uid !== post.uid;
  useEffect(() => {
    if (!open || !user || !canRepost) return;
    let active = true;
    void hasReposted(user.uid, post.id).then((r) => active && setReposted(r));
    return () => { active = false; };
  }, [open, user, canRepost, post.id]);

  async function handleRepost() {
    if (!user) { toast.error("Sign in to repost."); return; }
    const next = !reposted;
    setReposting(true);
    setReposted(next);
    try {
      await setRepost(post.id, next);
      toast.success(next ? "Reposted to your followers" : "Repost removed");
      if (next) onClose();
    } catch (error) {
      setReposted(!next);
      toast.error(error instanceof Error ? error.message : "Couldn't update your repost.");
    } finally {
      setReposting(false);
    }
  }
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<UserProfile[]>([]);
  const [searching, setSearching] = useState(false);
  const [sendingTo, setSendingTo] = useState<string | null>(null);
  const [postingStory, setPostingStory] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sharingWhatsApp, setSharingWhatsApp] = useState(false);
  // Beta feedback: "Sharing to users should also have share to group feature." A simple tab next
  // to the people search rather than a second search box — most accounts are in only a handful
  // of groups, so a plain list is faster to scan than typing a group name.
  const [shareTarget, setShareTarget] = useState<"people" | "groups">("people");
  const [groups, setGroups] = useState<Conversation[]>([]);
  const [sendingToGroup, setSendingToGroup] = useState<string | null>(null);

  const shareUrl = typeof window !== "undefined" ? `${window.location.origin}/feed/${post.id}` : "";
  // Same download path as the post's three-dot menu (usePostDownload): honours "downloads disabled"
  // (the author's own downloads are never blocked) and adds the watermark to videos at download time
  // unless the creator turned it off — so this can't be used to get an unmarked copy.
  const { download: handleDownload, downloading, canDownload: downloadUrl } = usePostDownload(post);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setResults([]);
      setCopied(false);
      setShareTarget("people");
      return;
    }
    if (!user) return;
    getConversations(user.uid)
      .then((all) => setGroups(all.filter((c) => c.type === "group")))
      .catch(() => setGroups([]));
  }, [open, user]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      return;
    }
    setSearching(true);
    const handle = setTimeout(() => {
      searchUsers(trimmed)
        .then((res) => setResults(res.filter((p) => p.uid !== user?.uid)))
        .catch(() => setResults([]))
        .finally(() => setSearching(false));
    }, 300);
    return () => clearTimeout(handle);
  }, [query, user]);

  async function handleSendToDM(targetUid: string) {
    if (!user) return;
    setSendingTo(targetUid);
    try {
      const convoId = await startConversation(user.uid, targetUid);
      await sendDM(convoId, user.uid, `Check out this post: ${shareUrl}`);
      await trackShare(post.id); recordFeedSignal(user?.uid, post, "share");
      toast.success("Sent!");
      onClose();
    } catch {
      toast.error("Couldn't send that.");
    } finally {
      setSendingTo(null);
    }
  }

  async function handleShareToGroup(groupId: string) {
    if (!user) return;
    setSendingToGroup(groupId);
    try {
      await sendDM(groupId, user.uid, `Check out this post: ${shareUrl}`);
      await trackShare(post.id); recordFeedSignal(user?.uid, post, "share");
      toast.success("Sent!");
      onClose();
    } catch {
      toast.error("Couldn't send that.");
    } finally {
      setSendingToGroup(null);
    }
  }

  async function handleShareToStory() {
    if (!user || !profile) return;
    setPostingStory(true);
    try {
      await createStory(user.uid, profile, {
        kind: "text",
        textContent: `${post.displayName}: ${post.content.slice(0, 120)}\n\n${shareUrl}`,
        backgroundColor: "#1a1510",
      });
      await trackShare(post.id); recordFeedSignal(user?.uid, post, "share");
      toast.success("Shared to your story!");
      onClose();
    } catch {
      toast.error("Couldn't share to your story.");
    } finally {
      setPostingStory(false);
    }
  }

  async function handleCopyLink() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      await trackShare(post.id); recordFeedSignal(user?.uid, post, "share");
      toast.success("Link copied!");
    } catch {
      toast.error("Couldn't copy the link.");
    }
  }

  async function handleWhatsAppStatus() {
    if (!post.videoUrl || sharingWhatsApp) return;
    setSharingWhatsApp(true);
    try {
      const transformed = getWatermarkedVideoUrl(post.videoUrl, Math.min(post.videoDuration ?? 30, 30), post.handle);
      if (transformed === post.videoUrl) throw new Error("This video cannot be watermarked for sharing.");
      // WhatsApp Status only accepts media through the OS share sheet, not a
      // publicly available URL that forces its Status composer open.
      const url = transformed.replace("/upload/", "/upload/so_0,eo_30/");
      const response = await fetch(url);
      if (!response.ok) throw new Error("Unable to prepare the Status clip.");
      const blob = await response.blob();
      const file = new File([blob], "ileotaku-status.mp4", { type: "video/mp4" });
      const text = shareUrl;
      await navigator.clipboard.writeText(text).catch(() => {});
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] });
        await trackShare(post.id); recordFeedSignal(user?.uid, post, "share");
        toast.success("Select WhatsApp → My Status. The post link was copied for your editable caption.");
      } else {
        const objectUrl = URL.createObjectURL(file);
        const a = document.createElement("a");
        a.href = objectUrl; a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
        toast.success("Status video saved; post link copied. Upload the video to WhatsApp Status and paste the link.");
      }
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      toast.error(error instanceof Error ? error.message : "Couldn't share the Status clip.");
    } finally { setSharingWhatsApp(false); }
  }

  async function handleNativeShare() {
    if (!navigator.share) return;
    try {
      await navigator.share({ title: `${post.displayName} on ÍléOtaku`, text: post.content, url: shareUrl });
      await trackShare(post.id); recordFeedSignal(user?.uid, post, "share");
    } catch {
      // User cancelled the share sheet — not an error.
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[110] bg-black/60"
            onClick={onClose}
          />
          <motion.div
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", damping: 30, stiffness: 300 }}
            className="fixed inset-x-0 bottom-0 z-[111] flex max-h-[75vh] flex-col rounded-t-2xl bg-[#161616] sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-1/2 sm:w-full sm:max-w-sm sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-3">
              <p className="font-syne text-sm font-semibold text-white">Share</p>
              <button type="button" onClick={onClose} className="text-white/60 hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {canRepost && (
                <button
                  type="button"
                  onClick={() => void handleRepost()}
                  disabled={reposting || reposted === null}
                  aria-pressed={!!reposted}
                  className={`mb-4 flex w-full items-center justify-center gap-2 rounded-xl py-3 font-syne text-sm font-semibold transition-colors disabled:opacity-60 ${reposted ? "bg-white/10 text-gold" : "bg-gold text-black hover:bg-gold2"}`}
                >
                  {reposting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Repeat2 className="h-4 w-4" />}
                  {reposted ? "Reposted · tap to remove" : "Repost"}
                </button>
              )}
              {groups.length > 0 && (
                <div className="mb-3 flex gap-1 rounded-full bg-white/5 p-1">
                  <button
                    type="button"
                    onClick={() => setShareTarget("people")}
                    className={`flex-1 rounded-full py-1.5 font-syne text-xs font-semibold ${shareTarget === "people" ? "bg-white text-black" : "text-white/60"}`}
                  >
                    People
                  </button>
                  <button
                    type="button"
                    onClick={() => setShareTarget("groups")}
                    className={`flex-1 rounded-full py-1.5 font-syne text-xs font-semibold ${shareTarget === "groups" ? "bg-white text-black" : "text-white/60"}`}
                  >
                    Groups
                  </button>
                </div>
              )}

              {shareTarget === "groups" ? (
                <div className="flex flex-col gap-1">
                  {groups.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => handleShareToGroup(g.id)}
                      disabled={sendingToGroup !== null}
                      className="flex items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-white/5 disabled:opacity-50"
                    >
                      {g.photoURL ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img loading="lazy" src={g.photoURL} alt="" className="h-9 w-9 rounded-full object-cover" />
                      ) : (
                        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white/70">
                          <Users className="h-4 w-4" />
                        </span>
                      )}
                      <span className="min-w-0 flex-1 truncate font-noto text-sm text-white">{g.name ?? "Group"}</span>
                      {sendingToGroup === g.id ? (
                        <Loader2 className="h-4 w-4 animate-spin text-white/60" />
                      ) : (
                        <Send className="h-4 w-4 text-white/60" />
                      )}
                    </button>
                  ))}
                </div>
              ) : (
                <>
                  <div className="relative">
                    <input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search people to send to..."
                      className="w-full rounded-full border border-white/15 bg-white/5 px-4 py-2.5 font-noto text-sm text-white placeholder:text-white/40 focus:outline-none"
                    />
                  </div>

              {query.trim() && (
                <div className="mt-3 flex flex-col gap-1">
                  {searching ? (
                    <div className="flex justify-center py-4">
                      <Loader2 className="h-5 w-5 animate-spin text-white/50" />
                    </div>
                  ) : results.length === 0 ? (
                    <p className="py-4 text-center font-noto text-xs text-white/40">No one found.</p>
                  ) : (
                    results.map((p) => (
                      <button
                        key={p.uid}
                        type="button"
                        onClick={() => handleSendToDM(p.uid)}
                        disabled={sendingTo !== null}
                        className="flex items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-white/5 disabled:opacity-50"
                      >
                        <Avatar uid={p.uid} photoURL={p.photoURL} displayName={p.displayName} size={36} />
                        <span className="min-w-0 flex-1 truncate font-noto text-sm text-white">{p.displayName}</span>
                        {sendingTo === p.uid ? (
                          <Loader2 className="h-4 w-4 animate-spin text-white/60" />
                        ) : (
                          <Send className="h-4 w-4 text-white/60" />
                        )}
                      </button>
                    ))
                  )}
                </div>
              )}
                </>
              )}

              <div className="mt-4 grid grid-cols-3 gap-3">
                {post.videoUrl && downloadUrl && (
                  <button type="button" onClick={handleWhatsAppStatus} disabled={sharingWhatsApp}
                    className="flex flex-col items-center gap-1.5 rounded-xl bg-white/5 p-3 text-center disabled:opacity-50">
                    {sharingWhatsApp ? <Loader2 className="h-6 w-6 animate-spin text-white" /> : <Send className="h-6 w-6 text-green-400" />}
                    <span className="font-noto text-[11px] text-white/80">WhatsApp Status</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleShareToStory}
                  disabled={postingStory}
                  className="flex flex-col items-center gap-1.5 rounded-xl bg-white/5 p-3 text-center disabled:opacity-50"
                >
                  {postingStory ? (
                    <Loader2 className="h-6 w-6 animate-spin text-white" />
                  ) : (
                    <BookImage className="h-6 w-6 text-white" />
                  )}
                  <span className="font-noto text-[11px] text-white/80">Your Story</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="flex flex-col items-center gap-1.5 rounded-xl bg-white/5 p-3 text-center"
                >
                  {copied ? <Check className="h-6 w-6 text-green2" /> : <Link2 className="h-6 w-6 text-white" />}
                  <span className="font-noto text-[11px] text-white/80">Copy Link</span>
                </button>
                {downloadUrl && (
                  <button
                    type="button"
                    onClick={handleDownload}
                    disabled={downloading}
                    className="flex flex-col items-center gap-1.5 rounded-xl bg-white/5 p-3 text-center disabled:opacity-50"
                  >
                    {downloading ? (
                      <Loader2 className="h-6 w-6 animate-spin text-white" />
                    ) : (
                      <Download className="h-6 w-6 text-white" />
                    )}
                    <span className="font-noto text-[11px] text-white/80">Download</span>
                  </button>
                )}
                {typeof navigator !== "undefined" && !!navigator.share && (
                  <button
                    type="button"
                    onClick={handleNativeShare}
                    className="flex flex-col items-center gap-1.5 rounded-xl bg-white/5 p-3 text-center"
                  >
                    <Copy className="h-6 w-6 text-white" />
                    <span className="font-noto text-[11px] text-white/80">More</span>
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
